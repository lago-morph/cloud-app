/**
 * E2E-078 — App-verified sign-in and sign-out, browser part (project e2e-ui; Where of this part:
 * Local; DEC-0939). What only a browser shows: the sign-in form posts from the page's own origin,
 * the browser keeps the session cookie the app's `signIn` issued (HttpOnly, so page scripts cannot
 * read it; SameSite=Lax), a reload stays signed in, and a failed sign-in shows the app's page and
 * sets no cookie. The API cases are in E2E-077-E2E-078-sign-in-modes.spec.ts.
 *
 * Runs a copy of `apps/reference` with `auth: "app"` under its own `dev`.
 * Edge cases: a wrong password first (no cookie), then the right one; a reload; the other
 * prompts are covered by the API part (resources/edge-cases.md).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, tag, target } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { copyApp, randomSuffix, removeDir, setSecret } from "./support/apps.js";
import { REFERENCE_DIR, startDev, type DevServer } from "./support/process.js";

test.skip(target().target !== "local", "the browser part of E2E-078 runs locally (its Where); the cloud part is API-only");

let copy: string | undefined;
let dev: DevServer | undefined;

test.beforeAll(async () => {
  test.setTimeout(10 * 60_000);
  copy = copyApp(REFERENCE_DIR, "e2e078ui");
  writeFileSync(join(copy, "src", "server", "auth-mode.ts"), 'import type { AuthMode } from "@lago-morph/prototype-framework";\nexport const AUTH_MODE: AuthMode = "app";\n');
  await setSecret(copy, "local", "local", "apiKey", "e2e078-not-a-real-secret");
  dev = await startDev(copy);
});

test.afterAll(async () => {
  await dev?.stop();
  if (copy !== undefined) removeDir(copy);
});

test(tag("E2E-078", "browser: the sign-in form signs in, the session cookie is HttpOnly and SameSite=Lax, a reload stays signed in; a wrong password sets no cookie"), async ({ page, context }) => {
  if (dev === undefined) throw new Error("dev did not start");
  const origin = dev.origin;
  const username = `ui${randomSuffix(3)}`;
  const api = createClient({ baseUrl: origin });
  api.expectStatus(await api.post("/api/ref/accounts", { username, password: "password-ui", displayName: "Ui Ü" }), 201);

  await page.goto(`${origin}/signin`);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("password-wrong");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Sign-in failed.");
  expect((await context.cookies(origin)).filter((c) => c.name === "session_local")).toEqual([]);

  await page.goto(`${origin}/signin`);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("password-ui");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${origin}/status`);
  const session = (await context.cookies(origin)).find((c) => c.name === "session_local");
  expect(session, "the browser keeps the session cookie").toBeDefined();
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe("Lax");
  expect(await page.evaluate(() => document.cookie), "page scripts cannot read the session").not.toContain("session_local");

  const me = async () => page.evaluate(async () => (await (await fetch("/api/auth/me")).json()) as unknown);
  expect(await me()).toEqual({ level: "user", id: username, displayName: "Ui Ü" });
  await page.reload();
  expect(await me(), "a reload stays signed in").toEqual({ level: "user", id: username, displayName: "Ui Ü" });
});
