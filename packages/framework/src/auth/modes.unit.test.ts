/**
 * Sign-in modes (AUTH-REQ-011), app-verified sign-in (AUTH-REQ-012) and the sign-in protections on
 * the public origin (AUTH-REQ-013): DEC-0934…DEC-0938, plan PL-06, PL-07 (b), PL-08.
 *
 * Edge cases (resources/edge-cases.md):
 * - boundaries: an empty, a one-character, a PAR-544-long and a one-longer user ID; a PAR-545-long
 *   and a one-longer display name; a session just before and just past PAR-250;
 * - text: Unicode, a space, a control character, `/`, `..` and `%2F` in an ID; a control character in a
 *   display name; an ID that is a prefix of another (two different users);
 * - order and time: expiry on the app's clock; signIn after signOut in one request;
 * - access: anonymous, user, admin; another mode's session (fail closed); the mock's session;
 * - repetition: signIn twice (the last wins); signOut without a session;
 * - failures: the session key unavailable (no cookie, the request fails); Origin missing, foreign,
 *   `null`, the Host header forged; a safe method; unknown fields.
 */
import { describe, expect, it } from "vitest";
import { tag } from "../../../../tests/support/tags.js";
import { assembleApp } from "../core/assemble.js";
import { FrameworkError } from "../core/errors.js";
import { createDeployment } from "../core/identity.js";
import { defineApp, type AuthMode, type Services } from "../core/public.js";
import { createHttpParts } from "../http/runtime.js";
import { FRAMEWORK_SECRETS } from "../secrets/names.js";
import { LOCAL_COOKIES } from "./local-cookies.js";
import { createAuthMock } from "./mock.js";
import { requireAdmin, requireSameOrigin, requireUser, signInRoute } from "./public.js";
import { SIGN_IN_DISPLAY_NAME_MAX, SIGN_IN_ID_MAX } from "./sign-in.js";
import { createAuthParts, type AuthOptions } from "./runtime.js";
import { SESSION_LIFETIME_SECONDS, issueSession } from "./session.js";

// Generated dummy key for tests only.
const KEY = "unit-test-key-0123456789abcdefghijklmnop";
const ORIGIN = "http://localhost:8787";
const T0 = Date.parse("2026-12-01T12:00:00Z");

interface Harness {
  readonly request: (path: string, init?: RequestInit) => Promise<Response>;
  readonly clock: { now: number };
  readonly ran: string[];
}

