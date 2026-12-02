/**
 * The `e2e-ui-browser` check of `./testing/playwright` run by the real Playwright CLI from an
 * installed package location (WP-07 evaluation; contract docs/contracts/ts/testing-playwright.d.ts;
 * DEC-0872, DEC-0873; plan PL-25 "a missing browser fails with the options, never installs").
 *
 * DEC-0873 says the check runs "from the framework's own directory, also when it is under
 * `node_modules`". E2E-045 runs the template through the workspace symlink, so the check's path
 * there is `packages/framework/dist/testing`; this suite copies the built package into a real
 * `node_modules/@lago-morph/prototype-framework` directory (no symlink), as `npm install` lays it out.
 * It needs no browser: every case here is one whose launch fails or never happens, so it runs
 * whether or not Chromium is installed (the CORE suite does not get a browser in CI).
 *
 * Edge cases (resources/edge-cases.md):
 * - boundaries: no override (pinned) with no browser installed; an override naming an executable
 *   that does not exist; an override naming a channel that does not exist. Empty/blank override:
 *   unit level (e2e-config.unit.test.ts).
 * - text: an override path with spaces (a common install location); `/`-free channel names.
 *   Percent-encoding, Unicode and prefixes do not apply (no names are matched).
 * - order and time: not applicable (one launch, no timing).
 * - access: not applicable (no users).
 * - repetition: the check launches once and never retries or installs (the empty browsers
 *   directory stays empty after each failed run).
 * - failures: the default reporter under `CI=1` (Playwright's `dot`) still shows the options; the
 *   location under `node_modules` is collected (Playwright skips nested `node_modules` folders).
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const FRAMEWORK_DIR = join(REPO_ROOT, "packages", "framework");
const PLAYWRIGHT_CLI = join(REPO_ROOT, "node_modules", "@playwright", "test", "cli.js");
const RUN_MS = 90_000;

let appDir: string;
let emptyBrowsers: string;

beforeAll(() => {
  // Under the repository's git-ignored .framework/, so `@playwright/test` resolves to the workspace's pinned copy.
  const parent = join(REPO_ROOT, ".framework", "e2e");
  mkdirSync(parent, { recursive: true });
  appDir = mkdtempSync(join(parent, "browser-check-"));
  const pkgDir = join(appDir, "node_modules", "@lago-morph", "prototype-framework");
  mkdirSync(pkgDir, { recursive: true });
  cpSync(join(FRAMEWORK_DIR, "package.json"), join(pkgDir, "package.json"));
  cpSync(join(FRAMEWORK_DIR, "dist"), join(pkgDir, "dist"), { recursive: true });
  // The app's config is the framework's call; only the dev server is dropped, because these runs select
  // the browser check alone and no app is built here.
  writeFileSync(
    join(appDir, "playwright.config.mjs"),
    'import { defineE2eConfig } from "@lago-morph/prototype-framework/testing/playwright";\n\nexport default { ...defineE2eConfig({ uiDevices: ["phone", "desktop"] }), webServer: undefined };\n',
  );
  emptyBrowsers = mkdtempSync(join(parent, "browser-check-empty-browsers-"));
});

afterAll(() => {
  if (appDir !== undefined) rmSync(appDir, { recursive: true, force: true });
  if (emptyBrowsers !== undefined) rmSync(emptyBrowsers, { recursive: true, force: true });
});

/** `playwright test <args>` in the app with Playwright's default reporter, as `npm run test:e2e:ui` runs it. */
function playwright(args: readonly string[], env: Readonly<Record<string, string | undefined>>): { status: number | null; output: string } {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:TEST_|PW_|APP_E2E_|VITEST)|^PLAYWRIGHT_/.test(k)));
  const result = spawnSync(process.execPath, [PLAYWRIGHT_CLI, "test", ...args], {
    cwd: appDir,
    env: { ...base, CI: "1", PLAYWRIGHT_BROWSERS_PATH: emptyBrowsers, ...env },
    encoding: "utf8",
    timeout: RUN_MS,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const OPTIONS = [
  "Nothing was installed. The e2e-ui tests did not run.",
  "`npm exec --no -- playwright install chromium`, only with the user's yes",
  "set APP_E2E_BROWSER to a Chromium-based browser already on this machine",
  "report the e2e-ui run as `not-run`",
];

describe("the e2e-ui browser check from an installed package (node_modules, no symlink)", () => {
  it("is collected from node_modules/@lago-morph/prototype-framework/dist/testing, and every UI project depends on it", { timeout: RUN_MS + 10_000 }, () => {
    const result = playwright(["--list", "--project", "e2e-ui"], {});
    expect(result.status, result.output).toBe(0);
    expect(result.output).toMatch(/\[e2e-ui-browser\] › [^\n]*node_modules[\\/]@lago-morph[\\/]prototype-framework[\\/]dist[\\/]testing[\\/]e2e-browser-check\.js/);
  });

  it.each<[string, Record<string, string>, string]>([
    ["no override and no browser installed", {}, "e2e-ui cannot launch its browser, the pinned Chromium of @playwright/test:"],
    ["an override naming an executable that does not exist (a path with spaces)", { APP_E2E_BROWSER: "/no such dir/chrome" }, "e2e-ui cannot launch its browser, APP_E2E_BROWSER=/no such dir/chrome (executable):"],
    ["an override naming a channel that is not installed", { APP_E2E_BROWSER: "msedge-canary" }, "e2e-ui cannot launch its browser, APP_E2E_BROWSER=msedge-canary (channel):"],
  ])("%s: the run fails before any UI test with the options, under the default CI reporter, and installs nothing", { timeout: RUN_MS + 10_000 }, (_what, env, firstLine) => {
    const result = playwright(["--project", "e2e-ui"], env);
    expect(result.status, result.output).not.toBe(0);
    expect(result.output).toContain(firstLine);
    for (const line of OPTIONS) expect(result.output).toContain(line);
    // The failing test is the check; no UI test of e2e-ui-phone or e2e-ui-desktop ran (there are none here,
    // and the run says it failed exactly one test).
    expect(result.output).toMatch(/\[e2e-ui-browser\] › [^\n]*e2e-browser-check\.js/);
    expect(result.output).toMatch(/\b1 failed\b/);
    expect(readdirSync(emptyBrowsers), "nothing was installed into the browsers directory").toEqual([]);
  });
});
