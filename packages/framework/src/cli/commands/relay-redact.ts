/**
 * Masking secrets in text `doctor` relays from the app's own check (CLI-REQ-009, CLI-REQ-004;
 * DEC-0964, DEC-0965, after WP-18's evaluations B-1, R-1, R-2). Masking is by value: the framework
 * cannot know every secret an app's script may print, but it masks every one it does know, in every
 * form a careless message prints it, and anything shaped like one:
 * - secret-named variables of the environment (`…TOKEN`, `…SECRET`, `…PASSWORD`, `…API_KEY`, …),
 *   whole;
 * - every URL-valued variable (any name, `DATABASE_URL` and proxies included): its userinfo, its
 *   password and each query value, raw and decoded; a secret-named one also whole;
 * - the `extra` values the caller knows (the Cloudflare settings from either source, every value in
 *   `.dev.vars`);
 * - each value also in its JSON-escaped, shell-escaped (`\$`, `\"`, `\\`, `` \` ``) and
 *   percent-encoded forms;
 * - the base64 of every known `user:password` pair (as HTTP Basic sends it);
 * - any `Basic` or `Bearer` credential and the userinfo of any URL anywhere in the text, known or not.
 * Only path-like variables (`…_FILE`, `…_PATH`, `…_DIR`, `…_HOME`) are skipped: their values say
 * where a secret is, not what it is. Values shorter than 8 characters are not replaced: they would
 * match ordinary words.
 *
 * Self-contained, with the same idea and names as WP-17's `cli/redact.ts` (PR #234,
 * `secretValuesOf`, `redactSecrets`); a later item merges the two into one module.
 */

export const REDACTED = "[redacted]";
const MIN_LENGTH = 8;
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_KEY|APIKEY|PRIVATE_KEY|ACCESS_KEY)/i;
const PATH_NAME = /(_FILE|_PATH|_DIR|_HOME)$/i;
const URL_VALUE = /^[a-z][a-z0-9+.-]*:\/\//i;

function decoded(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value;
  }
}

/** The credential parts of a URL: userinfo, password, each query and fragment value (raw and decoded). */
function urlParts(value: string): string[] {
  const out: string[] = [];
  const userinfo = /^[a-z][a-z0-9+.-]*:\/\/([^@/?#\s]*)@/i.exec(value)?.[1];
  if (userinfo !== undefined && userinfo !== "") {
    out.push(userinfo, decoded(userinfo));
    // The pair as an HTTP Basic credential sends it: base64 of `user:password`, raw and decoded.
    for (const pair of new Set([userinfo, decoded(userinfo)])) out.push(Buffer.from(pair).toString("base64"));
    if (userinfo.includes(":")) {
      const password = userinfo.slice(userinfo.indexOf(":") + 1);
      out.push(password, decoded(password));
    }
  }
  const at = value.search(/[?#]/);
  if (at >= 0) {
    for (const pair of value.slice(at + 1).split(/[&;#]/)) {
      const eq = pair.indexOf("=");
      const v = eq < 0 ? "" : pair.slice(eq + 1);
      if (v !== "") out.push(v, decoded(v));
    }
  }
  return out;
}

/** The secret values in `env`: secret-named variables whole, and the credential parts of every URL-valued one. */
export function secretValuesOf(env: Readonly<Record<string, string | undefined>>): string[] {
  const out: string[] = [];
  for (const [name, raw] of Object.entries(env)) {
    const value = raw?.trim();
    if (value === undefined || value === "" || PATH_NAME.test(name)) continue;
    if (SECRET_NAME.test(name)) out.push(value);
    if (URL_VALUE.test(value)) out.push(...urlParts(value));
  }
  return [...new Set(out.filter((v) => v.length >= MIN_LENGTH))];
}

/** The forms a value is printed in: as is, JSON-escaped, shell-escaped, percent-encoded. */
function formsOf(value: string): string[] {
  const json = JSON.stringify(value).slice(1, -1);
  return [
    value,
    json,
    value.replace(/([\\"$`])/g, "\\$1"),
    value.replace(/\$/g, "\\$"),
    encodeURIComponent(value),
    encodeURIComponent(value).replace(/%20/g, "+"),
    encodeURI(value),
  ];
}

/** `text` with every `values` entry (in each of its forms), bearer token and URL userinfo replaced by `[redacted]`. */
export function redactSecrets(text: string, values: Iterable<string>): string {
  // A multi-line value (a PEM key) is masked whole and line by line, so a partial print is caught too (DEC-0965).
  const base = [...new Set([...values].flatMap((v) => [v, ...v.split(/\r?\n/)]).map((v) => v.trim()).filter((v) => v.length >= MIN_LENGTH))];
  const all = [...new Set(base.flatMap(formsOf))].sort((a, b) => b.length - a.length);
  let out = text;
  for (const v of all) out = out.split(v).join(REDACTED);
  // Any Basic or Bearer credential is masked outright, whatever its length.
  return out.replace(/\b((?:Basic|Bearer)\s+)(?!\[redacted\])[A-Za-z0-9._~+/=-]+/gi, `$1${REDACTED}`).replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^@/?#\s]+@/gi, `$1${REDACTED}@`);
}
