/**
 * `pinnedChromium` (PL-38, DEC-0958): whether the pinned Chromium of the app's `@playwright/test`
 * is installed, read from files only. Fixture apps hold a stand-in `@playwright/test` and
 * `playwright-core` (its `browsers.json` and a `chromium.executablePath()`), and a browsers folder
 * laid out as Playwright lays it out (`chromium-<rev>/`, `chromium_headless_shell-<rev>/`, each
 * with `INSTALLATION_COMPLETE` once installed).
 *
 * Edge cases: no `@playwright/test` in the app; both builds installed; only the full build (the
 * headless shell missing, which headless runs use, DEC-0873); a folder left by an interrupted
 * install (no `INSTALLATION_COMPLETE`); an executable path in an unexpected layout (not located).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pinnedChromium } from "./readiness-browser.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function temp(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `readiness-browser-${label}-`));
  dirs.push(d);
  return d;
}

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

/** An app whose playwright-core reports `executable` as Chromium's path. */
function app(executable: string): string {
  const dir = temp("app");
  write(join(dir, "package.json"), JSON.stringify({ name: "a" }));
  write(join(dir, "node_modules", "@playwright", "test", "package.json"), JSON.stringify({ name: "@playwright/test", version: "1.64.1", main: "index.js" }));
  write(join(dir, "node_modules", "@playwright", "test", "index.js"), "module.exports = {};\n");
  const core = join(dir, "node_modules", "playwright-core");
  write(join(core, "package.json"), JSON.stringify({ name: "playwright-core", version: "1.64.1", main: "index.js" }));
  write(join(core, "index.js"), `module.exports = { chromium: { executablePath: () => ${JSON.stringify(executable)} } };\n`);
  write(
    join(core, "browsers.json"),
    JSON.stringify({
      browsers: [
        { name: "chromium", revision: "1248", browserVersion: "156.0.8078.4" },
        { name: "chromium-headless-shell", revision: "1249", browserVersion: "156.0.8078.4" },
      ],
    }),
  );
  return dir;
}

function browsers(installed: { full?: boolean; shell?: boolean; fullFolderOnly?: boolean }): string {
  const root = temp("browsers");
  if (installed.full === true || installed.fullFolderOnly === true) mkdirSync(join(root, "chromium-1248", "chrome-linux64"), { recursive: true });
  if (installed.full === true) writeFileSync(join(root, "chromium-1248", "INSTALLATION_COMPLETE"), "");
  if (installed.shell === true) write(join(root, "chromium_headless_shell-1249", "INSTALLATION_COMPLETE"), "");
  return root;
}

const chrome = (root: string): string => join(root, "chromium-1248", "chrome-linux64", "chrome");

describe("pinnedChromium", () => {
  it("is no-playwright when the app has no @playwright/test", () => {
    const dir = temp("bare");
    write(join(dir, "package.json"), "{}");
    expect(pinnedChromium(dir)).toEqual({ kind: "no-playwright" });
  });

  it("is installed when both the full build and the headless shell are complete, with the browser version", () => {
    const root = browsers({ full: true, shell: true });
    expect(pinnedChromium(app(chrome(root)))).toEqual({ kind: "found", installed: true, version: "156.0.8078.4" });
  });

  it("is not installed when the headless shell is missing, or the full build's install did not complete", () => {
    expect(pinnedChromium(app(chrome(browsers({ full: true }))))).toMatchObject({ kind: "found", installed: false });
    expect(pinnedChromium(app(chrome(browsers({ fullFolderOnly: true, shell: true }))))).toMatchObject({ kind: "found", installed: false });
    expect(pinnedChromium(app(chrome(browsers({}))))).toMatchObject({ kind: "found", installed: false });
  });

  it("is unknown, with the reason, when Chromium's path is not in Playwright's layout", () => {
    const r = pinnedChromium(app("/opt/somewhere/chrome"));
    expect(r.kind).toBe("unknown");
    expect(r.kind === "unknown" ? r.reason : "").toContain("/opt/somewhere/chrome");
  });
});
