/**
 * mock-oauth2-server (navikt) for the auth app's and the admin app's tests: the local stand-in for
 * Cloudflare's OAuth endpoints (plan-v0.2.0 §4.3, §7a.1.4; DEC-0662 as superseded by DEC-0805; DEC-0814).
 *
 * `startMockOAuth2()` picks the first of:
 * - `MOCK_OAUTH2_URL` set (CI's workflow step, or `npm run docker:start`): that server is used as is and
 *   nothing is started.
 * - `MOCK_OAUTH2_RUN_DIR` set (the run's global setup, `global-setup.ts`, registered by
 *   `vitest.integration.config.ts` and `playwright.config.ts`): one container for the whole run. The
 *   first caller in any worker starts it (an atomic `mkdir` decides who); every other caller waits for
 *   its URL. `stop()` does nothing: the global setup's teardown removes the container, and so does the
 *   runner exiting or being interrupted. No test file that never calls this starts anything.
 * - Neither: each call runs its own container with a unique name, removed by `stop()`, a failed start,
 *   or the process exiting or being interrupted (SIGINT, SIGTERM, SIGHUP) before `stop()`.
 *
 * Every container runs the pinned image `MOCK_OAUTH2_IMAGE` (the one CI runs; a unit test keeps the
 * workflows on the same string) with `docker run --rm`, on a host port Docker picks on 127.0.0.1, so runs
 * in other worktrees never collide. Each waits for the discovery document before it is handed out.
 *
 * Never skips: without `MOCK_OAUTH2_URL` and without a usable Docker, it throws, naming the remedy.
 */
import { execFile, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

export const MOCK_OAUTH2_VERSION = "6.1.4";
/** The one pin of the server's image, by tag and digest. `.github/workflows/*.yml` must name exactly this. */
export const MOCK_OAUTH2_IMAGE = `ghcr.io/navikt/mock-oauth2-server:${MOCK_OAUTH2_VERSION}@sha256:647dd8c78a54f0e6fcd58d79c884e612f8f998a0662276f3e1db22e464a50192`;
/** Every container this launcher starts carries this label (`docker ps --filter label=…` finds leftovers). */
export const MOCK_OAUTH2_LABEL = "prototype-framework.mock-oauth2";
/** Set by the run's global setup to a directory its workers share; the directory's name is the run's ID. */
export const MOCK_OAUTH2_RUN_ENV = "MOCK_OAUTH2_RUN_DIR";
/** The container `npm run docker:start` starts and `npm run docker:stop` removes (label value `local`). */
export const MOCK_OAUTH2_LOCAL_NAME = "mock-oauth2-local";
/** `docker run` pulls the image first when it is not local yet; below the suites' 600 s hook timeout. */
const RUN_TIMEOUT_MS = 300_000;
const READY_TIMEOUT_MS = 60_000;
const REMEDY = "Install Docker (and start its daemon), or set MOCK_OAUTH2_URL to a running mock-oauth2-server.";

export interface MockOAuth2 {
  /** Base URL of the server, e.g. `http://127.0.0.1:41234`; issuer `<base>/<issuerId>`. */
  readonly baseUrl: string;
  stop(): Promise<void>;
}

interface Run {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: NodeJS.ErrnoException;
}

function docker(args: string[], timeoutMs = 30_000): Promise<Run> {
  return new Promise((resolve) => {
    execFile("docker", args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      const err = error as (NodeJS.ErrnoException & { code?: number | string }) | null;
      const code = err === null ? 0 : typeof err.code === "number" ? err.code : null;
      resolve({ code, stdout, stderr, ...(err !== null && typeof err.code !== "number" ? { error: err } : {}) });
    });
  });
}

const tail = (r: Run): string => `${r.stdout}${r.stderr}`.trim().slice(-2000);

/** Containers started and not yet removed by this process, removed on exit or interruption. */
const live = new Set<string>();
let handlersInstalled = false;

function removeLiveSync(): void {
  for (const name of live) spawnSync("docker", ["rm", "-f", name], { stdio: "ignore", timeout: 15_000 });
  live.clear();
}

