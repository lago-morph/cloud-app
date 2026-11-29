/**
 * `npm run docker:start` and `npm run docker:stop` (DEC-0814): a long-lived mock-oauth2-server container,
 * `mock-oauth2-local`, from the pinned image, for local runs that should not start their own. `start`
 * prints `export MOCK_OAUTH2_URL=…` on stdout, so `eval "$(npm run -s docker:start)"` sets it in the
 * shell; with it set, the tests and the run's global setup start nothing (launcher.ts). `start` reuses
 * the container when it is running the pinned image, and replaces a stopped one or one of another
 * image. Run with plain `node`, which strips the types.
 */
import { MOCK_OAUTH2_LOCAL_NAME, startLocalMockOAuth2, stopLocalMockOAuth2 } from "./launcher.ts";

const command = process.argv[2];
try {
  if (command === "start") {
    const { baseUrl, started, replaced } = await startLocalMockOAuth2();
    const what = replaced !== undefined ? `replaced (${replaced}) and started` : started ? "started" : "is already running";
    process.stderr.write(`mock-oauth2-server: container ${MOCK_OAUTH2_LOCAL_NAME} ${what} at ${baseUrl}. Stop it with \`npm run docker:stop\`.\n`);
    process.stdout.write(`export MOCK_OAUTH2_URL=${baseUrl}\n`);
  } else if (command === "stop") {
    await stopLocalMockOAuth2();
    process.stderr.write(`mock-oauth2-server: container ${MOCK_OAUTH2_LOCAL_NAME} removed (if it was running).\n`);
  } else {
    process.stderr.write("usage: node tests/support/mock-oauth2/docker-local.ts start|stop\n");
    process.exitCode = 2;
  }
} catch (e) {
  process.stderr.write(`${(e as Error).message}\n`);
  process.exitCode = 1;
}
