/**
 * No secret on either stream (CLI-REQ-004; DEC-0957, after WP-17's evaluation B-2 and B-3).
 *
 * The framework never prints a secret it holds on purpose, but text it passes on can carry one: a
 * tool's output (SST quoting the token it was given), an error naming a proxy URL with a password.
 * Before the CLI prints anything, `redactSecrets` replaces
 * - every value registered with `registerSecretValue` (the process's secret-named variables and
 *   proxy passwords, read at start-up; a generated secret; a value `secrets set` read), and the
 *   `extra` values a caller knows (SST's own environment);
 * - bearer tokens (`Bearer <token>`) and URL userinfo (`scheme://user:password@`).
 * Values shorter than 8 characters are not replaced: they would match ordinary words.
 */

export const REDACTED = "[redacted]";
const MIN_LENGTH = 8;
const known = new Set<string>();

/** Variable names whose values are secrets. */
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_KEY|PRIVATE_KEY|ACCESS_KEY)/i;
/** Names that say where a secret is (a file, a folder, a URL), not the secret itself: their values are printed on purpose. */
const LOCATION_NAME = /(_FILE|_PATH|_DIR|_URL|_HOME)$/i;
const PROXY_NAME = /^(HTTPS?_PROXY|ALL_PROXY)$/i;
const USERINFO = /^[a-z][a-z0-9+.-]*:\/\/([^@/?#\s]*)@/i;

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The secret values in `env`: secret-named variables, and the userinfo of a proxy URL (raw and decoded). */
export function secretValuesOf(env: Readonly<Record<string, string | undefined>>): string[] {
  const out: string[] = [];
  for (const [name, raw] of Object.entries(env)) {
    const value = raw?.trim();
    if (value === undefined || value === "") continue;
    if (SECRET_NAME.test(name) && !LOCATION_NAME.test(name) && value.length >= MIN_LENGTH) out.push(value);
    if (PROXY_NAME.test(name)) {
      const userinfo = USERINFO.exec(value)?.[1];
      if (userinfo === undefined || userinfo === "") continue;
      const password = userinfo.includes(":") ? userinfo.slice(userinfo.indexOf(":") + 1) : userinfo;
      for (const v of [userinfo, decoded(userinfo), password, decoded(password)]) if (v.length >= MIN_LENGTH) out.push(v);
    }
  }
  return [...new Set(out)];
}

/** Remembers `value` as a secret for the rest of the process. */
export function registerSecretValue(value: string | undefined): void {
  const v = value?.trim();
  if (v !== undefined && v.length >= MIN_LENGTH) known.add(v);
}

/** `text` with every known and `extra` secret value, bearer token and URL userinfo replaced by `[redacted]`. */
export function redactSecrets(text: string, extra: Iterable<string> = []): string {
  const values = [...new Set([...known, ...[...extra].map((v) => v.trim()).filter((v) => v.length >= MIN_LENGTH)])].sort((a, b) => b.length - a.length);
  let out = text;
  for (const v of values) out = out.split(v).join(REDACTED);
  return out
    .replace(/(\bBearer\s+)(?!\[redacted\])[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTED}`)
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)(?!\[redacted\]@)[^@/?#\s]+@/gi, `$1${REDACTED}@`);
}
