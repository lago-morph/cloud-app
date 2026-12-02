/**
 * `--json` on every exit path, and no secret on either stream (CLI-REQ-009, CLI-REQ-004; PL-13,
 * PL-33). Written by WP-17's independent evaluator (testing-standards rule 1) from the requirements,
 * the contract `docs/contracts/schemas/command-outcome.schema.json` and E2E-085, not from the
 * implementation.
 *
 * Edge cases (resources/edge-cases.md) covered here, beyond `json-outcome.test.ts`:
 * - the process is interrupted (SIGINT) while the command runs: it still ends, so stdout must still
 *   hold exactly one object ("whatever the outcome", CLI-REQ-009);
 * - the process cannot start its command (a declared proxy that is not a URL, carrying a password):
 *   one object, and the password on neither stream (CLI-REQ-004);
 * - a partial failure mid-deploy (code deployed, health check failed): one object with the step and
 *   reason, and no secret value of the stage on either stream;
 * - SST fails and its output (which the framework quotes, labelled `[sst]`) holds the API token it
 *   was given: the token on neither stream;
 * - the app's own smoke test writes to standard output: stdout still holds only the object.
 *
 * Fake-API runs: no criterion tag (plan-v0.2.0 §7a.1.4).
 */
import { execFileSync, spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { wranglerEnvironment } from "../../../src/cli/dev/runtime.js";
import { captureIo } from "../../../src/cli/io.test-support.js";
import { childProxyEnvironment } from "../../../src/cli/proxy.js";
import { sstEnvironment } from "../../../src/provision/cloudflare/environment.js";
import { runCommand, type CommandTable } from "../../../src/cli/main.js";
import { parseOutcome } from "../../../src/cli/outcome.test-support.js";
import { deployCommand } from "../../../src/cli/commands/deploy.js";
import type { SstExec } from "../../../src/provision/cloudflare/sst.js";
import type { SecretDeclaration } from "../../../src/secrets/public.js";
import { BIN, devFixtureFiles, makeTempApp, requireBuiltFramework, uniqueValue } from "../core/harness/harness.js";
import { cleanTempDirs, ENV, histories, openWorld, workerOf, type World } from "../provision/support.js";

interface Proc {
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** The package binary in `cwd`; `interruptAfterMs` sends SIGINT once it has run that long (stdin stays open). */
function binary(args: readonly string[], options: { cwd: string; env?: Record<string, string>; interruptAfterMs?: number }): Promise<Proc> {
  requireBuiltFramework();
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], { cwd: options.cwd, env: { ...process.env, CI: "1", NO_COLOR: "1", ...options.env }, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    const interrupt = options.interruptAfterMs === undefined ? undefined : setTimeout(() => child.kill("SIGINT"), options.interruptAfterMs);
    const hard = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("error", reject);
    child.on("close", (status, signal) => {
      clearTimeout(hard);
      if (interrupt !== undefined) clearTimeout(interrupt);
      resolvePromise({ status, signal, stdout, stderr });
    });
    if (options.interruptAfterMs === undefined) child.stdin.end();
  });
}

describe("--json through the package binary: every exit path prints one object (CLI-REQ-009)", { timeout: 120_000 }, () => {
  it("SIGINT while secrets set waits for its value: the process still prints exactly one object, not ok, and exits non-zero", async () => {
    const app = await makeTempApp(devFixtureFiles({ name: "wp17sigint" }));
    try {
      const r = await binary(["secrets", "set", "apiKey", "--target", "local", "--stage", "local", "--json"], { cwd: app.dir, interruptAfterMs: 4_000 });
      expect(r.status === 0, `exit ${String(r.status)} / ${String(r.signal)}`).toBe(false);
      const outcome = parseOutcome(r.stdout);
      expect(outcome).toMatchObject({ command: "secrets" });
      expect(outcome.status).not.toBe("ok");
    } finally {
      await app.remove();
    }
  });

  it("a declared proxy that is not a URL (with a password in it): exactly one object, failed, and the password on neither stream", async () => {
    const app = await makeTempApp(devFixtureFiles({ name: "wp17proxy" }));
    try {
      const password = uniqueValue("proxypw");
      const r = await binary(["deploy", "--target", "cloudflare", "--stage", "test-a", "--json"], { cwd: app.dir, env: { HTTPS_PROXY: `http://owner:${password}@[not-a-host` } });
      expect(`${r.stdout}\n${r.stderr}`.includes(password), "the proxy password in the output").toBe(false);
      expect(parseOutcome(r.stdout)).toMatchObject({ command: "deploy", status: "failed", exitCode: 1 });
      expect(r.status).toBe(1);
    } finally {
      await app.remove();
    }
  });

  it("smoke --json: a smoke test that writes to standard output does not add to stdout, which holds only the object", async () => {
    const app = await makeTempApp({
      ...devFixtureFiles({ name: "wp17smoke" }),
      ".gitignore": "node_modules\n.framework\nvalidation\n",
      "tests/smoke/noisy.test.ts": `import { it } from "vitest";\nit("writes to stdout", () => {\n  process.stdout.write("NOISY-WRITE\\n");\n  console.log("NOISY-LOG");\n});\n`,
    });
    try {
      execFileSync("git", ["init", "-q"], { cwd: app.dir });
      execFileSync("git", ["add", "-A"], { cwd: app.dir });
      execFileSync("git", ["-c", "user.email=e@example.test", "-c", "user.name=e", "commit", "-qm", "init"], { cwd: app.dir });
      await app.write(".framework/cloudflare/stages/test-a.json", `${JSON.stringify({ publicOrigin: "https://wp17smoke-test-a.example.workers.dev" })}\n`);
      const r = await binary(["smoke", "--target", "cloudflare", "--stage", "test-a", "--json"], { cwd: app.dir });
      expect(r.stdout.includes("NOISY"), `stdout:\n${r.stdout}`).toBe(false);
      expect(parseOutcome(r.stdout)).toMatchObject({ command: "smoke", status: "ok", tests: { passed: 1, failed: 0, skipped: 0 } });
    } finally {
      await app.remove();
    }
  });
});

