/**
 * The per-target operations interface of PROV (provisioning.md §2 "Per-target operations").
 *
 * The target-neutral core (`deploy.ts`, `remove.ts`, `setup-account.ts`) sequences these
 * operations; each target (Cloudflare: D-03/D-04; AWS later) implements them. Nothing here
 * names a cloud: the core never learns how a target stops an app, copies a database or keeps
 * its shared resources. `createServices` (runtime) lives in each target runtime, not here.
 *
 * Errors: an operation reports failure by throwing; the core turns every throw into a
 * reported failure (failed step, stage state, next action) and a non-zero exit status.
 * Error messages must never contain a credential or secret value (CLI-REQ-004).
 */
import type { MigrationDatabase, Histories } from "../../mig/apply.js";
import type { Dialect } from "../../sql/dialect.js";

/** One stage of one app. Names follow PAR-290 / PAR-291 (checked by the build before PROV runs). */
export interface Stage {
  readonly app: string;
  readonly stage: string;
}

/** A CLI-owned stage database, named `<app>-<stage>-db-<n>` (migrations.md §2). */
export interface StageDatabase {
  /** The logical and physical name, `<app>-<stage>-db-<n>`. */
  readonly name: string;
  /** `<n>` of the name. */
  readonly number: number;
  /** The target's exact identifier for it (Cloudflare: the D1 UUID). */
  readonly id: string;
}

/** What `copyDatabase` returns: the new database and how the target copied it. */
export interface CopiedDatabase extends StageDatabase {
  /**
   * How the copy was made, printed in the deploy output (DEC-0545; Cloudflare: `D1 native
   * export/import`, or `row-by-row copy (<why>)`). Absent when the target has one way only.
   */
  readonly method?: string;
}

/**
 * The stage's own record in the target's state home (DEC-0544; Cloudflare:
 * `framework/<app>/<stage>/stage.json` in `sst-state`). `stopped`: the owner stopped the stage
 * with `stop`, and a deploy without `--start` leaves it stopped. A stage without a record is
 * not stopped.
 */
export interface StageRecord {
  readonly stopped: boolean;
}

/** Where the production `remove`'s backup was written, and what it holds (DEC-0543). */
export interface StageBackup {
  /** For the owner, e.g. `R2 bucket prototype-backups, prefix notes/prod/20261025T150301Z/`. */
  readonly location: string;
  /** What was backed up, e.g. `database notes-prod-db-3`, `12 files`. */
  readonly items: readonly string[];
  /** The backup as `listStageBackups` lists it. */
  readonly listing: BackupListing;
}

/** One backup of a stage in the target's backup store (DEC-0543, DEC-0556). */
export interface BackupListing {
  /** For the owner, as `StageBackup.location`. */
  readonly location: string;
  /** Its time, `yyyymmddThhmmssZ`; listings sort by it. */
  readonly stamp: string;
  /** Whether its manifest exists (written last, so the backup finished). */
  readonly complete: boolean;
  /** From the manifest: the number of databases and files it holds. */
  readonly databases?: number;
  readonly files?: number;
  /** From the manifest: the target's ids of the databases it holds (absent in an older manifest). */
  readonly databaseIds?: readonly string[];
}

/** A database as a target lists it, before the core matches its name against the anchored pattern. */
export interface ListedDatabase {
  readonly name: string;
  readonly id: string;
}

/**
 * One account-level shared resource (PROV-REQ-004; e.g. the shared log bucket, the state home).
 * `foreign`: a resource of that name exists but this account does not own it.
 */
export interface SharedResource {
  /** The resource's name as printed to the owner, e.g. `R2 bucket prototype-logs`. */
  readonly name: string;
  readonly state: "owned" | "absent" | "foreign";
}

/** A resource of one stage, by the target's exact identifier (never a wildcard). */
export interface StageResource {
  /** What it is, for the owner, e.g. `Worker`, `R2 bucket`, `R2 API token`. */
  readonly kind: string;
  readonly id: string;
}

/** What `listStageResources` returns: the stage's resources and every database the target lists. */
export interface StageResources {
  readonly resources: readonly StageResource[];
  /** All databases the target can see; the core keeps only exact pattern matches for this stage. */
  readonly databases: readonly ListedDatabase[];
}