/** An app in `mode` with routes that sign in and out, and routes behind each guard. */
function harness(mode: AuthMode | undefined, options: Partial<AuthOptions> = {}): Harness {
  const clock = { now: T0 };
  const ran: string[] = [];
  const deployment = createDeployment({ app: "notes", stage: "dev", target: "local" });
  const auth = createAuthParts({
    deployment,
    ...(mode === undefined ? {} : { mode }),
    publicOrigin: ORIGIN,
    secret: async (_c, name) => {
      if (name === FRAMEWORK_SECRETS.sessionKey) return KEY;
      throw new Error(`unexpected secret ${name}`);
    },
    cookies: LOCAL_COOKIES,
    now: () => clock.now,
    sleep: async () => undefined,
    ...options,
  });
  const http = createHttpParts();
  const app = defineApp({
    name: "notes",
    config: {},
    secrets: [],
    tables: {},
    ...(mode === undefined ? {} : { auth: mode }),
    routes: (api) => {
      api.get("/whoami", (c) => c.json(c.var.user));
      api.get("/user-only", requireUser(), (c) => c.json({ id: c.var.user.id }));
      api.get("/admin-only", requireAdmin(), (c) => c.json({ id: c.var.user.id }));
      // The app verified the credentials; it hands the framework who signed in.
      api.post("/signin", async (c) => {
        ran.push("signin");
        const body = (await c.req.json()) as Record<string, unknown>;
        const user = await c.var.session.signIn(body as never);
        return c.json({ returned: user, seen: c.var.user });
      });
      api.get("/signin-on-get", async (c) => c.json(await c.var.session.signIn({ id: "alice", level: "user" })));
      api.post("/signout", (c) => {
        ran.push("signout");
        c.var.session.signOut();
        return c.json({ seen: c.var.user });
      });
      api.post("/signin-then-out", async (c) => {
        await c.var.session.signIn({ id: "alice", level: "admin" });
        c.var.session.signOut();
        return c.json({ seen: c.var.user });
      });
      api.post("/signin-twice", async (c) => {
        await c.var.session.signIn({ id: "first", level: "user" });
        await c.var.session.signIn({ id: "second", level: "admin" });
        return c.json({ seen: c.var.user });
      });
      api.post("/signin-raw", async (c) => {
        await c.var.session.signIn({ id: "alice", level: "user" });
        return new Response("raw", { status: 200, headers: { "cache-control": "public, max-age=600" } });
      });
      // A sign-in route that refuses wrong credentials before calling signIn.
      api.post("/flagged", signInRoute(), (c) => {
        ran.push("flagged");
        return c.json({ error: "wrong password" }, 401);
      });
      api.get("/flagged", signInRoute(), (c) => c.text("the sign-in form"));
      api.post("/same-origin", requireSameOrigin(), (c) => {
        ran.push("same-origin");
        return c.json({ ok: true }, 200, { "cache-control": "private, max-age=60" });
      });
      api.get("/same-origin", requireSameOrigin(), (c) => c.json({ ok: true }));
      for (const method of ["post", "put", "patch", "delete"] as const) api[method]("/change", (c) => c.json({ changed: true }));
    },
  });
  const hono = assembleApp(app, {
    deployment,
    publicOrigin: () => ORIGIN,
    clock: { now: () => clock.now },
    createLog: () => ({ write: () => undefined }),
    createServices: () => ({}) as unknown as Omit<Services, "log" | "clock">,
    currentUser: auth.currentUser,
    forgeryCheck: auth.forgeryCheck,
    ...http.parts,
    frameworkRoutes: (api) => {
      http.parts.frameworkRoutes?.(api);
      auth.routes(api);
    },
  });
  http.attach(hono);
  return { request: async (path, init) => hono.request(path, init), clock, ran };
}

const json = (body: unknown, extra: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { origin: ORIGIN, "content-type": "application/json", ...extra },
  body: JSON.stringify(body),
});

/** The `session_local` pair a response sets, "" when it clears it, undefined when it sets none. */
function sessionSet(res: Response): string | undefined {
  for (const line of res.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    if (pair.startsWith("session_local=")) return pair.slice("session_local=".length);
  }
  return undefined;
}

function sessionLine(res: Response): string | undefined {
  return res.headers.getSetCookie().find((line) => line.startsWith("session_local="));
}

