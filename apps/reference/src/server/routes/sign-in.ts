import { AppError, eq, FrameworkError, jsonBody, newId, requireAdmin, signInRoute, z, type LoggedInUser } from "@lago-morph/prototype-framework";
import type { Api, Env } from "../env";
import { signinAccounts, signinAttempts } from "../schema";

/**
 * App-verified sign-in (AUTH-REQ-012, AUTH-REQ-013; ROUTES.md "App-verified sign-in"). The app
 * keeps its own accounts (a salted PBKDF2 hash per username), its own admin list (a column) and its
 * own lockout, all in SQL; the framework issues and keeps the session (`c.var.session`). Only a copy
 * of the app with `auth: "app"` can sign in: under the committed mode, `signIn` answers CORE.MISCONFIGURED.
 */

/**
 * PBKDF2-SHA256 iterations: 100,000, the most the Workers runtime accepts. OWASP's current guidance
 * for PBKDF2-HMAC-SHA256 is 600,000, which Workers refuses; do not go lower than this.
 */
const ITERATIONS = 100_000;
/**
 * The app's own lockout: this many failed sign-ins in a row lock the name for LOCK_MS on the app's
 * clock. Kept in SQL, not KV: KV is eventually consistent, so parallel guesses could pass the limit.
 * Keyed by name only, anyone who knows a name can lock its owner out for LOCK_MS; an app that must
 * prevent that keys the counter by client address and name, or grows the delay instead of locking.
 */
export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000;

const username = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,31}$/);
const password = z.string().min(8).max(200);
const signUpBody = z.object({ username, password, displayName: z.string().min(1).max(100).optional() });
const signInBody = z.object({ username: z.string().max(64), password: z.string().max(200) });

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

/** A salt and hash to compare against when the account does not exist, so an unknown name costs as much as a wrong password. */
const DUMMY = { salt: "reference-dummy-salt", hash: "", displayName: null, admin: false };

/** Records one more failure for `name` (known or not); the limit locks it for LOCK_MS. */
async function recordFailure(c: C, name: string, now: number): Promise<void> {
  const [row] = await c.var.sql.select().from(signinAttempts).where(eq(signinAttempts.username, name));
  const failures = (row?.failures ?? 0) + 1;
  const next = failures >= MAX_FAILURES ? { failures: 0, lockedUntil: now + LOCK_MS } : { failures, lockedUntil: null };
  if (row === undefined) await c.var.sql.insert(signinAttempts).values({ id: newId(), username: name, ...next });
  else await c.var.sql.update(signinAttempts).set(next).where(eq(signinAttempts.id, row.id));
}

/**
 * Checks the credentials, applying the app's lockout, then signs in with the level from the app's
 * admin column. Throws AppError 401 for a wrong name or password (one message for both) and 429 while locked.
 */
async function verifyAndSignIn(c: C, name: string, secret: string): Promise<LoggedInUser> {
  const now = c.var.clock.now();
  const [attempts] = await c.var.sql.select().from(signinAttempts).where(eq(signinAttempts.username, name));
  if (attempts !== undefined && attempts.lockedUntil !== null && attempts.lockedUntil > now) throw new AppError(429, { message: "too many failed sign-ins; try again later" });
  const [stored] = await c.var.sql.select().from(signinAccounts).where(eq(signinAccounts.username, name));
  const account = stored ?? DUMMY;
  const computed = await hash(secret, account.salt);
  if (stored === undefined || !sameText(computed, account.hash)) {
    await recordFailure(c, name, now);
    throw new AppError(401, { message: "wrong username or password" });
  }
  if (attempts !== undefined) await c.var.sql.delete(signinAttempts).where(eq(signinAttempts.id, attempts.id));
  return c.var.session.signIn({ id: name, level: account.admin ? "admin" : "user", displayName: account.displayName });
}

export function signInRoutes(api: Api): void {
  api.post("/ref/accounts", signInRoute(), jsonBody(signUpBody), async (c) => {
    const body = c.req.valid("json");
    const taken = await c.var.sql.select().from(signinAccounts).where(eq(signinAccounts.username, body.username));
    if (taken.length > 0) throw new FrameworkError("HTTP.CONFLICT", "that username is taken");
    const salt = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
    await c.var.sql.insert(signinAccounts).values({ id: newId(), username: body.username, salt, hash: await hash(body.password, salt), displayName: body.displayName ?? null, admin: false });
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
    await c.var.sql.update(signinAccounts).set({ admin: true }).where(eq(signinAccounts.username, c.req.valid("json").username));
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
