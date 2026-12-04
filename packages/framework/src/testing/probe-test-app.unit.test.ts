/**
 * Evaluator's cases (WP-12 test-case author; testing.d.ts `probeTestApp`, DEC-0911): the in-process
 * probe client over a real test app (workerd), so one probe file means the same under `verify` as
 * under `probe`. Edge cases: GET signed out (the route sees the anonymous level); HEAD answers with
 * no body; a URL on another origin is refused; an unsafe method never reaches a state-changing
 * route (the row count is unchanged). Not applicable: boundaries, paging, time, concurrency (the
 * client keeps no state).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defineApp, defineTable, id, newId, text } from "../index.js";
import { mockUsers } from "../auth/testing.js";
import { probeTestApp } from "./probe.js";
import { createTestApp, type TestApp } from "./test-app.js";

const rows = defineTable("rows", { id: id(), title: text() });

const app = defineApp({
  name: "probeunit",
  config: {},
  secrets: [],
  tables: { rows },
  routes: (api) => {
    api.get("/hello", (c) => c.json({ greeting: "hi" }));
    api.get("/me", (c) => c.json({ level: c.var.user.level }));
    api.get("/count", async (c) => c.json({ count: (await c.var.sql.select().from(rows)).length }));
    api.post("/rows", async (c) => {
      await c.var.sql.insert(rows).values({ id: newId(), title: "r" });
      return c.json({ ok: true });
    });
  },
});

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp(app);
}, 120_000);
afterAll(async () => {
  await t.dispose();
});

describe("evaluator: probeTestApp over a real test app", () => {
  it("GET reaches the app; HEAD answers with no body", async () => {
    const probe = probeTestApp(t);
    const get = await probe.request("/api/hello");
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({ greeting: "hi" });
    const head = await probe.request("/api/hello", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  it("an anonymous test app's probe is signed out", async () => {
    const res = await probeTestApp(t).request("/api/me");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ level: "anonymous" });
  });

  it("refuses a URL on another origin", async () => {
    await expect(probeTestApp(t).request("https://evil.example/api/hello")).rejects.toThrow(/evil\.example/);
  });

  it("an unsafe method never reaches a state-changing route", async () => {
    await expect(probeTestApp(t).request("/api/rows", { method: "POST" as never })).rejects.toThrow(/only GET and HEAD/);
    const res = await t.request("/api/count");
    expect(await res.json()).toEqual({ count: 0 });
  });
});

/**
 * A signed-in test app is refused (WP-12 evaluation N-4, bead ca-cvw.40, DEC-0975; Q3-15: the probe is
 * anonymous). Edge cases: signed in through as(), through the user option, through loginWithStub and
 * through loginWithAuthApp; the refusal comes before the app sees the request (no log entry); a login
 * after probeTestApp was called is refused too (the check is at the request); after the session ends
 * (logout) the same test app is anonymous again and is accepted; the anonymous app an as() app came
 * from stays accepted, and so does as(mockUsers.anonymous). Not applicable: boundaries, paging, time.
 */
describe("probeTestApp refuses a signed-in test app (N-4)", () => {
  it("refuses a test app made with as(), before the app sees the request", async () => {
    const before = t.logs().length;
    await expect(probeTestApp(t.as(mockUsers.user("u1"))).request("/api/me")).rejects.toThrow(/GET \/api\/me refused: .*signed out.*anonymous test app/);
    await expect(probeTestApp(t.as(mockUsers.admin("a1"))).request("/api/hello", { method: "HEAD" })).rejects.toThrow(/HEAD \/api\/hello refused/);
    expect(t.logs().length).toBe(before);
    const res = await probeTestApp(t).request("/api/me");
    expect(await res.json()).toEqual({ level: "anonymous" });
  });

  it("accepts a test app made with as(mockUsers.anonymous): it is signed out", async () => {
    const res = await probeTestApp(t.as(mockUsers.anonymous)).request("/api/me");
    expect(await res.json()).toEqual({ level: "anonymous" });
  });

  it("refuses a test app created with the user option", async () => {
    const signedIn = await createTestApp(app, { user: mockUsers.user("u2") });
    try {
      await expect(probeTestApp(signedIn).request("/api/me")).rejects.toThrow(/signed out.*anonymous test app/);
    } finally {
      await signedIn.dispose();
    }
  }, 120_000);

  it("refuses a test app signed in with loginWithStub, also when the login came after probeTestApp; accepts it again after logout", async () => {
    const stub = await createTestApp(app, { stubLoginProvider: true });
    try {
      const probe = probeTestApp(stub);
      expect(await (await probe.request("/api/me")).json()).toEqual({ level: "anonymous" });
      await stub.loginWithStub("person-1");
      expect(await (await stub.request("/api/me")).json()).toEqual({ level: "user" });
      await expect(probe.request("/api/me")).rejects.toThrow(/signed out.*anonymous test app/);
      await expect(probeTestApp(stub).request("/api/me")).rejects.toThrow(/signed out/);
      await stub.request("/api/auth/logout", { method: "POST" });
      expect(await (await probe.request("/api/me")).json()).toEqual({ level: "anonymous" });
    } finally {
      await stub.dispose();
    }
  }, 120_000);

  it("refuses a test app signed in with loginWithAuthApp", async () => {
    const authApp = await createTestApp(app, { authAppLoginProvider: true });
    try {
      await authApp.loginWithAuthApp({ sub: "alice", role: "user" });
      await expect(probeTestApp(authApp).request("/api/me")).rejects.toThrow(/signed out.*anonymous test app/);
    } finally {
      await authApp.dispose();
    }
  }, 120_000);
});
