/**
 * E2E-025 — Pages, redirects and the client fallback outside `/api` (Where: Local, cloud;
 * docs/acceptance/e2e-scenarios.md; DEC-0831, DEC-0833). Browser part (project e2e-ui): what only
 * a browser shows, that a deep link the client routes renders the client, and that a page route
 * outside `/api` is what the browser shows at its path. The API part is E2E-025.spec.ts.
 */
import { tag } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { randomSuffix } from "./support/apps.js";

test(tag("E2E-025", "a browser opening a deep link gets the client, which renders; a page route's redirect lands on the page route"), async ({ page }) => {
  const deep = await page.goto(`/e2e025/deep/${randomSuffix()}?q=1`);
  expect(deep?.status()).toBe(200);
  await expect(page.getByTestId("account")).toBeVisible();

  await page.goto("/old-status");
  expect(new URL(page.url()).pathname).toBe("/status");
  await expect(page.locator("body")).toContainText('"status":"ok"');
});
