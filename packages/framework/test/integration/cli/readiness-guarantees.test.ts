/**
 * Independent evaluator's tests for `doctor` and `setup` (WP-18; CLI-REQ-009, CLI-REQ-004; PL-38,
 * PL-39; pair P-22 r1, r3, r6). Written from the requirements, not from the implementation: what
 * must hold for the read-only check and the explicit setup, through the package binary, on the
 * real file system, with real child processes and a real local TCP listener standing in for a
 * proxy.
 *
 * What must hold (and where it comes from):
 * - doctor writes nothing anywhere: not in the app (its `node_modules` link included), the home
 *   folder, the temporary folder, the XDG folders, npm's cache, the browsers folder or the
 *   framework's own build; also when the app declares a read-only `doctor:app` (CLI-REQ-009,
 *   P-22 r1, r6);
 * - doctor needs no network and sends nothing: offline it gives the same report, and a declared
 *   proxy receives no connection (P-22 r1 "this check changes nothing");
 * - doctor prints no secret value, credential or proxy address/userinfo, from any source: the
 *   environment, the secrets file, an old `.env.cloudflare`, `.dev.vars`, and the output of the
 *   app's own check that it relays (CLI-REQ-009, CLI-REQ-004);
 * - Node without TypeScript stripping is reported, and a Node with it is not (P-20 r2, DEC-0958);
 * - setup writes only inside the app, except npm's own cache when it has to install (CLI-REQ-009,
 *   P-22 r3), and a second run writes nothing new anywhere (P-22 r2);
 * - exit statuses: setup exits 1 when the app's setup step or the browser install fails, and still
 *   ends with the readiness report (CLI-REQ-009, DEC-0959).
 *
 * Edge cases (testing-standards resources/edge-cases.md):
 * - boundaries: a checkout missing exactly one dependency; a secrets file readable by others (a
 *   notice that names the file, never its content); a setting set differently in the environment
 *   and the file;
 * - text: proxy URLs with a user and password in both HTTPS_PROXY/https_proxy and HTTP_PROXY;
 *   values long enough to be recognisable;
 * - repetition: setup twice (no new write anywhere, npm's cache included); doctor online and
 *   offline (same report);
 * - failures: the app's check fails and prints secrets; the app's setup step fails; the browser
 *   install fails (offline);
 * - access, order, time: not applicable (a local command, no users, no lists, no clock).
 */
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import { FixtureApp, FW_DIR, REPO_ROOT, run, type RunResult } from "../../fixtures/support/app.js";

const TIMEOUT = 300_000;
const TEMPLATE = join(REPO_ROOT, "apps", "template");
const BIN = join(FW_DIR, "bin", "prototype-framework.js");

const TOKEN_ENV = "wp18eval-env-token-SENTINEL-0001";
const TOKEN_FILE = "wp18eval-file-token-SENTINEL-0002";
const TOKEN_OLD = "wp18eval-old-dotenv-token-SENTINEL-0003";
const ACCOUNT = "wp18eval-account-id-SENTINEL-0004";
const BOOTSTRAP = "wp18eval-bootstrap-SENTINEL-0005";
const PROXY_PW = "wp18evalProxyPwSENTINEL0006";
const HTTP_PROXY_PW = "wp18evalHttpProxyPwSENTINEL0007";

const roots: string[] = [];
function folder(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `wp18eval-${label}-`));
  roots.push(d);
  return d;
}

