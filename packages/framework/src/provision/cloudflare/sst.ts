/**
 * The SST app of one Cloudflare stage, built from the app definition alone (PROV-REQ-001;
 * cloudflare.md §2; DEC-0036, DEC-0084, DEC-0087; DEC-0336). Apps contain no IaC:
 * the framework writes `sst.config.ts` into `<app>/.framework/provision/cloudflare/` on every
 * deploy and remove and runs SST there.
 *
 * The program declares:
 * - the stage's R2 bucket (`sst.cloudflare.Bucket`, fixed name `<app>-<stage>-files`);
 * - when a database is given, the stage's Worker (`sst.cloudflare.Worker`, fixed script name
 *   `<app>-<stage>`, `url: true` for its `workers.dev` route) running the framework's built
 *   bundle, with the static assets, the framework variables plus `FRAMEWORK_PUBLIC_ORIGIN`, and
 *   the bindings `DB` (the current D1 database, an input never in SST's state), `FILES` (the
 *   stage bucket) and the shared log bucket; and the compatibility flag `nodejs_compat`. All of
 *   these come from `cloudflareWorkerSettings` (CF §2). A production stage also gets the service
 *   binding `AUTH` to the auth app's `AuthApp` entrypoint and the variable
 *   `FRAMEWORK_AUTH_APP_ORIGIN` (DEC-0667; Pulumi's `service` binding with `entrypoint` is
 *   *unverified* live, DEC-0726). Since v0.2.0 no stage binds `EMAIL` or gets `FRAMEWORK_MAIL_FROM`
 *   (cloudflare.md §2's v0.2.0 amendment, DEC-0698, DEC-0732).
 * - when the stage has crons (its scheduled jobs, CORE-REQ-010), one `cloudflare.WorkersCronTrigger`
 *   on the Worker's script with those schedules (`CRON_COMPONENT`, DEC-0888).
 *
 * The program appends its own bindings to the `cloudflare.WorkersScript` that SST 4.17.2's
 * `sst.cloudflare.Worker` creates (Pulumi Cloudflare 6.15.0, PAR-108), in the `transform.worker`
 * hook. The upload carries exactly these bindings plus the kept secrets (`keepBindings`), so a
 * binding an earlier deploy declared and this one does not (a 0.1.x stage's `EMAIL`) is dropped.
 * `removal: "remove"` so nothing is retained; `home: "cloudflare"` keeps state in `sst-state`.
 * Secrets are never declared: a binding with a secret's name would replace it (DEC-0087), so a
 * `SECRET_*` variable or binding name is refused, and `keepBindings` keeps the Worker's
 * secrets explicitly. The one exception is a Secrets Store secret (`secrets_store_secret` with
 * `storeId` and `secretName`, Pulumi Cloudflare 6.15.0, plan §2.1b): a shared framework
 * secret (D7) is bound *as* `SECRET_<NAME>`, in place of a Worker secret the deploy deleted
 * first (DEC-0727). All inputs are embedded as JSON, never as code.
 *
 * Custom domains (PL-15, DEC-0943): with the stage's `framework.domains`, the program declares one
 * raw Pulumi `cloudflare.WorkersCustomDomain` per hostname (SST 4.17.2's Worker takes one `domain`
 * and looks its zone up itself), named `Domain-<hostname>` so a hostname's resource never changes
 * when another is added or removed, with the zone ID the deploy resolved, the stage Worker's script
 * name, the account from SST's `CLOUDFLARE_DEFAULT_ACCOUNT_ID`, and `dependsOn` the Worker. As SST
 * state, they are kept by every full deploy that still declares them, detached by the first that
 * does not, and detached by `sst remove`. Step 3's targeted run does not touch them. *Unverified*
 * live until the Cloud criterion CF-AC-004 runs (needs a test zone, DEC-0947).
 *
 * Step 3 (long-lived infrastructure) runs `sst deploy --target Files` when the stage has a
 * database, and an untargeted `sst deploy` of the bucket-only program otherwise (SST 4.17.2
 * resolves `--target` only in the stage's state; root cause 2026-10-23-pass1). Step 5 runs a
 * full `sst deploy`. Not yet run against the live API (D1 stop, DEC-0317): D-RUN's first deploy
 * verifies the generated program (DEC-0336 lists what to check).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { secretLocation } from "../../config/secret-locations.js";
import { FRAMEWORK_SECRETS } from "../../secrets/names.js";
import { BINDINGS } from "../../targets/cloudflare/bindings.js";
import { cloudflareWorkerSettings } from "../../targets/cloudflare/settings.js";
import type { Stage } from "../core/operations.js";
import { LOG_BUCKET } from "./account.js";
import { labelToolOutput } from "../../cli/child-output.js";
import { redactSecrets, secretValuesOf } from "../../cli/redact.js";
import { sstEnvironment, type Environment } from "./environment.js";
import { filesBucketName, workerName } from "./names.js";

/** The Cloudflare provider version SST uses (PAR-108). */
export const CLOUDFLARE_PROVIDER = "6.15.0";

