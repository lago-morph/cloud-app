/**
 * The framework's Playwright configuration for an app's e2e layer (`./testing/playwright`,
 * docs/contracts/ts/testing-playwright.d.ts; plan PL-25, G3 Q3-07 (a) and Q3-08 (a);
 * DEC-0870..DEC-0873). Unit level: the projects each device option builds, the browser override
 * (unset → the pinned browser; set → the executable or channel, used and reported), and the
 * failure when no browser launches (the options named, nothing installed).
 */
import { devices } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";
import {
  BROWSER_CHECK_PROJECT,
  BROWSER_OVERRIDE_VARIABLE,
  browserChoice,
  browserProblem,
  buildE2eConfig,
  checkBrowser,
  describeBrowser,
  type E2eConfigOptions,
  type E2eContext,
} from "./e2e-config.js";

const CHECK_DIR = "/framework/dist/testing";

function context(env: Record<string, string | undefined> = {}): E2eContext {
  return { env, phone: devices["Pixel 7"] ?? {}, browserCheckDir: CHECK_DIR };
}

type AnyProject = { name?: string; testMatch?: unknown; testDir?: string; dependencies?: string[]; use?: Record<string, unknown> };

function projects(options: E2eConfigOptions | undefined, env: Record<string, string | undefined> = {}): AnyProject[] {
  return (buildE2eConfig(options, context(env)).projects ?? []) as AnyProject[];
}

function project(list: readonly AnyProject[], name: string): AnyProject {
  const found = list.find((p) => p.name === name);
  if (found === undefined) throw new Error(`no project ${name} in ${list.map((p) => p.name).join(", ")}`);
  return found;
}

/** rc02's hand-written template config, the projects the default must reproduce. */
const TODAY_ORIGIN = "http://localhost";

