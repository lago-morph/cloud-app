/**
 * `createTestApp` (testing.d.ts; core.md §2 "Testing"): the app in the test process over fresh
 * local D1 and R2 (Wrangler's getPlatformProxy, DEC-0105) — this process runs the SQLite
 * dialect — with migrations applied, the authentication mock or the stub provider, the
 * `unavailable` option, `setUnavailable`, `logs()`, `as`, `loginWithStub` and `dispose`.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tag } from "../../../../tests/support/tags.js";
import { configString, defineApp, defineTable, FrameworkError, id, newId, text } from "../index.js";
import { generateAppMigrations } from "../mig/generate.js";
import { mockUsers } from "../auth/testing.js";
import { createTestApp, type TestApp } from "./test-app.js";
import { authAppIdentity } from "./auth-app-adapter.js";
import { deriveUserId } from "../auth/user-id.js";
import { ROLE_REFRESH_INTERVAL_SECONDS } from "../auth/role-refresh.js";

/** Moves the test clock just past PAR-425. */
const REFRESH_DUE_MS = (ROLE_REFRESH_INTERVAL_SECONDS + 1) * 1000;

const notes = defineTable("notes", { id: id(), title: text() });

const app = defineApp({
  name: "testappunit",
  config: { greeting: configString({ default: "hello" }), title: configString() },
  secrets: ["apiKey"],
  tables: { notes },
  routes: (api) => {
    api.get("/hello", (c) => c.json({ greeting: c.var.config.get("greeting"), title: c.var.config.get("title") }));
    api.post("/notes", async (c) => {
      await c.var.sql.insert(notes).values({ id: newId(), title: "n" });
      return c.json({ count: (await c.var.sql.select().from(notes)).length });
    });
    api.get("/kv", async (c) => c.json({ value: await c.var.kv.get("k") }));
    api.get("/files", async (c) => c.json(await c.var.files.head("x")));
    api.put("/files", async (c) => {
      await c.var.files.put("x", new Uint8Array([1, 2, 3]));
      return c.json({ ok: true });
    });
    api.get("/secret", async (c) => c.json({ value: await c.var.secrets.get("apiKey") }));
    api.get("/me", (c) => c.json(c.var.user));
    api.get("/log", (c) => {
      c.var.log.write("unit", "info", "hello entry");
      return c.json({ ok: true });
    });
    api.get("/boom", () => {
      throw new Error("unit boom");
    });
    api.get("/origin", (c) => c.json({ origin: c.req.header("origin") ?? null }));
    api.get("/now", (c) => c.json({ now: c.var.clock.now() }));
    api.post("/origin", (c) => c.json({ origin: c.req.header("origin") ?? null }));
  },
});

