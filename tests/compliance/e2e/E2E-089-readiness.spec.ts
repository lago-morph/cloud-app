/**
 * E2E-089 — A fresh checkout: readiness, one explicit setup, readiness again (Where: Local; PL-38,
 * PL-39; pair P-22; DEC-0958…DEC-0960, DEC-0963).
 *
 * An app is made with the packed `npm create` starter (template and skill bundled), given the
 * packed framework (`--framework file:<tarball>`) and `--no-install`; the starter commits it. The
 * app declares its own read-only check (`doctor:app`: a local service's marker file exists) and its
 * own setup step (`setup:app`: makes the marker), committed. A `git clone` of it is the fresh
 * checkout: no `node_modules`, no `.dev.vars`, no marker. The browsers folder
 * (`PLAYWRIGHT_BROWSERS_PATH`) is an empty folder, so the pinned Chromium is missing; the home
 * folder is empty and there are no Cloudflare settings. Installing the dependencies needs the npm
 * registry (as E2E-001's scaffold does), not a cloud.
 *
 * Steps: `npm install` (the first half of the setup request on a checkout with no `node_modules`,
 * as the skill says); `npm run doctor` lists the misses and changes nothing; `npm run setup`; the
 * same `doctor` shows only the browser missing; `setup` again changes nothing; with
 * `APP_E2E_BROWSER` naming an executable, `doctor` says ready.
 *
 * Edge cases listed before writing (testing-standards resources/edge-cases.md):
 * - repetition: doctor twice (same report, nothing changed); setup twice (already done, `.dev.vars`
 *   the same);
 * - access: the browser install outside the app is refused without its flag (the browsers folder
 *   stays empty); nothing is written in the home folder but npm's own cache and logs (`~/.npm`, npm's
 *   writes, outside the framework's guarantee; npm's cache is not inherited, so this is seen as written);
 * - failures (expected errors): an unknown option to setup or doctor exits 2 and changes nothing;
 *   the app's own check fails before setup and passes after;
 * - text: no output holds a `.dev.vars` value;
 * - boundaries: the checkout with no `.dev.vars` at all; order and time: not applicable (no lists,
 *   no clock); local versus cloud: no cloud command runs (cloud credentials are only a note).
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tag } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { noCredentials } from "./support/offline-env.js";
import { packFramework, packStarter } from "./support/packs.js";
import { run, tail, type RunResult } from "./support/process.js";

/** A git identity for the starter's first commit, as a configured machine has; CI runners have none. */
const GIT_ENV = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };

let root = "";

test.afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

/** `home` without npm's own folder (`.npm`: its cache and logs, written by every npm run). */
const homeWithoutNpm = (home: string): Record<string, string> => Object.fromEntries(Object.entries(snapshot(home)).filter(([p]) => !p.startsWith(join(home, ".npm"))));

