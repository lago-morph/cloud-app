import { defineE2eConfig } from "@lago-morph/prototype-framework/testing/playwright";

// The app's e2e layer (the skill's reference/testing/e2e.md), built by the framework: two projects
// against a local `dev` server that Playwright starts and stops.
// - "e2e-api": most e2e tests, through the HTTP API with the `request` fixture; no browser.
//   `npm run verify` runs it after the unit tests.
// - "e2e-ui": the tests of what only a browser shows, one project per device class in `uiDevices`
//   ("desktop", "phone" or both); the only project that needs a browser.
// If the pinned browser is not installed, set APP_E2E_BROWSER to a browser already on the machine
// (an executable path or a channel such as chrome); the run reports it. Never edit this file for that.
export default defineE2eConfig({ uiDevices: ["desktop"] });
