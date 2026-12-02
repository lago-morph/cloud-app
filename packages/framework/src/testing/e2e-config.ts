/**
 * The framework's Playwright configuration for an app's e2e layer, as pure functions
 * (`./testing/playwright` wraps them; contract docs/contracts/ts/testing-playwright.d.ts; plan
 * PL-25, G3 Q3-07 (a), Q3-08 (a); DEC-0870..DEC-0873, DEC-0739 amended).
 *
 * - Projects (DEC-0739's, unchanged): `e2e-api` (`tests/e2e/api/**`, the `request` fixture, no
 *   browser) and `e2e-ui` (`tests/e2e/ui/**`, Chromium), one worker, against a local `dev` server
 *   Playwright starts; its port comes from dev's "is running at" line through `APP_E2E_PORT`.
 * - Device classes (DEC-0871): `desktop` (Playwright's default desktop Chromium context, as rc02's
 *   template) and `phone` (Playwright's "Pixel 7" preset). Two classes give one project per class
 *   and an `e2e-ui` project without tests that depends on both.
 * - Browser override (DEC-0872): `APP_E2E_BROWSER`, used only when set: a value with a path
 *   separator is an executable, any other value a Playwright channel. The run reports which
 *   browser it used (`metadata.e2eUiBrowser` and the browser check's output).
 * - Browser check (DEC-0873): every e2e-ui project depends on `e2e-ui-browser`, which launches the
 *   chosen browser once; when that fails, the run fails with the options and installs nothing.
 *   e2e-api never depends on it.
 */
import { isAbsolute, resolve } from "node:path";
import type { PlaywrightTestConfig, PlaywrightTestProject } from "@playwright/test";

/** The environment variable naming a browser to use instead of the pinned one (DEC-0872). */
export const BROWSER_OVERRIDE_VARIABLE = "APP_E2E_BROWSER";
/** The setup project every e2e-ui project depends on (DEC-0873). */
export const BROWSER_CHECK_PROJECT = "e2e-ui-browser";
/** The device classes an app's UI can target (DEC-0871). */
export const DEVICE_CLASSES = ["desktop", "phone"] as const;

export type E2eDeviceClass = (typeof DEVICE_CLASSES)[number];

export interface E2eConfigOptions {
  /** The device classes the app's UI targets; one e2e-ui project per class. Default `["desktop"]`. */
  readonly uiDevices?: readonly E2eDeviceClass[];
}

/** Which browser the e2e-ui projects launch. */
export type BrowserChoice =
  | { readonly kind: "pinned" }
  | { readonly kind: "executable"; readonly executablePath: string }
  | { readonly kind: "channel"; readonly channel: string };

/** What `buildE2eConfig` reads besides the options (injected so unit tests need no process state). */
export interface E2eContext {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Playwright's phone preset (`devices["Pixel 7"]`). */
  readonly phone: Readonly<Record<string, unknown>>;
  /** The directory holding `e2e-browser-check.(js|ts)`. */
  readonly browserCheckDir: string;
}

type Use = NonNullable<PlaywrightTestProject["use"]>;

/** The browser `APP_E2E_BROWSER` names, or the pinned one when it is unset or blank. */
export function browserChoice(env: Readonly<Record<string, string | undefined>>): BrowserChoice {
  const value = (env[BROWSER_OVERRIDE_VARIABLE] ?? "").trim();
  if (value === "") return { kind: "pinned" };
  if (value.includes("/") || value.includes("\\")) return { kind: "executable", executablePath: isAbsolute(value) ? value : resolve(value) };
  return { kind: "channel", channel: value };
}

/** The line the run reports for the browser it uses. */
export function describeBrowser(choice: BrowserChoice): string {
  switch (choice.kind) {
    case "pinned":
      return "e2e-ui browser: the pinned Chromium of @playwright/test";
    case "executable":
      return `e2e-ui browser: override ${BROWSER_OVERRIDE_VARIABLE}, executable ${choice.executablePath} (not the pinned build)`;
    case "channel":
      return `e2e-ui browser: override ${BROWSER_OVERRIDE_VARIABLE}, channel ${choice.channel} (not the pinned build)`;
  }
}

/** The launch options for the choice (empty for the pinned browser). */
function launchOptions(choice: BrowserChoice): { executablePath?: string; channel?: string } {
  if (choice.kind === "executable") return { executablePath: choice.executablePath };
  if (choice.kind === "channel") return { channel: choice.channel };
  return {};
}