/** Every path under `dir` with its mode, size and modification time, skipping `node_modules` and `.git`. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const name of readdirSync(at).sort()) {
      if (name === "node_modules" || name === ".git") continue;
      const p = join(at, name);
      const s = statSync(p);
      out[p] = `${String(s.mode)}:${String(s.size)}:${String(s.mtimeMs)}`;
      if (s.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out;
}

test(tag("E2E-089", "a fresh checkout: doctor lists the misses and changes nothing, setup fills the app's part and refuses the browser without its flag, doctor then shows only the browser, a second setup changes nothing"), async () => {
  test.setTimeout(30 * 60_000);
  root = mkdtempSync(join(tmpdir(), "e2e-089-"));
  const home = join(root, "home");
  const browsers = join(root, "browsers");
  mkdirSync(home);
  mkdirSync(browsers);
  const env = { ...noCredentials(process.env, undefined), ...GIT_ENV, HOME: home, PLAYWRIGHT_BROWSERS_PATH: browsers, CLOUDFLARE_SECRETS_FILE: join(home, "no-secrets-file") };
  delete (env as Record<string, string | undefined>).APP_E2E_BROWSER;
  // npm's cache and logs go to the empty home (`~/.npm`), not to an inherited cache: the claim
  // "nothing outside the app but npm's own files" is then checked as written (evaluation N-1).
  for (const name of Object.keys(env)) if (/^npm_config_cache$/i.test(name)) delete (env as Record<string, string | undefined>)[name];
  const npm = (cwd: string, args: readonly string[], extra: Record<string, string> = {}): Promise<RunResult> => run("npm", args, { cwd, env: { ...env, ...extra }, timeoutMs: 15 * 60_000 });

  // The app, committed by the starter, with its own check and setup step committed on top.
  const framework = await packFramework(root);
  const starter = await packStarter(root);
  const origin = join(root, "origin");
  const created = await run(process.execPath, [join(starter, "bin", "create-prototype-app.js"), origin, "--framework", `file:${framework}`, "--no-install"], { cwd: root, env, timeoutMs: 300_000 });
  expect(created.status, tail(created.output)).toBe(0);
  const pkgFile = join(origin, "package.json");
  const pkg = JSON.parse(readFileSync(pkgFile, "utf8")) as { scripts: Record<string, string> };
  expect(pkg.scripts.doctor).toBe("prototype-framework doctor");
  expect(pkg.scripts.setup).toBe("prototype-framework setup");
  pkg.scripts["doctor:app"] = `node -e "if (!require('fs').existsSync('.feed/ready')) { console.log('the feed server cannot start: run its setup'); process.exit(1) }"`;
  pkg.scripts["setup:app"] = `node -e "require('fs').mkdirSync('.feed', { recursive: true }); require('fs').writeFileSync('.feed/ready', 'ok')"`;
  writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(join(origin, ".gitignore"), `${readFileSync(join(origin, ".gitignore"), "utf8")}.feed/\n`);
  for (const args of [["add", "-A"], ["commit", "-q", "-m", "the app's own check and setup step"]]) {
    const r = await run("git", args, { cwd: origin, env, timeoutMs: 60_000 });
    expect(r.status, tail(r.output)).toBe(0);
  }

  // The fresh checkout.
  const checkout = join(root, "checkout");
  const cloned = await run("git", ["clone", "-q", origin, checkout], { cwd: root, env, timeoutMs: 120_000 });
  expect(cloned.status, tail(cloned.output)).toBe(0);
  expect(readdirSync(checkout)).not.toContain("node_modules");
  expect(readdirSync(checkout)).not.toContain(".dev.vars");

  await test.step("the dependencies: npm install, the first half of the setup request on a checkout without node_modules", async () => {
    const installed = await npm(checkout, ["install", "--no-audit", "--no-fund"]);
    expect(installed.status, tail(installed.output)).toBe(0);
  });

  let firstReport = "";
  await test.step("doctor lists the misses, each with its fix, and changes nothing (run twice)", async () => {
    const before = [snapshot(checkout), homeWithoutNpm(home), snapshot(browsers)];
    const first = await npm(checkout, ["run", "--silent", "doctor"]);
    const second = await npm(checkout, ["run", "--silent", "doctor"]);
    expect(first.status, tail(first.output)).toBe(0);
    expect([snapshot(checkout), homeWithoutNpm(home), snapshot(browsers)]).toEqual(before);
    expect(second.output).toBe(first.output);
    firstReport = first.output;
    expect(first.output).toMatch(/ok +dependencies/);
    expect(first.output).toMatch(/missing +local secrets +no local value in \.dev\.vars for apiKey/);
    expect(first.output).toMatch(/missing +e2e-ui browser/);
    expect(first.output).toMatch(/missing +app checks +`doctor:app` failed/);
    expect(first.output).toContain("the feed server cannot start");
    expect(first.output).toContain("fix: `npm run setup`");
    expect(first.output).toContain("npm run setup -- --install-browser");
    expect(first.output).toMatch(/Not ready: 3 missing/);
  });

  await test.step("expected errors: an unknown option exits 2 and changes nothing", async () => {
    const before = snapshot(checkout);
    for (const args of [["run", "--silent", "setup", "--", "--yes"], ["run", "--silent", "doctor", "--", "--fix"]]) {
      const r = await npm(checkout, args);
      expect(r.status, `${args.join(" ")}: ${tail(r.output)}`).toBe(2);
    }
    expect(snapshot(checkout)).toEqual(before);
  });

  await test.step("setup without --install-browser: local secrets and the app's step done, the browser listed and not installed", async () => {
    const r = await npm(checkout, ["run", "--silent", "setup"]);
    expect(r.status, tail(r.output)).toBe(0);
    expect(r.output).toMatch(/setup \(local-secrets\): set a random local value for .*apiKey/);
    expect(r.output).toMatch(/setup \(app\): ran setup:app/);
    expect(r.output).toMatch(/setup \(browser, outside the app\): not done/);
    expect(readdirSync(browsers)).toEqual([]);
    expect(readdirSync(home).filter((n) => n !== ".npm"), "outside the app, only npm's own ~/.npm").toEqual([]);
    const after = await npm(checkout, ["run", "--silent", "doctor"]);
    expect(after.output).toMatch(/ok +local secrets/);
    expect(after.output).toMatch(/ok +app checks/);
    expect(after.output).toMatch(/Not ready: 1 missing, 0 not checked/);
    const values = readFileSync(join(checkout, ".dev.vars"), "utf8")
      .split("\n")
      .map((l) => l.slice(l.indexOf("=") + 1).trim())
      .filter((v) => v.length >= 8);
    expect(values.length).toBeGreaterThan(0);
    for (const v of values) for (const out of [firstReport, r.output, after.output]) expect(out.includes(v)).toBe(false);
  });

  await test.step("setup again changes nothing; with APP_E2E_BROWSER naming an executable, doctor says ready", async () => {
    const devVars = readFileSync(join(checkout, ".dev.vars"), "utf8");
    const again = await npm(checkout, ["run", "--silent", "setup"]);
    expect(again.status, tail(again.output)).toBe(0);
    for (const step of ["dependencies", "local-secrets", "gitignore"]) expect(again.output).toContain(`setup (${step}): already done`);
    expect(readFileSync(join(checkout, ".dev.vars"), "utf8")).toBe(devVars);
    // Any executable stands in for a browser: doctor checks the override's file, it does not launch it.
    const ready = await npm(checkout, ["run", "--silent", "doctor"], { APP_E2E_BROWSER: process.execPath });
    expect(ready.output, tail(ready.output)).toMatch(/Ready: nothing is missing\./);
  });
});
