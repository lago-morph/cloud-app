/**
 * The command table and dispatch of the package binary (CLI-REQ-001, CLI-REQ-003).
 * Exit statuses: 0 success, 1 failure, 2 usage error.
 */

import { UsageError } from "./args.js";
import { describeFailure } from "./failure.js";
import { EXIT, type CliIo, type Command } from "./io.js";
import { jsonMode } from "./outcome.js";
import { redactSecrets } from "./redact.js";
import { buildBinding, cloud, cloudflareSetupBinding, devBinding, generateMigrationBinding, resetLocalBinding, runScheduleBinding, secretsBinding, testBinding, upgradeBinding, verifyBinding, versionCheckBinding } from "./wiring.js";
import { doctorBinding, setupBinding } from "./wiring.js";

export { EXIT, type CliIo, type Command } from "./io.js";

export interface Entry {
  readonly summary: string;
  readonly run: Command;
  /** Accepts `--json` (CLI-REQ-009): one outcome object on stdout, human text on stderr. */
  readonly json?: boolean;
}

/** `smoke` (C-04; never loads Vitest's Node API for other commands), with the cloud process check (D-05) in front. */
const smokeBinding: Command = cloud("smoke", async (env) => {
  const [{ smokeBinding: smoke }, { withCloudProcessCheck }] = await Promise.all([import("./commands/smoke.js"), import("./commands/smoke-cloud.js")]);
  return withCloudProcessCheck(await smoke(), env);
});

/** `probe` (PL-30, DEC-0912): `smoke`'s runner for any stage, observe only, with the same check in front. */
const probeBinding: Command = cloud("probe", async (env) => {
  const [{ probeBinding: probe }, { withCloudProcessCheck }] = await Promise.all([import("./commands/probe.js"), import("./commands/smoke-cloud.js")]);
  return withCloudProcessCheck(await probe(), env, "probe");
});

/** `describe` (PL-31, DEC-0966): sends no request; on Cloudflare the secrets file gives only the account ID for the storage origin. */
const describeBinding: Command = cloud("describe", async (env) => (await import("./commands/describe.js")).describeBinding(env));

/** The cloud commands (D-05), each bound through `cloud` (the secrets file, DEC-0795). */
const deployBinding: Command = cloud("deploy", async (env) => (await import("./commands/deploy.js")).deployBinding(env));
const removeBinding: Command = cloud("remove", async (env) => (await import("./commands/remove.js")).removeBinding(env));
const stopBinding: Command = cloud("stop", async (env) => (await import("./commands/stop-start.js")).stopBinding(env));
const startBinding: Command = cloud("start", async (env) => (await import("./commands/stop-start.js")).startBinding(env));
const setupAccountBinding: Command = cloud("setup-account", async (env) => (await import("./commands/setup-account.js")).setupAccountBinding(env));
/** `check-login` (plan-v0.2.0 §7.1 E2E-008): the automated part of the real-login check on a production stage, up to the auth app. */
const checkLoginBinding: Command = cloud("check-login", async (env) => (await import("./commands/check-login.js")).checkLoginBinding(env));

const COMMANDS: Readonly<Record<string, Entry>> = {
  dev: { summary: "run the app locally on http://localhost:<port>", run: devBinding },
  verify: { summary: "verify [--json]: the pre-completion verification (offline)", run: verifyBinding, json: true },
  test: { summary: "test [files…] [-t <name>] [--dialect sqlite|postgres|both]: run some of the app's tests as verify runs them (default: SQLite only); never replaces verify", run: testBinding },
  "generate-migration": { summary: "generate-migration [--name <slug>]: the next migration pair from the table definitions", run: generateMigrationBinding },
  build: { summary: "build --target <t> --stage <s>: build a deployment without deploying it", run: buildBinding },
  deploy: { summary: "deploy --target <t> --stage <s> [--start] [--json]: deploy a stage (a stopped stage stays stopped unless --start)", run: deployBinding, json: true },
  smoke: { summary: "smoke --target <t> --stage <s> [--json]: run the app's smoke tests against a stage", run: smokeBinding, json: true },
  probe: { summary: "probe --target <t> --stage <s> [--json]: run the app's probe tests against any stage, production included (GET and HEAD only, signed out)", run: probeBinding, json: true },
  describe: { summary: "describe --target <t> --stage <s> [--json]: what a stage offers from outside (origin, routes, reserved paths, headers, sign-in, schedules, secret names and states), from the app and this checkout's records; sends no request", run: describeBinding, json: true },
  remove: { summary: "remove --target <t> --stage <s> [--confirm-production <s>] [--json]: remove a stage (a production stage is backed up first)", run: removeBinding, json: true },
  stop: { summary: "stop --target <t> --stage <s>: stop a stage; deploy leaves it stopped", run: stopBinding },
  start: { summary: "start --target <t> --stage <s>: start a stopped stage", run: startBinding },
  secrets: { summary: "secrets set <name> --target <t> --stage <s>: set a secret from standard input; secrets list --target <t> --stage <s>: which secrets are set, never values; both take --json", run: secretsBinding, json: true },
  "setup-account": { summary: "setup-account --target <t>: one-time account setup", run: setupAccountBinding },
  "cloudflare-setup": { summary: "cloudflare-setup: the re-runnable Cloudflare setup (your one token, the account, everything the framework needs on it)", run: cloudflareSetupBinding },
  "check-login": { summary: "check-login --target <t> --stage <s>: automated real-login check on a production stage", run: checkLoginBinding },
  "run-schedule": { summary: "run-schedule <name>: run one of the app's scheduled jobs now in the running dev server", run: runScheduleBinding },
  "reset-local": { summary: "clear local state (local D1, R2, .logs/ and .mail/)", run: resetLocalBinding },
  "version-check": { summary: "compare the app's framework, its skill copies and npm's latest release; changes nothing", run: versionCheckBinding },
  doctor: { summary: "is this checkout ready for work (Node, dependencies, local secrets, e2e-ui browser, cloud credentials, proxy, the app's own checks)? changes nothing; names the fix for each miss", run: doctorBinding },
  setup: { summary: "setup [--install-browser]: install the dependencies, fill missing local secrets, run the app's setup:app; the browser only with --install-browser", run: setupBinding },
  upgrade: { summary: "upgrade [<version> | --next]: move the app to a framework release (default: latest; an app on a release candidate: the newer of latest and next), refresh its skill copy and verify", run: upgradeBinding },
};

