/**
 * What the demo `Recorder` (demo.ts) keeps when forwarding a request throws (root-cause record
 * ai/review/rc02-feedback/04-rc03/diagnoses/demo-ac-008-one-off.md, link 4), so that a failing
 * assertion on a status 0 says which hop broke and why.
 *
 * The text goes into assertion messages, which reach the public CI job log and the test's report.
 * A denylist of secret shapes could not be made safe (the ca-cvw.43 evaluation, B-1 to B-4:
 * Playwright's coloured call log lists every request and response header, cookies included), so
 * this keeps an allowlist only:
 * - the error's name and `code`;
 * - the first line of its message, without ANSI codes, with every URL reduced to its path, every
 *   query, fragment and userinfo removed, and the line cut before anything quoted, bracketed,
 *   `name=value`-like or credential-like;
 * - its stack frames, reduced to `file:line`;
 * - the name and `code` of each cause (up to 3 deep), never their messages.
 * Playwright's call log, header lines, cookies and bodies are never kept. The method and path of
 * the request come from the Recorder itself (`describeRecorded`).
 */

const MAX_LINE = 300;
const MAX_FRAMES = 10;
const MAX_CAUSE_DEPTH = 3;
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
/** The line is cut at the first of these: quoted or bracketed text, `name=value`, `;`-lists. */
const CUT_AT_CHAR = /["'`{}[\]=;<>]/;
/** …and at the first credential word, should one appear outside the above. */
const CUT_AT_WORD = /\b(?:set-cookie|cookie|authorization|proxy-authorization|bearer|basic|token|password|secret)\b/i;

function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

/** Removes any query or fragment from a path or path-like token. */
function withoutQuery(token: string): string {
  const end = token.search(/[?#]/);
  return end === -1 ? token : token.slice(0, end);
}

/** A whitespace-free token, with a URL (with or without a scheme) reduced to its path. */
function cleanToken(token: string): string {
  let t = token;
  const authority = t.indexOf("//");
  if (authority !== -1 && /^[a-z][a-z0-9+.-]*:$|^$/i.test(t.slice(0, authority).replace(/^\W+/, ""))) {
    const rest = t.slice(authority + 2);
    const slash = rest.indexOf("/");
    t = `${t.slice(0, authority).replace(/[a-z][a-z0-9+.-]*:$/i, "")}${slash === -1 ? "" : rest.slice(slash)}`;
  }
  t = withoutQuery(t);
  return t.includes("@") ? "<…>" : t;
}

/** The first line of `text`, kept only as far as it is safe to show. */
function safeFirstLine(text: string): string {
  const first = (stripAnsi(text).split(/\r?\n/)[0] ?? "").trim();
  let line = first
    .split(/(\s+)/)
    .map((part) => (/^\s+$/.test(part) ? part : cleanToken(part)))
    .join("");
  for (const pattern of [CUT_AT_CHAR, CUT_AT_WORD]) {
    const at = line.search(pattern);
    if (at !== -1) line = `${line.slice(0, at).trimEnd()} …`;
  }
  line = line.trim();
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}…` : line;
}

function safeName(error: Error): string {
  const name = stripAnsi(String(error.name)).replace(/[^\w.$-]/g, "");
  return name === "" ? "Error" : name;
}

function codeSuffix(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if ((typeof code !== "string" && typeof code !== "number") || !/^[\w.-]{1,40}$/.test(String(code))) return "";
  return ` (code ${String(code)})`;
}

/** A stack line reduced to `at file:line`, or undefined when it has no file location. */
function safeFrame(line: string): string | undefined {
  if (!/^\s+at\s/.test(line)) return undefined;
  const match = /([^\s()]+?):(\d+)(?::\d+)?\)?\s*$/.exec(stripAnsi(line));
  if (match === null) return undefined;
  let file = withoutQuery((match[1] ?? "").replace(/^file:\/\//, ""));
  if (file.includes("://") || file.includes("@")) return undefined;
  file = file.replace(/[^\w./\\:-]/g, "");
  return `    at ${file}:${match[2] ?? ""}`;
}

/** The allowlisted description of a thrown value (see the file comment). */
export function describeFetchError(error: unknown): string {
  if (!(error instanceof Error)) return safeFirstLine(String(error));
  const lines = [`${safeName(error)}: ${safeFirstLine(error.message)}${codeSuffix(error)}`];
  const frames = (error.stack ?? "").split("\n").map(safeFrame).filter((f): f is string => f !== undefined);
  lines.push(...frames.slice(0, MAX_FRAMES));
  let cause: unknown = error.cause;
  for (let depth = 0; cause !== undefined && cause !== null && depth < MAX_CAUSE_DEPTH; depth += 1) {
    lines.push(`cause: ${cause instanceof Error ? safeName(cause) : typeof cause}${codeSuffix(cause)}`);
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return lines.join("\n");
}

/** A recorded request as `METHOD /path STATUS`, the path without its query, plus the kept error. */
export function describeRecorded(r: { readonly method: string; readonly path: string; readonly status: number; readonly error?: string }): string {
  return `${r.method} ${withoutQuery(r.path)} ${String(r.status)}${r.error === undefined ? "" : ` (no response: ${r.error})`}`;
}
