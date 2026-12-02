# Example: app-verified sign-in (`auth: "app"`)

Every file below is copied unchanged from the framework's compliance reference app (`apps/reference`). The framework's CI type-checks and tests it (`npm run verify` runs its `verify`), so this code compiles and passes as shown. Do not copy code from any other app.

What it shows (see [current-user.md](../reference/current-user.md) "App-verified sign-in"):

- `auth-mode.ts`: the mode the app passes to `defineApp({ auth })`. The reference app's committed mode is `"cloudflare"`; its tests and the e2e runs use `"app"`. Your app writes `auth: "app"` in `defineApp` directly.
- `routes/sign-in.ts`: sign-up storing a salted PBKDF2 hash, sign-in with one answer for a wrong password and an unknown name, a lockout counted in SQL on `c.var.clock`, an admin column of the app's own, `c.var.session.signIn`/`signOut`, `signInRoute()` on every credential route, and a sign-in form page.
- `schema.ts`: the two sign-in tables at its end (`signinAccounts`, `signinAttempts`); the other tables belong to the reference app's own checks.
- `tests/sign-in.test.ts`: the tests, with `createTestApp` keeping the session the sign-in route sets, the lockout on `t.clock`, and `as()` for the first admin.

## `apps/reference/src/server/auth-mode.ts`

<!-- example-source: apps/reference/src/server/auth-mode.ts -->
```ts
import type { AuthMode } from "@lago-morph/prototype-framework";

/**
 * The reference app's sign-in mode (AUTH-REQ-011). The committed app signs in with Cloudflare (the
 * default). E2E-077 and E2E-078 run copies of the app with this file replaced by `"none"` or
 * `"app"` (ROUTES.md "App-verified sign-in"), so one app serves every mode.
 */
export const AUTH_MODE: AuthMode = "cloudflare";
```

## `apps/reference/src/server/routes/sign-in.ts`

<!-- example-source: apps/reference/src/server/routes/sign-in.ts -->
```ts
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
```

## `apps/reference/src/server/schema.ts`

<!-- example-source: apps/reference/src/server/schema.ts -->
```ts
import { boolean, defineTable, id, integer, number, ref, text, timestamp } from "@lago-morph/prototype-framework";

/** Case tables (C-T2's shared SQL case sets): every column type, nullable and defaulted columns, references, uniques. */
export const authors = defineTable("authors", {
  id: id(),
  name: text().unique(),
});

export const posts = defineTable(
  "posts",
  {
    id: id(),
    authorId: ref(() => authors.id),
    title: text(),
    body: text().nullable(),
    votes: integer().default(0),
    score: number().default(0),
    done: boolean().default(false),
    createdAt: timestamp(),
    rating: integer().nullable(),
    weight: number().nullable(),
    flag: boolean().nullable(),
    seenAt: timestamp().nullable(),
  },
  { indexes: [["authorId", "createdAt"]] },
);

export const tags = defineTable(
  "tags",
  {
    id: id(),
    postId: ref(() => posts.id),
    label: text(),
  },
  { uniques: [["postId", "label"]], indexes: [["label"]] },
);

/** One oversized row at a time, for the `SQL.RESULT_TOO_LARGE` error route. */
export const blobs = defineTable("blobs", {
  id: id(),
  body: text(),
});

/** App-verified sign-in (ROUTES.md "App-verified sign-in"): the app's own accounts and admin flag. */
export const signinAccounts = defineTable("signin_accounts", {
  id: id(),
  username: text().unique(),
  salt: text(),
  hash: text(),
  displayName: text().nullable(),
  admin: boolean().default(false),
});

/** The app's own lockout: failed sign-ins per name, known or not, and until when the name is locked (null: not locked). */
export const signinAttempts = defineTable("signin_attempts", {
  id: id(),
  username: text().unique(),
  failures: integer().default(0),
  lockedUntil: timestamp().nullable(),
});
```

## `apps/reference/tests/sign-in.test.ts`