/** Every entry under `dir` (not following links) with its type, mode, size and modification time. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const name of readdirSync(at).sort()) {
      const p = join(at, name);
      const s = lstatSync(p);
      out[relative(dir, p)] = `${s.isSymbolicLink() ? "link" : s.isDirectory() ? "dir" : "file"}:${String(s.mode)}:${String(s.size)}:${String(s.mtimeMs)}`;
      if (s.isDirectory() && !s.isSymbolicLink()) walk(p);
    }
  };
  walk(dir);
  return out;
}

/** Files under `dir` (not following links) modified after `since` (ms). */
function changedSince(dir: string, since: number, skip: (rel: string) => boolean = () => false): string[] {
  const out: string[] = [];
  const walk = (at: string): void => {
    for (const name of readdirSync(at)) {
      const p = join(at, name);
      const rel = relative(dir, p);
      if (skip(rel)) continue;
      const s = lstatSync(p);
      if (s.mtimeMs > since || s.ctimeMs > since) out.push(rel);
      if (s.isDirectory() && !s.isSymbolicLink()) walk(p);
    }
  };
  walk(dir);
  return out.sort();
}

/** A clean, controlled environment: every outside folder a command could write is a fresh empty one. */
interface Outside {
  readonly home: string;
  readonly tmp: string;
  readonly xdg: string;
  readonly npmCache: string;
  readonly browsers: string;
}
function outside(): Outside {
  const base = folder("outside");
  const o = { home: join(base, "home"), tmp: join(base, "tmp"), xdg: join(base, "xdg"), npmCache: join(base, "npm-cache"), browsers: join(base, "browsers") };
  for (const d of Object.values(o)) mkdirSync(d);
  return o;
}
function envFor(o: Outside, extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    HOME: o.home,
    TMPDIR: o.tmp,
    XDG_CACHE_HOME: join(o.xdg, "cache"),
    XDG_CONFIG_HOME: join(o.xdg, "config"),
    XDG_DATA_HOME: join(o.xdg, "data"),
    XDG_STATE_HOME: join(o.xdg, "state"),
    npm_config_cache: o.npmCache,
    PLAYWRIGHT_BROWSERS_PATH: o.browsers,
    APP_E2E_BROWSER: undefined,
    CLOUDFLARE_API_TOKEN: "",
    CLOUDFLARE_ACCOUNT_ID: "",
    CLOUDFLARE_BOOTSTRAP_TOKEN: "",
    CLOUDFLARE_SECRETS_FILE: join(o.home, "no-such-secrets-file"),
    HTTPS_PROXY: "",
    https_proxy: "",
    HTTP_PROXY: "",
    http_proxy: "",
    NO_PROXY: "",
    no_proxy: "",
    NODE_COMPILE_CACHE: undefined,
    ...extra,
  };
}
/**
 * npm 10.9 and later (the one official Node 22 builds bundle) turns on Node's compile cache in
 * `$TMPDIR/node-compile-cache` every time it runs, so a step that runs npm (`setup`'s
 * `npm install`, the browser install's `npm exec`) leaves it there. It is npm's, like its package
 * cache (evaluation WP-18 N-1); `doctor` runs no npm and must not create it.
 */
const NPM_COMPILE_CACHE = "node-compile-cache";
const withoutNpmCompileCache = (t: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(t).filter(([k]) => k !== NPM_COMPILE_CACHE && !k.startsWith(`${NPM_COMPILE_CACHE}/`)));
const snapOutside = (o: Outside): Record<string, string>[] => [tree(o.home), tree(o.tmp), tree(o.xdg), tree(o.npmCache), tree(o.browsers)];
/** As `snapOutside`, with npm's compile cache left out of TMPDIR (for the steps that run npm). */
const snapOutsideNpm = (o: Outside): Record<string, string>[] => [tree(o.home), withoutNpmCompileCache(tree(o.tmp)), tree(o.xdg), tree(o.npmCache), tree(o.browsers)];
const show = (r: RunResult): string => `exit ${String(r.code)}:\n${r.output.slice(-6000)}`;

/** Values in `.dev.vars` long enough to be recognisable. */
function devVarValues(dir: string): string[] {
  return readFileSync(join(dir, ".dev.vars"), "utf8")
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => l.slice(l.indexOf("=") + 1).trim())
    .filter((v) => v.length >= 8);
}