/** The failure message when the chosen browser does not launch: the options, nothing installed. */
export function browserProblem(choice: BrowserChoice, reason: string): string {
  const firstLine = reason.split("\n").find((line) => line.trim() !== "")?.trim() ?? "unknown error";
  const which =
    choice.kind === "pinned"
      ? "the pinned Chromium of @playwright/test"
      : choice.kind === "executable"
        ? `${BROWSER_OVERRIDE_VARIABLE}=${choice.executablePath} (executable)`
        : `${BROWSER_OVERRIDE_VARIABLE}=${choice.channel} (channel)`;
  return [
    `e2e-ui cannot launch its browser, ${which}: ${firstLine}`,
    "Nothing was installed. The e2e-ui tests did not run. Choose one:",
    "- install the pinned browser: `npm exec --no -- playwright install chromium`, only with the user's yes (it changes the machine's browser cache);",
    `- set ${BROWSER_OVERRIDE_VARIABLE} to a Chromium-based browser already on this machine: its executable path (for example /usr/bin/chromium) or a Playwright channel (chrome, msedge); the run then reports the override;`,
    "- report the e2e-ui run as `not-run` with this reason.",
  ].join("\n");
}

/** Launches the chosen browser once and closes it; returns the report line, or throws `browserProblem`. */
export async function checkBrowser(choice: BrowserChoice, launch: (options: { executablePath?: string; channel?: string }) => Promise<{ close(): Promise<void> }>): Promise<string> {
  let browser: { close(): Promise<void> };
  try {
    browser = await launch(launchOptions(choice));
  } catch (error) {
    throw new Error(browserProblem(choice, error instanceof Error ? error.message : String(error)));
  }
  await browser.close();
  return describeBrowser(choice);
}

function deviceClasses(options: E2eConfigOptions | undefined): readonly E2eDeviceClass[] {
  const given: unknown = options?.uiDevices ?? ["desktop"];
  const allowed = DEVICE_CLASSES.map((c) => `"${c}"`).join(", ");
  const problem = `defineE2eConfig: uiDevices must list one or more distinct device classes of ${allowed}`;
  if (!Array.isArray(given) || given.length === 0) throw new Error(`${problem}; got ${JSON.stringify(given)}`);
  const seen = new Set<string>();
  for (const value of given as unknown[]) {
    if (typeof value !== "string" || !(DEVICE_CLASSES as readonly string[]).includes(value) || seen.has(value)) throw new Error(`${problem}; got ${JSON.stringify(given)}`);
    seen.add(value);
  }
  return given as E2eDeviceClass[];
}

/** The app's Playwright configuration (see the module comment). */
export function buildE2eConfig(options: E2eConfigOptions | undefined, context: E2eContext): PlaywrightTestConfig {
  const classes = deviceClasses(options);
  const choice = browserChoice(context.env);
  const port = context.env["APP_E2E_PORT"];
  const origin = port === undefined ? "http://localhost" : `http://localhost:${port}`;

  const browserUse: Use = choice.kind === "executable" ? { launchOptions: { executablePath: choice.executablePath } } : choice.kind === "channel" ? { channel: choice.channel } : {};
  const uiProject = (name: string, device: E2eDeviceClass): PlaywrightTestProject => ({
    name,
    testMatch: "ui/**/*.spec.ts",
    use: { ...(device === "phone" ? context.phone : {}), baseURL: origin, browserName: "chromium", ...browserUse },
    dependencies: [BROWSER_CHECK_PROJECT],
  });
  const ui: PlaywrightTestProject[] =
    classes.length === 1
      ? [uiProject("e2e-ui", classes[0] ?? "desktop")]
      : [...classes.map((c) => uiProject(`e2e-ui-${c}`, c)), { name: "e2e-ui", testMatch: [], dependencies: classes.map((c) => `e2e-ui-${c}`) }];

  return {
    testDir: "tests/e2e",
    outputDir: "test-results",
    // One local server and one local database: tests use fresh mock users, not a fresh database.
    workers: 1,
    metadata: { e2eUiBrowser: describeBrowser(choice) },
    projects: [
      // State-changing API requests must carry the app's origin (the framework's forgery check).
      { name: "e2e-api", testMatch: "api/**/*.spec.ts", use: { baseURL: origin, extraHTTPHeaders: { Origin: origin } } },
      ...ui,
      { name: BROWSER_CHECK_PROJECT, testDir: context.browserCheckDir, testMatch: /(?:^|[\\/])e2e-browser-check\.[jt]s$/ },
    ],
    webServer: {
      command: "npm run dev",
      wait: { stdout: /is running at http:\/\/localhost:(?<app_e2e_port>\d+)\// },
      // dev's own server log is not test output; its "is running at" line is still read for the port.
      stderr: "ignore",
      timeout: 120_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    },
  };
}