/** The built code of the stage's Worker and its settings (from `build --target cloudflare`; D-01, D-05). */
export interface WorkerCode {
  /** The Worker module bundle. */
  readonly bundle: string;
  /** The client's static assets, if the app has a client. */
  readonly assetsDirectory?: string;
  readonly compatibilityDate: string;
  /** Framework variables (CFG delivery); never `SECRET_*`. The public origin is added here. */
  readonly variables?: Readonly<Record<string, string>>;
  /** The Worker binding name of the shared log bucket (D-01's log writer). */
  readonly logBucketBinding: string;
  /** The stage's distinct cron expressions of the app's scheduled jobs (CORE-REQ-010); none or empty: no Cron Triggers. */
  readonly crons?: readonly string[];
}

export interface SstInput {
  readonly stage: Stage;
  /** The stage's Worker; absent when only the long-lived bucket is declared (step 3 of a first deploy, remove). */
  readonly worker?: {
    readonly publicOrigin: string;
    /** The current database: an input, never in SST's state. */
    readonly database: { readonly id: string; readonly name: string };
    readonly code: WorkerCode;
    /** Secrets Store secrets bound in place of Worker secrets of the same `SECRET_<NAME>` (D7, DEC-0727). */
    readonly secretsStore?: readonly SecretsStoreBinding[];
    /** A production stage's auth app (DEC-0667): its Worker, bound as `AUTH`, and its public origin. */
    readonly authApp?: { readonly service: string; readonly origin: string };
    /** The stage's custom domains with their zones (PL-15, DEC-0943); `publicOrigin` is then the canonical one's. */
    readonly domains?: readonly WorkerDomain[];
  };
}

/** One Worker custom domain: a hostname and the ID of the account zone it is in (DEC-0943). */
export interface WorkerDomain {
  readonly hostname: string;
  readonly zoneId: string;
}

function checkDomains(domains: readonly WorkerDomain[]): void {
  const seen = new Set<string>();
  for (const d of domains) {
    if (d.zoneId === "") throw new Error(`the custom domain ${d.hostname} has no zone`);
    if (seen.has(d.hostname)) throw new Error(`the custom domain ${d.hostname} is declared twice`);
    seen.add(d.hostname);
  }
}

/**
 * The auth app's service binding and origin variable on a production stage's Worker (DEC-0667):
 * the names B's runtime reads (`targets/cloudflare/bindings.ts` `BINDINGS.authApp`,
 * `BINDINGS.authAppOrigin`), and the auth app's binding entrypoint (DEC-0661).
 */
export const AUTH_BINDING = "AUTH";
export const AUTH_APP_ORIGIN_VARIABLE = "FRAMEWORK_AUTH_APP_ORIGIN";
export const AUTH_APP_ENTRYPOINT = "AuthApp";

/** D7: the framework secrets every stage shares, the only ones a Worker may bind from Secrets Store (DEC-0727). */
export const SHARED_FRAMEWORK_SECRETS: readonly string[] = Object.freeze([FRAMEWORK_SECRETS.r2AccessKeyId, FRAMEWORK_SECRETS.r2SecretAccessKey]);
const SHARED_LOCATIONS: ReadonlySet<string> = new Set(SHARED_FRAMEWORK_SECRETS.map((name) => secretLocation("cloudflare", name)));

/** A Secrets Store secret bound into the Worker: `binding` is the `SECRET_<NAME>` the runtime reads (DEC-0727). */
export interface SecretsStoreBinding {
  readonly binding: string;
  readonly storeId: string;
  readonly secretName: string;
}

/**
 * The Pulumi resource of the stage's Cron Triggers (CORE-REQ-010, DEC-0888): Pulumi Cloudflare
 * 6.15.0's `cloudflare.WorkersCronTrigger` on the stage's Worker script, as SST 4.17.2's own
 * `sst.cloudflare.Cron` declares it (account from `CLOUDFLARE_DEFAULT_ACCOUNT_ID`, `schedules` of
 * `{ cron }`). Declared only when the stage has crons, so a deploy without them deletes it, and
 * `remove` deletes it with the Worker. *Unverified* live until the WP-09 cloud criterion runs.
 */
