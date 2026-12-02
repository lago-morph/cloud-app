/**
 * What the demo `Recorder` (demo.ts) keeps when forwarding a request throws (root-cause record
 * ai/review/rc02-feedback/04-rc03/diagnoses/demo-ac-008-one-off.md, link 4): the error's name,
 * message, cause and stack, so that a failing assertion on a status 0 says which hop broke and why.
 *
 * The text goes into assertion messages, which reach the public CI job log and the test's report.
 * It therefore keeps no query string, origin, cookie, token or request body (the ca-cvw.41
 * evaluation, B-1): a URL is reduced to its path, any `?query` is dropped, and the values of
 * credential-bearing header lines and request-data lines in Playwright's call log are redacted.
 */

const MAX_LENGTH = 4000;
const MAX_CAUSE_DEPTH = 3;
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>()]+/gi;
const QUERY_PATTERN = /\?[^\s"'<>()]*/g;
const SENSITIVE_LINE = /^(\s*(?:-\s*)*)(cookie|set-cookie|authorization|proxy-authorization|[\w-]*(?:token|secret|key|session|password)[\w-]*|post data|request body|body)\s*:.*$/gim;
const BEARER = /\b(Bearer|Basic)\s+\S+/gi;

/** Removes origins, query strings and credential or body values from `text`. */
function redact(text: string): string {
  return text
    .replace(URL_PATTERN, (url) => {
      try {
        return new URL(url).pathname;
      } catch {
        return "<url>";
      }
    })
    .replace(QUERY_PATTERN, "")
    .replace(SENSITIVE_LINE, "$1$2: <redacted>")
    .replace(BEARER, "$1 <redacted>");
}

function describe(error: unknown, depth: number): string {
  if (!(error instanceof Error)) return String(error);
  const code = (error as { code?: unknown }).code;
  const lines = [`${error.name}: ${error.message}${typeof code === "string" || typeof code === "number" ? ` (code ${String(code)})` : ""}`];
  const frames = (error.stack ?? "").split("\n").filter((line) => /^\s+at\s/.test(line));
  if (frames.length > 0) lines.push(...frames);
  if (error.cause !== undefined && depth < MAX_CAUSE_DEPTH) lines.push(`cause: ${describe(error.cause, depth + 1)}`);
  return lines.join("\n");
}

/** The name, message (with its `code`), stack frames and causes of `error`, without secrets. */
export function describeFetchError(error: unknown): string {
  const text = redact(describe(error, 0));
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}…` : text;
}

/** A recorded request as `METHOD /path STATUS`, the path without its query, plus the kept error. */
export function describeRecorded(r: { readonly method: string; readonly path: string; readonly status: number; readonly error?: string }): string {
  const path = r.path.replace(QUERY_PATTERN, "");
  return `${r.method} ${path} ${String(r.status)}${r.error === undefined ? "" : ` (no response: ${r.error})`}`;
}
