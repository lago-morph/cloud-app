/**
 * One mock-oauth2-server container per test run (DEC-0814): Vitest `globalSetup`
 * (`vitest.integration.config.ts`) and Playwright `globalSetup` (`playwright.config.ts`). Both run it
 * once in the runner's main process, before any worker starts, and call the function it returns at the
 * end of the run.
 *
 * - With `MOCK_OAUTH2_URL` set (CI's workflow step, `npm run docker:start`), it does nothing.
 * - Otherwise it makes a run directory and names it in `MOCK_OAUTH2_RUN_DIR`, which the workers inherit.
 *   It starts nothing itself: the first `startMockOAuth2()` of the run starts the one container
 *   (launcher.ts), so a run whose tests never use the server needs no Docker.
 * - Its teardown removes that container (named after the run directory) and the directory. So does the
 *   runner's exit, and an interruption (SIGINT from Ctrl-C, SIGTERM, SIGHUP) before teardown.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MOCK_OAUTH2_RUN_ENV, removeRunContainerSync } from "./launcher.ts";

export default async function setup(): Promise<() => Promise<void>> {
  const external = process.env.MOCK_OAUTH2_URL;
  if (external !== undefined && external !== "") return async () => undefined;
  const dir = mkdtempSync(join(tmpdir(), "mock-oauth2-run-"));
  process.env[MOCK_OAUTH2_RUN_ENV] = dir;

  let done = false;
  const cleanUp = (): void => {
    if (done) return;
    done = true;
    // A container exists only if some test began to start one.
    if (existsSync(join(dir, "starting"))) removeRunContainerSync(dir);
    rmSync(dir, { recursive: true, force: true });
  };
  const onSignal = (signal: NodeJS.Signals): void => {
    cleanUp();
    // Keep the default outcome when nobody else handles it: die by the same signal.
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
  };
  const handlers = (["SIGINT", "SIGTERM", "SIGHUP"] as const).map((signal) => [signal, () => onSignal(signal)] as const);
  process.once("exit", cleanUp);
  for (const [signal, handler] of handlers) process.once(signal, handler);

  return async () => {
    process.removeListener("exit", cleanUp);
    for (const [signal, handler] of handlers) process.removeListener(signal, handler);
    cleanUp();
  };
}
