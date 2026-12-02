/**
 * The framework's Playwright configuration (`<package>/testing/playwright`). Importable only from
 * the app's `playwright.config.ts`. Owner: CORE (testing). Behavior: docs/components/local.md
 * §2 "The app's e2e layer"; decisions DEC-0870..DEC-0873, DEC-0739 (amended).
 * `@playwright/test` is the app's own pinned copy (the skill's hard rule 5).
 */
import type { PlaywrightTestConfig } from "@playwright/test";

/** A device class the app's UI targets: `desktop` (Playwright's default desktop Chromium) or `phone` (Playwright's "Pixel 7" preset). */
export type E2eDeviceClass = "desktop" | "phone";

export interface E2eConfigOptions {
  /**
   * The device classes the app's UI targets, each listed once; default `["desktop"]`. One class
   * gives one project `e2e-ui`; two give `e2e-ui-<class>` each and an `e2e-ui` project that runs
   * both. Any other value throws when the config loads.
   */
  readonly uiDevices?: readonly E2eDeviceClass[];
}

/**
 * `"APP_E2E_BROWSER"`: names a browser for the e2e-ui projects instead of the pinned Chromium, used
 * only when set to a non-blank value. A value containing `/` or `\` is an executable path
 * (resolved against the working directory); any other value is a Playwright channel (`chrome`,
 * `msedge`, ...). The run reports the browser it used: `metadata.e2eUiBrowser` and the
 * `e2e-ui-browser` project's output line. Not a version-pin change (hard rule 5).
 */
export declare const BROWSER_OVERRIDE_VARIABLE: "APP_E2E_BROWSER";

/**
 * The app's Playwright configuration:
 * - `e2e-api`: `tests/e2e/api/**\/*.spec.ts`, base URL and `Origin` header of the local server, no browser;
 * - `e2e-ui` (per `uiDevices`): `tests/e2e/ui/**\/*.spec.ts`, Chromium (or the override);
 * - `e2e-ui-browser`: a setup project every e2e-ui project depends on. It launches the chosen
 *   browser once and reports it; when the launch fails, it fails with a message naming the
 *   options (install the pinned browser with the user's yes, set `APP_E2E_BROWSER`, report the
 *   e2e-ui run as `not-run`), the e2e-ui tests do not run, and nothing is installed;
 * - one worker; `webServer` runs `npm run dev` and reads its port from the "is running at" line
 *   (`APP_E2E_PORT`).
 */
export declare function defineE2eConfig(options?: E2eConfigOptions): PlaywrightTestConfig;
