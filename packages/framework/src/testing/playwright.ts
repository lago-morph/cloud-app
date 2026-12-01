/**
 * Hub for `./testing/playwright` (CORE-REQ-005): the framework's Playwright configuration for an
 * app's e2e layer, exactly the names of docs/contracts/ts/testing-playwright.d.ts. Imported only by
 * the app's `playwright.config.ts`; `@playwright/test` is the app's own pinned copy (hard rule 5).
 * The pure parts live in `e2e-config.ts` (DEC-0870..DEC-0873).
 */
import { fileURLToPath } from "node:url";
import { devices, type PlaywrightTestConfig } from "@playwright/test";
import { buildE2eConfig, type E2eConfigOptions } from "./e2e-config.js";

export { BROWSER_OVERRIDE_VARIABLE } from "./e2e-config.js";
export type { E2eConfigOptions, E2eDeviceClass } from "./e2e-config.js";

/**
 * The app's Playwright configuration: projects `e2e-api` and `e2e-ui` (one per device class) against
 * a local `dev` server. `APP_E2E_BROWSER`, when set, names the browser e2e-ui uses instead of the
 * pinned one (an executable path or a Playwright channel); the run reports it.
 */
export function defineE2eConfig(options?: E2eConfigOptions): PlaywrightTestConfig {
  return buildE2eConfig(options, { env: process.env, phone: devices["Pixel 7"] ?? {}, browserCheckDir: fileURLToPath(new URL(".", import.meta.url)) });
}
