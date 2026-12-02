/**
 * What the demo `Recorder` (demo.ts) keeps when forwarding a request throws (root-cause record
 * ai/review/rc02-feedback/04-rc03/diagnoses/demo-ac-008-one-off.md, link 4), so that a failing
 * assertion on a status 0 says which hop broke and why: a reset, a timeout, a closed page.
 *
 * The text goes into assertion messages, which reach the public CI job log and the test's report.
 * Free text cannot be filtered safely (the ca-cvw.43 evaluation, B-1 to B-4, R-1 to R-3 and S-1
 * to S-3: Playwright's call log lists every header, cookies included, and a message can hold a
 * JWT, a cookie value, a PIN or an opaque path segment). So only closed allowlists are kept:
 * - the error's name, and its `code`, `errno` and `syscall` fields when they are known values
 *   (`CODES`, `SYSCALLS`, a negative errno);
 * - from the first line of its message only (cut at any line separator, control characters
 *   removed): words of the fixed vocabulary those errors use (`VOCABULARY`), known codes, known
 *   dotted names (`route.fetch`), durations (`30000ms`) and paths. Every other word becomes `…`;
 * - in a path (a URL is reduced to its path; query, fragment and userinfo are dropped), only
 *   route words, numbers of up to 4 digits and canonical UUIDs; any other segment becomes `…`.
 *   `describeRecorded` applies the same rule to the recorded path;
 * - a fixed category (`connection reset`, `timeout`, `connection refused`, `target closed`, …)
 *   chosen by known message patterns, written as the constant, never the matched text;
 * - stack frames whose location is a plain ASCII file path, as `file:line:col`;
 * - the name and known fields of each cause (up to 3 deep), never their messages.
 */

const MAX_FRAMES = 10;
const MAX_CAUSE_DEPTH = 3;
const MAX_WORDS = 30;
const ESCAPES = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-_]?/g;
const LINE_END = /[\r\n\u000b\u000c\u0085\u2028\u2029]/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** Network error codes of Node, undici and Chromium (Playwright's `net::` errors). */
const NET_ERRORS = [
  "ERR_CONNECTION_RESET", "ERR_CONNECTION_REFUSED", "ERR_CONNECTION_CLOSED", "ERR_CONNECTION_ABORTED", "ERR_CONNECTION_FAILED", "ERR_CONNECTION_TIMED_OUT",
  "ERR_TIMED_OUT", "ERR_EMPTY_RESPONSE", "ERR_FAILED", "ERR_ABORTED", "ERR_NAME_NOT_RESOLVED", "ERR_INTERNET_DISCONNECTED", "ERR_ADDRESS_UNREACHABLE",
  "ERR_NETWORK_CHANGED", "ERR_INCOMPLETE_CHUNKED_ENCODING", "ERR_CONTENT_LENGTH_MISMATCH", "ERR_SOCKET_NOT_CONNECTED", "ERR_PROXY_CONNECTION_FAILED",
  "ERR_HTTP2_PROTOCOL_ERROR", "ERR_INVALID_RESPONSE",
] as const;
const CODES = new Set<string>([
  "ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "ENETDOWN", "EADDRINUSE",
  "EADDRNOTAVAIL", "EPROTO", "ENOENT", "EACCES", "EMFILE", "ECANCELED",
  "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_ABORTED", "UND_ERR_CLOSED", "UND_ERR_DESTROYED",
  "UND_ERR_REQ_CONTENT_LENGTH_MISMATCH", "UND_ERR_RES_CONTENT_LENGTH_MISMATCH", "UND_ERR_INFO", "UND_ERR_RESPONSE_STATUS_CODE", "UND_ERR_NOT_SUPPORTED",
  "ERR_STREAM_PREMATURE_CLOSE", "ERR_SOCKET_CLOSED", "ERR_SOCKET_CONNECTION_TIMEOUT", "ERR_HTTP_HEADERS_SENT", "ERR_STREAM_DESTROYED", "ABORT_ERR",
  ...NET_ERRORS,
  ...NET_ERRORS.map((code) => `net::${code}`),
]);
const SYSCALLS = new Set(["connect", "read", "write", "writev", "getaddrinfo", "open", "close", "shutdown", "socket", "bind", "listen"]);
/** Dotted names Playwright and Node put at the start of their error messages. */
const DOTTED = new Set([
  "route.fetch", "route.fulfill", "route.abort", "route.continue", "route.fallback", "apiRequestContext.fetch", "apiRequestContext._wrapApiCall",
  "apiResponse.text", "apiResponse.body", "apiResponse.json", "response.text", "response.body", "page.route", "browserContext.route",
]);
/** The words of the network, timeout and closed-target errors of Node, undici and Playwright. */
const VOCABULARY = new Set([
  "socket", "hang", "up", "read", "write", "connect", "getaddrinfo", "timeout", "timed", "out", "exceeded", "waiting", "while", "after", "before", "for",
  "at", "on", "in", "to", "from", "of", "by", "with", "the", "a", "an", "is", "was", "has", "have", "been", "be", "not", "no", "or", "and", "other", "side",
  "target", "page", "context", "browser", "closed", "close", "crashed", "disconnected", "request", "response", "fetch", "failed", "failure", "error", "aborted",
  "abort", "reset", "refused", "connection", "network", "premature", "unexpected", "end", "ended", "terminated", "destroyed", "body", "headers", "stream",
  "pending", "cancelled", "canceled", "interrupted", "lost", "operation", "this", "already", "handled", "route", "server", "client", "hung",
  "get", "post", "put", "patch", "delete", "head", "options",
]);
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

const DURATION = /^\d{1,6}ms$/;
const SEGMENT = /^(?:[a-z][a-z-]{0,19}|[A-Z][a-z-]{0,19}|[A-Za-z]|\d{1,4}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const PATH_CHARS = /^\/?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._@+-]+)*$/;

