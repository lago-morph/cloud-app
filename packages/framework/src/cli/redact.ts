/**
 * No secret on either stream (CLI-REQ-004; DEC-0974, after WP-17's evaluation B-2, B-3, R-1, R-2).
 *
 * The framework never prints a secret it holds on purpose, but text it passes on can carry one: a
 * tool's output (SST quoting the token it was given), an error naming a URL with a password.
 * Before the CLI prints anything, `redactSecrets` replaces
 * - every value registered with `registerSecretValue` (the process's secrets, read at start-up by
 *   `secretValuesOf`; a generated secret; a value `secrets set` read), and the `extra` values a
 *   caller knows (SST's own environment), each also in its JSON-escaped and URL-encoded forms;
 * - bearer tokens (`Bearer <token>`) and URL userinfo (`scheme://user:password@`).
 * Values shorter than 8 characters are not replaced: they would match ordinary words.
 */

export const REDACTED = "[redacted]";
const MIN_LENGTH = 8;
const known = new Set<string>();

/** Variable names whose values are secrets. */
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_KEY|PRIVATE_KEY|ACCESS_KEY)/i;
/** Names that say where a secret is (a file or folder path), not the secret itself: setup prints them on purpose. */
const PATH_NAME = /(_FILE|_PATH|_DIR|_HOME)$/i;
/** Query parameters whose values are credentials. */
const SECRET_QUERY = /(token|secret|password|passwd|pass|pwd|key|sig|signature|auth|credential|code)/i;

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** A URL's credential parts: its userinfo and password, and its secret-looking query values (raw and decoded). */
function urlSecrets(value: string): string[] {
  const out: string[] = [];
  const userinfo = /^[a-z][a-z0-9+.-]*:\/\/([^@/?#\s]*)@/i.exec(value)?.[1];
  if (userinfo !== undefined && userinfo !== "") {
    const password = userinfo.includes(":") ? userinfo.slice(userinfo.indexOf(":") + 1) : userinfo;
    out.push(userinfo, password);
  }
  const query = /\?([^#\s]*)/.exec(value)?.[1];
  for (const pair of query?.split("&") ?? []) {
    const eq = pair.indexOf("=");
    if (eq > 0 && SECRET_QUERY.test(decoded(pair.slice(0, eq)))) out.push(pair.slice(eq + 1));
  }
  return out.flatMap((v) => [v, decoded(v)]);
}

/**
 * The secret values in `env`: the whole value of a secret-named variable (not a path-named one),
 * and, in every variable, a URL's userinfo, password and secret-looking query values.
 */
export function secretValuesOf(env: Readonly<Record<string, string | undefined>>): string[] {
  const out: string[] = [];
  for (const [name, raw] of Object.entries(env)) {
    const value = raw?.trim();
    if (value === undefined || value === "") continue;
    if (SECRET_NAME.test(name) && !PATH_NAME.test(name)) out.push(value);
    out.push(...urlSecrets(value));
  }
  return [...new Set(out.filter((v) => v.length >= MIN_LENGTH))];
}

/** Remembers `value` as a secret for the rest of the process. */
export function registerSecretValue(value: string | undefined): void {
  const v = value?.trim();
  if (v !== undefined && v.length >= MIN_LENGTH) known.add(v);
}

/** The forms a secret can take in printed text: as is, JSON-escaped, URL-encoded. */
function forms(value: string): string[] {
  return [value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value)];
}

/** `text` with every known and `extra` secret value (in each form), bearer token and URL userinfo replaced by `[redacted]`. */
export function redactSecrets(text: string, extra: Iterable<string> = []): string {
  const values = [...known, ...[...extra].map((v) => v.trim()).filter((v) => v.length >= MIN_LENGTH)];
  const all = [...new Set(values.flatMap(forms))].sort((a, b) => b.length - a.length);
  let out = text;
  for (const v of all) out = out.split(v).join(REDACTED);
  return out
    .replace(/(\bBearer\s+)(?!\[redacted\])[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTED}`)
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)(?!\[redacted\]@)[^@/?#\s"]+@/gi, `$1${REDACTED}@`);
}

/** `value` with every string in it redacted (an outcome object before it is serialised). */
export function redactDeep<T>(value: T): T {
  if (typeof value === "string") return redactSecrets(value) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => redactDeep(v)) as T;
  if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)])) as T;
  return value;
}
