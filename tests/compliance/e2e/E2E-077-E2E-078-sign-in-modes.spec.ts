/**
 * E2E-077 — An app with no sign-in, and E2E-078 — App-verified sign-in and sign-out (Where: Local,
 * cloud; docs/acceptance/e2e-scenarios.md; DEC-0934…DEC-0939). API part (project e2e-api); the
 * browser part of E2E-078 is E2E-078-ui.spec.ts.
 *
 * Each runs a copy of `apps/reference` with `src/server/auth-mode.ts` set to `"none"` (E2E-077) or
 * `"app"` (E2E-078), ROUTES.md "App-verified sign-in":
 * - Local: each copy under its own `dev` (the clock moves, so the run's shared local app is never used);
 * - Cloud: each copy deployed to its own `test-<random>` stage and removed afterwards (one database
 *   at a time, under the stage guards).
 *
 * Edge cases (resources/edge-cases.md):
 * - boundaries: no account; one account; the session just before and just past PAR-250 (local, on
 *   the test controls' clock); the app's lockout at exactly its limit;
 * - text: a username that is a prefix of another (two accounts); a non-ASCII display name; a
 *   username the app refuses (upper case) at sign-up;
 * - order and time: sign in, sign out, sign in again; expiry (local only: a cloud stage has real time);
 * - access: anonymous, user, admin (the app's own list), another user's session after a sign-out;
 * - repetition: two sign-ins in a row; a copied session cookie stays valid after sign-out (DEC-0028,
 *   stated as it is); a replayed cross-origin sign-in;
 * - failures: wrong password, unknown user (one answer); cross-origin sign-in and sign-out (403,
 *   nothing set, the password never checked); local versus cloud: the same checks on both, except
 *   expiry (local) and the deploy output (cloud: no auth-app step or return URL).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, newTestStage, tag, target, type HttpResponse } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { localTestControls } from "@lago-morph/prototype-framework/testing";
import { copyApp, deployStage, randomSuffix, removeDir, removeStage, setSecret, withE2EStages } from "./support/apps.js";
import { REFERENCE_DIR, startDev, tail, type DevServer } from "./support/process.js";

const SESSION_MS = 12 * 60 * 60 * 1000;
const SLACK_MS = 60_000;
const SECRET = "e2e077-not-a-real-secret";

/** A copy of the reference app in sign-in mode `mode`. */
function copyWithMode(mode: "app" | "none", label: string): string {
  const dir = copyApp(REFERENCE_DIR, label);
  writeFileSync(join(dir, "src", "server", "auth-mode.ts"), `import type { AuthMode } from "@lago-morph/prototype-framework";\nexport const AUTH_MODE: AuthMode = ${JSON.stringify(mode)};\n`);
  return dir;
}

function sessionLine(res: HttpResponse): string | undefined {
  return res.headers.getSetCookie().find((line) => /^(__Host-session|session_local)=[^;]+/.test(line) && !/max-age=0/i.test(line));
}

// --- E2E-077: no sign-in -------------------------------------------------------------------------

async function checkNoSignIn(origin: string): Promise<void> {
  const api = createClient({ baseUrl: origin });
  // Nothing auth-related is registered: every framework sign-in route is the app's 404.
  for (const path of ["/api/auth/login", "/api/auth/me", "/api/auth/callback?code=x&state=y"]) api.expectError(await api.get(path), 404, "HTTP.NOT_FOUND");
  for (const path of ["/api/auth/logout", "/api/auth/mock-login"]) api.expectError(await api.post(path, { level: "admin" }), 404, "HTTP.NOT_FOUND");
  // Every request is anonymous, guards answer 401.
  expect(api.expectStatus(await api.get("/api/ref/me"), 200).json()).toEqual({ user: { level: "anonymous" } });
  api.expectError(await api.get("/api/levels/user"), 401, "AUTH.UNAUTHENTICATED");
  api.expectError(await api.get("/api/levels/admin"), 401, "AUTH.UNAUTHENTICATED");
  // The session API is refused; the forgery check still covers the app's sign-in routes.
  api.expectError(await api.post("/api/ref/signin", { username: "nobody", password: "whatever-1" }, { origin: "https://evil.example" }), 403, "AUTH.REQUEST_FORGERY");
  api.expectError(await api.post("/api/ref/signout", undefined, { origin: false }), 403, "AUTH.REQUEST_FORGERY");
  api.expectError(await api.post("/api/ref/signout"), 500, "CORE.MISCONFIGURED");
  // A cookie named like the framework's session changes nothing.
  const forged = await api.get("/api/ref/me", { headers: { cookie: "__Host-session=forged; session_local=forged" } });
  expect(forged.json()).toEqual({ user: { level: "anonymous" } });
}

// --- E2E-078: app-verified sign-in ---------------------------------------------------------------

interface SignInRun {
  readonly origin: string;
  /** Moves the app's clock (local only). */
  readonly advance?: (ms: number) => Promise<void>;
}