describe("buildE2eConfig: projects per device option", () => {
  it("default (no options): e2e-api and one desktop e2e-ui project, as the rc02 template's hand-written file, plus the browser check e2e-ui depends on", () => {
    const list = projects(undefined);
    expect(list.map((p) => p.name)).toEqual(["e2e-api", "e2e-ui", BROWSER_CHECK_PROJECT]);
    expect(project(list, "e2e-api")).toEqual({ name: "e2e-api", testMatch: "api/**/*.spec.ts", use: { baseURL: TODAY_ORIGIN, extraHTTPHeaders: { Origin: TODAY_ORIGIN } } });
    expect(project(list, "e2e-ui")).toEqual({ name: "e2e-ui", testMatch: "ui/**/*.spec.ts", use: { baseURL: TODAY_ORIGIN, browserName: "chromium" }, dependencies: [BROWSER_CHECK_PROJECT] });
  });

  it("keeps the rest of the rc02 template's config: test dir, output dir, one worker, the dev server and its port line", () => {
    const config = buildE2eConfig({}, context());
    expect(config.testDir).toBe("tests/e2e");
    expect(config.outputDir).toBe("test-results");
    expect(config.workers).toBe(1);
    expect(config.webServer).toEqual({
      command: "npm run dev",
      wait: { stdout: /is running at http:\/\/localhost:(?<app_e2e_port>\d+)\// },
      stderr: "ignore",
      timeout: 120_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    });
  });

  it("reads the dev server's port from APP_E2E_PORT into the base URL and the Origin header", () => {
    const list = projects({}, { APP_E2E_PORT: "51234" });
    expect(project(list, "e2e-api").use).toEqual({ baseURL: "http://localhost:51234", extraHTTPHeaders: { Origin: "http://localhost:51234" } });
    expect(project(list, "e2e-ui").use?.["baseURL"]).toBe("http://localhost:51234");
  });

  it("[\"desktop\"] is the default", () => {
    expect(projects({ uiDevices: ["desktop"] })).toEqual(projects(undefined));
  });

  it("[\"phone\"]: one e2e-ui project with Playwright's Pixel 7 preset (Chromium, mobile viewport, touch)", () => {
    const ui = project(projects({ uiDevices: ["phone"] }), "e2e-ui");
    expect(ui.use).toMatchObject({ ...devices["Pixel 7"], baseURL: TODAY_ORIGIN, browserName: "chromium" });
    expect(ui.use?.["isMobile"]).toBe(true);
    expect(ui.use?.["hasTouch"]).toBe(true);
    expect(ui.testMatch).toBe("ui/**/*.spec.ts");
    expect(ui.dependencies).toEqual([BROWSER_CHECK_PROJECT]);
  });

  it("both classes: one project per class in the order given, and an e2e-ui project that runs both, so --project e2e-ui still selects the UI tests", () => {
    const list = projects({ uiDevices: ["phone", "desktop"] });
    expect(list.map((p) => p.name)).toEqual(["e2e-api", "e2e-ui-phone", "e2e-ui-desktop", "e2e-ui", BROWSER_CHECK_PROJECT]);
    expect(project(list, "e2e-ui-phone").use?.["isMobile"]).toBe(true);
    expect(project(list, "e2e-ui-desktop").use).toEqual({ baseURL: TODAY_ORIGIN, browserName: "chromium" });
    for (const name of ["e2e-ui-phone", "e2e-ui-desktop"]) {
      expect(project(list, name).testMatch).toBe("ui/**/*.spec.ts");
      expect(project(list, name).dependencies).toEqual([BROWSER_CHECK_PROJECT]);
    }
    const umbrella = project(list, "e2e-ui");
    expect(umbrella.dependencies).toEqual(["e2e-ui-phone", "e2e-ui-desktop"]);
    // The umbrella has no tests of its own.
    expect(umbrella.testMatch).toEqual([]);
  });

  it("the browser check project runs the framework's check file, from the framework's own directory", () => {
    const check = project(projects(undefined), BROWSER_CHECK_PROJECT);
    expect(check.testDir).toBe(CHECK_DIR);
    expect(check.testMatch).toBeInstanceOf(RegExp);
    const match = check.testMatch as RegExp;
    expect(match.test("e2e-browser-check.js")).toBe(true);
    expect(match.test("e2e-browser-check.ts")).toBe(true);
    expect(match.test("e2e-browser-check.d.ts")).toBe(false);
    expect(match.test("e2e-config.js")).toBe(false);
  });

  it.each<[string, unknown]>([
    ["an empty list", []],
    ["an unknown class", ["tablet"]],
    ["a class twice", ["phone", "phone"]],
    ["not a list", "phone"],
  ])("refuses %s, naming the allowed classes", (_what, uiDevices) => {
    expect(() => buildE2eConfig({ uiDevices } as unknown as E2eConfigOptions, context())).toThrow(/uiDevices(?=[^]*"phone")(?=[^]*"desktop")/);
  });

  it("e2e-api never gets the browser override or a device", () => {
    const api = project(projects({ uiDevices: ["phone", "desktop"] }, { [BROWSER_OVERRIDE_VARIABLE]: "/usr/bin/chromium" }), "e2e-api");
    expect(api.use).toEqual({ baseURL: TODAY_ORIGIN, extraHTTPHeaders: { Origin: TODAY_ORIGIN } });
  });
});

describe("browser override (APP_E2E_BROWSER)", () => {
  it("is named APP_E2E_BROWSER", () => {
    expect(BROWSER_OVERRIDE_VARIABLE).toBe("APP_E2E_BROWSER");
  });

  it.each<[string, string | undefined]>([
    ["unset", undefined],
    ["empty", ""],
    ["only spaces", "   "],
  ])("%s: the pinned browser, with no channel or executable in any project, and the run says so", (_what, value) => {
    const env = { [BROWSER_OVERRIDE_VARIABLE]: value };
    expect(browserChoice(env)).toEqual({ kind: "pinned" });
    const config = buildE2eConfig({ uiDevices: ["phone", "desktop"] }, context(env));
    for (const p of (config.projects ?? []) as AnyProject[]) {
      expect(p.use?.["channel"], p.name).toBeUndefined();
      expect(p.use?.["launchOptions"], p.name).toBeUndefined();
    }
    expect(config.metadata).toEqual({ e2eUiBrowser: describeBrowser({ kind: "pinned" }) });
    expect(describeBrowser({ kind: "pinned" })).toMatch(/pinned/);
    expect(describeBrowser({ kind: "pinned" })).not.toMatch(/override/i);
  });

  it("an absolute path: used as the executable of every e2e-ui project and reported as an override", () => {
    const env = { [BROWSER_OVERRIDE_VARIABLE]: "/usr/bin/chromium" };
    expect(browserChoice(env)).toEqual({ kind: "executable", executablePath: "/usr/bin/chromium" });
    const config = buildE2eConfig({ uiDevices: ["phone", "desktop"] }, context(env));
    const list = (config.projects ?? []) as AnyProject[];
    for (const name of ["e2e-ui-phone", "e2e-ui-desktop"]) {
      expect(project(list, name).use).toMatchObject({ browserName: "chromium", launchOptions: { executablePath: "/usr/bin/chromium" } });
      expect(project(list, name).use?.["channel"]).toBeUndefined();
    }
    const report = describeBrowser(browserChoice(env));
    expect(report).toContain("APP_E2E_BROWSER");
    expect(report).toContain("/usr/bin/chromium");
    expect(report).toMatch(/override/i);
    expect(config.metadata).toEqual({ e2eUiBrowser: report });
  });

  it("a relative path: resolved against the working directory", () => {
    const choice = browserChoice({ [BROWSER_OVERRIDE_VARIABLE]: "./bin/chrome" });
    expect(choice.kind).toBe("executable");
    expect(choice.kind === "executable" ? choice.executablePath : "").toBe(`${process.cwd()}/bin/chrome`);
  });

  it("a name without a path separator: used as the Playwright channel and reported as an override", () => {
    const env = { [BROWSER_OVERRIDE_VARIABLE]: " chrome " };
    expect(browserChoice(env)).toEqual({ kind: "channel", channel: "chrome" });
    const ui = project(projects(undefined, env), "e2e-ui");
    expect(ui.use).toEqual({ baseURL: TODAY_ORIGIN, browserName: "chromium", channel: "chrome" });
    expect(describeBrowser(browserChoice(env))).toMatch(/override[^]*channel[^]*chrome|channel[^]*chrome[^]*override/i);
  });
});

describe("when no browser launches", () => {
  const reason = "browserType.launch: Executable doesn't exist at /home/u/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell";

  it("the message names the three options, says nothing was installed, and does not tell the agent to install on its own", () => {
    const message = browserProblem({ kind: "pinned" }, `${reason}\n╔══ Looks like Playwright was just installed… npx playwright install ══╗`);
    expect(message).toContain("e2e-ui");
    expect(message).toContain("Executable doesn't exist");
    expect(message).toMatch(/nothing (?:was|has been) installed/i);
    expect(message).toMatch(/npm exec --no -- playwright install chromium[^\n]*only (?:with|if)[^\n]*(?:user|owner)/i);
    expect(message).toContain("APP_E2E_BROWSER");
    expect(message).toMatch(/not-run/);
    // Only the first line of Playwright's error is kept: its own "npx playwright install" box is not repeated.
    expect(message).not.toContain("npx playwright install");
  });

  it("with an override set, the message names the override that failed", () => {
    const message = browserProblem({ kind: "channel", channel: "msedge" }, "Chromium distribution 'msedge' is not found");
    expect(message).toContain("APP_E2E_BROWSER");
    expect(message).toContain("msedge");
    expect(message).toMatch(/not-run/);
  });

  it("checkBrowser launches with the chosen browser, closes it, and returns the report line", async () => {
    const close = vi.fn(() => Promise.resolve());
    const launch = vi.fn(() => Promise.resolve({ close }));
    await expect(checkBrowser({ kind: "executable", executablePath: "/opt/chrome" }, launch)).resolves.toBe(describeBrowser({ kind: "executable", executablePath: "/opt/chrome" }));
    expect(launch).toHaveBeenCalledWith({ executablePath: "/opt/chrome" });
    expect(close).toHaveBeenCalledTimes(1);

    launch.mockClear();
    await checkBrowser({ kind: "channel", channel: "chrome" }, launch);
    expect(launch).toHaveBeenCalledWith({ channel: "chrome" });

    launch.mockClear();
    await checkBrowser({ kind: "pinned" }, launch);
    expect(launch).toHaveBeenCalledWith({});
  });

  it("checkBrowser fails with the options when the launch fails, and tries nothing else (no install, no second launch)", async () => {
    const launch = vi.fn(() => Promise.reject(new Error(reason)));
    await expect(checkBrowser({ kind: "pinned" }, launch)).rejects.toThrow(/not-run/);
    expect(launch).toHaveBeenCalledTimes(1);
  });
});
