/**
 * No secret on either stream (CLI-REQ-004, CLI-REQ-011; DEC-0974, DEC-0964, DEC-0965, DEC-0976).
 *
 * The one redaction module of the CLI: every command's output (the dispatch), the `--json` object,
 * SST's quoted lines, `doctor`'s relay of the app's own check and `stop`'s warning all mask with it.
 * It is the union of what WP-17's `redact.ts`, WP-18's `relay-redact.ts` and stop's ad-hoc masking
 * (ca-cvw.45) each masked (DEC-0976).
 *
 * The framework never prints a secret it holds on purpose, but text it passes on can carry one: a
 * tool's output (SST quoting the token it was given), an error naming a URL with a password, an
 * app's check printing its configuration. Before the CLI prints anything, `redactSecrets` replaces
 * - every value registered with `registerSecretValue` (the process's secrets, read at start-up by
 *   `secretValuesOf`; a generated secret; a value `secrets set` read), and the `extra` values a
 *   caller knows (SST's own environment, `doctor`'s Cloudflare settings and `.dev.vars`, `stop`'s
 *   environment);
 * - each of those whole and, for a multi-line one (a PEM key), line by line, in every form a careless
 *   message prints it: as is, JSON-escaped, shell-escaped, percent-encoded (also with `+` for a
 *   space, and with `encodeURI`);
 * - any `Basic` or `Bearer` credential and the userinfo of any URL (`scheme://user:password@`),
 *   known or not.
 * Values shorter than 8 characters are not replaced: they would match ordinary words.
 */

export const REDACTED = "[redacted]";
const MIN_LENGTH = 8;
const known = new Set<string>();

/** Variable names whose values are secrets (WP-17's and WP-18's names, and stop's `KEY` and `AUTH`). */
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|KEY|AUTH)/i;
/** Names that say where a secret is (a file or folder path), not the secret itself: setup prints them on purpose. */
const PATH_NAME = /(_FILE|_PATH|_DIR|_HOME)$/i;
/** A value that is a URL. */
const URL_VALUE = /^[a-z][a-z0-9+.-]*:\/\//i;
/** Query parameters whose values are credentials, in a value that is not a URL. */
const SECRET_QUERY = /(token|secret|password|passwd|pass|pwd|key|sig|signature|auth|credential|code)/i;

/** `value` percent-decoded, once as is and once with `+` as a space (a form's encoding); itself if it is not valid. */
function decodings(value: string): string[] {
  const out = [value];
  for (const v of [value, value.replace(/\+/g, " ")]) {
    try {
      out.push(decodeURIComponent(v));
    } catch {
      // Not percent-encoded: the value as is.
    }
  }
  return [...new Set(out)];
}

/** A value's credential parts: a URL's userinfo, password and its Basic form; query and fragment values (each raw and decoded). */
function urlSecrets(value: string): string[] {
  const out: string[] = [];
  const isUrl = URL_VALUE.test(value);
  const userinfo = /^[a-z][a-z0-9+.-]*:\/\/([^@/?#\s]*)@/i.exec(value)?.[1];
  if (userinfo !== undefined && userinfo !== "") {
    const password = userinfo.includes(":") ? userinfo.slice(userinfo.indexOf(":") + 1) : userinfo;
    // The pair as HTTP Basic sends it (a proxy's `Proxy-Authorization`): base64 of `user:password`, raw and decoded.
    const basic = decodings(userinfo).map((u) => Buffer.from(u).toString("base64"));
    out.push(userinfo, password, ...basic);
  }
  const at = value.search(/[?#]/);
  if (at >= 0) {
    const rest = value.slice(at + 1);
    // Split at `&`, `;` and `#` (WP-18), and also at `&` only, up to `#` (WP-17), so a value holding `;` is masked whole too (B-1).
    const pairs = [...rest.split(/[&;#]/), ...(rest.split("#")[0] ?? "").split("&")];
    for (const pair of pairs) {
      const eq = pair.indexOf("=");
      if (eq < 0) continue;
      // A URL's every query and fragment value; elsewhere only a secret-looking parameter's.
      if (!isUrl && !decodings(pair.slice(0, eq)).some((n) => SECRET_QUERY.test(n))) continue;
      // The value whole, and up to the first white space (where a URL printed in a sentence ends).
      const v = pair.slice(eq + 1);
      out.push(v, v.split(/\s/)[0] ?? v);
    }
  }
  return out.flatMap(decodings);
}

/**
 * The secret values in `env`: the whole value of a secret-named variable (not a path-named one),
 * and, in every variable, a URL's userinfo, password and query and fragment values, and a
 * secret-looking query value.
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

/**
 * A value and, for a multi-line one (a PEM key), each of its lines of 8 or more characters, so a
 * secret printed with other line endings or one line at a time is still masked.
 */
function parts(value: string): string[] {
  const v = value.trim();
  if (v.length < MIN_LENGTH) return [];
  const lines = /[\r\n]/.test(v) ? v.split(/\r?\n|\r/).map((l) => l.trim()).filter((l) => l.length >= MIN_LENGTH) : [];
  return [v, ...lines];
}

/** Remembers `value` (and each line of a multi-line one) as a secret for the rest of the process. */
export function registerSecretValue(value: string | undefined): void {
  for (const p of parts(value ?? "")) known.add(p);
}

/** The forms a value is printed in: as is, JSON-escaped, shell-escaped, percent-encoded. */
function forms(value: string): string[] {
  return [
    value,
    JSON.stringify(value).slice(1, -1),
    value.replace(/([\\"$`])/g, "\\$1"),
    value.replace(/\$/g, "\\$"),
    encodeURIComponent(value),
    encodeURIComponent(value).replace(/%20/g, "+"),
    encodeURI(value),
  ];
}

/** `text` with every known and `extra` secret value (in each form), Basic or Bearer credential and URL userinfo replaced by `[redacted]`. */
export function redactSecrets(text: string, extra: Iterable<string> = []): string {
  const values = [...known, ...[...extra].flatMap(parts)];
  const all = [...new Set(values.flatMap(forms))].sort((a, b) => b.length - a.length);
  let out = text;
  for (const v of all) out = out.split(v).join(REDACTED);
  return out
    // Any Basic or Bearer credential, known or not, whatever its length.
    .replace(/(\b(?:Bearer|Basic)\s+)(?!\[redacted\])[A-Za-z0-9._~+/=-]+/gi, `$1${REDACTED}`)
    // Any URL's userinfo; never across a quote, so a JSON object holding a URL and an e-mail address stays valid.
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)(?!\[redacted\]@)[^@/?#\s"]+@/gi, `$1${REDACTED}@`);
}

/** `value` with every string in it redacted (an outcome object before it is serialised). */
export function redactDeep<T>(value: T): T {
  if (typeof value === "string") return redactSecrets(value) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => redactDeep(v)) as T;
  if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)])) as T;
  return value;
}