async function setScripts(app: FixtureApp, scripts: Record<string, string | undefined>): Promise<void> {
  const pkg = JSON.parse(await app.read("package.json")) as { scripts: Record<string, string | undefined> };
  Object.assign(pkg.scripts, scripts);
  for (const [k, v] of Object.entries(pkg.scripts)) if (v === undefined) delete pkg.scripts[k];
  await app.write("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
}

/** A TCP listener standing in for a proxy: it counts the connections it receives. */
async function recordingProxy(): Promise<{ port: number; connections: () => number; close: () => Promise<void> }> {
  let count = 0;
  const server: Server = createServer((socket) => {
    count += 1;
    socket.destroy();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return { port: address.port, connections: () => count, close: () => new Promise((done) => server.close(() => done())) };
}

let app: FixtureApp;

beforeAll(async () => {
  app = await FixtureApp.copyOf(TEMPLATE);
}, TIMEOUT);

afterAll(async () => {
  await app.dispose();
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("doctor: read-only everywhere, no network, no secret in its output", () => {
  it(
    tag("CLI-AC-013", "doctor, with a read-only doctor:app, writes nothing in the app, its node_modules link, home, TMPDIR, the XDG folders, npm's cache, the browsers folder or the framework's build; offline it gives the same report"),
    async () => {
      await setScripts(app, { "doctor:app": `node -e "process.exit(require('fs').existsSync('package.json') ? 0 : 1)"`, "setup:app": undefined });
      const o = outside();
      const beforeApp = tree(app.dir);
      const beforeOutside = snapOutside(o);
      const started = Date.now() - 1;
      const online = await app.cli(["doctor"], { env: envFor(o), timeoutMs: TIMEOUT });
      const offline = await app.cli(["doctor"], { env: envFor(o), timeoutMs: TIMEOUT, offline: true });
      expect(online.code, show(online)).toBe(0);
      expect(offline.code, show(offline)).toBe(0);
      expect(online.stdout).toMatch(/ok +app checks +`doctor:app` passed/);
      expect(offline.stdout).toBe(online.stdout);
      expect(tree(app.dir)).toEqual(beforeApp);
      expect(snapOutside(o)).toEqual(beforeOutside);
      // The framework's build and the packages doctor reads (esbuild, Playwright) are not written either.
      expect(changedSince(join(FW_DIR, "dist"), started)).toEqual([]);
      for (const pkg of ["esbuild", "playwright-core", "@playwright"]) expect(changedSince(join(REPO_ROOT, "node_modules", pkg), started), pkg).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    tag("CLI-AC-004", "doctor prints no credential, account ID, old-file token or proxy userinfo/address from any source, and sends nothing to the declared proxy"),
    async () => {
      await setScripts(app, { "doctor:app": `node -e "process.exit(0)"`, "setup:app": undefined });
      const o = outside();
      const proxy = await recordingProxy();
      try {
        const secretsFile = join(o.home, "cf");
        writeFileSync(secretsFile, `CLOUDFLARE_API_TOKEN=${TOKEN_FILE}\nCLOUDFLARE_ACCOUNT_ID=${ACCOUNT}\n`, { mode: 0o644 });
        await app.write(".env.cloudflare", `CLOUDFLARE_API_TOKEN=${TOKEN_OLD}\n`);
        const proxyUrl = `http://wp18user:${PROXY_PW}@127.0.0.1:${String(proxy.port)}`;
        const r = await app.cli(["doctor"], {
          env: envFor(o, {
            CLOUDFLARE_API_TOKEN: TOKEN_ENV,
            CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
            CLOUDFLARE_BOOTSTRAP_TOKEN: BOOTSTRAP,
            CLOUDFLARE_SECRETS_FILE: secretsFile,
            HTTPS_PROXY: proxyUrl,
            https_proxy: proxyUrl,
            HTTP_PROXY: `http://wp18user:${HTTP_PROXY_PW}@127.0.0.1:${String(proxy.port)}`,
          }),
          timeoutMs: TIMEOUT,
        });
        expect(r.code, show(r)).toBe(0);
        // It did look: the sources and notices are there, by name only.
        expect(r.stdout).toContain("CLOUDFLARE_API_TOKEN from the environment variable CLOUDFLARE_API_TOKEN");
        expect(r.stdout).toMatch(/can be read by other users/);
        expect(r.stdout).toMatch(/\.env\.cloudflare/);
        expect(r.stdout).toMatch(/HTTPS_PROXY/);
        for (const value of [TOKEN_ENV, TOKEN_FILE, TOKEN_OLD, ACCOUNT, BOOTSTRAP, PROXY_PW, HTTP_PROXY_PW, "wp18user", `127.0.0.1:${String(proxy.port)}`]) {
          expect(r.output, `doctor's output shows ${value}`).not.toContain(value);
        }
        expect(proxy.connections(), "doctor sent something through the declared proxy").toBe(0);
      } finally {
        await proxy.close();
        await app.remove(".env.cloudflare");
      }
    },
    TIMEOUT,
  );

  it(
    tag("CLI-AC-004", "doctor relays a failing doctor:app's output without the secret values it knows: the cloud token, the proxy's password and the .dev.vars values"),
    async () => {
      const o = outside();
      await setScripts(app, { "doctor:app": undefined, "setup:app": undefined });
      const filled = await app.cli(["setup"], { env: envFor(o), timeoutMs: TIMEOUT });
      expect(filled.code, show(filled)).toBe(0);
      const values = devVarValues(app.dir);
      expect(values.length).toBeGreaterThan(0);
      // A check that fails and prints what it was given, as a careless error message would.
      await setScripts(app, { "doctor:app": `cat .dev.vars; echo "token $CLOUDFLARE_API_TOKEN via $HTTPS_PROXY"; exit 1` });
      const r = await app.cli(["doctor"], {
        env: envFor(o, { CLOUDFLARE_API_TOKEN: TOKEN_ENV, HTTPS_PROXY: `http://wp18user:${PROXY_PW}@127.0.0.1:9` }),
        timeoutMs: TIMEOUT,
      });
      expect(r.code, show(r)).toBe(0);
      expect(r.stdout).toMatch(/missing +app checks +`doctor:app` failed \(exit 1\)/);
      for (const value of [TOKEN_ENV, PROXY_PW, ...values]) expect(r.output, `doctor relayed the secret value ${value.slice(0, 6)}…`).not.toContain(value);
      await setScripts(app, { "doctor:app": undefined });
    },
    TIMEOUT,
  );
});

describe("doctor: the Node check on a real Node", () => {
  const tsNote = /note +node +this Node build cannot run TypeScript files itself/;

  it("reports a Node without TypeScript type stripping (forced off with --no-experimental-strip-types) as a note, and reports it exactly when the Node in use lacks it", async () => {
    const o = outside();
    const env = { ...process.env, ...envFor(o) } as NodeJS.ProcessEnv;
    const off = spawnSync(process.execPath, ["--no-experimental-strip-types", BIN, "doctor"], { cwd: app.dir, env, encoding: "utf8", timeout: TIMEOUT });
    expect(off.status, off.stdout + off.stderr).toBe(0);
    expect(off.stdout).toMatch(tsNote);
    expect(off.stdout).toMatch(new RegExp(`ok +node +Node ${process.versions.node.replace(/\./g, "\\.")}, in the supported range`));
    const plain = spawnSync(process.execPath, [BIN, "doctor"], { cwd: app.dir, env, encoding: "utf8", timeout: TIMEOUT });
    const strips = spawnSync(process.execPath, ["-p", "Boolean(process.features.typescript)"], { env, encoding: "utf8" }).stdout.trim() === "true";
    expect(plain.status, plain.stdout + plain.stderr).toBe(0);
    if (strips) expect(plain.stdout).not.toMatch(tsNote);
    else expect(plain.stdout).toMatch(tsNote);
  }, TIMEOUT);
});

describe("setup: writes only inside the app; exit statuses", () => {
  it("in a checkout missing a dependency, setup installs it and writes nothing outside the app but npm's own cache; a second run writes nothing new anywhere", async () => {
    const o = outside();
    const dir = folder("mini");
    mkdirSync(join(dir, "src"));
    mkdirSync(join(dir, "vendor", "localdep"), { recursive: true });
    writeFileSync(join(dir, "vendor", "localdep", "package.json"), JSON.stringify({ name: "localdep", version: "1.0.0" }));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "mini", version: "1.0.0", private: true, type: "module", dependencies: { localdep: "file:./vendor/localdep" } }));
    writeFileSync(join(dir, "src", "app.ts"), `import { defineApp } from ${JSON.stringify(join(FW_DIR, "dist", "index.js"))};\nexport default defineApp({ name: "mini", secrets: ["apiKey"] as const, routes: () => {} });\n`);
    const before = snapOutside(o);
    const first = await run(process.execPath, [BIN, "setup"], dir, { env: envFor(o), timeoutMs: TIMEOUT, offline: true });
    expect(first.code, show(first)).toBe(0);
    expect(first.stdout).toMatch(/setup \(dependencies\): installed the dependencies/);
    expect(first.stdout).toMatch(/setup \(local-secrets\): set a random local value for .*apiKey/);
    // Outside the app, only npm's own caches: its package cache and its compile cache in TMPDIR.
    const [home, tmp, xdg, , browsers] = snapOutsideNpm(o);
    expect([home, tmp, xdg, browsers]).toEqual([before[0], before[1], before[2], before[4]]);
    // `.framework/` is the framework's own scratch folder in the app (git-ignored): loading the app
    // makes and removes a bundle there on every run, which touches only the folder's own time.
    const appTree = (): Record<string, string> => Object.fromEntries(Object.entries(tree(dir)).filter(([k]) => k !== ".framework"));
    const afterFirst = [appTree(), ...snapOutsideNpm(o)];
    const second = await run(process.execPath, [BIN, "setup"], dir, { env: envFor(o), timeoutMs: TIMEOUT, offline: true });
    expect(second.code, show(second)).toBe(0);
    for (const step of ["dependencies", "local-secrets"]) expect(second.stdout).toContain(`setup (${step}): already done`);
    expect([appTree(), ...snapOutsideNpm(o)]).toEqual(afterFirst);
  }, TIMEOUT);

  it("exits 1 when the app's setup:app fails, and still ends with the readiness report; with no browser flag nothing is installed", async () => {
    const o = outside();
    await setScripts(app, { "doctor:app": undefined, "setup:app": `node -e "console.log('cannot start the feed'); process.exit(4)"` });
    const r = await app.cli(["setup"], { env: envFor(o), timeoutMs: TIMEOUT });
    expect(r.code, show(r)).toBe(1);
    expect(r.stdout).toMatch(/setup \(app\): setup:app failed \(exit 4\)/);
    expect(r.stdout).toContain("setup: readiness now:");
    expect(readdirSync(o.browsers)).toEqual([]);
    await setScripts(app, { "setup:app": undefined });
  }, TIMEOUT);

  it("with --install-browser and the pinned Chromium missing, a failed install (offline) exits 1, says so, and still ends with the readiness report", async () => {
    const o = outside();
    const r = await app.cli(["setup", "--install-browser"], { env: envFor(o), timeoutMs: TIMEOUT, offline: true });
    expect(r.code, show(r)).toBe(1);
    expect(r.stdout).toMatch(/setup \(browser, outside the app\): installing the pinned Chromium/);
    expect(r.stdout).toMatch(/setup \(browser, outside the app\): the install failed/);
    expect(r.stdout).toMatch(/missing +e2e-ui browser/);
    expect(r.stdout).toContain("setup: readiness now:");
    // Only the flagged location outside the app was touched: home, TMPDIR, XDG are as they were.
    expect([tree(o.home), withoutNpmCompileCache(tree(o.tmp)), tree(o.xdg)]).toEqual([{}, {}, {}]);
  }, TIMEOUT);
});
