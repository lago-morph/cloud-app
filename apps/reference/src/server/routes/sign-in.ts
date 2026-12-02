import { AppError, FrameworkError, jsonBody, requireAdmin, signInRoute, z, type LoggedInUser } from "@lago-morph/prototype-framework";
import type { Api, Env } from "../env";

/**
 * App-verified sign-in (AUTH-REQ-012, AUTH-REQ-013; ROUTES.md "App-verified sign-in"). The app
 * keeps its own accounts (a salted PBKDF2 hash per username, in KV), its own admin list and its own
 * lockout; the framework issues and keeps the session (`c.var.session`). Only a copy of the app
 * with `auth: "app"` can sign in: under the committed mode, `signIn` answers CORE.MISCONFIGURED.
 */

/** PBKDF2 iterations. Kept low so the compliance runs stay fast; a real app uses more (the skill says how many). */
const ITERATIONS = 10_000;
/** The app's own lockout: this many failed sign-ins in a row lock the account for LOCK_MS on the app's clock. */
export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000;

const username = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,31}$/);
const password = z.string().min(8).max(200);
const signUpBody = z.object({ username, password, displayName: z.string().min(1).max(100).optional() });
const signInBody = z.object({ username: z.string().max(64), password: z.string().max(200) });

/** What the app stores per account (in KV, as JSON). */
const accountRecord = z.object({ salt: z.string(), hash: z.string(), displayName: z.string().nullable() });
type Account = z.infer<typeof accountRecord>;

/** The app's lockout state per username (in KV, as JSON). */
const lockRecord = z.object({ failures: z.number(), until: z.number() });
type Lock = z.infer<typeof lockRecord>;

/** What the sign-in check reads of a request context. */
type C = { readonly var: Env["Variables"] };

function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  let text = "";
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hash(secret: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: ITERATIONS }, key, 256);
  return toBase64Url(bits);
}

/** Compares two strings in time independent of where they differ. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const accountKey = (name: string) => `ref-account:${name}`;
const lockKey = (name: string) => `ref-signin-lock:${name}`;
const adminKey = (name: string) => `ref-admin:${name}`;

/** A hash to compare against when the account does not exist, so an unknown name costs as much as a wrong password. */
const DUMMY: Account = { salt: "reference-dummy-salt", hash: "", displayName: null };

/**
 * Checks the credentials, applying the app's lockout, then signs in with the level from the app's
 * admin list. Throws AppError 401 for a wrong name or password (one message for both) and 429 while locked.
 */
async function verifyAndSignIn(c: C, name: string, secret: string): Promise<LoggedInUser> {
  const now = c.var.clock.now();
  const lockText = await c.var.kv.get(lockKey(name));
  const lock: Lock = lockText === null ? { failures: 0, until: 0 } : lockRecord.parse(JSON.parse(lockText));
  if (lock.until > now) throw new AppError(429, { message: "too many failed sign-ins; try again later" });
  const stored = await c.var.kv.get(accountKey(name));
  const account = stored === null ? DUMMY : accountRecord.parse(JSON.parse(stored));
  const computed = await hash(secret, account.salt);
  if (stored === null || !sameText(computed, account.hash)) {
    const failures = lock.failures + 1;
    const next: Lock = failures >= MAX_FAILURES ? { failures: 0, until: now + LOCK_MS } : { failures, until: 0 };
    await c.var.kv.put(lockKey(name), JSON.stringify(next));
    throw new AppError(401, { message: "wrong username or password" });
  }
  await c.var.kv.delete(lockKey(name));
  const isAdmin = (await c.var.kv.get(adminKey(name))) !== null;
  return c.var.session.signIn({ id: name, level: isAdmin ? "admin" : "user", displayName: account.displayName });
}

export function signInRoutes(api: Api): void {
  api.post("/ref/accounts", signInRoute(), jsonBody(signUpBody), async (c) => {
    const body = c.req.valid("json");
    if ((await c.var.kv.get(accountKey(body.username))) !== null) throw new FrameworkError("HTTP.CONFLICT", "that username is taken");
    const salt = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
    const account: Account = { salt, hash: await hash(body.password, salt), displayName: body.displayName ?? null };
    await c.var.kv.put(accountKey(body.username), JSON.stringify(account));
    return c.json({ username: body.username }, 201);
  });

  api.post("/ref/signin", signInRoute(), jsonBody(signInBody), async (c) => {
    const body = c.req.valid("json");
    return c.json({ user: await verifyAndSignIn(c, body.username, body.password) });
  });

  api.post("/ref/signout", signInRoute(), (c) => {
    c.var.session.signOut();
    return c.body(null, 204);
  });

  api.post("/ref/admins", requireAdmin(), jsonBody(z.object({ username })), async (c) => {
    await c.var.kv.put(adminKey(c.req.valid("json").username), "1");
    return c.body(null, 204);
  });
}

/** The sign-in page and its form post (outside `/api`, for the browser test of E2E-078). */
export function signInPages(app: Api): void {
  app.get("/signin", signInRoute(), (c) =>
    c.html(
      '<!doctype html><title>Sign in</title><form method="post" action="/signin">' +
        '<label>Username <input name="username" autocomplete="username"></label>' +
        '<label>Password <input name="password" type="password" autocomplete="current-password"></label>' +
        '<button type="submit">Sign in</button></form>',
    ),
  );

  app.post("/signin", signInRoute(), async (c) => {
    const form = await c.req.parseBody();
    const name = typeof form["username"] === "string" ? form["username"] : "";
    const secret = typeof form["password"] === "string" ? form["password"] : "";
    try {
      await verifyAndSignIn(c, name.slice(0, 64), secret.slice(0, 200));
    } catch (error) {
      if (error instanceof AppError) return c.html('<!doctype html><title>Sign in</title><p role="alert">Sign-in failed.</p>', error.status === 429 ? 429 : 401);
      throw error;
    }
    return c.redirect("/status", 303);
  });
}
