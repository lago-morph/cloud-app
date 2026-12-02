/**
 * SEC public names (contract: docs/contracts/ts/secrets.d.ts). Types only. Behavior:
 * docs/components/secrets.md. Framework-internal parts: `names.ts` (reserved prefix, internal
 * names, declaration check, generated declarations), `service.ts` (runtime service and readers),
 * `dev-vars.ts` and `local.ts` (the local `.dev.vars` store), `set-command.ts` (`secrets set`
 * arguments and stdin), `list-command.ts` (`secrets list`).
 */

export interface SecretsService<S extends string> {
  /**
   * Value of a declared secret. Throws SEC.UNDECLARED for an undeclared name and
   * SEC.MISSING when the stage has no value for it.
   */
  get(name: S): Promise<string>;
}

/**
 * A secret the framework generates when the stage has no value for it (SEC-REQ-006): `bytes`
 * random bytes (PAR-504…PAR-505), stored base64url-encoded without padding, written by `deploy`
 * and by `dev`, never regenerated once set and never printed.
 */
export interface GeneratedSecret<S extends string = string> {
  readonly name: S;
  readonly generate: { readonly bytes: number };
}

/** One entry of an app's `secrets`: a name the owner sets, or a generated secret. */
export type SecretDeclaration<S extends string = string> = S | GeneratedSecret<S>;

/** The names a `secrets` list declares: `SecretNames<typeof secrets>`. */
export type SecretNames<L extends readonly SecretDeclaration[]> = L[number] extends infer D ? (D extends string ? D : D extends GeneratedSecret<infer N> ? N : never) : never;