function installHandlers(): void {
  if (handlersInstalled) return;
  handlersInstalled = true;
  process.once("exit", removeLiveSync);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    const onSignal = (): void => {
      removeLiveSync();
      // Keep the default outcome when nobody else handles it: die by the same signal.
      if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    };
    process.once(signal, onSignal);
  }
}

async function ensureDocker(): Promise<void> {
  const r = await docker(["version", "--format", "{{.Server.Version}}"]);
  if (r.error?.code === "ENOENT") throw new Error(`mock-oauth2-server: Docker is not installed (no \`docker\` on PATH). ${REMEDY}`);
  if (r.code !== 0) throw new Error(`mock-oauth2-server: Docker is installed but its daemon does not answer (\`docker version\`: ${r.error?.message ?? `exit ${r.code}`}). Start the Docker daemon, or set MOCK_OAUTH2_URL to a running mock-oauth2-server.\n${tail(r)}`);
}

async function remove(name: string): Promise<void> {
  await docker(["rm", "-f", name], 30_000);
  live.delete(name);
}

async function waitUntilUp(baseUrl: string, timeoutMs: number, exited: () => Promise<string | null>): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/default/.well-known/openid-configuration`);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    const why = await exited();
    if (why !== null) throw new Error(why);
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`mock-oauth2-server did not answer at ${baseUrl} within ${timeoutMs} ms`);
}

/**
 * Runs the pinned image as container `name` with label `MOCK_OAUTH2_LABEL=<label>` and returns its base
 * URL once it answers. A failed start removes the container.
 */
async function runContainer(name: string, label: string): Promise<string> {
  try {
    const run = await docker(["run", "-d", "--rm", "--name", name, "--label", `${MOCK_OAUTH2_LABEL}=${label}`, "-p", "127.0.0.1::8080", MOCK_OAUTH2_IMAGE], RUN_TIMEOUT_MS);
    if (run.code !== 0) throw new Error(`mock-oauth2-server: \`docker run ${MOCK_OAUTH2_IMAGE}\` failed (${run.error?.message ?? `exit ${run.code}`}).\n${tail(run)}`);
    return await urlOf(name, READY_TIMEOUT_MS);
  } catch (e) {
    await remove(name);
    throw e;
  }
}