async function checkAppVerified(run: SignInRun): Promise<void> {
  const suffix = randomSuffix(3);
  const ann = `ann${suffix}`;
  const anna = `anna${suffix}`;
  const anon = createClient({ baseUrl: run.origin });

  // Sign up (the app's route): the app's own validation first.
  anon.expectStatus(await anon.post("/api/ref/accounts", { username: ann, password: "password-ann", displayName: "Ann Ñ" }), 201);
  anon.expectStatus(await anon.post("/api/ref/accounts", { username: anna, password: "password-anna" }), 201);
  anon.expectStatus(await anon.post("/api/ref/accounts", { username: `Upper${suffix}`, password: "password-x" }), 400);
  anon.expectError(await anon.post("/api/ref/accounts", { username: ann, password: "password-other" }), 409, "HTTP.CONFLICT");

  // Happy path: sign in, the framework's session, its cookie and no-store.
  const browser = createClient({ baseUrl: run.origin });
  const signedIn = browser.expectStatus(await browser.post("/api/ref/signin", { username: ann, password: "password-ann" }), 200);
  expect(signedIn.json()).toEqual({ user: { level: "user", id: ann, displayName: "Ann Ñ" } });
  expect(signedIn.headers.get("cache-control")).toBe("no-store");
  const line = sessionLine(signedIn) ?? "";
  expect(line).toMatch(/; HttpOnly/i);
  expect(line).toMatch(/; SameSite=Lax/i);
  expect(line).toMatch(new RegExp(`; Max-Age=${SESSION_MS / 1000}`));
  expect(browser.expectStatus(await browser.get("/api/auth/me"), 200).json()).toEqual({ level: "user", id: ann, displayName: "Ann Ñ" });
  browser.expectStatus(await browser.get("/api/levels/user"), 200);
  browser.expectError(await browser.get("/api/levels/admin"), 403, "AUTH.FORBIDDEN");
  // A state-changing request with the app's session needs the public origin (AUTH-REQ-007).
  browser.expectError(await browser.post("/api/levels/user", undefined, { origin: "https://evil.example" }), 403, "AUTH.REQUEST_FORGERY");
  browser.expectStatus(await browser.post("/api/levels/user"), 200);
  // There is no framework login route in this mode.
  anon.expectError(await anon.get("/api/auth/login"), 404, "HTTP.NOT_FOUND");

  // Expected errors: a wrong password and an unknown name get one answer, set nothing, no-store.
  for (const body of [{ username: ann, password: "password-wrong" }, { username: `nobody${suffix}`, password: "password-ann" }, { username: ann.slice(0, -1), password: "password-ann" }]) {
    const res = anon.expectStatus(await anon.post("/api/ref/signin", body), 401);
    expect(res.json()).toMatchObject({ message: "wrong username or password" });
    expect(sessionLine(res)).toBeUndefined();
    expect(res.headers.get("cache-control")).toBe("no-store");
  }

  // A cross-origin sign-in never reaches the password check: refused, nothing set, no lockout.
  for (let i = 0; i < 6; i += 1) {
    const forged = anon.expectError(await anon.post("/api/ref/signin", { username: anna, password: "password-wrong" }, { origin: "https://evil.example" }), 403, "AUTH.REQUEST_FORGERY");
    expect(sessionLine(forged)).toBeUndefined();
    expect(forged.headers.get("cache-control")).toBe("no-store");
  }
  anon.expectError(await anon.post("/api/ref/signin", { username: anna, password: "password-anna" }, { origin: false }), 403, "AUTH.REQUEST_FORGERY");

  // Admin from the app's own list: the mock bootstraps the first admin on local and test stages.
  const bootstrap = await createClient({ baseUrl: run.origin }).as("admin", { id: `e2e078-boot-${suffix}` });
  bootstrap.expectStatus(await bootstrap.post("/api/ref/admins", { username: anna }), 204);
  const annaClient = createClient({ baseUrl: run.origin });
  expect(annaClient.expectStatus(await annaClient.post("/api/ref/signin", { username: anna, password: "password-anna" }), 200).json()).toEqual({ user: { level: "admin", id: anna, displayName: null } });
  annaClient.expectStatus(await annaClient.get("/api/levels/admin"), 200);
  // Another user's session is unaffected.
  browser.expectError(await browser.get("/api/levels/admin"), 403, "AUTH.FORBIDDEN");

  // The app's lockout at exactly its limit (5 wrong passwords), then the right one is 429.
  const locker = createClient({ baseUrl: run.origin });
  const lockName = `lock${suffix}`;
  locker.expectStatus(await locker.post("/api/ref/accounts", { username: lockName, password: "password-lock" }), 201);
  for (let i = 0; i < 5; i += 1) locker.expectStatus(await locker.post("/api/ref/signin", { username: lockName, password: "password-wrong" }), 401);
  locker.expectStatus(await locker.post("/api/ref/signin", { username: lockName, password: "password-lock" }), 429);

  // Sign-out: cross-origin refused (the session stays), then signed out; signing in again works.
  const copiedCookie = Object.entries(browser.cookies()).map(([k, v]) => `${k}=${v}`).join("; ");
  browser.expectError(await browser.post("/api/ref/signout", undefined, { origin: "https://evil.example" }), 403, "AUTH.REQUEST_FORGERY");
  expect(browser.expectStatus(await browser.get("/api/ref/me"), 200).json()).toMatchObject({ user: { level: "user", id: ann } });
  const out = browser.expectStatus(await browser.post("/api/ref/signout"), 204);
  expect(out.headers.get("cache-control")).toBe("no-store");
  expect(browser.expectStatus(await browser.get("/api/ref/me"), 200).json()).toEqual({ user: { level: "anonymous" } });
  // Sessions are stateless (DEC-0028): a copy of the cookie taken before sign-out still works until it expires.
  const copied = await anon.get("/api/ref/me", { headers: { cookie: copiedCookie } });
  expect(copied.json()).toMatchObject({ user: { level: "user", id: ann } });
  browser.expectStatus(await browser.post("/api/ref/signin", { username: ann, password: "password-ann" }), 200);

  // Expiry on the app's clock (local only): just before PAR-250 signed in, just past anonymous.
  if (run.advance !== undefined) {
    await run.advance(SESSION_MS - SLACK_MS);
    expect(browser.expectStatus(await browser.get("/api/ref/me"), 200).json()).toMatchObject({ user: { level: "user", id: ann } });
    await run.advance(2 * SLACK_MS);
    expect(browser.expectStatus(await browser.get("/api/ref/me"), 200).json()).toEqual({ user: { level: "anonymous" } });
    browser.expectError(await browser.get("/api/levels/user"), 401, "AUTH.UNAUTHENTICATED");
  }
}

