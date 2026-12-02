/**
 * `secrets set <name> --target <t> --stage <s>` (CLI-REQ-001, SEC-REQ-004): the value comes
 * from standard input only, through SEC's `set-command.ts`; no output ever contains it
 * (CLI-REQ-004). Locally the value goes to `<app>/.dev.vars` as `SECRET_<NAME>`; the stage is
 * accepted but unused locally (one `.dev.vars`, DEC-0158). On a cloud the value goes to the
 * stage's store through `cloud` (`secrets-cloud.ts`, D-05).
 *
 * `secrets list --target <t> --stage <s>` (SEC-REQ-007, DEC-0855): each declared secret and each
 * generated framework secret, set or missing, never a value (`list-command.ts`). Locally it reads
 * `.dev.vars`; on a cloud the stage's secret names, and only the framework secrets `deploy` generates
 * for the app's sign-in mode (DEC-0937). Exit status 0 whatever is missing.
 */
import { secretLocation } from "../../config/secret-locations.js";
import { localSetNames, parseSecretsListArgs, secretsListReport, secretsListRows, type SecretsAuthMode } from "../../secrets/list-command.js";
import { declaredSecretNames } from "../../secrets/names.js";
import type { SecretDeclaration } from "../../secrets/public.js";
import { checkSettableName, parseSecretsSetArgs, readSecretValue, SecretsSetUsageError } from "../../secrets/set-command.js";
import { UsageError } from "../args.js";
import { EXIT, type CliIo, type Command } from "../io.js";
import { report } from "../outcome.js";
import { registerSecretValue } from "../redact.js";
import type { CloudSecrets } from "./secrets-cloud.js";

export interface SecretsDeps {
  /** The secrets the app in `appDir` declares: names and generated entries. */
  loadDeclaredSecrets(appDir: string): Promise<readonly SecretDeclaration[]>;
  /**
   * The app's sign-in mode (`authModeOf`), which decides the framework secrets a cloud stage gets
   * (DEC-0937). Without it, `"cloudflare"`.
   */
  loadAuthMode?(appDir: string): Promise<SecretsAuthMode>;
  setLocalSecret(appDir: string, name: string, value: string): Promise<void>;
  /** The `.dev.vars` locations in `appDir` that hold a non-empty value (never the values). */
  listLocalSecrets(appDir: string): Promise<ReadonlySet<string>>;
  /** The cloud targets' store (D-05); without it a cloud target fails naming the prerequisite. */
  readonly cloud?: CloudSecrets;
}

/** SEC's usage errors become the CLI's (exit 2); their messages never contain an argument. */
async function usage<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof SecretsSetUsageError) throw new UsageError(error.message);
    throw error;
  }
}

const SUBCOMMANDS = "the secrets subcommands are: secrets set <name> --target <t> --stage <s> (value on standard input), and secrets list --target <t> --stage <s>";

function unavailable(command: string, target: string, io: CliIo): number {
  const message = `${command} --target ${target} is not available yet: it requires the Cloudflare provisioning operations (work item D-05)`;
  io.stderr(`${message}\n`);
  report(io, { reason: "unavailable", message });
  return EXIT.failed;
}

async function list(deps: SecretsDeps, args: readonly string[], io: CliIo): Promise<number> {
  const { target, stage } = await usage(() => parseSecretsListArgs(args));
  report(io, { target, stage });
  if (target !== "local") {
    if (deps.cloud === undefined) return unavailable("secrets list", target, io);
    const refused = deps.cloud.refuse(target, stage, io, "secrets list");
    if (refused !== undefined) return refused;
  }
  const declared = await deps.loadDeclaredSecrets(io.cwd);
  const authMode = target === "local" ? undefined : await deps.loadAuthMode?.(io.cwd);
  const set = target !== "local" && deps.cloud !== undefined ? await deps.cloud.list(io.cwd, target, stage) : localSetNames(declared, await deps.listLocalSecrets(io.cwd));
  const input = { target, stage, declared, set, ...(authMode === undefined ? {} : { authMode }) };
  io.stdout(`${secretsListReport(input).join("\n")}\n`);
  // `--json` (CLI-REQ-009): states and names only; `missingSecrets` are the owner's to set (generated ones are written for them).
  const rows = secretsListRows(input);
  report(io, { secrets: rows, missingSecrets: rows.filter((r) => r.kind === "app" && r.state === "missing").map((r) => r.name) });
  return EXIT.ok;
}

export function secretsCommand(deps: SecretsDeps): Command {
  return async (args, io) => {
    const [sub, ...rest] = args;
    if (sub === "list") return list(deps, rest, io);
    if (sub !== "set") throw new UsageError(SUBCOMMANDS);
    const { name, target, stage } = await usage(() => parseSecretsSetArgs(rest));
    report(io, { target, stage });
    if (target !== "local") {
      if (deps.cloud === undefined) return unavailable("secrets set", target, io);
      const refused = deps.cloud.refuse(target, stage, io);
      if (refused !== undefined) return refused;
    }
    const declared = declaredSecretNames(await deps.loadDeclaredSecrets(io.cwd));
    await usage(() => checkSettableName(name, declared));
    const value = await usage(() => readSecretValue(io.stdin));
    registerSecretValue(value);
    if (target !== "local" && deps.cloud !== undefined) {
      const where = await deps.cloud.set(io.cwd, target, stage, name, value);
      io.stdout(`set secret ${name} for target ${target} as ${where}\n`);
      report(io, { secret: { name, location: where } });
      return EXIT.ok;
    }
    await deps.setLocalSecret(io.cwd, name, value);
    const location = `${secretLocation("local", name)} in .dev.vars`;
    io.stdout(`set secret ${name} for target local as ${location}\n`);
    report(io, { secret: { name, location } });
    return EXIT.ok;
  };
}