/** Fixed categories, by known message patterns. Only the constant is written. */
const CATEGORIES: readonly (readonly [RegExp, string])[] = [
  [/ECONNRESET|socket hang up|connection reset|ERR_CONNECTION_RESET|UND_ERR_SOCKET/i, "connection reset"],
  [/ECONNREFUSED|connection refused|ERR_CONNECTION_REFUSED/i, "connection refused"],
  [/ECONNABORTED|\baborted\b|ERR_ABORTED|UND_ERR_ABORTED/i, "aborted"],
  [/ETIMEDOUT|timeout|timed out|TIMED_OUT/i, "timeout"],
  [/(?:target|page|context|browser)(?: page, context or browser)?(?: has been)? closed/i, "target closed"],
  [/EPIPE|broken pipe/i, "broken pipe"],
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo|ERR_NAME_NOT_RESOLVED/i, "name resolution failed"],
  [/net::ERR_/, "browser network error"],
];

function firstLine(text: string): string {
  const withoutEscapes = text.replace(ESCAPES, "");
  return (withoutEscapes.split(LINE_END)[0] ?? "").replace(CONTROL, " ");
}

/** A path with every segment that is not a route word, a short number or a UUID replaced by `…`. */
function safeSegments(path: string): string {
  const end = path.search(/[?#]/);
  return (end === -1 ? path : path.slice(0, end))
    .split("/")
    .map((segment, i) => (i === 0 || segment === "" || SEGMENT.test(segment) ? segment : "…"))
    .join("/");
}

/** A URL or path reduced to its safe path; undefined if `token` is not a path. */
function safePath(token: string): string | undefined {
  let t = token;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(t);
  if (scheme !== null || t.startsWith("//")) {
    const rest = t.slice(scheme === null ? 2 : scheme[0].length);
    const slash = rest.indexOf("/");
    if (slash === -1) return undefined;
    t = rest.slice(slash);
  }
  return t.startsWith("/") ? safeSegments(t) : undefined;
}

function safeWord(token: string): string {
  const affix = /^(\(?)(.*?)([),.:;]*)$/.exec(token);
  const [, open = "", core = "", close = ""] = affix ?? [];
  if (/[^\x21-\x7e]/.test(core)) return "…";
  const path = safePath(core);
  if (path !== undefined) return `${open}${path}${close}`;
  const known = (/^[A-Za-z]{1,20}$/.test(core) && VOCABULARY.has(core.toLowerCase())) || CODES.has(core) || DOTTED.has(core) || DURATION.test(core);
  if (known || (core === "" && (open !== "" || close !== ""))) return `${open}${core}${close}`;
  return "…";
}

/** The first message line, keeping only allowlisted words (see the file comment). */
function safeLine(text: string): string {
  const words = firstLine(text).split(" ").filter((w) => w !== "").slice(0, MAX_WORDS).map(safeWord);
  return words.filter((w, i) => !(w === "…" && words[i - 1] === "…")).join(" ");
}

function safeName(error: Error): string {
  const name = String(error.name);
  return /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(name) ? name : "Error";
}

/** `code`, `errno` and `syscall`, only when each is a known value. */
function fields(error: unknown): string {
  const e = (error ?? {}) as { code?: unknown; errno?: unknown; syscall?: unknown };
  const kept: string[] = [];
  if (typeof e.code === "string" && CODES.has(e.code)) kept.push(`code ${e.code}`);
  if (typeof e.errno === "number" && Number.isInteger(e.errno) && e.errno < 0 && e.errno > -10_000) kept.push(`errno ${String(e.errno)}`);
  if (typeof e.syscall === "string" && SYSCALLS.has(e.syscall)) kept.push(`syscall ${e.syscall}`);
  return kept.length === 0 ? "" : ` (${kept.join(", ")})`;
}

/** A stack line reduced to `at file:line:col`, or undefined unless its location is a plain file path. */
function safeFrame(line: string): string | undefined {
  if (!/^\s+at\s/.test(line) || /\beval\b/.test(line)) return undefined;
  const match = /(?:\(|\sat\s)([^\s()]+?):(\d{1,7})(?::(\d{1,7}))?\)?\s*$/.exec(line);
  if (match === null) return undefined;
  const raw = match[1] ?? "";
  const file = raw.startsWith("file://") ? raw.slice("file://".length) : raw;
  if (/^[a-z][a-z0-9+.-]*:/i.test(file) || !PATH_CHARS.test(file)) return undefined;
  return `    at ${file}:${match[2] ?? ""}${match[3] === undefined ? "" : `:${match[3]}`}`;
}

function category(error: unknown): string | undefined {
  const texts: string[] = [];
  let e: unknown = error;
  for (let depth = 0; e !== undefined && e !== null && depth <= MAX_CAUSE_DEPTH; depth += 1) {
    texts.push(e instanceof Error ? `${e.message} ${String((e as { code?: unknown }).code ?? "")}` : String(e));
    e = e instanceof Error ? e.cause : undefined;
  }
  const all = texts.join("\n");
  const net = /net::(ERR_[A-Z0-9_]{2,40})/.exec(all);
  if (net !== null && CODES.has(net[1] ?? "")) return `net::${net[1] ?? ""}`;
  return CATEGORIES.find(([pattern]) => pattern.test(all))?.[1];
}

/** The allowlisted description of a thrown value (see the file comment). */
export function describeFetchError(error: unknown): string {
  if (!(error instanceof Error)) return safeLine(String(error));
  const kind = category(error);
  const lines = [`${safeName(error)}: ${safeLine(error.message)}${fields(error)}`];
  const frames = (error.stack ?? "").split("\n").map(safeFrame).filter((f): f is string => f !== undefined);
  lines.push(...frames.slice(0, MAX_FRAMES));
  let cause: unknown = error.cause;
  for (let depth = 0; cause !== undefined && cause !== null && depth < MAX_CAUSE_DEPTH; depth += 1) {
    lines.push(`cause: ${cause instanceof Error ? safeName(cause) : typeof cause}${fields(cause)}`);
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  if (kind !== undefined) lines.push(`category: ${kind}`);
  return lines.join("\n");
}

/** A recorded request as `METHOD /path STATUS` (safe path segments only), plus the kept error. */
export function describeRecorded(r: { readonly method: string; readonly path: string; readonly status: number; readonly error?: string }): string {
  const method = METHODS.has(r.method) ? r.method : "…";
  return `${method} ${safeSegments(r.path)} ${String(r.status)}${r.error === undefined ? "" : ` (no response: ${r.error})`}`;
}
