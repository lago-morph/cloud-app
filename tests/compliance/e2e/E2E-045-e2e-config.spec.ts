/**
 * E2E-045 — The app's e2e layer on the framework's Playwright configuration (Where: Local).
 *
 * "In a copy of the template, whose playwright.config.ts is the framework's defineE2eConfig call:
 * 1. Run its e2e-api and e2e-ui projects with the pinned browser installed. 2. Switch the copy to
 * both device classes and run --project e2e-ui with APP_E2E_BROWSER naming a Chromium executable on
 * the machine, while the pinned browsers' directory (PLAYWRIGHT_BROWSERS_PATH) is empty. 3. With the
 * browsers' directory empty and no override, run e2e-api and e2e-ui again." (Pass lines: see each test.)
 *
 * The copy sits under `.framework/e2e/` (copyApp), so the tree stays clean and its local data is its
 * own; it resolves the framework and Playwright through the repository's node_modules. The override
 * executable is the full Chromium build Playwright installed (`chromium.executablePath()`), which
 * the pinned headless runs do not use, so step 2 really runs on the override. Each step starts its
 * own `dev` through the config's webServer.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { tag } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { copyApp, removeDir } from "./support/apps.js";
import { REPO_ROOT, TEMPLATE_DIR, run, tail, type RunResult } from "./support/process.js";

const PLAYWRIGHT = join(REPO_ROOT, "node_modules", "@playwright", "test", "cli.js");
const RUN_MS = 6 * 60_000;

let appDir: string;
let emptyBrowsers: string;

/** `playwright test <args>` in the copy, with the given extra environment (APP_E2E_PORT is the config's own). */
function playwright(args: readonly string[], env: Readonly<Record<string, string | undefined>> = {}): Promise<RunResult> {
  // The outer Playwright worker's own variables (TEST_*, PW_*, PLAYWRIGHT_* but the browsers path) must not reach the inner run.
  const base: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:TEST_|PW_|APP_E2E_)|^PLAYWRIGHT_(?!BROWSERS_PATH$)/.test(k)));
  base["CI"] = "1";
  return run(process.execPath, [PLAYWRIGHT, "test", "--reporter=list", ...args], { cwd: appDir, env: { ...base, ...env }, timeoutMs: RUN_MS });
}

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  appDir = copyApp(TEMPLATE_DIR, "e2e045");
  emptyBrowsers = mkdtempSync(join(tmpdir(), "e2e045-browsers-"));
});

test.afterAll(() => {
  if (appDir !== undefined) removeDir(appDir);
  if (emptyBrowsers !== undefined) rmSync(emptyBrowsers, { recursive: true, force: true });
});

test(tag("E2E-045", "step 1: the template's e2e-api and e2e-ui pass through defineE2eConfig with the pinned browser, and the run reports the pinned browser"), async () => {
  test.setTimeout(RUN_MS + 30_000);
  const result = await playwright(["--project", "e2e-api", "--project", "e2e-ui"]);
  expect(result.status, tail(result.output)).toBe(0);
  expect(result.output).toMatch(/\[e2e-api\] › tests[\\/]e2e[\\/]api[\\/]notes\.spec\.ts/);
  expect(result.output).toMatch(/\[e2e-ui\] › tests[\\/]e2e[\\/]ui[\\/]account\.spec\.ts/);
  expect(result.output).toContain("e2e-ui browser: the pinned Chromium of @playwright/test");
  expect(result.output).not.toMatch(/override/i);
});

