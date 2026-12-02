/**
 * `secrets list --target <t> --stage <s>` (SEC-REQ-007, CLI-REQ-001; DEC-0855): whether each
 * declared app secret and each framework secret the CLI generates is set on the stage, never a
 * value. The caller reads which secrets are set: locally the non-empty assignments in `.dev.vars`,
 * on a cloud the stage's secret names (Cloudflare lists names only). The framework secrets that
 * `deploy` copies from the account (the R2 signing credential, which may be a Secrets Store
 * binding instead of a secret) are not listed. On a cloud the list is `deploy`'s, shared with it and
 * with `describe`: no session key for an app with no sign-in (DEC-0937, DEC-0969). Workers-compatible
 * (no Node APIs).
 */
import { secretLocation } from "../config/secret-locations.js";
import type { Target } from "../core/identity.js";
import { DEV_GENERATED_SECRETS } from "./local-names.js";
import { cloudGeneratedFrameworkSecrets, declaredSecretNames, generatedSecrets } from "./names.js";
import type { SecretDeclaration } from "./public.js";
import { SecretsSetUsageError } from "./set-command.js";

const USAGE = "usage: secrets list --target <local|cloudflare> --stage <stage>";
const TARGETS: readonly Target[] = ["local", "cloudflare"];

export interface SecretsListArgs {
  readonly target: Target;
  readonly stage: string;
}

/** Parses the arguments after `secrets list`. Throws SecretsSetUsageError (no argument is echoed). */
export function parseSecretsListArgs(args: readonly string[]): SecretsListArgs {
  const fail = (why: string) => new SecretsSetUsageError(`${why}\n${USAGE}`);
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("--")) throw fail("secrets list takes no name or other argument");
    const eq = arg.indexOf("=");
    const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (key !== "target" && key !== "stage") throw fail("unknown option");
    if (options.has(key)) throw fail(`--${key} is given more than once`);
    const value = eq === -1 ? args[++i] : arg.slice(eq + 1);
    if (value === undefined || value === "") throw fail(`--${key} needs a value`);
    options.set(key, value);
  }
  const target = options.get("target");
  const stage = options.get("stage");
  if (target === undefined) throw fail("--target is missing");
  if (stage === undefined) throw fail("--stage is missing");
  if (!TARGETS.includes(target as Target)) throw fail(`--target must be one of: ${TARGETS.join(", ")}`);
  return { target: target as Target, stage };
}

/** The app's sign-in mode, which decides the cloud's generated framework secrets (DEC-0937). */
export type SecretsAuthMode = "cloudflare" | "app" | "none";

/**
 * The framework secrets the CLI generates on each target: `dev` locally (in every sign-in mode),
 * `deploy` on a cloud (`cloudGeneratedFrameworkSecrets`, the rule deploy's step 5 and `describe` use).
 */
function generatedFrameworkSecrets(target: Target, authMode: SecretsAuthMode | undefined): readonly string[] {
  return target === "local" ? DEV_GENERATED_SECRETS : cloudGeneratedFrameworkSecrets(authMode);
}

/** What `secrets list` reports per secret, for `--json` (CLI-REQ-009): name, set or missing, and whose it is. Never a value. */
export interface SecretsListRow {
  readonly name: string;
  readonly state: "set" | "missing";
  readonly kind: "app" | "generated" | "framework";
}

export interface SecretsListInput {
  readonly target: Target;
  readonly stage: string;
  readonly declared: readonly SecretDeclaration[];
  readonly set: ReadonlySet<string> | null;
  /** The app's sign-in mode (default `"cloudflare"`): under `"none"` a cloud stage gets no session key (DEC-0937). */
  readonly authMode?: SecretsAuthMode;
}

/** The report's rows in its order: app secrets in declaration order, then the generated framework secrets. */
export function secretsListRows(input: SecretsListInput): SecretsListRow[] {
  const generated = new Set(generatedSecrets(input.declared).map((g) => g.name));
  const state = (name: string): SecretsListRow["state"] => (input.set?.has(name) === true ? "set" : "missing");
  return [
    ...declaredSecretNames(input.declared).map((name) => ({ name, state: state(name), kind: generated.has(name) ? ("generated" as const) : ("app" as const) })),
    ...generatedFrameworkSecrets(input.target, input.authMode).map((name) => ({ name, state: state(name), kind: "framework" as const })),
  ];
}

/**
 * The report: a heading, then one line per secret (`<name> <set|missing> <what it is>`), app
 * secrets first in declaration order. `set` holds the secret names the stage has (logical names),
 * or null when a cloud stage has no runtime yet. Names and lengths only, never a value.
 */
export function secretsListReport(input: SecretsListInput): string[] {
  const { target, stage } = input;
  const generator = target === "local" ? "dev" : "deploy";
  const lengths = new Map(generatedSecrets(input.declared).map((g) => [g.name, g.bytes]));
  const rows = [
    ...declaredSecretNames(input.declared).map((name) => {
      const bytes = lengths.get(name);
      const set = input.set?.has(name) === true;
      if (bytes === undefined) return { name, set, what: set ? "app secret" : `app secret; set it with: secrets set ${name} --target ${target} --stage ${stage}` };
      return { name, set, what: `app secret, generated (${bytes} random bytes)${set ? "" : ` by the next ${generator}`}` };
    }),
    ...generatedFrameworkSecrets(target, input.authMode).map((name) => {
      const set = input.set?.has(name) === true;
      return { name, set, what: `framework secret, generated${set ? "" : ` by the next ${generator}`}` };
    }),
  ];
  const width = Math.max(...rows.map((r) => r.name.length));
  const heading = target === "local" ? "secrets of target local (.dev.vars; values are never shown):" : `secrets of target ${target} stage ${stage} (Worker secrets; values are never shown):`;
  const lines = [heading];
  if (input.set === null) lines.push(`stage ${stage} has no Worker yet (never deployed): every secret is missing until its first deploy`);
  for (const r of rows) lines.push(`  ${r.name.padEnd(width)}  ${(r.set ? "set" : "missing").padEnd(7)}  ${r.what}`);
  return lines;
}

/** The logical names among `declared` and the target's generated framework secrets whose local location is in `locations`. */
export function localSetNames(declared: readonly SecretDeclaration[], locations: ReadonlySet<string>): ReadonlySet<string> {
  const names = [...declaredSecretNames(declared), ...generatedFrameworkSecrets("local", undefined)];
  return new Set(names.filter((name) => locations.has(secretLocation("local", name))));
}
