/**
 * Sign-in modes (AUTH-REQ-011), app-verified sign-in (AUTH-REQ-012) and the sign-in protections
 * on the public origin (AUTH-REQ-013), in-process on the real local dependencies: workerd's D1
 * (SQLite) or PGlite (Postgres) per test process, through `createTestApp`. Written from
 * docs/components/auth.md, docs/contracts/ts/{auth,core,testing}.d.ts; public names only.
 *
 * The app-verified app keeps its own accounts (a password hash in its own table, PBKDF2 through
 * Web Crypto) and its own admin list, as the skill teaches; the framework only issues the session.
 *
 * Edge cases (resources/edge-cases.md):
 * - boundaries: no accounts; one account; the session just before and just past PAR-250;
 * - text: a username that is a prefix of another (two accounts); a Unicode display name; a
 *   username the app accepts but signIn refuses (a space): the app's own check comes first;
 * - order and time: sign in, sign out, sign in again; expiry on `t.clock`;
 * - access: anonymous, user, admin (from the app's own list), another user's session;
 * - repetition: two sign-ins in a row (the last wins); wrong password many times (the app's lockout);
 * - failures: SQL unavailable during sign-in (no session); wrong password (no cookie, no-store);
 *   cross-origin sign-in (403, no cookie, the password never checked).
 */
import { afterEach, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import { defineApp, defineTable, eq, FrameworkError, id, jsonBody, newId, requireAdmin, requireSameOrigin, requireUser, signInRoute, text, integer, z, type DefinedApp } from "../../../src/index.js";
import { createTestApp, mockUsers, type TestApp, type TestAppOptions } from "../../../src/testing/index.js";
import { expectError, sessionCookieSet, setCookies, SESSION_COOKIE } from "./support.js";

const ORIGIN = "http://localhost:8787";
const SESSION_MS = 12 * 60 * 60 * 1000;
/** The app's own lockout (not the framework's): this many failures in a row locks the account. */
const LOCKOUT_AFTER = 5;

const accounts = defineTable("accounts", { id: id(), username: text(), salt: text(), hash: text(), displayName: text().nullable(), failures: integer() });
const admins = defineTable("admins", { id: id(), username: text() });

async function hashPassword(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 1000 }, key, 256);
  return Buffer.from(bits).toString("base64url");
}

const credentials = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(200), displayName: z.string().max(100).optional() });

/** An app with `auth: "app"`: its own sign-up, sign-in and sign-out, its own admin list. */
function appVerifiedApp(): DefinedApp<{}, never> {
  return defineApp({
    name: "authmodes",
    config: {},
    secrets: [],
    tables: { accounts, admins },
    auth: "app",
    routes: (api) => {
      api.post("/signup", signInRoute(), jsonBody(credentials), async (c) => {
        const { username, password, displayName } = c.req.valid("json");
        const existing = await c.var.sql.select().from(accounts).where(eq(accounts.username, username));
        if (existing.length > 0) throw new FrameworkError("HTTP.CONFLICT", "that username is taken");
        const salt = crypto.randomUUID();
        await c.var.sql.insert(accounts).values({ id: newId(), username, salt, hash: await hashPassword(password, salt), displayName: displayName ?? null, failures: 0 });
        return c.body(null, 201);
      });
      api.post("/signin", signInRoute(), jsonBody(credentials), async (c) => {
        const { username, password } = c.req.valid("json");
        const [account] = await c.var.sql.select().from(accounts).where(eq(accounts.username, username));
        if (account === undefined) return c.json({ error: "wrong username or password" }, 401);
        if (account.failures >= LOCKOUT_AFTER) return c.json({ error: "locked" }, 429);
        if ((await hashPassword(password, account.salt)) !== account.hash) {
          await c.var.sql.update(accounts).set({ failures: account.failures + 1 }).where(eq(accounts.username, username));
          return c.json({ error: "wrong username or password" }, 401);
        }
        await c.var.sql.update(accounts).set({ failures: 0 }).where(eq(accounts.username, username));
        const isAdmin = (await c.var.sql.select().from(admins).where(eq(admins.username, username))).length > 0;
        const user = await c.var.session.signIn({ id: username, level: isAdmin ? "admin" : "user", displayName: account.displayName });
        return c.json(user);
      });
      api.post("/signout", signInRoute(), (c) => {
        c.var.session.signOut();
        return c.body(null, 204);
      });
      api.post("/make-admin", requireAdmin(), jsonBody(z.object({ username: z.string() })), async (c) => {
        await c.var.sql.insert(admins).values({ id: newId(), username: c.req.valid("json").username });
        return c.body(null, 204);
      });
      api.get("/whoami", (c) => c.json(c.var.user));
      api.get("/user-only", requireUser(), (c) => c.json({ id: c.var.user.id }));
      api.get("/admin-only", requireAdmin(), (c) => c.json({ id: c.var.user.id }));
    },
  });
}