test(tag("E2E-045", "step 2: with both device classes and APP_E2E_BROWSER naming an executable (pinned browsers absent), the UI test passes on e2e-ui-phone and e2e-ui-desktop and the run reports the override"), async () => {
  test.setTimeout(RUN_MS + 30_000);
  const executable = chromium.executablePath();
  expect(existsSync(executable), `the Chromium build Playwright installed is at ${executable} (install it for this scenario: npx playwright install chromium)`).toBe(true);
  writeFileSync(
    join(appDir, "playwright.config.ts"),
    'import { defineE2eConfig } from "@lago-morph/prototype-framework/testing/playwright";\n\nexport default defineE2eConfig({ uiDevices: ["phone", "desktop"] });\n',
  );
  const result = await playwright(["--project", "e2e-ui"], { APP_E2E_BROWSER: executable, PLAYWRIGHT_BROWSERS_PATH: emptyBrowsers });
  expect(result.status, tail(result.output)).toBe(0);
  expect(result.output).toContain(`e2e-ui browser: override APP_E2E_BROWSER, executable ${executable} (not the pinned build)`);
  expect(result.output).toMatch(/✓[^\n]*\[e2e-ui-phone\] › tests[\\/]e2e[\\/]ui[\\/]account\.spec\.ts/);
  expect(result.output).toMatch(/✓[^\n]*\[e2e-ui-desktop\] › tests[\\/]e2e[\\/]ui[\\/]account\.spec\.ts/);
  expect(readdirSync(emptyBrowsers), "nothing was installed into the empty browsers directory").toEqual([]);
});

test(tag("E2E-045", "step 3: with no browser and no override, e2e-api still passes, e2e-ui fails before its tests with the options, and nothing is installed"), async () => {
  test.setTimeout(RUN_MS + 30_000);
  // The copy keeps step 2's two device classes, so two UI tests (phone, desktop) do not run.
  const result = await playwright(["--project", "e2e-api", "--project", "e2e-ui"], { PLAYWRIGHT_BROWSERS_PATH: emptyBrowsers });
  expect(result.status, tail(result.output)).not.toBe(0);
  // e2e-api: every test passed.
  expect(result.output).toMatch(/✓[^\n]*\[e2e-api\] › tests[\\/]e2e[\\/]api[\\/]notes\.spec\.ts/);
  expect(result.output).not.toMatch(/✘[^\n]*\[e2e-api\]/);
  // e2e-ui: the browser check failed with the options, and the UI tests did not run.
  expect(result.output).toMatch(/✘[^\n]*\[e2e-ui-browser\]/);
  expect(result.output).toContain("e2e-ui cannot launch its browser, the pinned Chromium of @playwright/test");
  expect(result.output).toContain("Nothing was installed.");
  expect(result.output).toContain("`npm exec --no -- playwright install chromium`, only with the user's yes");
  expect(result.output).toContain("set APP_E2E_BROWSER to a Chromium-based browser already on this machine");
  expect(result.output).toContain("report the e2e-ui run as `not-run`");
  expect(result.output).not.toMatch(/[✓✘][^\n]*\[e2e-ui(?:-phone|-desktop)?\] › tests[\\/]e2e[\\/]ui/);
  expect(result.output).toMatch(/\b2 did not run\b/);
  expect(readdirSync(emptyBrowsers), "nothing was installed into the empty browsers directory").toEqual([]);
});

test(tag("E2E-045", "step 4: APP_E2E_BROWSER naming an executable that is not there fails e2e-ui before its tests, naming the override and the options, and installs nothing"), async () => {
  test.setTimeout(RUN_MS + 30_000);
  const missing = join(emptyBrowsers, "no such browser", "chrome");
  const result = await playwright(["--project", "e2e-ui"], { APP_E2E_BROWSER: missing, PLAYWRIGHT_BROWSERS_PATH: emptyBrowsers });
  expect(result.status, tail(result.output)).not.toBe(0);
  expect(result.output).toMatch(/✘[^\n]*\[e2e-ui-browser\]/);
  expect(result.output).toContain(`e2e-ui cannot launch its browser, APP_E2E_BROWSER=${missing} (executable)`);
  expect(result.output).toContain("Nothing was installed.");
  expect(result.output).toContain("report the e2e-ui run as `not-run`");
  expect(result.output).not.toMatch(/[✓✘][^\n]*\[e2e-ui(?:-phone|-desktop)?\] › tests[\\/]e2e[\\/]ui/);
  expect(readdirSync(emptyBrowsers), "nothing was installed into the browsers directory").toEqual([]);
});