/** Runs `script` in a Node child with `env`; resolves to its stderr. */
function nodeChild(script: string, env: Readonly<Record<string, string | undefined>>): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, ["-e", script], { env: env as NodeJS.ProcessEnv, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", () => resolvePromise(stderr));
  });
}

describe("the quieted Node children (PL-33, DEC-0954): only UNDICI-EHPA is off, and the declared proxy is still used (WP-11)", { timeout: 120_000 }, () => {
  it("with the environment SST, smoke's workers and Wrangler get, a request still goes to the declared proxy, and another warning (a deprecation) still shows", async () => {
    const requests: string[] = [];
    const proxy = createServer((socket) => {
      socket.once("data", (d: Buffer) => {
        requests.push(d.toString("latin1").split("\r\n")[0] ?? "");
        socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      });
    });
    await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
    try {
      const port = (proxy.address() as AddressInfo).port;
      const declared = { PATH: process.env.PATH, HTTPS_PROXY: `http://127.0.0.1:${port}` };
      const environments: Record<string, Readonly<Record<string, string | undefined>>> = {
        sst: sstEnvironment(declared),
        workers: { ...declared, ...childProxyEnvironment(declared) },
        wrangler: wranglerEnvironment({ ...declared, NODE_USE_ENV_PROXY: "1" }),
      };
      for (const [name, env] of Object.entries(environments)) {
        requests.length = 0;
        const stderr = await nodeChild("Buffer(1); fetch('https://wp17.example.invalid/').catch(() => {})", env);
        expect(requests, `${name}: the request went to the proxy`).toEqual(["CONNECT wp17.example.invalid:443 HTTP/1.1"]);
        expect(stderr, `${name}: the deprecation still shows`).toContain("DEP0005");
        expect(stderr, `${name}: the experimental proxy-agent warning does not`).not.toContain("UNDICI-EHPA");
      }
    } finally {
      proxy.close();
    }
  });
});

const STAGE = { app: "reference", stage: "test-exit" };
const ARGS = ["--target", "cloudflare", "--stage", STAGE.stage, "--json"];

let world: World;
let h: Awaited<ReturnType<typeof histories>>;
beforeEach(async () => {
  h ??= await histories();
  world = await openWorld();
}, 60_000);
afterEach(async () => {
  await world?.d1.close();
});
afterAll(cleanTempDirs);

function deployTable(declared: readonly SecretDeclaration[]): CommandTable {
  const required = declared.filter((d): d is string => typeof d === "string");
  const generated = declared.flatMap((d) => (typeof d === "string" ? [] : [{ name: d.name, bytes: d.generate.bytes }]));
  return {
    deploy: {
      summary: "",
      json: true,
      run: deployCommand({
        env: {},
        prepare: async () => ({ app: STAGE.app, migrations: h.v1, requiredSecrets: required, generatedSecrets: generated, code: {} }),
        operations: () => world.target,
        recordDeployOutput: () => undefined,
      }),
    },
  };
}

async function deploy(declared: readonly SecretDeclaration[]): Promise<{ code: number; out: string; err: string; outcome: Record<string, unknown> }> {
  const io = captureIo("/apps/reference");
  const code = await runCommand(["deploy", ...ARGS], io, deployTable(declared));
  return { code, out: io.out, err: io.err, outcome: parseOutcome(io.out) };
}

describe("--json deploy failures on the Cloudflare target with local D1: one object, no secret (CLI-REQ-009, CLI-REQ-004)", { timeout: 120_000 }, () => {
  it("a partial failure mid-deploy (code deployed, the health check fails): one object with step health and reason health-check-failed; no secret value of the stage on either stream", async () => {
    // The stage's code needs `mailKey` at runtime, which the app does not declare: the health check answers SEC.MISSING.
    world.runtimeSecrets.add("mailKey");
    const r = await deploy([{ name: "signingKey", generate: { bytes: 32 } }]);
    expect(r.code).toBe(1);
    expect(r.outcome).toMatchObject({ command: "deploy", status: "failed", exitCode: 1, step: "health", reason: "health-check-failed" });
    const values = [...(world.cloud.workers.get(workerOf(STAGE))?.secrets.values() ?? [])].filter((v) => v.length >= 8).concat(ENV.CLOUDFLARE_API_TOKEN);
    expect(values.length, "the stage holds secrets to look for").toBeGreaterThan(1);
    for (const v of values) expect(`${r.out}\n${r.err}`.includes(v), "a secret value in the output").toBe(false);
  });

  it("SST fails and its output holds the API token it was given: one object, step-failed or more specific, and the token on neither stream", async () => {
    const failing: SstExec = async (_args, options) => ({ code: 1, output: `Deploying\nerror: provider request failed\n  Authorization: Bearer ${options.env.CLOUDFLARE_API_TOKEN ?? ""}\n✕ Failed` });
    (world.cloud as unknown as { sst: SstExec }).sst = failing;
    const r = await deploy([]);
    expect(r.code).toBe(1);
    expect(r.outcome).toMatchObject({ command: "deploy", status: "failed", exitCode: 1 });
    expect(r.err, "SST's lines are labelled").toContain("[sst] ");
    expect(r.out.includes(ENV.CLOUDFLARE_API_TOKEN), "the API token on stdout").toBe(false);
    expect(r.err.includes(ENV.CLOUDFLARE_API_TOKEN), "the API token on stderr").toBe(false);
  });
});
