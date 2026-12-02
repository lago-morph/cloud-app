/**
 * Secret names (secrets.md §2 "Names", "Framework-internal secrets"; DEC-0064).
 * Workers-compatible (no Node APIs).
 */
import { FrameworkError } from "../core/errors.js";
import type { LocalFrameworkSecretName } from "./local-names.js";
import type { SecretDeclaration } from "./public.js";

/** Reserved prefix of framework-internal secret names; app declarations cannot use it. */
export const FRAMEWORK_SECRET_PREFIX = "framework";

/**
 * Framework-internal secrets of every target, read only by framework code (never through the
 * app's service). `frameworkGoogleClientSecret` is retired with GOOGLE (DEC-0513).
 * This module is in every cloud bundle, so local-only names live in `local-names.ts`
 * (CORE-REQ-006, DEC-0194).
 */
export const FRAMEWORK_SECRETS = Object.freeze({
  /** AUTH's session signing key (PAR-253); generated per stage by the CLI when absent. */
  sessionKey: "frameworkSessionKey",
  /**
   * PWD's signing secret (DEC-0509). Retired with the password provider (DEC-0698): nothing reads
   * it and the CLI no longer generates it (DEC-0856); the name stays, so `secrets set` still
   * accepts it, and an existing Worker secret is left in place.
   */
  authSecret: "frameworkAuthSecret",
  /** FILES' R2 signing credential (S3 credentials) on Cloudflare: the account's, set on every stage by deploy (DEC-0550). */
  r2AccessKeyId: "frameworkR2AccessKeyId",
  r2SecretAccessKey: "frameworkR2SecretAccessKey",
} as const);

/** Every framework-internal name, local-only ones included (a type only: no name in a bundle). */
export type FrameworkSecretName = (typeof FRAMEWORK_SECRETS)[keyof typeof FRAMEWORK_SECRETS] | LocalFrameworkSecretName;

/**
 * The framework secrets `deploy` generates on a cloud stage when absent (deploy step 5): the session
 * key, except for an app with no sign-in, whose runtime never reads one (DEC-0937). `describe` lists
 * the same ones (DEC-0969).
 */
export function cloudGeneratedFrameworkSecrets(authMode: "cloudflare" | "app" | "none" = "cloudflare"): readonly (typeof FRAMEWORK_SECRETS.sessionKey)[] {
  return authMode === "none" ? [] : [FRAMEWORK_SECRETS.sessionKey];
}

/** True when `name` starts with the reserved `framework` prefix. */
export function isReservedSecretName(name: string): boolean {
  return name.startsWith(FRAMEWORK_SECRET_PREFIX);
}

/** Logical names are lowerCamelCase (secrets.md §2), the same rule as CFG keys. */
const SECRET_NAME = /^[a-z][a-zA-Z0-9]*$/;

/** PAR-504, PAR-505: the length a generated secret may declare, in random bytes. */
export const MIN_GENERATED_SECRET_BYTES = 16;
export const MAX_GENERATED_SECRET_BYTES = 256;

/** A declared generated secret: its name and length (SEC-REQ-006). */
export interface GeneratedSecretSpec {
  readonly name: string;
  readonly bytes: number;
}

const isObject = (d: unknown): d is Record<string, unknown> => typeof d === "object" && d !== null;
const isGenerated = (d: unknown): d is { name: string; generate: Record<string, unknown> } => isObject(d) && typeof d.name === "string" && isObject(d.generate);

/** The names a declaration list declares, in order (entries that are neither form are skipped). */
export function declaredSecretNames(declarations: readonly SecretDeclaration[]): string[] {
  return declarations.flatMap((d) => (typeof d === "string" ? [d] : isGenerated(d) ? [d.name] : []));
}

/** The generated entries of a declaration list, in order. */
export function generatedSecrets(declarations: readonly SecretDeclaration[]): GeneratedSecretSpec[] {
  return declarations.flatMap((d) => (typeof d !== "string" && isGenerated(d) ? [{ name: d.name, bytes: d.generate.bytes as number }] : []));
}

/**
 * Build-time check of the app's secret declarations: names, and each generated entry's length.
 * Throws CORE.MISCONFIGURED listing every problem, like CFG's build checks; never called at
 * declaration time (defineApp never throws). No message repeats an entry that is not a name.
 */
export function checkSecretDeclarations(declarations: readonly SecretDeclaration[]): void {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [index, declaration] of declarations.entries()) {
    if (typeof declaration !== "string" && !isGenerated(declaration)) {
      problems.push(`secret entry ${index + 1} is neither a name nor { name, generate: { bytes } }`);
      continue;
    }
    const name = typeof declaration === "string" ? declaration : declaration.name;
    if (typeof declaration !== "string") {
      const bytes = declaration.generate.bytes;
      if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < MIN_GENERATED_SECRET_BYTES || bytes > MAX_GENERATED_SECRET_BYTES) {
        problems.push(`secret "${name}" must generate a whole number of bytes from ${MIN_GENERATED_SECRET_BYTES} to ${MAX_GENERATED_SECRET_BYTES}`);
      }
    }
    if (seen.has(name)) {
      problems.push(`secret "${name}" is declared more than once`);
      continue;
    }
    seen.add(name);
    if (!SECRET_NAME.test(name)) problems.push(`secret "${name}" is not a lowerCamelCase name`);
    else if (isReservedSecretName(name)) problems.push(`secret "${name}" uses the reserved prefix "${FRAMEWORK_SECRET_PREFIX}"`);
  }
  if (problems.length > 0) {
    throw new FrameworkError("CORE.MISCONFIGURED", `the app's secret declarations are invalid:\n- ${problems.join("\n- ")}`);
  }
}
