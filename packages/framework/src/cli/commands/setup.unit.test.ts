/**
 * `setup [--install-browser]` (PL-39; P-22 r2, r3, r6; DEC-0959, DEC-0960): the one explicit,
 * repeatable setup. Fakes for the local setup (`runLocalSetup`'s outcomes), the app's setup steps,
 * the browser's state, the browser install and the closing readiness report; a real package.json.
 *
 * Edge cases listed before writing (testing-standards resources/edge-cases.md):
 * - repetition: a second run after a complete one does nothing new and says so (idempotent);
 * - boundaries: no app setup script; an empty one; the browser already installed with the flag
 *   (nothing to install); an override set with the flag (never installs);
 * - failures: npm install failed (exit 1, the rest still runs); the app's setup fails (exit 1); the
 *   browser install fails (exit 1); a git warning (never a failure, CLI-REQ-006);
 * - access: the browser install, outside the app, never runs without its flag;
 * - text: an unknown option or argument is a usage error that is not echoed;
 * - time: not applicable (no clock).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { LocalSetupOutcome } from "../../provision/core/local-setup.js";
import { captureIo } from "../io.test-support.js";
import type { ReadinessFinding } from "./doctor.js";
import { setupCommand, type SetupDeps } from "./setup.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function app(scripts: Record<string, string> = {}): string {
  const d = mkdtempSync(join(tmpdir(), "setup-"));
  dirs.push(d);
  writeFileSync(join(d, "package.json"), JSON.stringify({ name: "setupapp", scripts }));
  return d;
}

const DONE: LocalSetupOutcome[] = [
  { step: "dependencies", result: "already" },
  { step: "local-secrets", result: "already" },
  { step: "gitignore", result: "already" },
];
const BROWSER_OK: ReadinessFinding = { check: "e2e-ui browser", status: "ok", detail: "the pinned Chromium is installed" };
const BROWSER_MISSING: ReadinessFinding = { check: "e2e-ui browser", status: "missing", detail: "the pinned Chromium is not installed", fix: "…" };

function deps(over: Partial<SetupDeps> = {}): SetupDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    env: {},
    localSetup: () => (calls.push("local"), Promise.resolve(DONE)),
    runAppSetup: (_dir, command) => (calls.push(`app:${command}`), Promise.resolve(0)),
    browser: () => (calls.push("browser"), BROWSER_OK),
    installBrowser: () => (calls.push("install-browser"), Promise.resolve()),
    readiness: () => (calls.push("readiness"), Promise.resolve([{ check: "node", status: "ok", detail: "Node 22.22.0" }])),
    ...over,
  };
}

async function setup(dir: string, d: SetupDeps, args: string[] = []): Promise<{ code: number; out: string }> {
  const io = captureIo(dir);
  const code = await setupCommand(d)(args, io);
  return { code, out: io.out + io.err };
}

describe("setup", () => {
  it("runs the local setup, the app's setup:app, then prints the readiness report; exit 0", async () => {
    const d = deps();
    const r = await setup(app({ "setup:app": "node scripts/seed.mjs" }), d);
    expect(r.code).toBe(0);
    expect(d.calls).toEqual(["local", "app:node scripts/seed.mjs", "browser", "readiness"]);
    expect(r.out).toMatch(/writes only inside the app/);
    expect(r.out).toMatch(/setup \(dependencies\): already done/);
    expect(r.out).toMatch(/setup \(app\): ran setup:app/);
    expect(r.out).toMatch(/Ready: nothing is missing/);
  });

  it("says when the app has no setup steps of its own (no script, or an empty one)", async () => {
    for (const scripts of [{}, { "setup:app": "  " }]) {
      const d = deps();
      const r = await setup(app(scripts), d);
      expect(r.code).toBe(0);
      expect(d.calls.some((c) => c.startsWith("app:"))).toBe(false);
      expect(r.out).toMatch(/setup \(app\): the app declares no setup steps/);
    }
  });

  it("is repeatable: a second run after a complete first one changes nothing new and says each step is already done", async () => {
    let first = true;
    const d = deps({
      localSetup: () => {
        const outcomes: LocalSetupOutcome[] = first
          ? [
              { step: "dependencies", result: "applied", message: "installed the dependencies (npm install)" },
              { step: "local-secrets", result: "applied", message: "set a random local value for apiKey in .dev.vars" },
              { step: "gitignore", result: "already" },
            ]
          : DONE;
        first = false;
        return Promise.resolve(outcomes);
      },
    });
    const dir = app();
    const one = await setup(dir, d);
    expect(one.out).toContain("set a random local value for apiKey in .dev.vars");
    const two = await setup(dir, d);
    expect(two.code).toBe(0);
    for (const step of ["dependencies", "local-secrets", "gitignore"]) expect(two.out).toContain(`setup (${step}): already done`);
  });

  it("never installs the browser without --install-browser: it lists the install as outside the app with its request", async () => {
    const d = deps({ browser: () => BROWSER_MISSING });
    const r = await setup(app(), d);
    expect(r.code).toBe(0);
    expect(d.calls).not.toContain("install-browser");
    expect(r.out).toMatch(/setup \(browser, outside the app\): not done/);
    expect(r.out).toContain("npm run setup -- --install-browser");
    expect(r.out).toMatch(/user's yes/);
  });

  it("with --install-browser, installs the pinned browser when it is missing, then reports readiness", async () => {
    const d = deps({ browser: () => BROWSER_MISSING });
    const r = await setup(app(), d, ["--install-browser"]);
    expect(r.code).toBe(0);
    expect(d.calls).toEqual(["local", "install-browser", "readiness"]);
    expect(r.out).toContain("npm exec --no -- playwright install chromium");
  });

  it("with --install-browser, installs nothing when the browser is already there or an override is set", async () => {
    const present = deps();
    expect((await setup(app(), present, ["--install-browser"])).out).toMatch(/setup \(browser, outside the app\): nothing to install/);
    expect(present.calls).not.toContain("install-browser");
    const override = deps({ env: { APP_E2E_BROWSER: "/nope/chrome" }, browser: () => ({ ...BROWSER_MISSING, detail: "APP_E2E_BROWSER names /nope/chrome" }) });
    const r = await setup(app(), override, ["--install-browser"]);
    expect(override.calls).not.toContain("install-browser");
    expect(r.out).toMatch(/APP_E2E_BROWSER is set/);
  });

  it("exits 1 when npm install, the app's setup or the browser install fails, still running the other steps; a git warning does not fail it", async () => {
    const npmFailed = deps({ localSetup: () => Promise.resolve([{ step: "dependencies", result: "warned", message: "npm install failed (exit 1); run it again" }, DONE[1]!, DONE[2]!]) });
    const a = await setup(app({ "setup:app": "x" }), npmFailed);
    expect(a.code).toBe(1);
    expect(npmFailed.calls).toContain("app:x");
    expect(npmFailed.calls).toContain("readiness");

    const appFailed = deps({ runAppSetup: () => Promise.resolve(4) });
    const b = await setup(app({ "setup:app": "x" }), appFailed);
    expect(b.code).toBe(1);
    expect(b.out).toMatch(/setup:app failed \(exit 4\)/);

    const installFailed = deps({ browser: () => BROWSER_MISSING, installBrowser: () => Promise.reject(new Error("download blocked")) });
    const c = await setup(app(), installFailed, ["--install-browser"]);
    expect(c.code).toBe(1);
    expect(c.out).toContain("download blocked");

    const gitWarned = deps({ localSetup: () => Promise.resolve([DONE[0]!, DONE[1]!, { step: "gitignore", result: "warned", message: "WARNING: this folder is not a git repository" }]) });
    const g = await setup(app(), gitWarned);
    expect(g.code).toBe(0);
    expect(g.out).toContain("WARNING: this folder is not a git repository");
  });

  it("refuses unknown options and arguments without echoing them, before doing anything", async () => {
    const d = deps();
    const io = captureIo(app());
    await expect(setupCommand(d)(["--yes"], io)).rejects.toThrow(/--install-browser/);
    await expect(setupCommand(d)(["secret-value-wp18"], io)).rejects.not.toThrow(/secret-value-wp18/);
    expect(d.calls).toEqual([]);
  });
});
