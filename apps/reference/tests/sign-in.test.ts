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