<!-- example-source: apps/reference/tests/sign-in.test.ts -->
```ts
import { defineApp } from "@lago-morph/prototype-framework";
import { createTestApp, mockUsers, type TestApp } from "@lago-morph/prototype-framework/testing";
import { afterEach, describe, expect, it } from "vitest";
import app from "../src/app";
import { LOCK_MS, MAX_FAILURES } from "../src/server/routes/sign-in";
import { json, open, type ErrorBody } from "./support";

/** The reference app as E2E-078 runs it: the same routes with `auth: "app"`. */
const appVerified = defineApp({ ...app.definition, auth: "app" });

let opened: TestApp[] = [];
afterEach(async () => {
  await Promise.all(opened.map((t) => t.dispose()));
  opened = [];
});
async function openAppVerified(): Promise<TestApp> {
  const t = await createTestApp(appVerified);
  opened.push(t);
  return t;
}

async function me(t: TestApp): Promise<unknown> {
  const body: { user: unknown } = await (await t.request("/api/ref/me")).json();
  return body.user;
}

describe("app-verified sign-in routes (ROUTES.md, AUTH-REQ-012)", () => {
  it("sign up, sign in, see the user, sign out", async () => {
    const t = await openAppVerified();
    expect((await t.request("/api/ref/accounts", json("POST", { username: "ann", password: "password-1", displayName: "Ann" }))).status).toBe(201);
    expect((await t.request("/api/ref/accounts", json("POST", { username: "ann", password: "password-2" }))).status).toBe(409);
    const res = await t.request("/api/ref/signin", json("POST", { username: "ann", password: "password-1" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: { level: "user", id: "ann", displayName: "Ann" } });
    expect(await me(t)).toEqual({ level: "user", id: "ann", displayName: "Ann" });
    expect((await t.request("/api/ref/signout", { method: "POST" })).status).toBe(204);
    expect(await me(t)).toEqual({ level: "anonymous" });
  });

  it("an admin from the app's own list; a wrong password and an unknown name get the same 401", async () => {
    const t = await openAppVerified();
    await t.request("/api/ref/accounts", json("POST", { username: "boss", password: "password-1" }));
    expect((await t.as(mockUsers.admin()).request("/api/ref/admins", json("POST", { username: "boss" }))).status).toBe(204);
    expect((await t.as(mockUsers.user()).request("/api/ref/admins", json("POST", { username: "boss" }))).status).toBe(403);
    const wrong = await t.request("/api/ref/signin", json("POST", { username: "boss", password: "nope-nope" }));
    const unknown = await t.request("/api/ref/signin", json("POST", { username: "nobody", password: "nope-nope" }));
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    const wrongBody: { message: unknown } = await wrong.json();
    const unknownBody: { message: unknown } = await unknown.json();
    expect([wrongBody.message, unknownBody.message]).toEqual(["wrong username or password", "wrong username or password"]);
    const admin = await t.request("/api/ref/signin", json("POST", { username: "boss", password: "password-1" }));
    expect(await admin.json()).toEqual({ user: { level: "admin", id: "boss", displayName: null } });
  });

  it("the app's lockout: after MAX_FAILURES wrong passwords the right one gets 429 until LOCK_MS has passed on the app's clock", async () => {
    const t = await openAppVerified();
    await t.request("/api/ref/accounts", json("POST", { username: "ann", password: "password-1" }));
    for (let i = 0; i < MAX_FAILURES; i += 1) expect((await t.request("/api/ref/signin", json("POST", { username: "ann", password: "wrong-pass" }))).status).toBe(401);
    expect((await t.request("/api/ref/signin", json("POST", { username: "ann", password: "password-1" }))).status).toBe(429);
    t.clock.advance(LOCK_MS - 1000);
    expect((await t.request("/api/ref/signin", json("POST", { username: "ann", password: "password-1" }))).status).toBe(429);
    t.clock.advance(2000);
    expect((await t.request("/api/ref/signin", json("POST", { username: "ann", password: "password-1" }))).status).toBe(200);
  });

  it("the sign-in page and its form post", async () => {
    const t = await openAppVerified();
    await t.request("/api/ref/accounts", json("POST", { username: "ann", password: "password-1" }));
    const page = await t.request("/signin");
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("no-store");
    const form = (password: string): RequestInit => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ username: "ann", password }).toString() });
    const failed = await t.request("/signin", form("wrong-pass"));
    expect(failed.status).toBe(401);
    expect(failed.headers.get("cache-control")).toBe("no-store");
    const ok = await t.request("/signin", form("password-1"));
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe("/status");
    expect(await me(t)).toMatchObject({ level: "user", id: "ann" });
  });

  it("under the committed mode (cloudflare) signIn is CORE.MISCONFIGURED and sets no cookie", async () => {
    const t = await open();
    await t.request("/api/ref/accounts", json("POST", { username: "ann", password: "password-1" }));
    const res = await t.request("/api/ref/signin", json("POST", { username: "ann", password: "password-1" }));
    expect(res.status).toBe(500);
    const body: ErrorBody = await res.json();
    expect(body.error.code).toBe("CORE.MISCONFIGURED");
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});
```
