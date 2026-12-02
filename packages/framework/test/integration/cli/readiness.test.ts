/**
 * `doctor` and `setup` (CLI-REQ-009, CLI-AC-013; PL-38, PL-39; DEC-0958…DEC-0960), run as
 * `npx <package> doctor|setup` in a copy of the template on the real file system: the app's
 * definition loaded by esbuild in memory, the real `.dev.vars`, a browsers folder
 * (`PLAYWRIGHT_BROWSERS_PATH`) left empty so the pinned Chromium is missing, an empty home folder,
 * no Cloudflare settings.
 *
 * Edge cases listed before writing (testing-standards resources/edge-cases.md):
 * - repetition: doctor twice changes nothing (a snapshot of the app, the home and the browsers
 *   folder); setup twice: the second run is "already done" everywhere and `.dev.vars` is unchanged;
 * - boundaries: the app's own check failing before setup and passing after it (P-22 r6); no
 *   `.framework/` folder appears from doctor although it loads the app;
 * - access: the browser install, outside the app, never happens without `--install-browser`
 *   (the browsers folder stays empty);
 * - failures: the dependencies missing (the folder without node_modules: secrets and the app check
 *   are not checked); not a git repository (setup warns, exit 0, CLI-REQ-006); usage mistakes
 *   (exit 2, not echoed, nothing written);
 * - text: no output holds a `.dev.vars` value;
 * - time: not applicable (no clock).
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import { FixtureApp, FW_DIR, REPO_ROOT, run, type RunResult } from "../../fixtures/support/app.js";

const TIMEOUT = 300_000;
const TEMPLATE = join(REPO_ROOT, "apps", "template");

let app: FixtureApp;
let home: string;
let browsers: string;

/** Every path under `dir` with its size, mode and modification time, not following `node_modules`. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const name of readdirSync(at).sort()) {
      const p = join(at, name);
      if (name === "node_modules") {
        out[p] = "node_modules";
        continue;
      }
      const s = statSync(p);
      out[p] = `${String(s.mode)}:${String(s.size)}:${String(s.mtimeMs)}`;
      if (s.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out;
}

function env(extra: Record<string, string> = {}): Record<string, string | undefined> {
  return {
    HOME: home,
    PLAYWRIGHT_BROWSERS_PATH: browsers,
    APP_E2E_BROWSER: undefined,
    CLOUDFLARE_API_TOKEN: "",
    CLOUDFLARE_ACCOUNT_ID: "",
    CLOUDFLARE_SECRETS_FILE: join(home, "no-such-secrets-file"),
    ...extra,
  };
}

const cli = (args: readonly string[], extra: Record<string, string> = {}): Promise<RunResult> => app.cli(args, { env: env(extra), timeoutMs: TIMEOUT });
const show = (r: RunResult): string => `exit ${String(r.code)}:\n${r.output.slice(-6000)}`;
const devVarValues = (): string[] =>
  readFileSync(app.path(".dev.vars"), "utf8")
    .split("\n")
    .map((l) => l.slice(l.indexOf("=") + 1).trim())
    .filter((v) => v.length >= 8);

beforeAll(async () => {
  app = await FixtureApp.copyOf(TEMPLATE);
  home = mkdtempSync(join(tmpdir(), "wp18-home-"));
  browsers = mkdtempSync(join(tmpdir(), "wp18-browsers-"));
  // The app declares its own check and setup step (P-22 r6): a local service's marker file.
  const pkg = JSON.parse(await app.read("package.json")) as { scripts: Record<string, string> };
  pkg.scripts["doctor:app"] = `node -e "if (!require('fs').existsSync('.feed/ready')) { console.log('the feed server cannot start: run its setup'); process.exit(1) }"`;
  pkg.scripts["setup:app"] = `node -e "require('fs').mkdirSync('.feed', { recursive: true }); require('fs').writeFileSync('.feed/ready', 'ok')"`;
  await app.write("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
}, TIMEOUT);

afterAll(async () => {
  await app.dispose();
  rmSync(home, { recursive: true, force: true });
  rmSync(browsers, { recursive: true, force: true });
});

describe("doctor and setup on a copy of the template", () => {
  it(
    tag("CLI-AC-013", "doctor on a fresh copy lists the misses with their fixes, exits 0, and changes nothing in the app, the home folder or the browsers folder, run twice"),
    async () => {
      const before = [snapshot(app.dir), snapshot(home), snapshot(browsers)];
      const first = await cli(["doctor"]);
      const second = await cli(["doctor"]);
      expect(first.code, show(first)).toBe(0);
      expect([snapshot(app.dir), snapshot(home), snapshot(browsers)]).toEqual(before);
      expect(app.exists(".framework")).toBe(false);
      expect(second.stdout).toBe(first.stdout);
      expect(first.stdout).toMatch(/ok +dependencies/);
      expect(first.stdout).toMatch(/missing +local secrets +no local value in \.dev\.vars for apiKey/);
      expect(first.stdout).toMatch(/missing +e2e-ui browser +the pinned Chromium .* is not installed/);
      expect(first.stdout).toContain("npm run setup -- --install-browser");
      expect(first.stdout).toMatch(/note +cloud credentials +CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID not set/);
      expect(first.stdout).toMatch(/missing +app checks +`doctor:app` failed \(exit 1\)/);
      expect(first.stdout).toContain("the feed server cannot start");
      expect(first.stdout).toMatch(/Not ready: 3 missing, 0 not checked/);
    },
    TIMEOUT,
  );

  it(
    tag("CLI-AC-013", "setup without --install-browser fills the local secrets and runs the app's setup:app, installs no browser, warns outside git without failing; doctor then shows only the browser missing"),
    async () => {
      const r = await cli(["setup"]);
      expect(r.code, show(r)).toBe(0);
      expect(r.stdout).toMatch(/setup \(dependencies\): already done/);
      expect(r.stdout).toMatch(/setup \(local-secrets\): set a random local value for .*apiKey.* in \.dev\.vars/);
      expect(r.stdout).toMatch(/setup \(gitignore\): WARNING: this folder is not a git repository/);
      expect(r.stdout).toMatch(/setup \(app\): ran setup:app/);
      expect(r.stdout).toMatch(/setup \(browser, outside the app\): not done/);
      expect(readdirSync(browsers)).toEqual([]);
      expect(statSync(app.path(".dev.vars")).mode & 0o777).toBe(0o600);
      expect(app.exists(".feed/ready")).toBe(true);
      const after = await cli(["doctor"]);
      expect(after.stdout).toMatch(/ok +local secrets/);
      expect(after.stdout).toMatch(/ok +app checks +`doctor:app` passed/);
      expect(after.stdout).toMatch(/Not ready: 1 missing, 0 not checked/);
      for (const value of devVarValues()) {
        expect(r.output).not.toContain(value);
        expect(after.output).not.toContain(value);
      }
    },
    TIMEOUT,
  );

  it(
    tag("CLI-AC-013", "setup run again changes nothing: every step already done and .dev.vars the same; with an override browser that exists, doctor says ready"),
    async () => {
      const devVars = await app.read(".dev.vars");
      const again = await cli(["setup"]);
      expect(again.code, show(again)).toBe(0);
      for (const step of ["dependencies", "local-secrets"]) expect(again.stdout).toContain(`setup (${step}): already done`);
      expect(await app.read(".dev.vars")).toBe(devVars);
      // Any executable file stands in for a browser here: doctor checks the override's file, it does not launch it.
      const ready = await cli(["doctor"], { APP_E2E_BROWSER: process.execPath });
      expect(ready.stdout, show(ready)).toContain(`override APP_E2E_BROWSER, executable ${process.execPath} (not the pinned build)`);
      expect(ready.stdout).toMatch(/Ready: nothing is missing\./);
      const installWithOverride = await cli(["setup", "--install-browser"], { APP_E2E_BROWSER: process.execPath });
      expect(installWithOverride.stdout).toMatch(/nothing to install: APP_E2E_BROWSER is set/);
      expect(readdirSync(browsers)).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    tag("CLI-AC-013", "usage mistakes exit 2 without echoing the argument and write nothing"),
    async () => {
      const before = snapshot(app.dir);
      for (const args of [["doctor", "--fix"], ["setup", "--yes"], ["setup", "wp18-not-echoed"]]) {
        const r = await cli(args);
        expect(r.code, show(r)).toBe(2);
        expect(r.output).not.toContain("wp18-not-echoed");
      }
      expect(snapshot(app.dir)).toEqual(before);
    },
    TIMEOUT,
  );

  it(
    tag("CLI-AC-013", "in a checkout without its dependencies, doctor reports them missing and leaves the secrets and the app's check unchecked"),
    async () => {
      const bare = await FixtureApp.copyOf(TEMPLATE);
      try {
        await rm(bare.path("node_modules"), { force: true });
        const before = snapshot(bare.dir);
        const r = await run(process.execPath, [join(FW_DIR, "bin", "prototype-framework.js"), "doctor"], bare.dir, { env: env(), timeoutMs: TIMEOUT });
        expect(r.code, show(r)).toBe(0);
        expect(r.stdout).toMatch(/missing +dependencies +not installed: @lago-morph\/prototype-framework/);
        expect(r.stdout).toMatch(/unchecked +local secrets +not checked until the dependencies are installed/);
        expect(r.stdout).toMatch(/unchecked +app checks/);
        expect(snapshot(bare.dir)).toEqual(before);
      } finally {
        await bare.dispose();
      }
    },
    TIMEOUT,
  );
});