if (target().target === "local") {
  test.describe("E2E-077 and E2E-078 local", () => {
    const copies: string[] = [];
    const servers: DevServer[] = [];

    test.afterAll(async () => {
      for (const server of servers) await server.stop();
      for (const dir of copies) removeDir(dir);
    });

    async function devCopy(mode: "app" | "none", label: string): Promise<DevServer> {
      const dir = copyWithMode(mode, label);
      copies.push(dir);
      await setSecret(dir, "local", "local", "apiKey", SECRET);
      const server = await startDev(dir);
      servers.push(server);
      return server;
    }

    test(tag("E2E-077", "local: an app with auth none has no sign-in routes, every request is anonymous, and the forgery check still guards its sign-in routes"), async () => {
      test.setTimeout(10 * 60_000);
      const dev = await devCopy("none", "e2e077");
      await checkNoSignIn(dev.origin);
    });

    test(tag("E2E-078", "local: app-verified sign-up, sign-in, levels from the app's admin list, expected errors, cross-origin refusals, lockout, sign-out and expiry on the app's clock"), async () => {
      test.setTimeout(10 * 60_000);
      const dev = await devCopy("app", "e2e078");
      const controls = localTestControls(dev.origin);
      await controls.clock.useRealTime();
      try {
        await checkAppVerified({ origin: dev.origin, advance: async (ms) => void (await controls.clock.advance(ms)) });
      } finally {
        await controls.clock.useRealTime();
      }
    });
  });
} else {
  test(tag("E2E-077", "cloud: deploy of an app with auth none on its own test stage: no auth-app step, no sign-in routes, every request anonymous"), async () => {
    test.setTimeout(60 * 60_000);
    await withE2EStages(1, "E2E-077 (auth none on its own stage)", async () => {
      const t = target();
      const stage = newTestStage();
      const dir = copyWithMode("none", "e2e077");
      try {
        const deployed = await deployStage(dir, t.target, stage, { apiKey: SECRET });
        expect(deployed.output).not.toMatch(/auth app|return URL|\/api\/auth\/callback/i);
        await checkNoSignIn(deployed.origin);
      } finally {
        const removed = await removeStage(dir, t.target, stage);
        removeDir(dir);
        expect(removed.status, `remove --stage ${stage}:\n${tail(removed.output)}`).toBe(0);
      }
    });
  });

  test(tag("E2E-078", "cloud: app-verified sign-in, levels, expected errors, cross-origin refusals, lockout and sign-out on a deployed test stage's origin"), async () => {
    test.setTimeout(60 * 60_000);
    await withE2EStages(1, "E2E-078 (auth app on its own stage)", async () => {
      const t = target();
      const stage = newTestStage();
      const dir = copyWithMode("app", "e2e078");
      try {
        const deployed = await deployStage(dir, t.target, stage, { apiKey: SECRET });
        await checkAppVerified({ origin: deployed.origin });
      } finally {
        const removed = await removeStage(dir, t.target, stage);
        removeDir(dir);
        expect(removed.status, `remove --stage ${stage}:\n${tail(removed.output)}`).toBe(0);
      }
    });
  });
}

