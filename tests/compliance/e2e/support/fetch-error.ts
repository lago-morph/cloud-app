/**
 * What the demo `Recorder` (demo.ts) keeps when forwarding a request throws (root-cause record
 * ai/review/rc02-feedback/04-rc03/diagnoses/demo-ac-008-one-off.md, link 4), so that a failing
 * assertion on a status 0 says which hop broke and why: a reset, a timeout, a closed page.
 *
 * The text goes into assertion messages, which reach the public CI job log and the test's report.
 * Free text cannot be filtered safely (the ca-cvw.43 evaluation, B-1 to B-4 and R-1 to R-3:
 * Playwright's call log lists every header, cookies included, and a message line can hold a JWT,
 * a bare cookie value or look-alike characters). So nothing is kept unless it matches a strict
 * shape:
 * - the error's name, and its `code`, `errno` and `syscall` fields (`[A-Z0-9_]`, a short word or
 *   a number);
 * - from the first line of its message only (cut at any line separator, control characters
 *   removed): words that are short plain ASCII words, known error codes (`ECONNRESET`,
 *   `ERR_…`, `net::ERR_…`), small numbers (`30000ms`), dotted identifiers (`route.fetch`), and
 *   paths whose segments are plain words, numbers or UUIDs (a URL is reduced to its path, and its
 *   query, fragment and userinfo are dropped). Every other word becomes `…`;
 * - a fixed category (`connection reset`, `timeout`, `target closed`, …) chosen by known message
 *   patterns, written as the constant, never the matched text (except a `net::ERR_…` code);
 * - stack frames whose location is a plain ASCII file path, as `file:line:col`;
 * - the name and fields of each cause (up to 3 deep), never their messages.
 * The method and path of the request come from the Recorder itself (`describeRecorded`).
 */

const MAX_FRAMES = 10;
const MAX_CAUSE_DEPTH = 3;
const MAX_WORDS = 30;
const ESCAPES = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-_]?/g;
const LINE_END = /[\r\n\u000b\u000c\u0085\u2028\u2029]/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** Known errno codes kept as words of a message (an all-caps word is otherwise dropped). */
const ERRNO = new Set(["ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "ENETDOWN", "EADDRINUSE", "EPROTO", "ENOENT", "EACCES", "EMFILE"]);

const WORD = /^(?:[a-z]{1,14}|[A-Z][a-z]{1,14}|[A-Z]{1,6})$/;
const CODE = /^(?:net::)?ERR_[A-Z_]{2,40}$/;
const NUMBER = /^\d{1,6}(?:ms|s)?$/;
const IDENTIFIER = /^_?[A-Za-z]{1,24}\._?[A-Za-z]{1,24}$/;
const SEGMENT = /^(?:[A-Za-z]{1,30}(?:[-_][A-Za-z]{1,30}){0,4}|\d{1,12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const PATH_CHARS = /^\/?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._@+-]+)*$/;

/** Fixed categories, by known message patterns. Only the constant is written. */
const CATEGORIES: readonly (readonly [RegExp, string])[] = [
  [/ECONNRESET|socket hang up|connection reset/i, "connection reset"],
  [/ECONNREFUSED|connection refused/i, "connection refused"],
  [/ECONNABORTED|\baborted\b/i, "aborted"],
  [/ETIMEDOUT|timeout|timed out/i, "timeout"],
  [/(?:target|page|context|browser)(?: page, context or browser)?(?: has been)? closed/i, "target closed"],
  [/EPIPE|broken pipe/i, "broken pipe"],
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo/i, "name resolution failed"],
];

function firstLine(text: string): string {
  const withoutEscapes = text.replace(ESCAPES, "");
  return (withoutEscapes.split(LINE_END)[0] ?? "").replace(CONTROL, " ");
}

/** A URL or path reduced to its path, each segment kept only if plain; undefined if not a path. */
function safePath(token: string): string | undefined {
  let t = token;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(t);
  if (scheme !== null || t.startsWith("//")) {
    const rest = t.slice(scheme === null ? 2 : scheme[0].length);
    const slash = rest.indexOf("/");
    if (slash === -1) return undefined;
    t = rest.slice(slash);
  }
  if (!t.startsWith("/")) return undefined;
  const end = t.search(/[?#]/);
  if (end !== -1) t = t.slice(0, end);
  return t
    .split("/")
    .map((segment, i) => (i === 0 || segment === "" || SEGMENT.test(segment) ? segment : "…"))
    .join("/");
}

function safeWord(token: string): string {
  const affix = /^(\(?)(.*?)([),.:;]*)$/.exec(token);
  const [, open = "", core = "", close = ""] = affix ?? [];
  if (/[^\x21-\x7e]/.test(core)) return "…";
  const path = safePath(core);
  if (path !== undefined) return `${open}${path}${close}`;
  if (WORD.test(core) || ERRNO.has(core) || CODE.test(core) || NUMBER.test(core) || IDENTIFIER.test(core) || (core === "" && (open !== "" || close !== ""))) return `${open}${core}${close}`;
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

/** `code`, `errno` and `syscall`, when each has a strict shape. */
function fields(error: unknown): string {
  const e = (error ?? {}) as { code?: unknown; errno?: unknown; syscall?: unknown };
  const kept: string[] = [];
  const field = (label: string, value: unknown): void => {
    if (typeof value === "number" && Number.isInteger(value) && Math.abs(value) < 100_000) kept.push(`${label} ${String(value)}`);
    else if (typeof value === "string" && (/^[A-Z0-9_]{1,40}$/.test(value) || /^[A-Za-z]{1,12}$/.test(value))) kept.push(`${label} ${value}`);
  };
  field("code", e.code);
  field("errno", e.errno);
  field("syscall", e.syscall);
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
  const net = /net::(ERR_[A-Z_]{2,40})\b/.exec(all);
  if (net !== null) return `net::${net[1] ?? ""}`;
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

/** A recorded request as `METHOD /path STATUS`, the path without its query, plus the kept error. */
export function describeRecorded(r: { readonly method: string; readonly path: string; readonly status: number; readonly error?: string }): string {
  const end = r.path.search(/[?#]/);
  return `${r.method} ${end === -1 ? r.path : r.path.slice(0, end)} ${String(r.status)}${r.error === undefined ? "" : ` (no response: ${r.error})`}`;
}
