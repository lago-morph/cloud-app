/**
 * `doctor`, the read-only readiness check (PL-38; P-22 r1, r6; P-13 r2; P-20 r2; P-05 r2 locally;
 * DEC-0958, DEC-0960). Real files in temporary folders (the app's `package.json`, `.dev.vars`, the
 * secrets file in a temporary home); fakes for the app's declared secrets, the pinned browser, the
 * Node in use and the app's own check.
 *
 * Edge cases listed before writing (testing-standards resources/edge-cases.md):
 * - boundaries: no package.json; a package.json with no dependencies (installed); one missing
 *   package; no declared secrets; one plain and one generated secret missing; a `.dev.vars` line with
 *   an empty value (missing); the Node range's ends (22.22.0 in, 22.21.9 and 23.0.0 out);
 * - text: secret values and the proxy's address (with a user and password in it) never printed; the
 *   token from the environment and from the file never printed, only where each came from;
 * - order: checks are printed in a fixed order, a fix line under each miss;
 * - repetition: two runs give the same report and leave every file as it was (no write);
 * - failures: the app's definition cannot be loaded (not checked, with the reason); the dependencies
 *   are missing (secrets and the app check not checked); the app's check fails, times out, or is
 *   absent; the pinned browser cannot be located;
 * - access, time: not applicable (a local command with no users, no clock).
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { SecretDeclaration } from "../../secrets/public.js";
import { captureIo } from "../io.test-support.js";
import { registerSecretValue } from "../redact.js";
import { APP_CHECK_SCRIPT, APP_CHECK_TIMEOUT_MS, doctorCommand, readiness, readinessReport, type DoctorDeps, type ReadinessFinding } from "./doctor.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function temp(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `doctor-${label}-`));
  dirs.push(d);
  return d;
}

const SECRET_VALUE = "wp18-secret-value-never-printed-1234";
const TOKEN = "wp18-token-value-never-printed-5678";

/** An app folder with a package.json (`deps` installed as empty packages unless listed in `missing`) and an optional `.dev.vars`. */
function app(options: { deps?: string[]; missing?: string[]; scripts?: Record<string, string>; devVars?: string; noPackageJson?: boolean } = {}): string {
  const dir = temp("app");
  const deps = options.deps ?? [];
  const all = [...deps, ...(options.missing ?? [])];
  if (options.noPackageJson !== true) {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "doctorapp", dependencies: Object.fromEntries(all.map((n) => [n, "1.0.0"])), scripts: options.scripts ?? {} }));
  }
  for (const name of deps) {
    mkdirSync(join(dir, "node_modules", name), { recursive: true });
    writeFileSync(join(dir, "node_modules", name, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
  }
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "app.ts"), "export default {};\n");
  if (options.devVars !== undefined) writeFileSync(join(dir, ".dev.vars"), options.devVars);
  return dir;
}

const ALL_FRAMEWORK_DEV = `SECRET_FRAMEWORK_SESSION_KEY=${SECRET_VALUE}a\nSECRET_FRAMEWORK_LOCAL_TICKET_KEY=${SECRET_VALUE}b\n`;

function deps(over: Partial<DoctorDeps> = {}, declared: readonly SecretDeclaration[] = []): DoctorDeps & { checks: string[] } {
  const home = temp("home");
  const checks: string[] = [];
  return {
    checks,
    env: { CLOUDFLARE_SECRETS_FILE: join(home, "no-secrets-file") },
    home,
    nodeVersion: () => "22.22.0",
    nodeTypeScript: () => true,
    declaredSecrets: () => Promise.resolve(declared),
    pinnedBrowser: () => ({ kind: "found", installed: true, version: "156.0.8078.4" }),
    isExecutable: () => false,
    runAppCheck: (_dir, command) => {
      checks.push(command);
      return Promise.resolve({ code: 0, output: "", timedOut: false });
    },
    ...over,
  };
}

const finding = (findings: readonly ReadinessFinding[], check: ReadinessFinding["check"]): ReadinessFinding[] => findings.filter((f) => f.check === check);
const statusOf = (findings: readonly ReadinessFinding[], check: ReadinessFinding["check"]): string[] => finding(findings, check).map((f) => f.status);