export const CRON_COMPONENT = "Schedules";

/** The SST component that holds the long-lived infrastructure (step 3's `--target`). */
export const INFRASTRUCTURE_COMPONENT = "Files";

function refuseSecretNames(names: readonly string[]): void {
  for (const name of names) {
    if (name.startsWith("SECRET_")) throw new Error(`the Worker binding ${name} would replace the Worker secret of that name; SECRET_* names are never declared through SST`);
  }
}

/** D-01's Worker settings for the stage (cloudflare.md §2), the one source of the program's Worker. */
function workerSettings(stage: Stage, w: NonNullable<SstInput["worker"]>) {
  return cloudflareWorkerSettings({
    workerName: workerName(stage),
    bundle: w.code.bundle,
    assetsDirectory: w.code.assetsDirectory ?? "",
    publicOrigin: w.publicOrigin,
    database: w.database,
    filesBucket: filesBucketName(stage),
  });
}

/**
 * SST's Worker `assets` argument from the Worker settings (DEC-0356, DEC-0831): the built client,
 * no asset-layer fallback (unmatched paths reach the Worker), the Worker first for `/api` and
 * `/api/*`. SST 4.17.2 passes `notFoundHandling` and `runWorkerFirst` on as the script's
 * `assets.config` and adds the assets binding itself, named `ASSETS` (the settings' `binding`).
 */
function workerAssets(settings: ReturnType<typeof cloudflareWorkerSettings>) {
  const { assets } = settings;
  return { directory: assets.directory, notFoundHandling: assets.notFoundHandling, runWorkerFirst: [...assets.runWorkerFirst] };
}

/** The generated `sst.config.ts`. */
export function sstProgram(input: SstInput): string {
  const w = input.worker;
  const settings = w ? workerSettings(input.stage, w) : undefined;
  const worker =
    w && settings
      ? {
          name: workerName(input.stage),
          handler: w.code.bundle,
          ...(w.code.assetsDirectory === undefined ? {} : { assets: workerAssets(settings) }),
          compatibilityDate: w.code.compatibilityDate,
          compatibilityFlags: [...settings.compatibilityFlags],
          environment: { ...w.code.variables, ...settings.vars, ...(w.authApp === undefined ? {} : { [AUTH_APP_ORIGIN_VARIABLE]: w.authApp.origin }) },
          bindings: [
            { type: "d1", name: BINDINGS.database, id: w.database.id },
            { type: "r2_bucket", name: BINDINGS.files, bucketName: filesBucketName(input.stage) },
            { type: "r2_bucket", name: w.code.logBucketBinding, bucketName: LOG_BUCKET },
            ...(w.authApp === undefined ? [] : [{ type: "service", name: AUTH_BINDING, service: w.authApp.service, entrypoint: AUTH_APP_ENTRYPOINT }]),
          ],
        }
      : undefined;
  if (worker) refuseSecretNames([...Object.keys(worker.environment), ...worker.bindings.map((b) => b.name)]);
  // A Secrets Store binding stands in for the Worker secret of its name: only a shared framework
  // secret's (D7), each once, never the name of another binding (DEC-0727).
  const taken = new Set(worker?.bindings.map((b) => b.name) ?? []);
  const secretsStore = (w?.secretsStore ?? []).map((s) => {
    if (!SHARED_LOCATIONS.has(s.binding)) throw new Error(`the Secrets Store binding ${s.binding} is not one of the shared framework secrets (${[...SHARED_LOCATIONS].join(", ")}); per-app secrets stay Worker secrets (D7, DEC-0727)`);
    if (taken.has(s.binding)) throw new Error(`the Worker binding ${s.binding} is bound twice`);
    if (s.storeId === "" || s.secretName === "") throw new Error(`the Secrets Store binding ${s.binding} names no store or secret`);
    taken.add(s.binding);
    return { type: "secrets_store_secret", name: s.binding, storeId: s.storeId, secretName: s.secretName };
  });
  const domains = w?.domains ?? [];
  checkDomains(domains);
  const declared = worker ? { ...worker, bindings: [...worker.bindings, ...secretsStore], domains: domains.map((d) => ({ hostname: d.hostname, zoneId: d.zoneId })), crons: [...new Set(w?.code.crons ?? [])] } : undefined;
  const data = { app: input.stage.app, provider: CLOUDFLARE_PROVIDER, filesBucket: filesBucketName(input.stage), worker: declared };
  return `/// <reference path="./.sst/platform/config.d.ts" />
// Generated by @lago-morph/prototype-framework (PROV) for stage ${input.stage.stage}. Do not edit: rewritten on every deploy and remove.
const input = ${JSON.stringify(data, null, 2)} as const;

export default $config({
  app() {
    return { name: input.app, removal: "remove", home: "cloudflare", providers: { cloudflare: input.provider } };
  },
  async run() {
    new sst.cloudflare.Bucket(${JSON.stringify(INFRASTRUCTURE_COMPONENT)}, {
      transform: { bucket: (args: any) => { args.name = input.filesBucket; } },
    });
    const w: any = input.worker;
    if (w) {
      const worker = new sst.cloudflare.Worker("Worker", {
        handler: w.handler,
        url: true,
        ...(w.assets ? { assets: w.assets } : {}),
        environment: w.environment,
        transform: {
          worker: (args: any) => {
            args.scriptName = w.name;
            args.compatibilityDate = w.compatibilityDate;
            args.compatibilityFlags = w.compatibilityFlags;
            args.keepBindings = ["secret_text", "secret_key"];
            args.bindings = $util.output(args.bindings ?? []).apply((existing: any[]) => [...existing, ...w.bindings]);
          },
        },
      });
      if (w.crons.length > 0) {
        new cloudflare.WorkersCronTrigger(${JSON.stringify(CRON_COMPONENT)}, {
          accountId: process.env.CLOUDFLARE_DEFAULT_ACCOUNT_ID!,
          scriptName: worker.nodes.worker.scriptName,
          schedules: w.crons.map((cron: string) => ({ cron })),
        });
      }
      for (const d of w.domains) {
        new cloudflare.WorkersCustomDomain(\`Domain-\${d.hostname}\`, { accountId: sst.cloudflare.DEFAULT_ACCOUNT_ID, hostname: d.hostname, service: w.name, zoneId: d.zoneId }, { dependsOn: [worker] });
      }
    }
    return {};
  },
});
`;
}

