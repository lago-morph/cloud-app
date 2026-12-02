/**
 * Whether the pinned Chromium of the app's `@playwright/test` is installed, from files only
 * (PL-38, DEC-0958). The readiness check must change nothing, so it does not launch the browser
 * (a launch creates a profile folder); the e2e-ui run's browser check launches it (DEC-0873).
 * Because headless runs use Playwright's separate headless shell and headed runs the full build,
 * both must be installed: Playwright's browsers folder holds `chromium-<rev>/` and
 * `chromium_headless_shell-<rev>/`, each with an `INSTALLATION_COMPLETE` marker once installed.
 * The folder is the one `chromium.executablePath()` points into (it honours
 * `PLAYWRIGHT_BROWSERS_PATH`); the revisions come from the app's `playwright-core/browsers.json`.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import type { PinnedBrowser } from "./doctor.js";

interface BrowserEntry {
  readonly name?: string;
  readonly revision?: string;
  readonly browserVersion?: string;
}

const MARKER = "INSTALLATION_COMPLETE";

export function pinnedChromium(appDir: string): PinnedBrowser {
  let testPackage: string;
  try {
    testPackage = createRequire(join(appDir, "package.json")).resolve("@playwright/test/package.json");
  } catch {
    return { kind: "no-playwright" };
  }
  try {
    const fromTest = createRequire(testPackage);
    const corePackage = fromTest.resolve("playwright-core/package.json");
    const entries = (JSON.parse(readFileSync(join(dirname(corePackage), "browsers.json"), "utf8")) as { browsers?: BrowserEntry[] }).browsers ?? [];
    const full = entries.find((b) => b.name === "chromium");
    const shell = entries.find((b) => b.name === "chromium-headless-shell");
    if (full?.revision === undefined || shell?.revision === undefined) return { kind: "unknown", reason: "playwright-core's browsers.json does not list chromium and chromium-headless-shell" };
    const executable = (fromTest("playwright-core") as { chromium: { executablePath(): string } }).chromium.executablePath();
    let folder = dirname(executable);
    while (basename(folder) !== `chromium-${full.revision}` && dirname(folder) !== folder) folder = dirname(folder);
    if (basename(folder) !== `chromium-${full.revision}`) return { kind: "unknown", reason: `Chromium's path ${executable} is not in a chromium-${full.revision} folder` };
    const root = dirname(folder);
    const installed = [`chromium-${full.revision}`, `chromium_headless_shell-${shell.revision}`].every((name) => existsSync(join(root, name, MARKER)));
    return { kind: "found", installed, ...(full.browserVersion === undefined ? {} : { version: full.browserVersion }) };
  } catch (error) {
    return { kind: "unknown", reason: error instanceof Error ? error.message : String(error) };
  }
}