/** The base URL of running container `name`, once it answers the discovery document. */
async function urlOf(name: string, timeoutMs: number): Promise<string> {
  const port = await docker(["port", name, "8080/tcp"]);
  const hostPort = /:(\d+)\s*$/m.exec(port.stdout)?.[1];
  if (port.code !== 0 || hostPort === undefined) throw new Error(`mock-oauth2-server: could not read the host port of container ${name}.\n${tail(port)}`);
  const baseUrl = `http://127.0.0.1:${hostPort}`;
  await waitUntilUp(baseUrl, timeoutMs, async () => {
    const state = await docker(["inspect", "--format", "{{.State.Running}}", name]);
    if (state.code === 0 && state.stdout.trim() === "true") return null;
    const logs = await docker(["logs", "--tail", "50", name]);
    return `mock-oauth2-server: container ${name} stopped before it answered at ${baseUrl}.\n${tail(logs)}`;
  });
  return baseUrl;
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

const readIf = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

/** Writes `text` to `path` in one step, so a reader never sees half of it. */
function publish(path: string, text: string): void {
  writeFileSync(`${path}.${process.pid}.tmp`, text);
  renameSync(`${path}.${process.pid}.tmp`, path);
}

/**
 * The run's one container (DEC-0814). Files in `dir`: `starting/` (made by the one caller that starts
 * it, holding its `pid`), then `url` or `error`.
 */
async function shared(dir: string): Promise<MockOAuth2> {
  const id = basename(dir);
  const urlFile = join(dir, "url");
  const errorFile = join(dir, "error");
  let starter = false;
  try {
    mkdirSync(join(dir, "starting"));
    starter = true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  if (starter) {
    writeFileSync(join(dir, "starting", "pid"), String(process.pid));
    try {
      await ensureDocker();
      publish(urlFile, await runContainer(id, id));
    } catch (e) {
      publish(errorFile, (e as Error).message);
      throw e;
    }
  }
  const deadline = Date.now() + RUN_TIMEOUT_MS + READY_TIMEOUT_MS;
  for (;;) {
    const url = readIf(urlFile);
    if (url !== undefined) return { baseUrl: url, stop: async () => undefined };
    const error = readIf(errorFile);
    if (error !== undefined) throw new Error(error);
    const pid = Number(readIf(join(dir, "starting", "pid")));
    if (pid > 0 && !alive(pid) && readIf(urlFile) === undefined && readIf(errorFile) === undefined) {
      throw new Error(`mock-oauth2-server: process ${pid}, which was starting the run's mock-oauth2-server, exited before it was ready.`);
    }
    if (Date.now() > deadline) throw new Error(`mock-oauth2-server: the run's container ${id} was not ready within ${RUN_TIMEOUT_MS + READY_TIMEOUT_MS} ms.`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export async function startMockOAuth2(): Promise<MockOAuth2> {
  const external = process.env.MOCK_OAUTH2_URL;
  if (external !== undefined && external !== "") {
    const baseUrl = external.replace(/\/+$/, "");
    await waitUntilUp(baseUrl, 30_000, async () => null);
    return { baseUrl, stop: async () => undefined };
  }
  const runDir = process.env[MOCK_OAUTH2_RUN_ENV];
  if (runDir !== undefined && runDir !== "") return shared(runDir);
  await ensureDocker();
  installHandlers();
  const name = `mock-oauth2-${process.pid}-${randomUUID().slice(0, 8)}`;
  // Registered before `run`, so an interruption while it pulls or starts still removes the container.
  live.add(name);
  const baseUrl = await runContainer(name, String(process.pid));
  return { baseUrl, stop: () => remove(name) };
}

/** Removes the run's container (global-setup.ts), synchronously so it also works in an `exit` handler. */
export function removeRunContainerSync(dir: string): void {
  spawnSync("docker", ["rm", "-f", basename(dir)], { stdio: "ignore", timeout: 15_000 });
}

/**
 * `npm run docker:start`: the long-lived container `mock-oauth2-local` for local runs, reused when it is
 * running the pinned image. A container of that name that is stopped, or that runs another image (an
 * older pin), is removed and started again from `MOCK_OAUTH2_IMAGE`; `replaced` says why. Nothing removes
 * it but `npm run docker:stop` (or `docker rm -f`).
 */
export async function startLocalMockOAuth2(): Promise<{ baseUrl: string; started: boolean; replaced?: string }> {
  await ensureDocker();
  const ps = await docker(["ps", "-a", "-q", "--filter", `name=^${MOCK_OAUTH2_LOCAL_NAME}$`]);
  let replaced: string | undefined;
  if (ps.code === 0 && ps.stdout.trim() !== "") {
    const state = await docker(["inspect", "--format", "{{.State.Running}} {{.Config.Image}}", MOCK_OAUTH2_LOCAL_NAME]);
    const [running, image] = state.stdout.trim().split(/\s+/);
    if (state.code === 0 && running === "true" && image === MOCK_OAUTH2_IMAGE) return { baseUrl: await urlOf(MOCK_OAUTH2_LOCAL_NAME, READY_TIMEOUT_MS), started: false };
    replaced = running !== "true" ? "it was stopped" : `it ran ${image ?? "an unknown image"}, not the pinned image`;
    await docker(["rm", "-f", MOCK_OAUTH2_LOCAL_NAME]);
  }
  const baseUrl = await runContainer(MOCK_OAUTH2_LOCAL_NAME, "local");
  return replaced === undefined ? { baseUrl, started: true } : { baseUrl, started: true, replaced };
}

/** `npm run docker:stop`. */
export async function stopLocalMockOAuth2(): Promise<void> {
  await ensureDocker();
  await docker(["rm", "-f", MOCK_OAUTH2_LOCAL_NAME]);
}
