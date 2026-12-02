/**
 * The template's `playwright.config.ts`, loaded as Playwright loads it (through the package's
 * built `./testing/playwright` export), builds the same `e2e-api` and `e2e-ui` projects and
 * server as rc02's hand-written file (WP-07 acceptance; DEC-0870, DEC-0739). The only addition
 * is the `e2e-ui-browser` check that `e2e-ui` depends on (DEC-0873), run from the package's dist.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const TEMPLATE_CONFIG = join(REPO_ROOT, "apps", "template", "playwright.config.ts");

/** rc02's apps/template/playwright.config.ts, as it was written by hand (origin = the port's). */
function rc02Config(origin: string): Record<string, unknown> {
  return {
    testDir: "tests/e2e",
    outputDir: "test-results",
    workers: 1,
    projects: [
      { name: "e2e-api", testMatch: "api/**/*.spec.ts", use: { baseURL: origin, extraHTTPHeaders: { Origin: origin } } },
      { name: "e2e-ui", testMatch: "ui/**/*.spec.ts", use: { baseURL: origin, browserName: "chromium" } },
    ],
    webServer: {
      command: "npm run dev",
      wait: { stdout: /is running at http:\/\/localhost:(?<app_e2e_port>\d+)\// },
      stderr: "ignore",
      timeout: 120_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    },
  };
}

type Project = { name: string; testDir?: string; dependencies?: string[]; [key: string]: unknown };

async function loadTemplateConfig(): Promise<Record<string, unknown> & { projects: Project[] }> {
  vi.resetModules();
  return ((await import(`${TEMPLATE_CONFIG}?t=${String(Date.now())}`)) as { default: Record<string, unknown> & { projects: Project[] } }).default;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the template's playwright.config.ts on ./testing/playwright", () => {
  it.each([
    ["before dev has started (no APP_E2E_PORT)", undefined, "http://localhost"],
    ["in a test worker (APP_E2E_PORT set)", "40123", "http://localhost:40123"],
  ])("%s: the same e2e-api and e2e-ui projects and server as rc02's hand-written file, plus the browser check", async (_when, port, origin) => {
    vi.stubEnv("APP_E2E_BROWSER", "");
    if (port === undefined) vi.stubEnv("APP_E2E_PORT", undefined as unknown as string);
    else vi.stubEnv("APP_E2E_PORT", port);
    const config = await loadTemplateConfig();
    const expected = rc02Config(origin);

    expect(config.testDir).toBe(expected["testDir"]);
    expect(config.outputDir).toBe(expected["outputDir"]);
    expect(config.workers).toBe(expected["workers"]);
    expect(config.webServer).toEqual(expected["webServer"]);

    const [api, ui] = expected["projects"] as Project[];
    expect(config.projects.find((p) => p.name === "e2e-api")).toEqual(api);
    expect(config.projects.find((p) => p.name === "e2e-ui")).toEqual({ ...ui, dependencies: ["e2e-ui-browser"] });

    expect(config.projects.map((p) => p.name)).toEqual(["e2e-api", "e2e-ui", "e2e-ui-browser"]);
    const check = config.projects.find((p) => p.name === "e2e-ui-browser");
    expect(check?.testDir, "the browser check runs from the package's built files").toBe(join(REPO_ROOT, "packages", "framework", "dist", "testing") + "/");
    expect(existsSync(join(check?.testDir ?? "", "e2e-browser-check.js"))).toBe(true);
    expect(config["metadata"]).toEqual({ e2eUiBrowser: "e2e-ui browser: the pinned Chromium of @playwright/test" });
  });
});
