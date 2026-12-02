/**
 * E2E-073 — Security headers on every response (Where: Local, cloud; docs/acceptance/e2e-scenarios.md;
 * HTTP-REQ-009, DEC-0926, DEC-0931). Browser part (project e2e-ui): what only a browser shows, that
 * the default policy, sent report-only in this release, reports no violation while the reference
 * app's own page renders, signs in and uploads, lists, previews and downloads a photo (on Cloudflare
 * through the account's R2 host), so turning enforcement on later would block nothing the app does.
 * The API part is E2E-073.spec.ts.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tag } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { randomSuffix } from "./support/apps.js";

/** A 1×1 PNG, so the preview is a real image. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

test(tag("E2E-073", "the report-only policy reports no violation while the app's page renders, signs in, uploads, previews and downloads a photo"), async ({ page, baseURL }) => {
  const violations: string[] = [];
  await page.exposeFunction("__e2e073Violation", (text: string) => void violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __e2e073Violation(t: string): void }).__e2e073Violation(`${e.disposition} ${e.effectiveDirective} ${e.blockedURI}`);
    });
  });
  page.on("console", (message) => {
    if (/Content Security Policy|Content-Security-Policy/i.test(message.text())) violations.push(`console: ${message.text()}`);
  });

  const first = await page.goto(`/e2e073/${randomSuffix()}`);
  expect(first?.status()).toBe(200);
  const headers = first?.headers() ?? {};
  expect(headers["content-security-policy-report-only"]).toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy"]).toBeUndefined();
  await expect(page.getByTestId("account")).toBeVisible();

  const origin = new URL(baseURL ?? page.url()).origin;
  const userId = `e2e073-${randomSuffix()}`;
  const login = await page.request.post("/api/auth/mock-login", { data: { level: "user", id: userId }, headers: { origin } });
  expect(login.status()).toBe(204);
  await page.reload();
  await expect(page.getByTestId("files")).toBeVisible();

  const dir = mkdtempSync(join(tmpdir(), "e2e073-"));
  try {
    const name = `pixel-${randomBytes(4).toString("hex")}.png`;
    const file = join(dir, name);
    writeFileSync(file, PNG);
    await page.getByTestId("file-input").setInputFiles(file);
    await page.getByTestId("upload").click();
    await expect(page.getByTestId("upload-status")).toHaveText("Uploaded.", { timeout: 120_000 });
    const item = page.getByTestId("file").filter({ hasText: name });
    await expect(item).toBeVisible();
    const preview = item.getByTestId("preview");
    await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { timeout: 60_000 }).toBe(1);
    const [download] = await Promise.all([page.waitForEvent("download"), item.getByTestId("download").click()]);
    expect(await download.failure()).toBeNull();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  expect(violations, "content security policy reports").toEqual([]);
});