async function errorCode(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

async function signedIn(h: Harness, body: Record<string, unknown> = { id: "alice", level: "user" }): Promise<string> {
  const res = await h.request("/api/signin", json(body));
  expect(res.status, await res.clone().text()).toBe(200);
  const value = sessionSet(res);
  if (value === undefined || value === "") throw new Error("signIn set no session cookie");
  return `session_local=${value}`;
}

const whoami = async (h: Harness, cookie?: string) => (await h.request("/api/whoami", cookie === undefined ? undefined : { headers: { cookie } })).json();

describe("sign-in modes (AUTH-REQ-011)", () => {
  it(tag("AUTH-AC-016", "the default mode is cloudflare: login, callback, logout and me are registered and the app session API refuses"), async () => {
    const h = harness(undefined, { mock: createAuthMock() });
    expect((await h.request("/api/auth/login")).status).toBe(302);
    expect((await h.request("/api/auth/me")).status).toBe(200);
    const res = await h.request("/api/signin", json({ id: "alice", level: "user" }));
    expect(res.status).toBe(500);
    expect(await errorCode(res)).toBe("CORE.MISCONFIGURED");
    expect(sessionSet(res)).toBeUndefined();
  });

  it(tag("AUTH-AC-016", 'mode "app": me, logout and the mock\'s mock-login are registered; login and callback are not'), async () => {
    const h = harness("app", { mock: createAuthMock() });
    expect((await h.request("/api/auth/me")).status).toBe(200);
    expect((await h.request("/api/auth/logout", { method: "POST", headers: { origin: ORIGIN } })).status).toBe(204);
    expect((await h.request("/api/auth/mock-login", json({ level: "user" }))).status).toBe(204);
    expect((await h.request("/api/auth/login")).status).toBe(404);
    expect((await h.request("/api/auth/callback?code=x&state=y")).status).toBe(404);
  });

  it(tag("AUTH-AC-016", 'mode "none": no /api/auth route at all, and every request is anonymous whatever cookie it carries'), async () => {
    const h = harness("none");
    for (const path of ["/api/auth/login", "/api/auth/callback", "/api/auth/me"]) expect((await h.request(path)).status, path).toBe(404);
    for (const path of ["/api/auth/logout", "/api/auth/mock-login"]) {
      expect((await h.request(path, { method: "POST", headers: { origin: ORIGIN } })).status, path).toBe(404);
    }
    const cookies = [
      `session_local=${await issueSession(KEY, { id: "m", displayName: null, mockLevel: "admin" }, T0)}`,
      `session_local=${await issueSession(KEY, { id: "a", displayName: null, appLevel: "admin" }, T0)}`,
      `session_local=${await issueSession(KEY, { id: "p", displayName: null, provider: "stub", subject: "s", role: { level: "admin", checkedAt: T0 / 1000 } }, T0)}`,
    ];
    for (const cookie of cookies) expect(await whoami(h, cookie)).toStrictEqual({ level: "anonymous" });
  });

  it(tag("AUTH-AC-016", 'mode "none": the session API refuses with CORE.MISCONFIGURED and sets no cookie'), async () => {
    const h = harness("none");
    for (const path of ["/api/signin", "/api/signout"]) {
      const res = await h.request(path, json({ id: "alice", level: "user" }));
      expect(res.status, path).toBe(500);
      expect(await errorCode(res)).toBe("CORE.MISCONFIGURED");
      expect(sessionSet(res)).toBeUndefined();
    }
  });

  it(tag("AUTH-AC-016", 'mode "none" refuses a mock or a login provider (CORE.MISCONFIGURED), so neither can be installed by mistake'), async () => {
    const withMock = harness("none", { mock: createAuthMock() });
    expect(await errorCode(await withMock.request("/api/whoami"))).toBe("CORE.MISCONFIGURED");
    const provider = { id: "stub", beginLogin: () => Promise.reject(new Error("no")), completeLogin: () => Promise.reject(new Error("no")), accountStatus: async () => null };
    const withProvider = harness("app", { provider });
    expect(await errorCode(await withProvider.request("/api/whoami"))).toBe("CORE.MISCONFIGURED");
  });

  it(tag("AUTH-AC-016", 'mode "none": the forgery check still guards the runtime\'s origin-required prefixes; nothing else under /api/auth/ is the framework\'s'), async () => {
    const h = harness("none", { originRequiredPrefixes: ["/api/__framework/test/"] });
    const res = await h.request("/api/__framework/test/reset", { method: "POST", headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("AUTH.REQUEST_FORGERY");
    // Not the framework's prefix in this mode: a cross-origin POST there is the app's 404, not a forgery refusal.
    expect((await h.request("/api/auth/logout", { method: "POST", headers: { origin: "https://evil.example" } })).status).toBe(404);
  });

  it(tag("AUTH-AC-016", "an invalid mode is CORE.MISCONFIGURED on the first request"), async () => {
    const h = harness("password" as AuthMode);
    expect(await errorCode(await h.request("/api/whoami"))).toBe("CORE.MISCONFIGURED");
  });
});

describe("app-verified sign-in (AUTH-REQ-012)", () => {
  it(tag("AUTH-AC-018", "signIn issues the framework's session cookie: same name, attributes and PAR-250 lifetime; c.var.user is the user at once and on later requests"), async () => {
    const h = harness("app");
    const res = await h.request("/api/signin", json({ id: "alice", level: "user", displayName: "Alice" }));
    expect(res.status).toBe(200);
    const user = { level: "user", id: "alice", displayName: "Alice" };
    expect(await res.json()).toStrictEqual({ returned: user, seen: user });
    expect(sessionLine(res)).toMatch(new RegExp(`^session_local=[^;]+; Path=/; Max-Age=${SESSION_LIFETIME_SECONDS}; HttpOnly; SameSite=Lax$`));
    expect(await whoami(h, `session_local=${sessionSet(res) ?? ""}`)).toStrictEqual(user);
  });

  it(tag("AUTH-AC-018", "the display name defaults to null; the level decides the guards: user passes requireUser, only admin passes requireAdmin"), async () => {
    const h = harness("app");
    const user = await signedIn(h, { id: "u1", level: "user" });
    expect(await whoami(h, user)).toStrictEqual({ level: "user", id: "u1", displayName: null });
    expect((await h.request("/api/user-only", { headers: { cookie: user } })).status).toBe(200);
    const forbidden = await h.request("/api/admin-only", { headers: { cookie: user } });
    expect(forbidden.status).toBe(403);
    expect(await errorCode(forbidden)).toBe("AUTH.FORBIDDEN");
    const admin = await signedIn(h, { id: "a1", level: "admin" });
    expect(await (await h.request("/api/admin-only", { headers: { cookie: admin } })).json()).toStrictEqual({ id: "a1" });
    const anonymous = await h.request("/api/user-only");
    expect(anonymous.status).toBe(401);
    expect(await errorCode(anonymous)).toBe("AUTH.UNAUTHENTICATED");
  });

  it(tag("AUTH-AC-018", "the session lasts PAR-250 on the app's clock: signed in just before, anonymous just past"), async () => {
    const h = harness("app");
    const cookie = await signedIn(h);
    h.clock.now = T0 + (SESSION_LIFETIME_SECONDS - 1) * 1000;
    expect(await whoami(h, cookie)).toMatchObject({ level: "user", id: "alice" });
    h.clock.now = T0 + SESSION_LIFETIME_SECONDS * 1000;
    expect(await whoami(h, cookie)).toStrictEqual({ level: "anonymous" });
  });

  it(tag("AUTH-AC-018", "signOut clears the cookie and makes the request anonymous; it works without a session too"), async () => {
    const h = harness("app");
    const cookie = await signedIn(h);
    const out = await h.request("/api/signout", { method: "POST", headers: { origin: ORIGIN, cookie } });
    expect(out.status).toBe(200);
    expect(await out.json()).toStrictEqual({ seen: { level: "anonymous" } });
    expect(sessionLine(out)).toMatch(/^session_local=; Path=\/; Max-Age=0; HttpOnly; SameSite=Lax$/);
    const bare = await h.request("/api/signout", { method: "POST", headers: { origin: ORIGIN } });
    expect(bare.status).toBe(200);
    expect(sessionSet(bare)).toBe("");
    // The framework's own logout route ends an app-verified session the same way.
    const logout = await h.request("/api/auth/logout", { method: "POST", headers: { origin: ORIGIN, cookie } });
    expect(logout.status).toBe(204);
    expect(sessionSet(logout)).toBe("");
  });

  it(tag("AUTH-AC-018", "signIn twice in a request: the last wins; signIn then signOut: the response ends the session"), async () => {
    const h = harness("app");
    const twice = await h.request("/api/signin-twice", json({}));
    expect(await twice.json()).toStrictEqual({ seen: { level: "admin", id: "second", displayName: null } });
    const lines = twice.headers.getSetCookie().filter((l) => l.startsWith("session_local="));
    const last = lines.at(-1)?.split(";")[0]?.slice("session_local=".length) ?? "";
    expect(await whoami(h, `session_local=${last}`)).toMatchObject({ id: "second", level: "admin" });
    const thenOut = await h.request("/api/signin-then-out", json({}));
    expect(await thenOut.json()).toStrictEqual({ seen: { level: "anonymous" } });
    expect(thenOut.headers.getSetCookie().filter((l) => l.startsWith("session_local=")).at(-1)).toMatch(/^session_local=; /);
  });

  it(tag("AUTH-AC-018", "two IDs where one is a prefix of the other are two users; IDs are used as given, case kept"), async () => {
    const h = harness("app");
    expect(await whoami(h, await signedIn(h, { id: "ann", level: "user" }))).toMatchObject({ id: "ann" });
    expect(await whoami(h, await signedIn(h, { id: "anna", level: "user" }))).toMatchObject({ id: "anna" });
    expect(await whoami(h, await signedIn(h, { id: "Ann@example.com", level: "user" }))).toMatchObject({ id: "Ann@example.com" });
  });

  it(tag("AUTH-AC-018", "an app-verified session is honoured only in mode app: anonymous under cloudflare; a provider session is anonymous under app"), async () => {
    const appSession = `session_local=${await issueSession(KEY, { id: "alice", displayName: null, appLevel: "admin" }, T0)}`;
    expect(await whoami(harness(undefined, { mock: createAuthMock() }), appSession)).toStrictEqual({ level: "anonymous" });
    expect(await whoami(harness("app"), appSession)).toStrictEqual({ level: "admin", id: "alice", displayName: null });
    const provider = `session_local=${await issueSession(KEY, { id: "p", displayName: null, provider: "cf-account", subject: "s", role: { level: "admin", checkedAt: T0 / 1000 } }, T0)}`;
    expect(await whoami(harness("app"), provider)).toStrictEqual({ level: "anonymous" });
  });

  it(tag("AUTH-AC-018", "in mode app the mock's sessions keep working where the mock is installed, and only there"), async () => {
    const mockSession = `session_local=${await issueSession(KEY, { id: "m1", displayName: null, mockLevel: "admin" }, T0)}`;
    expect(await whoami(harness("app", { mock: createAuthMock() }), mockSession)).toStrictEqual({ level: "admin", id: "m1", displayName: null });
    expect(await whoami(harness("app"), mockSession)).toStrictEqual({ level: "anonymous" });
  });

  it(tag("AUTH-AC-018", "a session key that cannot be read: signIn fails and sets no cookie"), async () => {
    const h = harness("app", {
      secret: async () => {
        throw new FrameworkError("SEC.UNAVAILABLE", "the secret store is unavailable");
      },
    });
    const res = await h.request("/api/signin", json({ id: "alice", level: "user" }));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(sessionSet(res)).toBeUndefined();
  });
});

describe("signIn input (AUTH-REQ-012, PAR-544, PAR-545)", () => {
  const refused = async (h: Harness, body: unknown, why: string) => {
    const res = await h.request("/api/signin", json(body));
    expect(res.status, why).toBe(500);
    expect(await errorCode(res), why).toBe("CORE.MISCONFIGURED");
    expect(sessionSet(res), why).toBeUndefined();
  };

  it("PAR-544 is 128 characters and PAR-545 is 100", () => {
    expect(SIGN_IN_ID_MAX).toBe(128);
    expect(SIGN_IN_DISPLAY_NAME_MAX).toBe(100);
  });

  it(tag("AUTH-AC-019", "user ID boundaries: one character and exactly PAR-544 are accepted; empty and one past are refused"), async () => {
    const h = harness("app");
    expect(await whoami(h, await signedIn(h, { id: "a", level: "user" }))).toMatchObject({ id: "a" });
    const longest = "x".repeat(SIGN_IN_ID_MAX);
    expect(await whoami(h, await signedIn(h, { id: longest, level: "user" }))).toMatchObject({ id: longest });
    await refused(h, { id: "", level: "user" }, "empty");
    await refused(h, { id: "x".repeat(SIGN_IN_ID_MAX + 1), level: "user" }, "one past PAR-544");
  });

  it(tag("AUTH-AC-019", "a user ID with a space, a control character, Unicode, a slash or percent-encoding is refused; @ . _ - : + are accepted"), async () => {
    const h = harness("app");
    for (const id of ["a b", "a\u0000", "a\n", "é", "\u{1F600}", "a/b", "..", "%2F", "a;b", "a,b", '"a"', " a"]) await refused(h, { id, level: "user" }, JSON.stringify(id));
    for (const id of ["user_1", "a.b-c", "x:y", "a+tag@example.com", "0"]) expect(await whoami(h, await signedIn(h, { id, level: "user" }))).toMatchObject({ id });
  });

  it(tag("AUTH-AC-019", "the level must be user or admin; anonymous and anything else are refused"), async () => {
    const h = harness("app");
    for (const level of ["anonymous", "Admin", "", null, 1, undefined]) await refused(h, { id: "alice", level }, JSON.stringify(level));
  });

  it(tag("AUTH-AC-019", "display name: null or text of at most PAR-545 characters with no control characters; Unicode is kept"), async () => {
    const h = harness("app");
    expect(await whoami(h, await signedIn(h, { id: "a", level: "user", displayName: "Zoë 👩‍💻" }))).toMatchObject({ displayName: "Zoë 👩‍💻" });
    expect(await whoami(h, await signedIn(h, { id: "a", level: "user", displayName: "n".repeat(SIGN_IN_DISPLAY_NAME_MAX) }))).toMatchObject({ displayName: "n".repeat(SIGN_IN_DISPLAY_NAME_MAX) });
    expect(await whoami(h, await signedIn(h, { id: "a", level: "user", displayName: null }))).toMatchObject({ displayName: null });
    await refused(h, { id: "a", level: "user", displayName: "n".repeat(SIGN_IN_DISPLAY_NAME_MAX + 1) }, "one past PAR-545");
    await refused(h, { id: "a", level: "user", displayName: "a\u0007b" }, "control character");
    await refused(h, { id: "a", level: "user", displayName: 5 }, "a number");
  });

  it(tag("AUTH-AC-019", "unknown fields, a non-object and an array are refused, so nothing the app did not mean reaches the session"), async () => {
    const h = harness("app");
    await refused(h, { id: "a", level: "user", mockLevel: "admin" }, "unknown field");
    await refused(h, { id: "a", level: "user", provider: "cf-account" }, "unknown field");
    await refused(h, null, "null");
    await refused(h, ["a", "user"], "array");
    await refused(h, "alice", "string");
  });

  it(tag("AUTH-AC-019", "signIn while handling a GET is refused (CORE.MISCONFIGURED) and sets no cookie"), async () => {
    const h = harness("app");
    const res = await h.request("/api/signin-on-get", { headers: { origin: ORIGIN } });
    expect(res.status).toBe(500);
    expect(await errorCode(res)).toBe("CORE.MISCONFIGURED");
    expect(sessionSet(res)).toBeUndefined();
  });
});

describe("sign-in protections on the public origin (AUTH-REQ-013)", () => {
  const FOREIGN: Record<string, Record<string, string>> = {
    "no Origin": {},
    "another origin": { origin: "https://evil.example" },
    "Origin null": { origin: "null" },
    "the public origin's host on another scheme": { origin: "https://localhost:8787" },
    "a forged Host header naming the attacker": { origin: "https://evil.example", host: "evil.example" },
  };

  it(tag("AUTH-AC-020", "signIn on a request whose Origin is not the public origin: 403 AUTH.REQUEST_FORGERY, no cookie, no-store"), async () => {
    const h = harness("app");
    for (const [why, headers] of Object.entries(FOREIGN)) {
      const res = await h.request("/api/signin", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ id: "alice", level: "user" }) });
      expect(res.status, why).toBe(403);
      expect(await errorCode(res), why).toBe("AUTH.REQUEST_FORGERY");
      expect(sessionSet(res), why).toBeUndefined();
      expect(res.headers.get("cache-control"), why).toBe("no-store");
    }
  });

  it(tag("AUTH-AC-020", "signOut from another origin is refused and leaves the session"), async () => {
    const h = harness("app");
    const cookie = await signedIn(h);
    const res = await h.request("/api/signout", { method: "POST", headers: { origin: "https://evil.example", cookie } });
    expect(res.status).toBe(403);
    expect(sessionSet(res)).toBeUndefined();
    expect(await whoami(h, cookie)).toMatchObject({ level: "user" });
  });

  it(tag("AUTH-AC-020", "signIn and signOut force Cache-Control: no-store, even over a header the app set on a raw Response"), async () => {
    const h = harness("app");
    expect((await h.request("/api/signin", json({ id: "alice", level: "user" }))).headers.get("cache-control")).toBe("no-store");
    expect((await h.request("/api/signout", json({}))).headers.get("cache-control")).toBe("no-store");
    const raw = await h.request("/api/signin-raw", json({}));
    expect(raw.headers.get("cache-control")).toBe("no-store");
    expect(sessionSet(raw)).not.toBeUndefined();
  });

  it(tag("AUTH-AC-020", "signInRoute(): a cross-origin POST never reaches the handler (403, no-store); a same-origin one does, and its failure answer is no-store"), async () => {
    for (const mode of ["cloudflare", "app", "none"] as const) {
      const h = harness(mode, mode === "cloudflare" ? { mock: createAuthMock() } : {});
      for (const [why, headers] of Object.entries(FOREIGN)) {
        const res = await h.request("/api/flagged", { method: "POST", headers });
        expect(res.status, `${mode}: ${why}`).toBe(403);
        expect(await errorCode(res)).toBe("AUTH.REQUEST_FORGERY");
        expect(res.headers.get("cache-control"), `${mode}: ${why}`).toBe("no-store");
      }
      expect(h.ran, mode).toEqual([]);
      const ok = await h.request("/api/flagged", { method: "POST", headers: { origin: ORIGIN } });
      expect(ok.status).toBe(401);
      expect(ok.headers.get("cache-control")).toBe("no-store");
      expect(h.ran).toEqual(["flagged"]);
      const form = await h.request("/api/flagged");
      expect(form.status, "a GET needs no Origin").toBe(200);
      expect(form.headers.get("cache-control")).toBe("no-store");
    }
  });

  it(tag("AUTH-AC-020", "requireSameOrigin(): every state-changing method needs the public origin, session or not; GET passes; no-store is not forced"), async () => {
    for (const mode of ["app", "none"] as const) {
      const h = harness(mode);
      const res = await h.request("/api/same-origin", { method: "POST", headers: { origin: "https://evil.example" } });
      expect(res.status, mode).toBe(403);
      expect(await errorCode(res)).toBe("AUTH.REQUEST_FORGERY");
      expect(h.ran).toEqual([]);
      const ok = await h.request("/api/same-origin", { method: "POST", headers: { origin: ORIGIN } });
      expect(ok.status).toBe(200);
      expect(ok.headers.get("cache-control")).toBe("private, max-age=60");
      expect((await h.request("/api/same-origin")).status).toBe(200);
    }
  });

  it(tag("AUTH-AC-020", "mode app: a state-changing request with an app-verified session needs the public origin (AUTH-REQ-007)"), async () => {
    const h = harness("app");
    const cookie = await signedIn(h);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await h.request("/api/change", { method, headers: { cookie, origin: "https://evil.example" } });
      expect(res.status, method).toBe(403);
      expect((await h.request("/api/change", { method, headers: { cookie, origin: ORIGIN } })).status, method).toBe(200);
    }
    // Every POST under /api/auth/ still needs the public origin in this mode (DEC-0516).
    const logout = await h.request("/api/auth/logout", { method: "POST", headers: { origin: "https://evil.example" } });
    expect(logout.status).toBe(403);
  });
});