const base = { config: { title: "t" } };
const apps: TestApp[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.dispose();
});
async function open(options: Parameters<typeof createTestApp>[1] = base): Promise<TestApp> {
  const t = await createTestApp(app, options);
  apps.push(t);
  return t;
}
async function code(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

// Each test app starts workerd (and, on Postgres, loads PGlite; the first one per process also
// creates its template database, DEC-0135), so tests get the integration layer's timeout.
describe("createTestApp", { timeout: 60_000 }, () => {
  it("runs app routes over fresh local storage with the app's tables created", async () => {
    const t = await open();
    const first = await t.request("/api/notes", { method: "POST" });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ count: 1 });
    const fresh = await open();
    expect(await (await fresh.request("/api/notes", { method: "POST" })).json()).toEqual({ count: 1 });
  });

  it("applies the app's generated migrations from the working directory when it has them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "b16-testapp-"));
    const previous = process.cwd();
    try {
      await generateAppMigrations(dir, { notes });
      process.chdir(dir);
      const t = await open();
      expect(await (await t.request("/api/notes", { method: "POST" })).json()).toEqual({ count: 1 });
    } finally {
      process.chdir(previous);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("applies config overrides and defaults; an undeclared key makes it throw", async () => {
    const t = await open({ config: { title: "custom" } });
    expect(await (await t.request("/api/hello")).json()).toEqual({ greeting: "hello", title: "custom" });
    await expect(createTestApp(app, { config: { title: "t", nope: 1 } })).rejects.toThrow(/nope/);
  });

  it("gives secrets from the secrets option and reports a missing one as SEC.MISSING", async () => {
    const t = await open({ ...base, secrets: { apiKey: "abc" } });
    expect(await (await t.request("/api/secret")).json()).toEqual({ value: "abc" });
    const without = await open();
    expect(await code(await without.request("/api/secret"))).toBe("SEC.MISSING");
  });

  it("gives a declared generated secret a fresh value of its declared bytes unless the secrets option sets it (SEC-REQ-006)", async () => {
    const generatedApp = defineApp({
      name: "testappgen",
      config: {},
      secrets: ["apiKey", { name: "signingKey", generate: { bytes: 48 } }],
      tables: {},
      routes: (api) => {
        api.get("/key", async (c) => c.json({ value: await c.var.secrets.get("signingKey") }));
        api.get("/api-key", async (c) => c.json({ value: await c.var.secrets.get("apiKey") }));
      },
    });
    const first = await createTestApp(generatedApp);
    apps.push(first);
    const value = ((await (await first.request("/api/key")).json()) as { value: string }).value;
    expect(Buffer.from(value, "base64url")).toHaveLength(48);
    // A plain secret is still missing without the option.
    expect(await code(await first.request("/api/api-key"))).toBe("SEC.MISSING");
    const second = await createTestApp(generatedApp);
    apps.push(second);
    expect(((await (await second.request("/api/key")).json()) as { value: string }).value).not.toBe(value);
    const given = await createTestApp(generatedApp, { secrets: { signingKey: "fixed-for-test" } });
    apps.push(given);
    expect(await (await given.request("/api/key")).json()).toEqual({ value: "fixed-for-test" });
  });

  it("WP-05 evaluator: generated secrets at 16 and 256 bytes get exactly that many; 15 or 257 is refused as CORE.MISCONFIGURED (PAR-504, PAR-505)", async () => {
    const bounded = defineApp({
      name: "testappbounds",
      config: {},
      secrets: [{ name: "minKey", generate: { bytes: 16 } }, { name: "maxKey", generate: { bytes: 256 } }],
      tables: {},
      routes: (api) => {
        api.get("/lengths", async (c) =>
          c.json({ min: Buffer.from(await c.var.secrets.get("minKey"), "base64url").length, max: Buffer.from(await c.var.secrets.get("maxKey"), "base64url").length }),
        );
      },
    });
    const t = await createTestApp(bounded);
    apps.push(t);
    expect(await (await t.request("/api/lengths")).json()).toEqual({ min: 16, max: 256 });
    for (const bytes of [15, 257]) {
      const wrong = defineApp({ name: "testappwrong", config: {}, secrets: [{ name: "badKey", generate: { bytes } }], tables: {}, routes: () => undefined });
      await expect(createTestApp(wrong), String(bytes)).rejects.toMatchObject({ code: "CORE.MISCONFIGURED" });
    }
  });

  it("returns log entries in order, with the request ID", async () => {
    const t = await open();
    await t.request("/api/log");
    const entries = t.logs().filter((e) => e.message === "hello entry");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ app: "testappunit", target: "local", component: "unit", severity: "info" });
    expect(typeof entries[0]?.requestId).toBe("string");
  });

  it(tag("CORE-AC-004", "a plain Error is 500 CORE.INTERNAL and logged once"), async () => {
    const t = await open();
    const res = await t.request("/api/boom");
    expect(res.status).toBe(500);
    expect(await code(res)).toBe("CORE.INTERNAL");
    expect(t.logs().filter((e) => e.severity === "error")).toHaveLength(1);
  });

  for (const [capability, path, expected] of [
    ["sql", "/api/notes", "SQL.UNAVAILABLE"],
    ["kv", "/api/kv", "KV.UNAVAILABLE"],
    ["files", "/api/files", "FILES.UNAVAILABLE"],
    ["secrets", "/api/secret", "SEC.UNAVAILABLE"],
  ] as const) {
    it(`unavailable: ["${capability}"] makes it fail with ${expected}`, async () => {
      const t = await open({ ...base, secrets: { apiKey: "abc" }, unavailable: [capability] });
      const res = await t.request(path, { method: capability === "sql" ? "POST" : "GET" });
      expect(await code(res)).toBe(expected);
    });
  }

  it("unavailable: [\"sql\"] also makes KV unavailable", async () => {
    const t = await open({ ...base, unavailable: ["sql"] });
    expect(await code(await t.request("/api/kv"))).toBe("KV.UNAVAILABLE");
  });

  it("setUnavailable flips a capability mid-test: a stored file, then a failing files operation, then back (DEC-0537)", async () => {
    const t = await open();
    expect((await t.request("/api/files", { method: "PUT" })).status).toBe(200);
    expect(await (await t.request("/api/files")).json()).toMatchObject({ name: "x", size: 3 });
    t.setUnavailable(["files"]);
    expect(await code(await t.request("/api/files"))).toBe("FILES.UNAVAILABLE");
    // Shared with apps made by as(); other capabilities still work.
    expect(await code(await t.as(mockUsers.user("u2")).request("/api/files"))).toBe("FILES.UNAVAILABLE");
    expect((await t.request("/api/notes", { method: "POST" })).status).toBe(200);
    t.setUnavailable([]);
    expect(await (await t.request("/api/files")).json()).toMatchObject({ name: "x", size: 3 });
  });

  for (const [capability, path, expected] of [
    ["sql", "/api/notes", "SQL.UNAVAILABLE"],
    ["kv", "/api/kv", "KV.UNAVAILABLE"],
    ["secrets", "/api/secret", "SEC.UNAVAILABLE"],
  ] as const) {
    it(`setUnavailable(["${capability}"]) makes it fail with ${expected} from the next request, and replaces the option's set`, async () => {
      const t = await open({ ...base, secrets: { apiKey: "abc" }, unavailable: ["files"] });
      t.setUnavailable([capability]);
      expect(await code(await t.request(path, { method: capability === "sql" ? "POST" : "GET" }))).toBe(expected);
      expect((await t.request("/api/files")).status).toBe(200);
    });
  }

  it("setUnavailable rejects an unknown capability and a disposed app", async () => {
    const t = await open();
    expect(() => t.setUnavailable(["mail" as "files"])).toThrow(/unknown capability "mail"/);
    await t.dispose();
    expect(() => t.setUnavailable([])).toThrow(/disposed/);
  });

  it("sends the user option's identity, and as() returns an app sending another identity over the same storage", async () => {
    const t = await open({ ...base, user: mockUsers.user("u1") });
    expect(await (await t.request("/api/me")).json()).toEqual({ level: "user", id: "u1", displayName: null });
    const admin = t.as(mockUsers.admin("a1"));
    expect(await (await admin.request("/api/me")).json()).toEqual({ level: "admin", id: "a1", displayName: null });
    await admin.request("/api/notes", { method: "POST" });
    expect(await (await t.request("/api/notes", { method: "POST" })).json()).toEqual({ count: 2 });
    const plain = await open();
    expect(await (await plain.request("/api/me")).json()).toEqual({ level: "anonymous" });
  });

  it("adds the deployment's origin to state-changing requests unless init sets one", async () => {
    const t = await open({ ...base, user: mockUsers.user("u1") });
    expect(await (await t.request("/api/origin")).json()).toEqual({ origin: null });
    const posted = (await (await t.request("/api/origin", { method: "POST" })).json()) as { origin: string };
    expect(posted.origin).toMatch(/^http:\/\/localhost(:\d+)?$/);
    const forged = await t.request("/api/origin", { method: "POST", headers: { origin: "https://evil.example" } });
    expect(await code(forged)).toBe("AUTH.REQUEST_FORGERY");
  });

  it(tag("LOG-AC-001", "with a failing or never-completing log writer, requests still succeed"), async () => {
    for (const logWriter of ["failing", "never-completing"] as const) {
      const t = await open({ ...base, logWriter });
      const res = await t.request("/api/log");
      expect(res.status).toBe(200);
    }
  });

  it(tag("AUTH-AC-003", "loginWithStub keeps the session; grantRole and revokeRole change the level at the next role refresh"), async () => {
    const t = await open({ ...base, stubLoginProvider: true });
    await t.loginWithStub("person-1", { displayName: "P" });
    const level = async () => ((await (await t.request("/api/auth/me")).json()) as { level: string }).level;
    const me = (await (await t.request("/api/auth/me")).json()) as { level: string; id: string; displayName: string };
    expect(me.level).toBe("user");
    expect(me.id).toMatch(/^u_[A-Z2-7]{26}$/i);
    expect(me.displayName).toBe("P");
    await t.grantRole(me.id, "admin");
    expect(await level(), "within PAR-425 the session keeps its level").toBe("user");
    t.clock.advance(REFRESH_DUE_MS);
    expect(await level()).toBe("admin");
    await t.grantRole(me.id, "admin"); // already held: no change
    t.clock.advance(REFRESH_DUE_MS);
    expect(await level()).toBe("admin");
    await t.revokeRole(me.id, "admin");
    t.clock.advance(REFRESH_DUE_MS);
    expect(await level()).toBe("user");
    await t.revokeRole(me.id, "admin"); // not held: no change
    await expect(t.grantRole("u_NOBODY", "admin")).rejects.toThrow(/no account has the user ID/);
  });

  describe("authAppLoginProvider (plan-v0.2.0 §4.1, the fake auth-app binding)", () => {
    const alice = { sub: "cf-sub-alice", role: "user" } as const;
    /** The address the fake auth app holds for alice (made up by TestApp.authApp, DEC-0734). */
    const aliceEmail = authAppIdentity(alice).email;
    const me = async (t: TestApp) => (await (await t.request("/api/auth/me")).json()) as { level: string; id?: string; displayName?: string | null };

    it(tag("AUTH-AC-013", "loginWithAuthApp signs in through /start and the callback as a cf-account user, with no display name and no email"), async () => {
      const t = await open({ ...base, authAppLoginProvider: true });
      const login = await t.request("/api/auth/login");
      const start = new URL(login.headers.get("location") ?? "");
      expect(`${start.origin}${start.pathname}`).toBe("https://auth-app.test/start");
      expect(start.searchParams.get("app")).toBe(`${app.definition.name}-local`);
      expect(start.searchParams.get("return")).toBe("http://localhost:8787/api/auth/callback");
      await t.loginWithAuthApp(alice);
      const body = await (await t.request("/api/auth/me")).text();
      expect(JSON.parse(body)).toStrictEqual({ level: "user", id: await deriveUserId("cf-account", alice.sub), displayName: null });
      expect(aliceEmail).toMatch(/@/);
      expect(body).not.toContain(aliceEmail);
      expect(body).not.toContain("@");
      expect(t.authApp.calls.redeem).toBe(1);
    });

    it(tag("AUTH-AC-015", "within PAR-425 no role call; after it exactly one; grantRole, revokeRole and the fake's setRole show at the refresh"), async () => {
      const t = await open({ ...base, authAppLoginProvider: true });
      await t.loginWithAuthApp(alice);
      const { id } = await me(t);
      await t.grantRole(id ?? "", "admin");
      expect((await me(t)).level).toBe("user");
      expect(t.authApp.calls.role).toBe(0);
      t.clock.advance(REFRESH_DUE_MS);
      expect((await me(t)).level).toBe("admin");
      expect(t.authApp.calls.role).toBe(1);
      expect((await me(t)).level).toBe("admin");
      expect(t.authApp.calls.role, "the refreshed session is kept").toBe(1);
      await t.revokeRole(id ?? "", "admin");
      t.authApp.setRole(alice.sub, null);
      t.clock.advance(REFRESH_DUE_MS);
      expect(await me(t)).toStrictEqual({ level: "anonymous" });
    });

    it(tag("AUTH-AC-012", "when every try fails the session ends; the retry delays elapse on the test's clock"), async () => {
      const t = await open({ ...base, authAppLoginProvider: true });
      await t.loginWithAuthApp({ ...alice, role: "admin" });
      t.clock.advance(REFRESH_DUE_MS);
      t.authApp.setUnavailable(true);
      const before = t.clock.now();
      expect(await me(t)).toStrictEqual({ level: "anonymous" });
      expect(t.authApp.calls.role).toBe(3);
      expect(t.clock.now() - before).toBeGreaterThanOrEqual(400);
      t.authApp.setUnavailable(false);
      expect(await me(t), "the cleared session stays ended").toStrictEqual({ level: "anonymous" });
      expect(t.logs().filter((e) => e.component === "AUTH").map((e) => e.message)).toStrictEqual(["role refresh failed (unknown); session ended"]);
    });

    it("cannot be combined with the stub or the user option, and has no mock", async () => {
      await expect(createTestApp(app, { ...base, authAppLoginProvider: true, stubLoginProvider: true })).rejects.toThrow(/cannot be combined/);
      await expect(createTestApp(app, { ...base, authAppLoginProvider: true, user: mockUsers.user() })).rejects.toThrow(/cannot be combined/);
      const t = await open({ ...base, authAppLoginProvider: true });
      expect(() => t.as(mockUsers.user())).toThrow(/auth-app login provider/);
      const mock = await open();
      expect(() => mock.authApp).toThrow(/authAppLoginProvider/);
      await expect(mock.loginWithAuthApp(alice)).rejects.toThrow(/authAppLoginProvider/);
    });
  });

  it("grantRole and revokeRole throw with the authentication mock", async () => {
    const t = await open();
    await expect(t.grantRole("mock-user", "admin")).rejects.toThrow(/needs a real login provider/);
    await expect(t.revokeRole("mock-user", "admin")).rejects.toThrow(/needs a real login provider/);
  });

  it("a framework section with admins or users makes createTestApp throw, as the build does (DEC-0525)", async () => {
    for (const framework of [{ admins: [] }, { users: ["u_X"] }]) {
      await expect(createTestApp(app, { config: { title: "t", framework } })).rejects.toThrow(/unknown field "framework\.(admins|users)"/);
    }
  });

  it("loginWithStub with a stub failure leaves no session", async () => {
    const t = await open({ ...base, stubLoginProvider: true });
    await t.loginWithStub("person-2", { stubFailure: "refused" }).catch(() => undefined);
    expect(await (await t.request("/api/auth/me")).json()).toEqual({ level: "anonymous" });
  });

  it("keeps only a loginWithStub or loginWithAuthApp session (local.md, DEC-0193): a mock-login response's session cookie is not sent on later requests", async () => {
    const t = await open();
    const login = await t.request("/api/auth/mock-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ level: "user" }) });
    expect(login.status).toBe(204);
    const session = login.headers.getSetCookie().find((line) => line.startsWith("session_local=") && !line.startsWith("session_local=;"))?.split(";")[0];
    expect(session, "mock-login set a session cookie").toBeDefined();
    expect(await (await t.request("/api/auth/me")).json()).toEqual({ level: "anonymous" });
    // The cookie itself is a valid session: sent explicitly, it is used.
    expect(await (await t.request("/api/auth/me", { headers: { cookie: session as string } })).json()).toMatchObject({ level: "user" });
  });

  it("without the stub, the mock-login route is installed; with the stub it is not", async () => {
    const mock = await open();
    const res = await mock.request("/api/auth/mock-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ level: "user" }) });
    expect(res.status).toBe(204);
    const stub = await open({ ...base, stubLoginProvider: true });
    const none = await stub.request("/api/auth/mock-login", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(none.status).toBe(404);
  });

  it("refuses URLs on any other origin or protocol before the app sees them (root cause F-02 entry 2 revised)", async () => {
    const t = await open({ ...base, user: mockUsers.admin("a1") });
    const refused = /is not the app's origin \(http:\/\/localhost:8787\); the test app sends requests only to the app\. Send requests to other hosts, such as a cloud upload or download ticket's url, with fetch\./;
    const admin = t.as(mockUsers.admin("a1"));
    for (const target of [
      "https://acct.r2.cloudflarestorage.com/api/me",
      "//other.example/api/me",
      "/\\other.example/api/me",
      "https://localhost:8787/api/me",
      "blob:http://localhost:8787/api/me",
    ]) {
      await expect(admin.request(target), target).rejects.toThrow(refused);
    }
    const posted = admin.request("//other.example/api/notes", { method: "POST" });
    await expect(posted).rejects.toThrow(refused);
    expect(await (await admin.request("/api/notes", { method: "POST" })).json()).toEqual({ count: 1 });
    expect(await (await admin.request("http://localhost:8787/api/me")).json()).toEqual({ level: "admin", id: "a1", displayName: null });
    expect(await (await admin.request("HTTP://LOCALHOST:8787/api/me")).json()).toEqual({ level: "admin", id: "a1", displayName: null });
  });

  it("rejects an app whose name breaks the app-name rule", async () => {
    const bad = defineApp({ name: "bad-name", config: {}, secrets: [], tables: {}, routes: () => undefined });
    await expect(createTestApp(bad)).rejects.toThrow(FrameworkError);
  });

  it("dispose discards the storage; requests afterwards fail", async () => {
    const t = await createTestApp(app, base);
    await t.request("/api/notes", { method: "POST" });
    await t.dispose();
    await expect(t.request("/api/notes", { method: "POST" })).rejects.toThrow(/disposed/);
  });
});

// Root cause 2026-10-20-testing-dev-registry.md: a test app never joins Miniflare's dev registry.
// Each test points WRANGLER_REGISTRY_PATH at a scratch registry (never the host's) holding live
// foreign entries; a test app must neither write there, nor loop on a foreign entry under a past
// clock, nor delete foreign entries under a future clock. These tests are also the guard for the
// fix's dependence on Wrangler reading WRANGLER_REGISTRY_PATH before its first await.
/** PAR-250: a session lasts 12 hours. */
const SESSION_LIFETIME_MS = 12 * 60 * 60 * 1000;

describe("TestApp.clock drives the app's clock (CORE-REQ-008)", { timeout: 60_000 }, () => {
  const now = async (t: TestApp): Promise<number> => ((await (await t.request("/api/now")).json()) as { now: number }).now;

  it(tag("CORE-AC-009", "in-process: c.var.clock follows TestApp.clock; advance moves it forward and set moves it to any time"), async () => {
    const t = await open();
    const start = await now(t);
    expect(Math.abs(start - Date.now())).toBeLessThan(5_000);
    t.clock.advance(86_400_000);
    const later = await now(t);
    expect(later - start).toBeGreaterThanOrEqual(86_400_000);
    expect(later - start).toBeLessThan(86_400_000 + 5_000);
    expect(Math.abs(later - t.clock.now())).toBeLessThan(5_000);
    const leapDay = Date.UTC(2028, 1, 29, 23, 59, 59);
    t.clock.set(leapDay);
    expect(Math.abs((await now(t)) - leapDay)).toBeLessThan(5_000);
    t.clock.set(new Date(Date.UTC(2020, 0, 1)));
    expect(Math.abs((await now(t)) - Date.UTC(2020, 0, 1))).toBeLessThan(5_000);
  });

  it(tag("CORE-AC-009", "in-process: c.var.clock and TestApp.clock follow the runner's fake Date"), async () => {
    const t = await open();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.UTC(2030, 5, 1));
      expect(await now(t)).toBe(Date.UTC(2030, 5, 1));
      t.clock.advance(1_000);
      expect(await now(t)).toBe(Date.UTC(2030, 5, 1) + 1_000);
      expect(t.clock.now()).toBe(Date.UTC(2030, 5, 1) + 1_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it(tag("CORE-AC-009", "in-process: a session ends when TestApp.clock passes its lifetime (AUTH reads the same clock)"), async () => {
    const t = await open();
    const login = await t.request("/api/auth/mock-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ level: "user", id: "u_clock" }) });
    expect(login.status).toBe(204);
    const cookie = (login.headers.getSetCookie().find((c) => c.startsWith("session_local=")) ?? "").split(";")[0] ?? "";
    expect(cookie).not.toBe("");
    const me = async (): Promise<unknown> => (await t.request("/api/me", { headers: { cookie } })).json();
    expect(await me()).toMatchObject({ level: "user", id: "u_clock" });
    t.clock.advance(SESSION_LIFETIME_MS - 60_000);
    expect(await me()).toMatchObject({ level: "user", id: "u_clock" });
    t.clock.advance(120_000);
    expect(await me()).toEqual({ level: "anonymous" });
  });

  it("set refuses a time that is not a finite number or a valid Date, and advance a negative or non-finite step", async () => {
    const t = await open();
    expect(() => t.clock.set(Number.NaN)).toThrow(/finite/);
    expect(() => t.clock.set(new Date("not a date"))).toThrow(/finite|valid/);
    expect(() => t.clock.advance(-1)).toThrow(/forward|negative|set/);
    expect(() => t.clock.advance(Number.POSITIVE_INFINITY)).toThrow(/finite/);
  });
});

describe("createTestApp and the dev registry", { timeout: 60_000 }, () => {
  let registry: string;
  let warnings: number;
  const onWarning = (warning: Error): void => {
    if (warning.name === "TimeoutOverflowWarning") warnings += 1;
  };

  beforeEach(() => {
    registry = mkdtempSync(join(tmpdir(), "testapp-registry-"));
    vi.stubEnv("WRANGLER_REGISTRY_PATH", registry);
    warnings = 0;
    process.on("warning", onWarning);
  });

  afterEach(() => {
    process.off("warning", onWarning);
    vi.useRealTimers();
    vi.unstubAllEnvs();
    rmSync(registry, { recursive: true, force: true });
  });

  function plant(...names: string[]): void {
    for (const name of names) writeFileSync(join(registry, name), JSON.stringify({ instanceId: "foreign-process" }));
  }

  function snapshot(): Record<string, { mtimeMs: number; content: string }> {
    const entries: Record<string, { mtimeMs: number; content: string }> = {};
    for (const name of readdirSync(registry).sort()) {
      const file = join(registry, name);
      entries[name] = { mtimeMs: statSync(file).mtimeMs, content: readFileSync(file, "utf8") };
    }
    return entries;
  }

  /** Creates a test app, checks the variable is restored, makes one request, and returns the registry while the app is live. */
  async function liveRegistry(): Promise<ReturnType<typeof snapshot>> {
    const t = await createTestApp(app, base);
    try {
      expect(process.env.WRANGLER_REGISTRY_PATH).toBe(registry);
      expect((await t.request("/api/hello")).status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 50));
      return snapshot();
    } finally {
      await t.dispose();
    }
  }

  it("with the real clock, writes no entry of its own to the registry", async () => {
    plant("someone-elses-worker");
    const planted = snapshot();
    expect(await liveRegistry()).toEqual(planted);
    expect(snapshot()).toEqual(planted);
  });

  it("with Date faked into the past, does not loop on a live foreign entry of the same name", async () => {
    plant("test-app", "someone-elses-worker");
    const planted = snapshot();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-01T12:00:00Z"));
    const live = await liveRegistry();
    expect(warnings).toBe(0);
    expect(live).toEqual(planted);
    expect(snapshot()).toEqual(planted);
  });

  it("with Date faked into the future, does not delete other processes' live entries", async () => {
    plant("test-app", "someone-elses-worker");
    const planted = snapshot();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
    expect(await liveRegistry()).toEqual(planted);
    expect(snapshot()).toEqual(planted);
  });
});
