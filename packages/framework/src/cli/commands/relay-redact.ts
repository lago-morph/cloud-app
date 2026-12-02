/**
 * Masking secrets in text `doctor` relays from the app's own check (CLI-REQ-009, CLI-REQ-004;
 * DEC-0964, after WP-18's evaluation B-1). The framework cannot know every secret an app's script
 * may print, but it masks every one it does know, and anything shaped like one:
 * - the secret-named variables of the environment (`…TOKEN`, `…SECRET`, `…PASSWORD`, `…API_KEY`,
 *   …) and the userinfo of a proxy URL (raw and decoded);
 * - the `extra` values the caller knows (the Cloudflare settings from either source, every value
 *   in `.dev.vars`);
 * - bearer tokens and the userinfo of any URL (`scheme://user:password@`).
 * Values shorter than 8 characters are not replaced: they would match ordinary words.
 *
 * Same idea and names as WP-17's `cli/redact.ts` (PR #234, `secretValuesOf`, `redactSecrets`), so
 * whichever merges second can replace this module with that one.
 */

export const REDACTED = "[redacted]";
const MIN_LENGTH = 8;
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_KEY|PRIVATE_KEY|ACCESS_KEY)/i;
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
    if (SECRET_NAME.test(name) && !LOCATION_NAME.test(name)) out.push(value);
    if (PROXY_NAME.test(name)) {
      const userinfo = USERINFO.exec(value)?.[1];
      if (userinfo === undefined || userinfo === "") continue;
      const password = userinfo.includes(":") ? userinfo.slice(userinfo.indexOf(":") + 1) : userinfo;
      out.push(userinfo, decoded(userinfo), password, decoded(password));
    }
  }
  return [...new Set(out.filter((v) => v.length >= MIN_LENGTH))];
}

/** `text` with every `values` entry, bearer token and URL userinfo replaced by `[redacted]`. */
export function redactSecrets(text: string, values: Iterable<string>): string {
  const all = [...new Set([...values].map((v) => v.trim()).filter((v) => v.length >= MIN_LENGTH))].sort((a, b) => b.length - a.length);
  let out = text;
  for (const v of all) out = out.split(v).join(REDACTED);
  return out.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTED}`).replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^@/?#\s]+@/gi, `$1${REDACTED}@`);
}