/** Input to `deployInfrastructure` (step 3) and `deployCode` (step 5). */
export interface DeployInput {
  readonly stage: Stage;
  /** The current database: an input to the provisioning tool, never in its state. Absent in step 3 of a first deploy. */
  readonly database?: StageDatabase;
}

/** What `deployCode` returns. */
export interface DeployedCode {
  /** The stage's public origin, printed after a successful deploy: the canonical custom domain's when the stage has some (DEC-0944). */
  readonly publicOrigin: string;
  /** The stage's custom domains as attached by this deploy (PL-15, DEC-0943); absent without any. */
  readonly domains?: readonly string[];
  /** Page-altering features of the domains' zones, each with its fix (PL-16, DEC-0945); printed as warnings. */
  readonly warnings?: readonly string[];
  /**
   * The stage's resources by the target's kind and name (the runtime, its bucket, the database the
   * code runs against), printed after a successful deploy (PL-32, DEC-0952).
   */
  readonly resources?: readonly NamedResource[];
}

/** A resource by kind and name, as the owner finds it in the target's console (`Worker`, `R2 bucket`, `D1 database`). */
export interface NamedResource {
  readonly kind: string;
  readonly name: string;
}

/** Result of step 7. On failure, the error code and requestId the stage answered with, where it gave them. */
export type HealthOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string; readonly status?: number; readonly code?: string; readonly requestId?: string };

/** The MIG step-4 check's input (migrations.md §2 "Schema-changing cloud deploy" step 4). */
export interface MigrationCheckInput {
  readonly stage: Stage;
  readonly previous: StageDatabase;
  readonly next: StageDatabase;
  /** IDs applied to `next` by this deploy, in order. */
  readonly applied: readonly string[];
  readonly migrations: Histories;
}

/** `lockSetup`'s answer: the lock this run holds, or the message for a lock another run holds. */
export type SetupLockGate =
  | {
      readonly lock: {
        /** Extends the lock; throws when another run took it over after it expired. */
        renew(): Promise<void>;
        /** Frees it; never frees another run's. */
        release(): Promise<void>;
      };
    }
  | { readonly held: string };

export interface TargetOperations {
  /** The target's name, for messages only (`cloudflare`). The core never branches on it. */
  readonly target: string;
  /**
   * The command messages tell the owner to run when the account's shared resources are missing
   * (DEC-0802; Cloudflare: `npm run cloudflare-setup`); default `setup-account --target <target>`.
   */
  readonly setupCommand?: string;
  /** The SQL dialect of this target's databases (selects the migration histories). */
  readonly dialect: Dialect;
  /** The `StageResource.kind` of the stage resource that serves the app (Cloudflare: `Worker`): while it is listed, the app exists. */
  readonly appResourceKind: string;

  /**
   * Deploy step 1, target part: names of missing or unusable prerequisites (credentials, by
   * name only, and whether the credential is usable). Empty when all is well. Creates nothing.
   */
  preflight(stage: Stage): Promise<readonly string[]>;

  /** The account's shared resources and their state. Changes nothing (PROV-REQ-004; deploy step 1). */
  inspectAccount(): Promise<readonly SharedResource[]>;
  /**
   * Creates the given absent shared resources. Called only when none is foreign. `note` receives
   * what the owner must do afterwards (e.g. redeploy every stage after a replaced credential).
   */
  createSharedResources(absent: readonly SharedResource[], note?: (message: string) => void): Promise<void>;

  /**
   * `setup-account`, before anything changes: its missing prerequisites by name: on Cloudflare
   * while the account's R2 signing credential is absent, the permission to create it (DEC-0551).
   * Changes nothing. Since v0.2.0 there is no email setup to check (DEC-0689).
   */
  setupProblems(): Promise<readonly string[]>;
  /**
   * `setup-account`'s last step, once every shared resource exists: records the account setup
   * (Cloudflare: the setup record, DEC-0577), writing nothing when it already says so. Returns the
   * names of what it wrote.
   */
  recordSetup(): Promise<readonly string[]>;
  /**
   * `setup-account`, after its read-only checks and before its first write: the account's setup
   * lock, which every path that writes the account setup takes (Cloudflare: DEC-0811, DEC-0819).
   * `undefined` when there is nothing to write (`absent` is empty and the setup record already
   * says so): no lock is taken. `held`: another run holds it; the text says so, and how to retry.
   * A target without a shared account setup has none.
   */
  lockSetup?(absent: readonly SharedResource[]): Promise<SetupLockGate | undefined>;