/** Every file under `dir` with its contents and mode, for the no-write checks. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const name of readdirSync(at).sort()) {
      const p = join(at, name);
      const s = statSync(p);
      out[p] = s.isDirectory() ? `dir:${String(s.mode)}` : `${String(s.mode)}:${readFileSync(p, "utf8")}:${String(s.mtimeMs)}`;
      if (s.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out;
}

describe("doctor: Node", () => {
  it("reports a Node in the range as ok and one outside it as missing, naming the range and that setup does not change Node", async () => {
    for (const v of ["22.22.0", "22.30.1"]) expect(statusOf(await readiness(app(), deps({ nodeVersion: () => v })), "node"), v).toEqual(["ok"]);
    for (const v of ["22.21.9", "23.0.0", "20.19.0"]) {
      const [f] = finding(await readiness(app(), deps({ nodeVersion: () => v })), "node");
      expect(f?.status, v).toBe("missing");
      expect(f?.detail).toContain(">=22.22.0 <23");
      expect(f?.fix).toMatch(/outside the app/);
    }
  });

  it("notes a Node build without TypeScript type stripping, without counting it as missing", async () => {
    const findings = await readiness(app(), deps({ nodeTypeScript: () => false }));
    expect(statusOf(findings, "node")).toEqual(["ok", "note"]);
    expect(finding(findings, "node")[1]?.detail).toMatch(/process\.features\.typescript/);
  });
});

describe("doctor: dependencies", () => {
  it("is ok when every package of package.json is installed (none counts as installed)", async () => {
    expect(statusOf(await readiness(app(), deps()), "dependencies")).toEqual(["ok"]);
    expect(statusOf(await readiness(app({ deps: ["left-pad"] }), deps()), "dependencies")).toEqual(["ok"]);
  });

  it("is missing when one package is not installed, naming it and `npm run setup`; local secrets and the app's check are then not checked", async () => {
    const dir = app({ deps: ["left-pad"], missing: ["right-pad"], scripts: { [APP_CHECK_SCRIPT]: "exit 0" } });
    const d = deps();
    const findings = await readiness(dir, d);
    const [f] = finding(findings, "dependencies");
    expect(f?.status).toBe("missing");
    expect(f?.detail).toContain("right-pad");
    expect(f?.detail).not.toContain("left-pad");
    expect(f?.fix).toContain("npm run setup");
    expect(statusOf(findings, "local secrets")).toEqual(["unchecked"]);
    expect(statusOf(findings, "app checks")).toEqual(["unchecked"]);
    expect(d.checks).toEqual([]);
  });

  it("with no package.json, says it is not an app folder and checks nothing of the app", async () => {
    const findings = await readiness(app({ noPackageJson: true }), deps());
    expect(finding(findings, "dependencies")[0]?.status).toBe("missing");
    expect(finding(findings, "dependencies")[0]?.detail).toMatch(/no package\.json/);
    expect(statusOf(findings, "local secrets")).toEqual(["unchecked"]);
  });
});

describe("doctor: local secrets", () => {
  it("is ok when the framework's development secrets and every declared secret have a value in .dev.vars", async () => {
    const dir = app({ devVars: `${ALL_FRAMEWORK_DEV}SECRET_API_KEY=${SECRET_VALUE}c\n` });
    expect(statusOf(await readiness(dir, deps({}, ["apiKey"])), "local secrets")).toEqual(["ok"]);
  });

  it("is missing for a plain declared secret without a value (absent or empty), naming it and `npm run setup`; never a value", async () => {
    for (const devVars of [ALL_FRAMEWORK_DEV, `${ALL_FRAMEWORK_DEV}SECRET_API_KEY=\n`]) {
      const findings = await readiness(app({ devVars }), deps({}, ["apiKey"]));
      const [f] = finding(findings, "local secrets");
      expect(f?.status).toBe("missing");
      expect(f?.detail).toContain("apiKey");
      expect(f?.fix).toContain("npm run setup");
      expect(f?.fix).toContain("secrets -- set apiKey --target local --stage local");
      expect(readinessReport(findings)).not.toContain(SECRET_VALUE);
    }
  });

  it("only notes generated secrets without a value (the framework's and the app's): dev generates them on its next start", async () => {
    const findings = await readiness(app({ devVars: `SECRET_API_KEY=${SECRET_VALUE}\n` }), deps({}, ["apiKey", { name: "signingKey", generate: { bytes: 32 } }]));
    const all = finding(findings, "local secrets");
    expect(all.map((f) => f.status)).toEqual(["note"]);
    expect(all[0]?.detail).toContain("frameworkSessionKey");
    expect(all[0]?.detail).toContain("signingKey");
    expect(all[0]?.detail).toMatch(/dev generates/);
  });

  it("with no .dev.vars at all, lists the plain secrets as missing and the generated ones as a note", async () => {
    const findings = await readiness(app(), deps({}, ["apiKey"]));
    expect(statusOf(findings, "local secrets")).toEqual(["missing", "note"]);
  });

  it("is not checked when the app's definition cannot be loaded, with the reason", async () => {
    const findings = await readiness(app(), deps({ declaredSecrets: () => Promise.reject(new Error("src/app.ts has a syntax error")) }));
    const [f] = finding(findings, "local secrets");
    expect(f?.status).toBe("unchecked");
    expect(f?.detail).toContain("syntax error");
  });
});

describe("doctor: e2e-ui browser", () => {
  it("is ok when the pinned Chromium is installed, and missing when it is not, naming --install-browser with the user's yes and APP_E2E_BROWSER", async () => {
    expect(statusOf(await readiness(app(), deps()), "e2e-ui browser")).toEqual(["ok"]);
    const [f] = finding(await readiness(app(), deps({ pinnedBrowser: () => ({ kind: "found", installed: false, version: "156.0.8078.4" }) })), "e2e-ui browser");
    expect(f?.status).toBe("missing");
    expect(f?.fix).toContain("npm run setup -- --install-browser");
    expect(f?.fix).toMatch(/user's yes/);
    expect(f?.fix).toContain("APP_E2E_BROWSER");
  });

  it("reports an override executable that exists as ok and labelled, one that does not as missing; never checks the pinned build then", async () => {
    let asked = 0;
    const pinnedBrowser = (): { kind: "found"; installed: boolean } => (asked++, { kind: "found", installed: false });
    const ok = finding(await readiness(app(), deps({ env: { APP_E2E_BROWSER: "/usr/bin/chromium" }, isExecutable: (p) => p === "/usr/bin/chromium", pinnedBrowser })), "e2e-ui browser");
    expect(ok.map((f) => f.status)).toEqual(["ok"]);
    expect(ok[0]?.detail).toContain("override APP_E2E_BROWSER, executable /usr/bin/chromium (not the pinned build)");
    const bad = finding(await readiness(app(), deps({ env: { APP_E2E_BROWSER: "/nope/chrome" }, pinnedBrowser })), "e2e-ui browser");
    expect(bad[0]?.status).toBe("missing");
    expect(bad[0]?.detail).toContain("/nope/chrome");
    expect(asked).toBe(0);
  });

  it("notes an override channel: not launched here, the e2e-ui run's browser check launches it", async () => {
    const [f] = finding(await readiness(app(), deps({ env: { APP_E2E_BROWSER: "chrome" } })), "e2e-ui browser");
    expect(f?.status).toBe("note");
    expect(f?.detail).toContain("channel chrome");
  });

  it("notes an app without @playwright/test, and does not check a browser that cannot be located", async () => {
    expect(statusOf(await readiness(app(), deps({ pinnedBrowser: () => ({ kind: "no-playwright" }) })), "e2e-ui browser")).toEqual(["note"]);
    const [f] = finding(await readiness(app(), deps({ pinnedBrowser: () => ({ kind: "unknown", reason: "unexpected browser folder" }) })), "e2e-ui browser");
    expect(f?.status).toBe("unchecked");
    expect(f?.detail).toContain("unexpected browser folder");
  });
});

describe("doctor: cloud credentials", () => {
  it("says where each setting comes from, never its value", async () => {
    const d = deps();
    const file = join(d.home ?? "", "cf");
    writeFileSync(file, `CLOUDFLARE_ACCOUNT_ID=${TOKEN}acct\n`, { mode: 0o600 });
    const findings = await readiness(app(), { ...d, env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_SECRETS_FILE: file } });
    const [f] = finding(findings, "cloud credentials");
    expect(f?.status).toBe("ok");
    expect(f?.detail).toContain("CLOUDFLARE_API_TOKEN from the environment variable CLOUDFLARE_API_TOKEN");
    expect(f?.detail).toContain(`CLOUDFLARE_ACCOUNT_ID from the file ${file}`);
    expect(readinessReport(findings)).not.toContain(TOKEN);
  });

  it("notes missing settings as needed only by cloud commands, fixed by the owner's Cloudflare setup, not by setup", async () => {
    const [f] = finding(await readiness(app(), deps()), "cloud credentials");
    expect(f?.status).toBe("note");
    expect(f?.detail).toContain("CLOUDFLARE_API_TOKEN");
    expect(f?.detail).toContain("no-secrets-file");
    expect(f?.fix).toContain("npm run cloudflare-setup");
  });
});

describe("doctor: proxy", () => {
  it("reports no proxy, or a declared HTTPS proxy by its variable only (the address, which may hold a password, is never shown)", async () => {
    expect(finding(await readiness(app(), deps()), "proxy")[0]?.detail).toMatch(/no HTTPS proxy is declared/);
    const findings = await readiness(app(), deps({ env: { https_proxy: "http://user:hunter2@proxy.example:3128" } }));
    const [f] = finding(findings, "proxy");
    expect(f?.status).toBe("ok");
    expect(f?.detail).toContain("https_proxy");
    expect(f?.detail).toMatch(/used automatically/);
    expect(readinessReport(findings)).not.toContain("hunter2");
    expect(readinessReport(findings)).not.toContain("proxy.example");
  });

  it("notes an HTTP proxy without an HTTPS one", async () => {
    const [f] = finding(await readiness(app(), deps({ env: { HTTP_PROXY: "http://proxy.example:3128" } })), "proxy");
    expect(f?.status).toBe("note");
    expect(f?.detail).toContain("HTTP_PROXY");
  });
});

describe("doctor: the app's own checks (P-22 r6, DEC-0960)", () => {
  it("runs the app's doctor:app script and is ok when it exits 0; notes when the app declares none", async () => {
    const d = deps();
    expect(statusOf(await readiness(app({ scripts: { [APP_CHECK_SCRIPT]: "node check.mjs" } }), d), "app checks")).toEqual(["ok"]);
    expect(d.checks).toEqual(["node check.mjs"]);
    expect(statusOf(await readiness(app(), deps()), "app checks")).toEqual(["note"]);
  });

  it("is missing when the app's check fails, with its last output lines, and names setup:app when the app has one", async () => {
    const output = `${Array.from({ length: 30 }, (_, i) => `line ${String(i + 1)}`).join("\n")}\nthe feed server cannot start\n`;
    const failing = deps({ runAppCheck: () => Promise.resolve({ code: 3, output, timedOut: false }) });
    const [f] = finding(await readiness(app({ scripts: { [APP_CHECK_SCRIPT]: "x", "setup:app": "y" } }), failing), "app checks");
    expect(f?.status).toBe("missing");
    expect(f?.detail).toContain("exit 3");
    expect(f?.detail).toContain("the feed server cannot start");
    expect(f?.detail).not.toContain("line 1\n");
    expect(f?.fix).toContain("setup:app");
    const [g] = finding(await readiness(app({ scripts: { [APP_CHECK_SCRIPT]: "x" } }), failing), "app checks");
    expect(g?.fix).not.toContain("setup:app");
  });

  it("masks every secret it knows in the relayed output: .dev.vars values, the Cloudflare token, the proxy's password, any URL userinfo; and cuts long lines (B-1, DEC-0964)", async () => {
    const proxyPw = "proxy-password-wp18-9999";
    const output = `${SECRET_VALUE}a\ntoken ${TOKEN} via http://u:${proxyPw}@p:3128\npostgres://x:y-secret@db/x\n${"z".repeat(500)}\n`;
    const d = deps({ env: { CLOUDFLARE_API_TOKEN: TOKEN, HTTPS_PROXY: `http://u:${proxyPw}@p:3128` }, runAppCheck: () => Promise.resolve({ code: 1, output, timedOut: false }) });
    const findings = await readiness(app({ scripts: { [APP_CHECK_SCRIPT]: "x" }, devVars: ALL_FRAMEWORK_DEV }), d);
    const report = readinessReport(findings);
    for (const v of [`${SECRET_VALUE}a`, TOKEN, proxyPw, "y-secret"]) expect(report).not.toContain(v);
    expect(report).toContain("[redacted]");
    expect(report).not.toContain("z".repeat(300));
  });

  it("masks, with the one module (DEC-0976), a value the process registered, a URL password in a path-named variable and a KEY-named value", async () => {
    const registered = "registered-in-process-0001";
    registerSecretValue(registered);
    const output = `got ${registered}\nhome pass home-url-pass-0002\nkey signing-key-value-0003\n`;
    const d = deps({ env: { REPO_HOME: "https://o:home-url-pass-0002@git.example/x", SIGNING_KEY: "signing-key-value-0003" }, runAppCheck: () => Promise.resolve({ code: 1, output, timedOut: false }) });
    const report = readinessReport(await readiness(app({ scripts: { [APP_CHECK_SCRIPT]: "x" } }), d));
    for (const v of [registered, "home-url-pass-0002", "signing-key-value-0003"]) expect(report, `relayed ${v}`).not.toContain(v);
  });

  it("is missing when the app's check runs past its time limit", async () => {
    const [f] = finding(await readiness(app({ scripts: { [APP_CHECK_SCRIPT]: "x" } }), deps({ runAppCheck: () => Promise.resolve({ code: null, output: "", timedOut: true }) })), "app checks");
    expect(f?.status).toBe("missing");
    expect(f?.detail).toContain(`${String(APP_CHECK_TIMEOUT_MS / 1000)} s`);
  });
});

describe("doctor: the command", () => {
  it("prints every check in order with a fix under each miss, says ready or not, and exits 0 either way", async () => {
    const ready = app({ devVars: ALL_FRAMEWORK_DEV });
    const io = captureIo(ready);
    expect(await doctorCommand(deps())([], io)).toBe(0);
    const lines = io.out.split("\n");
    expect(lines[0]).toMatch(/^doctor: .*changes nothing/);
    const order = ["node", "dependencies", "local secrets", "e2e-ui browser", "cloud credentials", "proxy", "app checks"].map((c) => lines.findIndex((l) => l.includes(` ${c} `)));
    expect(order.every((at, i) => at > 0 && (i === 0 || at > (order[i - 1] ?? 0)))).toBe(true);
    expect(io.out).toMatch(/Ready: nothing is missing/);

    const notReady = app({ missing: ["right-pad"] });
    const io2 = captureIo(notReady);
    expect(await doctorCommand(deps())([], io2)).toBe(0);
    expect(io2.out).toMatch(/missing +dependencies/);
    expect(io2.out).toMatch(/\n +fix: .*npm run setup/);
    expect(io2.out).toMatch(/Not ready: 1 missing, 2 not checked/);
    expect(io2.out).toMatch(/[Aa]sk the user/);
  });

  it("changes nothing: the app folder and the home folder are the same after two runs, and the two reports are equal", async () => {
    const dir = app({ deps: ["left-pad"], missing: ["right-pad"], devVars: `SECRET_API_KEY=\n` });
    const d = deps({}, ["apiKey"]);
    const before = [snapshot(dir), snapshot(d.home ?? "")];
    const io1 = captureIo(dir);
    const io2 = captureIo(dir);
    await doctorCommand(d)([], io1);
    await doctorCommand(d)([], io2);
    expect([snapshot(dir), snapshot(d.home ?? "")]).toEqual(before);
    expect(io2.out).toBe(io1.out);
  });

  it("takes no arguments: anything else is a usage error that is not echoed", async () => {
    const io = captureIo(app());
    await expect(doctorCommand(deps())(["--fix", SECRET_VALUE], io)).rejects.toThrow(/unknown option|unexpected argument/);
    await expect(doctorCommand(deps())([SECRET_VALUE], io)).rejects.not.toThrow(SECRET_VALUE);
  });
});
