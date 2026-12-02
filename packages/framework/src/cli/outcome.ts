/**
 * Machine-readable command outcomes (PL-13; CLI-REQ-009; DEC-0950, DEC-0951).
 *
 * `deploy`, `remove`, `smoke`, `probe`, `secrets` and `verify` accept `--json`. In that mode the
 * command's human text goes to standard error, and standard output carries exactly one JSON object
 * (one line) when the command ends, whatever happened: success, failure, usage error or a thrown
 * error. Its shape is `docs/contracts/schemas/command-outcome.schema.json` (embedded in
 * `outcome-schema.ts`). A command adds what it knows through `report` (the io's `report`, set only
 * in `--json` mode); `runCommand` adds `schema`, `command`, `status` and `exitCode`.
 *
 * Never a secret value (CLI-REQ-004): the fields hold names, resource names, paths, counts, reason
 * codes and the messages the command also prints; no field holds a value read from standard input,
 * a secret store or a credential.
 */
import type { CliIo } from "./io.js";
import { redactDeep, redactSecrets } from "./redact.js";

/** The value of every outcome's `schema` field; a new major shape gets a new value. */
export const OUTCOME_SCHEMA_ID = "prototype-framework/command-outcome/1";

/** The commands that accept `--json`. */
export const JSON_COMMANDS: readonly string[] = ["deploy", "remove", "smoke", "probe", "secrets", "verify", "describe"];

/**
 * The stable reason codes (DEC-0951). A script acts on these, never on the human text. A code is
 * never renamed or reused for another meaning; new ones may be added.
 */
export const REASONS = [
  // any command
  "usage",
  "failed",
  "proxy-bypass",
  "proxy-invalid",
  "interrupted",
  // deploy
  "build-failed",
  "missing-secrets",
  "missing-prerequisites",
  "migration-failed",
  "health-check-failed",
  "step-failed",
  // remove
  "backup-failed",
  "leftovers",
  // smoke, probe
  "not-test-stage",
  "no-repository",
  "uncommitted-changes",
  "no-dev-server",
  "not-deployed",
  "tests-failed",
  "no-tests",
  "evidence-failed",
  // secrets
  "unavailable",
  // verify
  "checks-failed",
] as const;

export type Reason = (typeof REASONS)[number];

/** A cloud resource by kind and name (`Worker`, `R2 bucket`, `D1 database`). */
export interface NamedResource {
  readonly kind: string;
  readonly name: string;
}

/** One secret's state in `secrets list`: never its value. */
export interface SecretState {
  readonly name: string;
  readonly state: "set" | "missing";
  /** `app`: the owner sets it; `generated`: the app declares it generated; `framework`: the framework generates it. */
  readonly kind: "app" | "generated" | "framework";
}

/** What a command reports for its outcome; every field is optional and means what the schema says. */
export interface OutcomeDetails {
  readonly target?: string;
  readonly stage?: string;
  /** The step that failed (deploy: `build`, `preflight` … `health`; verify: the first failed check). */
  readonly step?: string;
  readonly reason?: Reason;
  /** The failure's message, as printed (never a secret value). */
  readonly message?: string;
  /** Secrets the stage needs and does not have, by name. */
  readonly missingSecrets?: readonly string[];
  /** deploy: the stage's resources after the deploy. */
  readonly resources?: readonly NamedResource[];
  readonly publicOrigin?: string;
  /** deploy: true when the stage is stopped after the deploy. */
  readonly stopped?: boolean;
  /** deploy: the generated secrets this deploy wrote, by name. */
  readonly generatedSecrets?: readonly string[];
  /** smoke, probe: the evidence record's absolute path. */
  readonly evidence?: string;
  /** smoke, probe: where the stage's log for the day is. */
  readonly logLocation?: string;
  readonly tests?: { readonly passed: number; readonly failed: number; readonly skipped: number };
  /** remove: resources left behind, by kind and name. */
  readonly leftovers?: readonly string[];
  /** remove: the production stage's backup location. */
  readonly backup?: string;
  /** secrets list. */
  readonly secrets?: readonly SecretState[];
  /** secrets set: the name set and where it went (never the value). */
  readonly secret?: { readonly name: string; readonly location: string };
  /** verify: every check that failed. */
  readonly failedSteps?: readonly string[];
  /** describe: the stage's contract (`stage-description.schema.json`, DEC-0968). */
  readonly description?: object;
}

export type OutcomeStatus = "ok" | "failed" | "usage-error";

/** The one object `--json` prints on standard output. */
export interface CommandOutcome extends OutcomeDetails {
  readonly schema: typeof OUTCOME_SCHEMA_ID;
  readonly command: string;
  readonly status: OutcomeStatus;
  readonly exitCode: number;
}

/** Adds `details` to the command's outcome; does nothing outside `--json` mode. */
export function report(io: Pick<CliIo, "report">, details: OutcomeDetails): void {
  io.report?.(details);
}

const STATUS: Readonly<Record<number, OutcomeStatus>> = { 0: "ok", 1: "failed", 2: "usage-error" };

/** The outcome object of `command` ending with `exitCode` after reporting `details`. */
export function outcomeOf(command: string, exitCode: number, details: OutcomeDetails): CommandOutcome {
  const status = STATUS[exitCode] ?? "failed";
  const reason = details.reason ?? (status === "failed" ? "failed" : status === "usage-error" ? "usage" : undefined);
  // `message`: the first line only, the framework's own words; a tool's quoted lines never enter the object (DEC-0974).
  const message = details.message === undefined ? {} : { message: details.message.split("\n")[0] ?? "" };
  return { schema: OUTCOME_SCHEMA_ID, command, status, exitCode, ...details, ...message, ...(reason === undefined ? {} : { reason }) };
}

/**
 * The `--json` form of `io`: human text (`stdout` and `stderr`) to standard error, and `report`
 * collecting the outcome's details (later reports add to and override earlier ones). `emit` prints
 * the one outcome object on the real standard output.
 */
export function jsonMode(io: CliIo): { readonly io: CliIo; emit(command: string, exitCode: number, extra?: OutcomeDetails): void } {
  let details: OutcomeDetails = {};
  const quiet: CliIo = {
    cwd: io.cwd,
    stdin: io.stdin,
    stdout: (text) => io.stderr(text),
    stderr: (text) => io.stderr(text),
    report: (d) => {
      details = { ...details, ...d };
    },
  };
  let emitted = false;
  return {
    io: quiet,
    // Once only: an interrupt (DEC-0974) may race the command's own end. Redacted like every printed line.
    emit(command, exitCode, extra = {}) {
      if (emitted) return;
      emitted = true;
      // Redacted before serialising (an escaped secret would not match afterwards), and again after (DEC-0974).
      // The details are redacted whole before `message` is cut to its first line (S-2), then the object again after.
      io.stdout(`${redactSecrets(JSON.stringify(redactDeep(outcomeOf(command, exitCode, redactDeep({ ...details, ...extra })))))}\n`);
    },
  };
}