  /** Deploy step 3: long-lived infrastructure only (buckets, roles), no new app code. */
  deployInfrastructure(input: DeployInput): Promise<void>;
  /** Deploy step 5: code and bindings, wired to the resolved configuration, secret locations and the current database. */
  deployCode(input: DeployInput & { readonly database: StageDatabase }): Promise<DeployedCode>;

  /** Writes one secret value to its SEC-REQ-003 location. */
  setSecret(stage: Stage, name: string, value: string): Promise<void>;
  /**
   * Names of the secrets set on the stage, or `null` when they cannot be read yet because the
   * stage's runtime does not exist (a stage's first Cloudflare deploy: provisioning.md §2).
   */
  listSetSecrets(stage: Stage): Promise<ReadonlySet<string> | null>;

  /** Stops the app without deleting its code, secrets or bindings (DEC-0078). */
  stopApp(stage: Stage): Promise<void>;
  /** Restarts it; called explicitly on every deploy and after a failed migration or check. */
  startApp(stage: Stage): Promise<void>;
  /** The stage's record (DEC-0544); `{ stopped: false }` when it has none. Reads only. */
  readStageRecord(stage: Stage): Promise<StageRecord>;
  /** Writes the stage's record; `{ stopped: false }` deletes it. Only `stop`, `start` and `deploy --start` call it. */
  writeStageRecord(stage: Stage, record: StageRecord): Promise<void>;

  createDatabase(stage: Stage, name: string): Promise<StageDatabase>;
  /** Creates database `name` as a full copy of `from`. */
  copyDatabase(stage: Stage, from: StageDatabase, name: string): Promise<CopiedDatabase>;
  dropDatabase(stage: Stage, database: StageDatabase): Promise<void>;
  /** Access to one database's migration record and atomic per-file application (MIG §2 "Record"). */
  migrationDatabase(database: StageDatabase): MigrationDatabase;
  /** The MIG step-4 check; throws with a message naming what failed. */
  checkMigratedDatabase(input: MigrationCheckInput): Promise<void>;

  /**
   * Deploy step 7: health endpoint, plus on a cloud target one CORS preflight to the stage's
   * storage, retried once a second for up to 30 s. Without `deployed` (the previous version
   * restarted after a failed migration, DEC-0561), the stage's public origin as the target names it.
   */
  checkHealth(stage: Stage, deployed?: DeployedCode): Promise<HealthOutcome>;

  /** The stage's resources by exact identifier, and the databases the target lists. */
  listStageResources(stage: Stage): Promise<StageResources>;
  /**
   * Removes everything of the stage except its databases, which the core deletes by the exact
   * pattern first: buckets emptied, credentials and secrets the CLI created, provisioning-tool
   * removal (never retaining resources), provisioning state of the stage. Never touches shared
   * resources or other stages. May throw; the core then reports leftovers from `listStageResources`.
   */
  removeStage(stage: Stage): Promise<void>;
  /**
   * Optional: takes the stage out of account-level registrations before anything of it is deleted
   * (Cloudflare: a production stage's entry in the auth app's registry, DEC-0725, DEC-0730). The core
   * calls it in `remove` after the stop and a production backup succeeded, before the database deletes;
   * a failure is reported with the other removal failures and the rest is still removed. Idempotent.
   */
  unregisterStage?(stage: Stage): Promise<void>;
  /**
   * The production `remove`'s backup (DEC-0543), before anything is deleted: exports each of
   * `databases` and copies the stage's files into the account's backup bucket, then checks that
   * everything arrived. Throws when any step fails; it never deletes anything of the stage.
   */
  backupStage(stage: Stage, databases: readonly StageDatabase[]): Promise<StageBackup>;
  /** Every backup of the stage in the account's backup store, in any order (DEC-0556). Reads only. */
  listStageBackups(stage: Stage): Promise<readonly BackupListing[]>;
  /**
   * After `stopApp` before a production backup: waits, bounded, for requests already in flight to
   * finish (Cloudflare: PAR-315); returns what it did, for the owner (DEC-0557).
   */
  waitForInFlight(stage: Stage): Promise<string>;
}