/** Writes the stage's SST app into `dir`. */
export function writeSstApp(dir: string, input: SstInput): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "sst.config.ts"), sstProgram(input));
  writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name: `${input.stage.app}-sst`, private: true, type: "module" }, null, 2)}\n`);
}

/** Runs the SST CLI with `args` in `cwd`; resolves with its exit code and combined output. */
export type SstExec = (args: readonly string[], options: { readonly cwd: string; readonly env: Record<string, string> }) => Promise<{ readonly code: number; readonly output: string }>;

/** The SST binary of the pinned `sst` package (PAR-100), as `sst`'s own launcher finds it. */
export function sstBinary(): string {
  return createRequire(import.meta.url).resolve(`sst-${process.platform}-${process.arch}/bin/sst`);
}

/** The real `SstExec`: spawns `command` (default the SST binary) and collects its output. */
export function processSstExec(command: string = sstBinary()): SstExec {
  return (args, options) =>
    new Promise((resolve, reject) => {
      const child = spawn(command, [...args], { cwd: options.cwd, env: options.env, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      child.stdout.on("data", (d: Buffer) => (output += d.toString()));
      child.stderr.on("data", (d: Buffer) => (output += d.toString()));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code: code ?? 1, output }));
    });
}

export interface SstRun {
  /** The SST app directory written by `writeSstApp`. */
  readonly dir: string;
  readonly env: Environment;
  readonly stage: Stage;
}

const TAIL_LINES = 25;

/** `sst <command> --stage <stage>` (installing SST's platform first when the directory has none). */
export async function runSst(exec: SstExec, run: SstRun, command: "deploy" | "remove", options: { readonly target?: string } = {}): Promise<void> {
  const env = sstEnvironment(run.env);
  const invoke = async (args: string[]) => {
    const r = await exec(args, { cwd: run.dir, env });
    if (r.code !== 0) {
      const tail = r.output.trimEnd().split("\n").slice(-TAIL_LINES).join("\n");
      // PL-33: SST's own lines are labelled, so they never read as the framework's or the app's error.
      throw new Error(`sst ${args.join(" ")} failed (exit ${r.code}):\n${labelToolOutput("sst", redactSecrets(tail, secretValuesOf(env)))}`);
    }
  };
  if (!existsSync(join(run.dir, ".sst", "platform"))) await invoke(["install", "--stage", run.stage.stage]);
  await invoke([command, "--stage", run.stage.stage, ...(options.target === undefined ? [] : ["--target", options.target])]);
}
