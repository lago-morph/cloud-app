/**
 * Foreign output (CLI-REQ-010, CLI-AC-014; PL-33; DEC-0954): real Node child processes, started the
 * way the framework starts its Node children, and a real failing process run as SST. Expectations
 * come from the plan item and the requirement, not from the implementation: with a declared proxy and
 * `NODE_USE_ENV_PROXY=1`, this Node prints the experimental `UNDICI-EHPA` warning (the control run
 * shows it), and the framework's child environments keep it from being printed; a failed SST run's
 * quoted lines carry the tool's name.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import { childProxyEnvironment } from "../../../src/cli/proxy.js";
import { wranglerEnvironment } from "../../../src/cli/dev/runtime.js";
import { sstEnvironment } from "../../../src/provision/cloudflare/environment.js";
import { processSstExec, runSst } from "../../../src/provision/cloudflare/sst.js";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A Node child that makes one request through the environment's proxy (nothing listens there) and prints its NODE_OPTIONS. */
function nodeChild(env: Readonly<Record<string, string | undefined>>): { stdout: string; stderr: string } {
  const script = "fetch('https://example.invalid/').catch(() => {}).finally(() => console.log(process.env.NODE_OPTIONS ?? ''))";
  const r = spawnSync(process.execPath, ["-e", script], { env: env as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 });
  return { stdout: r.stdout, stderr: r.stderr };
}

const DECLARED = { PATH: process.env.PATH, HTTPS_PROXY: "http://127.0.0.1:9", NODE_OPTIONS: "--max-old-space-size=512" };

describe("foreign output of the framework's child processes (CLI-REQ-010)", { timeout: 120_000 }, () => {
  it(tag("CLI-AC-014", "a Node child with NODE_USE_ENV_PROXY=1 prints the UNDICI-EHPA warning on its own, and not with the environment the framework gives SST, smoke's workers and Wrangler; the owner's NODE_OPTIONS stay"), () => {
    const control = nodeChild({ ...DECLARED, NODE_USE_ENV_PROXY: "1" });
    expect(control.stderr, "this Node prints the warning without the framework's settings").toContain("UNDICI-EHPA");

    const children: Record<string, Readonly<Record<string, string | undefined>>> = {
      sst: sstEnvironment(DECLARED),
      workers: { ...DECLARED, ...childProxyEnvironment(DECLARED) },
      wrangler: wranglerEnvironment({ ...DECLARED, NODE_USE_ENV_PROXY: "1" }),
    };
    for (const [name, env] of Object.entries(children)) {
      expect(env.NODE_USE_ENV_PROXY, name).toBe("1");
      const r = nodeChild(env);
      expect(r.stderr, name).not.toContain("UNDICI-EHPA");
      expect(r.stderr, name).not.toMatch(/ExperimentalWarning|EnvHttpProxyAgent is experimental/);
      expect(r.stdout.trim(), `${name}: the owner's NODE_OPTIONS are kept`).toContain("--max-old-space-size=512");
    }
  });

  it(tag("CLI-AC-014", "a failed SST run's quoted lines are each prefixed [sst]"), async () => {
    const dir = mkdtempSync(join(tmpdir(), "wp17-sst-"));
    dirs.push(dir);
    mkdirSync(join(dir, ".sst", "platform"), { recursive: true });
    const fake = join(dir, "fake-sst");
    writeFileSync(fake, "#!/bin/sh\necho 'Deploying stage'\necho '✕ Failed: the provider said no' >&2\nexit 1\n");
    chmodSync(fake, 0o755);
    const error = await runSst(processSstExec(fake), { dir, env: { PATH: process.env.PATH }, stage: { app: "notes", stage: "test-abc" } }, "deploy").then(
      () => new Error("no rejection"),
      (e: unknown) => e as Error,
    );
    expect(error.message).toBe("sst deploy --stage test-abc failed (exit 1):\n[sst] Deploying stage\n[sst] ✕ Failed: the provider said no");
  });
});
