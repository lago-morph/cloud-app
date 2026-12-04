// global-setup.ts (one mock-oauth2-server container per test run, DEC-0814) against a fake `docker`
// first on PATH, as in launcher.unit.test.ts. The fake records every invocation. Interruption runs in a
// child process, which the test sends SIGINT, as Ctrl-C does.
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { firstStdout, stderrOf } from "./child-exit.js";
import setup from "./global-setup.js";
import { MOCK_OAUTH2_RUN_ENV, startMockOAuth2 } from "./launcher.js";

const SETUP = join(import.meta.dirname, "global-setup.ts");
const LAUNCHER = join(import.meta.dirname, "launcher.ts");

const FAKE_DOCKER = `#!/bin/sh
echo "$*" >> "$FAKE_DOCKER_LOG"
case "$1" in
  version) echo 29.1.3 ;;
  run) echo 0123456789abcdef ;;
  port) echo "127.0.0.1:$FAKE_DOCKER_PORT" ;;
  inspect) echo true ;;
  rm) echo "$3" ;;
esac
exit 0
`;

let bin: string;
let log: string;
const calls = (): string[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);

async function discovery(): Promise<{ port: number; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    res.writeHead(req.url === "/default/.well-known/openid-configuration" ? 200 : 404, { "content-type": "application/json" });
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as AddressInfo).port, close: () => new Promise((r) => server.close(() => r())) };
}

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "mock-oauth2-setup-"));
  bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "docker"), FAKE_DOCKER);
  chmodSync(join(bin, "docker"), 0o755);
  log = join(dir, "docker.log");
  vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);
  vi.stubEnv("FAKE_DOCKER_LOG", log);
  vi.stubEnv("MOCK_OAUTH2_URL", "");
  vi.stubEnv(MOCK_OAUTH2_RUN_ENV, "");
});
afterEach(() => vi.unstubAllEnvs());

describe("the mock-oauth2 global setup (Vitest globalSetup and Playwright globalSetup)", () => {
  it("with MOCK_OAUTH2_URL set, sets up nothing and never calls docker", async () => {
    vi.stubEnv("MOCK_OAUTH2_URL", "http://127.0.0.1:8080");
    const teardown = await setup();
    expect(process.env[MOCK_OAUTH2_RUN_ENV]).toBe("");
    await teardown();
    expect(calls()).toEqual([]);
  });

  it("starts no container itself: a run in which no test calls startMockOAuth2 never calls docker, and teardown removes the run directory", async () => {
    const teardown = await setup();
    const dir = process.env[MOCK_OAUTH2_RUN_ENV]!;
    expect(statSync(dir).isDirectory()).toBe(true);
    expect(basename(dir)).toMatch(/^mock-oauth2-run-[A-Za-z0-9]+$/);
    await teardown();
    expect(calls()).toEqual([]);
    expect(existsSync(dir)).toBe(false);
  });

  it("teardown removes the run's one container once a test started it", async () => {
    const d = await discovery();
    vi.stubEnv("FAKE_DOCKER_PORT", String(d.port));
    const teardown = await setup();
    const id = basename(process.env[MOCK_OAUTH2_RUN_ENV]!);
    await Promise.all([startMockOAuth2(), startMockOAuth2()]);
    expect(calls().filter((l) => l.startsWith("run "))).toHaveLength(1);
    await teardown();
    expect(calls().filter((l) => l.startsWith("rm "))).toEqual([`rm -f ${id}`]);
    await d.close();
  });

  /** The runner child and its stderr so far. */
  const runner = (port: number, after: string): { child: ReturnType<typeof spawn>; stderr: () => string } => {
    const script = `const setup = (await import(${JSON.stringify(pathToFileURL(SETUP).href)})).default;
const { startMockOAuth2, MOCK_OAUTH2_RUN_ENV } = await import(${JSON.stringify(pathToFileURL(LAUNCHER).href)});
await setup();
await startMockOAuth2();
process.stdout.write(process.env[MOCK_OAUTH2_RUN_ENV] + "\\n");
${after}`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}`, FAKE_DOCKER_LOG: log, FAKE_DOCKER_PORT: String(port), MOCK_OAUTH2_URL: "", [MOCK_OAUTH2_RUN_ENV]: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stderr = stderrOf(child);
    // A runner that ignored the signal (the bug under test) must not outlive the test.
    onTestFinished(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    });
    return { child, stderr };
  };

  it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("removes the run's container when the runner is interrupted (%s) before teardown, and still dies by the signal", async (signal) => {
    const d = await discovery();
    const { child, stderr } = runner(d.port, "setInterval(() => undefined, 1000);");
    const dir = await firstStdout(child, stderr, "printing its run directory");
    const exited = new Promise<NodeJS.Signals | null>((r) => child.once("exit", (_code, sig) => r(sig)));
    child.kill(signal);
    expect(await exited).toBe(signal);
    expect(calls()).toContain(`rm -f ${basename(dir)}`);
    expect(existsSync(dir)).toBe(false);
    await d.close();
  });

  it("removes the run's container when the runner exits without calling teardown", async () => {
    const d = await discovery();
    const { child, stderr } = runner(d.port, "setTimeout(() => process.exit(3), 50);");
    const dir = await firstStdout(child, stderr, "printing its run directory");
    const code = await new Promise<number | null>((r) => child.once("exit", (c) => r(c)));
    expect(code).toBe(3);
    expect(calls()).toContain(`rm -f ${basename(dir)}`);
    expect(existsSync(dir)).toBe(false);
    await d.close();
  });
});
