/**
 * App-verified sign-in (AUTH-REQ-012, AUTH-REQ-013; DEC-0935, DEC-0936): the input check of
 * `c.var.session.signIn`, the origin rule shared by `signIn`, `signOut`, `signInRoute()` and
 * `requireSameOrigin()`, and the per-request `no-store` mark that AUTH's current-user middleware
 * applies to the final response (also an error response). Workers-compatible.
 */
import type { Context } from "hono";
import { FrameworkError } from "../core/errors.js";

/** PAR-544: the longest user ID an app may hand to `signIn`, in characters. */
export const SIGN_IN_ID_MAX = 128;
/** PAR-545: the longest display name an app may hand to `signIn`, in UTF-16 code units. */
export const SIGN_IN_DISPLAY_NAME_MAX = 100;

/**
 * Letters, digits and `. _ : @ + -` only, starting with a letter or digit: no space, slash, percent,
 * quote, separator or control character, and never `.` or `..`.
 */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@+-]*$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const FIELDS = new Set(["id", "level", "displayName"]);

/** Methods that change state: the only ones `signIn` and `signOut` may run in, and the ones the origin rule covers. */
export const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** What `signIn` keeps: exactly these three fields. */
export interface CheckedSignIn {
  readonly id: string;
  readonly level: "user" | "admin";
  readonly displayName: string | null;
}

function refuse(message: string): never {
  throw new FrameworkError("CORE.MISCONFIGURED", `c.var.session.signIn: ${message}`);
}

/**
 * The app's `signIn` argument, checked: an object with `id` (1 to PAR-544 characters of
 * `A-Z a-z 0-9 . _ : @ + -`), `level` (`"user"` or `"admin"`) and an optional `displayName`
 * (`null`, or at most PAR-545 characters with no control character). Any other field, or a wrong
 * value, is `CORE.MISCONFIGURED`: a programming error in the app, never a sign-in failure to show.
 */
export function checkSignInUser(input: unknown): CheckedSignIn {
  if (typeof input !== "object" || input === null || Array.isArray(input)) refuse("the argument must be an object { id, level, displayName? }");
  // A plain object only (B-1): a field inherited from a prototype, or a `__proto__` set by merging
  // parsed JSON, must never reach the session. Only own data properties are read.
  const proto: unknown = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) refuse("the argument must be a plain object { id, level, displayName? }, not one with another prototype");
  const keys = Reflect.ownKeys(input);
  for (const key of keys) {
    if (typeof key !== "string" || !FIELDS.has(key)) refuse(`unknown field ${JSON.stringify(String(key))}; only id, level and displayName are allowed`);
  }
  const own = (name: string): unknown => {
    const descriptor = Object.getOwnPropertyDescriptor(input, name);
    if (descriptor === undefined) return undefined;
    if (!("value" in descriptor)) refuse(`${name} must be a plain value, not a getter`);
    return descriptor.value;
  };
  const id = own("id");
  const level = own("level");
  const displayName = own("displayName") ?? null;
  if (typeof id !== "string" || id.length === 0 || id.length > SIGN_IN_ID_MAX || !ID_PATTERN.test(id)) {
    refuse(`id must be 1 to ${SIGN_IN_ID_MAX} characters of letters, digits and . _ : @ + -, starting with a letter or digit (PAR-544)`);
  }
  if (level !== "user" && level !== "admin") refuse('level must be "user" or "admin"');
  if (displayName !== null && displayName !== undefined) {
    if (typeof displayName !== "string" || displayName.length > SIGN_IN_DISPLAY_NAME_MAX || CONTROL.test(displayName)) {
      refuse(`displayName must be null or text of at most ${SIGN_IN_DISPLAY_NAME_MAX} characters without control characters (PAR-545)`);
    }
  }
  // A fresh object holding only the validated fields.
  return { id, level, displayName: typeof displayName === "string" ? displayName : null };
}

/** True when the request's `Origin` header is exactly the deployment's public origin (never derived from the request). */
export function fromPublicOrigin(c: Context, publicOrigin: string): boolean {
  return c.req.header("origin") === new URL(publicOrigin).origin;
}

/** Responses that must not be stored: marked per request, applied by AUTH's current-user middleware to whatever response goes out. */
const NO_STORE = new WeakSet<Request>();

export function markNoStore(c: Context): void {
  NO_STORE.add(c.req.raw);
  c.header("Cache-Control", "no-store");
}

export function noStoreMarked(c: Context): boolean {
  return NO_STORE.has(c.req.raw);
}

/** The session cookie lines `signIn` and `signOut` set in this request, in order. */
const SESSION_LINES = new WeakMap<Request, string[]>();

/** Sets a session Set-Cookie line, and remembers it so the final response carries it even when the handler returned its own Response. */
export function setSessionLine(c: Context, line: string): void {
  c.header("Set-Cookie", line, { append: true });
  const lines = SESSION_LINES.get(c.req.raw) ?? [];
  lines.push(line);
  SESSION_LINES.set(c.req.raw, lines);
}

/** Appends to the final response the remembered session lines it lacks, keeping their order, so the last one wins. */
export function carrySessionLines(c: Context): void {
  const lines = SESSION_LINES.get(c.req.raw);
  if (lines === undefined) return;
  const present = c.res.headers.getSetCookie();
  if (lines.every((line) => present.includes(line))) return;
  for (const line of lines) c.res.headers.append("Set-Cookie", line);
}
