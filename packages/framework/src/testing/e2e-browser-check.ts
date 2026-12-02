/**
 * The `e2e-ui-browser` setup project of `./testing/playwright` (DEC-0873): every e2e-ui project
 * depends on it, so it runs only when UI tests run. It launches the browser the e2e-ui projects
 * will use (the pinned Chromium, or `APP_E2E_BROWSER`), reports which one, and when the launch
 * fails, fails with the options. It never installs anything. Loaded by Playwright as a test file
 * from the framework's own directory; never imported.
 */
import { chromium, test } from "@playwright/test";
import { browserChoice, checkBrowser } from "./e2e-config.js";

test("e2e-ui browser launches", async () => {
  const report = await checkBrowser(browserChoice(process.env), (options) => chromium.launch(options));
  test.info().annotations.push({ type: "e2e-ui-browser", description: report });
  console.log(report);
});
