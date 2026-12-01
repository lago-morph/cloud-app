/**
 * Child process of `verify`'s and `test`'s test step (`tests.ts`):
 * `node test-runner-child.js <appDir> <summary.json> [<selection JSON>]` with
 * `PROTOTYPE_FRAMEWORK_DIALECT` set. Runs the app's tests once with Vitest's Node API (all of
 * them, or the selection's files and name pattern, CLI-REQ-007) and writes the summary with the
 * run's full error text; exits 0 when the summary was written (the parent judges the results).
 */
import { writeFileSync } from "node:fs";
import { createVitest, startVitest } from "vitest/node";
import { errorLog, selectTestFiles, summarizeFiles, testRunnerOptions, type TestSelection } from "./tests.js";

const [appDir, out, selectionJson] = process.argv.slice(2);
if (appDir === undefined || out === undefined) {
  process.stderr.write("usage: test-runner-child <appDir> <summary.json> [<selection JSON>]\n");
  process.exit(2);
}
const selection: TestSelection = selectionJson === undefined ? { files: [] } : (JSON.parse(selectionJson) as TestSelection);
const options = testRunnerOptions(appDir, selection) as never;
let vitest;
if (selection.files.length === 0) vitest = await startVitest([], options);
else {
  // Exactly the named files and folders, from those the include glob finds (Vitest's own
  // filters match substrings and ignore case).
  vitest = await createVitest(options);
  const specs = await vitest.globTestSpecifications();
  const chosen = new Set(selectTestFiles(appDir, specs.map((s) => s.moduleId), selection.files));
  await vitest.runTestSpecifications(specs.filter((s) => chosen.has(s.moduleId)));
}
const files = vitest.state.getFiles();
const unhandledErrors = vitest.state.getUnhandledErrors();
const summary = summarizeFiles(appDir, files as never);
const anyFailed = summary.tests.some((t) => t.state === "failed");
// An unhandled error after a failed test is teardown noise of that failure (PL-23); otherwise it is the cause.
const unhandled = unhandledErrors.map((e) => ({ file: "(test run)", message: e instanceof Error ? e.message : String(e), ...(anyFailed ? { afterFailure: true } : {}) }));
const log = errorLog(appDir, files as never, unhandledErrors.map((e) => (e instanceof Error ? (e.stack ?? e.message) : String(e))));
writeFileSync(out, JSON.stringify({ tests: summary.tests, fileErrors: [...summary.fileErrors, ...unhandled], errorLog: log }));
await vitest.close();
process.exit(0);