export const COMMAND_NAMES: readonly string[] = Object.keys(COMMANDS);

/** The commands that accept `--json` (CLI-REQ-009). */
export const JSON_COMMAND_NAMES: readonly string[] = COMMAND_NAMES.filter((n) => COMMANDS[n]?.json === true);

function usage(): string {
  const width = Math.max(...COMMAND_NAMES.map((n) => n.length));
  return ["usage: prototype-framework <command> [options]", "", "commands:", ...COMMAND_NAMES.map((n) => `  ${n.padEnd(width)}  ${COMMANDS[n]?.summary ?? ""}`)].join("\n") + "\n";
}

export type CommandTable = Readonly<Record<string, Entry>>;

export { describeFailure };

/** How the package binary runs a command beyond the table (DEC-0974). */
export interface RunOptions {
  /**
   * Called in `--json` mode only, with the handler that prints the interrupted outcome; the binary
   * calls it on SIGINT or SIGTERM and then exits 130, so an interrupted command still prints one object.
   */
  onInterrupt?(handler: (signal: string) => void): void;
  /** A failure before any command can run (an invalid declared proxy): the command is not run, exit 1. Never holds a secret. */
  readonly startupFailure?: string;
}

/** `io` with every printed line redacted (CLI-REQ-004, DEC-0974). */
function redacting(io: CliIo): CliIo {
  return { ...io, stdout: (text) => io.stdout(redactSecrets(text)), stderr: (text) => io.stderr(redactSecrets(text)) };
}

/** The exit status of a command interrupted by a signal (128 + SIGINT's 2), as shells report it. */
export const EXIT_INTERRUPTED = 130;

export async function runCommand(argv: readonly string[], rawIo: CliIo, table: CommandTable = COMMANDS, options: RunOptions = {}): Promise<number> {
  const io = redacting(rawIo);
  const [name, ...args] = argv;
  if (name === undefined) {
    io.stderr(usage());
    return EXIT.usage;
  }
  const entry = Object.hasOwn(table, name) ? table[name] : undefined;
  if (entry === undefined) {
    io.stderr(`unknown command ${JSON.stringify(name)}\n${usage()}`);
    return EXIT.usage;
  }
  // `--json` (CLI-REQ-009, DEC-0950): human text to stderr, then one outcome object on stdout.
  const json = entry.json === true && args.includes("--json") ? jsonMode(io) : undefined;
  const run = json === undefined ? args : args.filter((a) => a !== "--json");
  const out = json?.io ?? io;
  if (options.startupFailure !== undefined) {
    out.stderr(`${name}: ${options.startupFailure}\n`);
    json?.emit(name, EXIT.failed, { reason: "proxy-invalid", message: options.startupFailure });
    return EXIT.failed;
  }
  if (json !== undefined) options.onInterrupt?.((signal) => json.emit(name, EXIT_INTERRUPTED, { reason: "interrupted", message: `interrupted by ${signal}` }));
  try {
    const code = await entry.run(run, out);
    json?.emit(name, code);
    return code;
  } catch (error) {
    if (error instanceof UsageError) {
      out.stderr(`${name}: ${error.message}\n`);
      json?.emit(name, EXIT.usage, { reason: "usage", message: error.message });
      return EXIT.usage;
    }
    const message = describeFailure(error);
    out.stderr(`${name} failed: ${message}\n`);
    json?.emit(name, EXIT.failed, { reason: "failed", message });
    return EXIT.failed;
  }
}