/** An app with `auth: "none"`: its own route under /api/auth/, and its own cookie guarded by requireSameOrigin. */
function noSignInApp(): DefinedApp<{}, never> {
  return defineApp({
    name: "authnone",
    config: {},
    secrets: [],
    tables: {},
    auth: "none",
    routes: (api) => {
      api.get("/auth/status", (c) => c.json({ mine: true, user: c.var.user }));
      api.post("/auth/token", requireSameOrigin(), (c) => c.json({ issued: true }));
      api.get("/whoami", (c) => c.json(c.var.user));
      api.get("/user-only", requireUser(), (c) => c.json({ id: c.var.user.id }));
      api.post("/session-api", async (c) => c.json(await c.var.session.signIn({ id: "x", level: "user" })));
    },
  });
}

const created: TestApp[] = [];
async function newApp(app: DefinedApp<{}, never>, options?: TestAppOptions): Promise<TestApp> {
  const t = await createTestApp(app, options);
  created.push(t);
  return t;
}
afterEach(async () => {
  await Promise.all(created.splice(0).map((t) => t.dispose()));
});

const post = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({ method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const whoami = async (t: TestApp, cookie?: string) => (await t.request("/api/whoami", cookie === undefined ? undefined : { headers: { cookie } })).json();

async function signUp(t: TestApp, username: string, password: string, displayName?: string): Promise<void> {
  const res = await t.request("/api/signup", post({ username, password, ...(displayName === undefined ? {} : { displayName }) }));
  expect(res.status, await res.clone().text()).toBe(201);
}

describe('auth "app": the app verifies credentials, the framework keeps the session (AUTH-REQ-012)', () => {
  it(tag("AUTH-AC-018", "sign up, sign in: the session cookie has the framework's attributes, /api/auth/me and c.var.user show the app's user, and the test app keeps the session"), async () => {
    const t = await newApp(appVerifiedApp());
    expect(await whoami(t)).toStrictEqual({ level: "anonymous" });
    await signUp(t, "ann", "correct horse", "Ann Ñ");
    const res = await t.request("/api/signin", post({ username: "ann", password: "correct horse" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toStrictEqual({ level: "user", id: "ann", displayName: "Ann Ñ" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    const cookie = sessionCookieSet(res);
    expect(cookie?.name).toBe(SESSION_COOKIE);
    expect(cookie?.attributes.get("max-age")).toBe(String(SESSION_MS / 1000));
    expect(cookie?.attributes.has("httponly")).toBe(true);
    expect(cookie?.attributes.get("samesite")?.toLowerCase()).toBe("lax");
    expect(cookie?.attributes.get("path")).toBe("/");
    // createTestApp keeps the session the app set, as a browser does (DEC-0938).
    expect(await (await t.request("/api/auth/me")).json()).toStrictEqual({ level: "user", id: "ann", displayName: "Ann Ñ" });
    expect((await t.request("/api/user-only")).status).toBe(200);
    await expectError(await t.request("/api/admin-only"), "AUTH.FORBIDDEN");
  });

  it(tag("AUTH-AC-018", "the admin list is the app's own: a user the app lists signs in as admin; another user's session stays user"), async () => {
    const t = await newApp(appVerifiedApp());
    await signUp(t, "ann", "pw-ann");
    await signUp(t, "anna", "pw-anna");
    // The first admin is made through the mock (as in tests), then the app's own list does the rest.
    const asAdmin = t.as(mockUsers.admin("bootstrap"));
    expect((await asAdmin.request("/api/make-admin", post({ username: "anna" }))).status).toBe(204);
    const annRes = await t.request("/api/signin", post({ username: "ann", password: "pw-ann" }), );
    const ann = `${SESSION_COOKIE}=${sessionCookieSet(annRes)?.value ?? ""}`;
    const annaRes = await t.request("/api/signin", post({ username: "anna", password: "pw-anna" }));
    expect(await annaRes.json()).toMatchObject({ level: "admin", id: "anna" });
    expect((await t.request("/api/admin-only")).status).toBe(200);
    expect(await whoami(t, ann)).toMatchObject({ level: "user", id: "ann" });
    await expectError(await t.request("/api/admin-only", { headers: { cookie: ann } }), "AUTH.FORBIDDEN");
  });

  it(tag("AUTH-AC-018", "sign out ends the session; signing in again works; the session ends at PAR-250 on the test clock"), async () => {
    const t = await newApp(appVerifiedApp());
    await signUp(t, "ann", "pw");
    expect((await t.request("/api/signin", post({ username: "ann", password: "pw" }))).status).toBe(200);
    const out = await t.request("/api/signout", { method: "POST" });
    expect(out.status).toBe(204);
    expect(setCookies(out).some((c) => c.name === SESSION_COOKIE && c.value === "")).toBe(true);
    expect(await whoami(t)).toStrictEqual({ level: "anonymous" });
    expect((await t.request("/api/signin", post({ username: "ann", password: "pw" }))).status).toBe(200);
    t.clock.advance(SESSION_MS - 60_000);
    expect(await whoami(t)).toMatchObject({ level: "user", id: "ann" });
    t.clock.advance(120_000);
    expect(await whoami(t)).toStrictEqual({ level: "anonymous" });
    await expectError(await t.request("/api/user-only"), "AUTH.UNAUTHENTICATED");
  });

  it(tag("AUTH-AC-018", "a wrong password or unknown user: the app's 401, no session cookie, no-store; the app's lockout answers 429 after its limit"), async () => {
    const t = await newApp(appVerifiedApp());
    await signUp(t, "ann", "pw");
    for (const body of [{ username: "ann", password: "wrong" }, { username: "nobody", password: "pw" }, { username: "an", password: "pw" }]) {
      const res = await t.request("/api/signin", post(body));
      expect(res.status, JSON.stringify(body)).toBe(401);
      expect(sessionCookieSet(res)).toBeUndefined();
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    for (let i = 1; i < LOCKOUT_AFTER; i += 1) expect((await t.request("/api/signin", post({ username: "ann", password: "wrong" }))).status).toBe(401);
    const locked = await t.request("/api/signin", post({ username: "ann", password: "pw" }));
    expect(locked.status).toBe(429);
    expect(sessionCookieSet(locked)).toBeUndefined();
    expect(await whoami(t)).toStrictEqual({ level: "anonymous" });
  });

  it(tag("AUTH-AC-018", "SQL unavailable during sign-in: the request fails and no session is issued"), async () => {
    const t = await newApp(appVerifiedApp());
    await signUp(t, "ann", "pw");
    t.setUnavailable(["sql"]);
    const res = await t.request("/api/signin", post({ username: "ann", password: "pw" }));
    expect(res.status).toBe(503);
    expect(sessionCookieSet(res)).toBeUndefined();
    t.setUnavailable([]);
    expect(await whoami(t)).toStrictEqual({ level: "anonymous" });
  });

  it(tag("AUTH-AC-018", "as() and the user option keep working through the mock in mode app"), async () => {
    const t = await newApp(appVerifiedApp(), { user: mockUsers.user("fixed") });
    expect(await whoami(t)).toStrictEqual({ level: "user", id: "fixed", displayName: null });
    expect(await whoami(t.as(mockUsers.admin("boss")))).toMatchObject({ level: "admin", id: "boss" });
    expect(await whoami(t.as({ level: "anonymous" }))).toStrictEqual({ level: "anonymous" });
  });

  it(tag("AUTH-AC-016", "mode app registers no login or callback; stubLoginProvider and authAppLoginProvider are refused"), async () => {
    const t = await newApp(appVerifiedApp());
    expect((await t.request("/api/auth/login")).status).toBe(404);
    expect((await t.request("/api/auth/callback?code=x&state=y")).status).toBe(404);
    await expect(createTestApp(appVerifiedApp(), { stubLoginProvider: true })).rejects.toThrow(/Cloudflare sign-in; this app's auth is "app"/);
    await expect(createTestApp(appVerifiedApp(), { authAppLoginProvider: true })).rejects.toThrow(/Cloudflare sign-in; this app's auth is "app"/);
  });
});

describe("signIn input through createTestApp (AUTH-REQ-012)", () => {
  /** An app whose sign-in route hands the request body to signIn as is (a deliberate app bug, to see the framework's check). */
  function rawSignInApp(): DefinedApp<{}, never> {
    return defineApp({
      name: "authraw",
      config: {},
      secrets: [],
      tables: {},
      auth: "app",
      routes: (api) => {
        api.post("/raw-signin", async (c) => c.json(await c.var.session.signIn((await c.req.json()) as never)));
        api.get("/raw-signin", async (c) => c.json(await c.var.session.signIn({ id: "alice", level: "user" })));
      },
    });
  }

  it(tag("AUTH-AC-019", "invalid IDs, levels, display names, unknown fields and a GET are CORE.MISCONFIGURED with no cookie; the boundaries are accepted"), async () => {
    const t = await newApp(rawSignInApp());
    for (const body of [
      { id: "", level: "user" },
      { id: "x".repeat(129), level: "user" },
      { id: "a b", level: "user" },
      { id: "..", level: "user" },
      { id: "%2F", level: "user" },
      { id: "é", level: "user" },
      { id: "alice", level: "anonymous" },
      { id: "alice", level: "user", displayName: "n".repeat(101) },
      { id: "alice", level: "user", displayName: "a\u0007" },
      { id: "alice", level: "user", mockLevel: "admin" },
    ]) {
      const res = await t.request("/api/raw-signin", post(body));
      await expectError(res, "CORE.MISCONFIGURED");
      expect(sessionCookieSet(res), JSON.stringify(body)).toBeUndefined();
    }
    const get = await t.request("/api/raw-signin");
    await expectError(get, "CORE.MISCONFIGURED");
    expect(sessionCookieSet(get)).toBeUndefined();
    for (const body of [{ id: "a", level: "user" }, { id: "x".repeat(128), level: "admin", displayName: "n".repeat(100) }]) {
      expect((await t.request("/api/raw-signin", post(body))).status, JSON.stringify(body).slice(0, 40)).toBe(200);
    }
  });
});

describe("sign-in protections on the public origin (AUTH-REQ-013)", () => {
  it(tag("AUTH-AC-020", "a cross-origin sign-in never reaches the password check: 403 AUTH.REQUEST_FORGERY, no cookie, no-store, and the app's failure counter is untouched"), async () => {
    const t = await newApp(appVerifiedApp());
    await signUp(t, "ann", "pw");
    for (const origin of ["https://evil.example", "null", "http://localhost:8788", "https://localhost:8787"]) {
      for (let i = 0; i < LOCKOUT_AFTER; i += 1) {
        const res = await t.request("/api/signin", post({ username: "ann", password: "wrong" }, { origin }));
        expect(res.status, origin).toBe(403);
        await expectError(res, "AUTH.REQUEST_FORGERY");
        expect(sessionCookieSet(res)).toBeUndefined();
        expect(res.headers.get("cache-control")).toBe("no-store");
      }
    }
    // Twenty forged attempts locked nothing: the right password from the public origin still signs in.
    expect((await t.request("/api/signin", post({ username: "ann", password: "pw" }, { origin: ORIGIN }))).status).toBe(200);
  });

  it(tag("AUTH-AC-020", "sign-out from another origin is refused and the session stays; a forged Host header changes nothing"), async () => {
    const t = await newApp(appVerifiedApp());
    await signUp(t, "ann", "pw");
    await t.request("/api/signin", post({ username: "ann", password: "pw" }));
    const res = await t.request("/api/signout", { method: "POST", headers: { origin: "https://evil.example", host: "evil.example" } });
    expect(res.status).toBe(403);
    expect(await whoami(t)).toMatchObject({ level: "user", id: "ann" });
  });
});

describe('auth "none": nothing auth-related is registered (AUTH-REQ-011)', () => {
  it(tag("AUTH-AC-016", "no framework route under /api/auth/; the app's own /api/auth/* routes answer; every request is anonymous"), async () => {
    const t = await newApp(noSignInApp());
    for (const path of ["/api/auth/login", "/api/auth/me", "/api/auth/callback"]) expect((await t.request(path)).status, path).toBe(404);
    for (const path of ["/api/auth/logout", "/api/auth/mock-login"]) expect((await t.request(path, post({ level: "admin" }))).status, path).toBe(404);
    expect(await (await t.request("/api/auth/status")).json()).toStrictEqual({ mine: true, user: { level: "anonymous" } });
    await expectError(await t.request("/api/user-only"), "AUTH.UNAUTHENTICATED");
    const session = await t.request("/api/session-api", { method: "POST" });
    await expectError(session, "CORE.MISCONFIGURED");
  });

  it(tag("AUTH-AC-016", "requireSameOrigin guards the app's own state-changing route; same-origin passes"), async () => {
    const t = await newApp(noSignInApp());
    await expectError(await t.request("/api/auth/token", { method: "POST", headers: { origin: "https://evil.example" } }), "AUTH.REQUEST_FORGERY");
    expect((await t.request("/api/auth/token", { method: "POST" })).status).toBe(200);
  });

  it(tag("AUTH-AC-016", "createTestApp refuses the user option, as() and the real-provider options for an app without sign-in"), async () => {
    await expect(createTestApp(noSignInApp(), { user: mockUsers.user() })).rejects.toThrow(/auth "none" has no sign-in/);
    await expect(createTestApp(noSignInApp(), { stubLoginProvider: true })).rejects.toThrow(/this app's auth is "none"/);
    const t = await newApp(noSignInApp());
    expect(() => t.as(mockUsers.admin())).toThrow(/auth "none" has no sign-in/);
  });
});
