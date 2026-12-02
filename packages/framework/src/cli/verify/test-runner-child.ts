/**
 * Child process of `verify`'s and `test`'s test step (`tests.ts`):
 * `node test-runner-child.js <appDir> <summary.json> [<selection JSON>]` with
 * `PROTOTYPE_FRAMEWORK_DIALECT` set. Runs the app's tests once with Vitest's Node API (all of
 * them, or the selection's files and name pattern, CLI-REQ-008) and writes the summary with the
 * run's full error text; exits 0 when the summary was written (the parent judges the results).
 */
import { writeFileSync } from "node:fs";
import { createVitest, startVitest } from "vitest/node";
import { errorLog, selectTestFiles, summarizeFiles, testRunnerOptions, unhandledError, type TestSelection } from "./tests.js";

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
const summary = summarizeFiles(appDir, files as never);
// Unhandled errors arrive serialized, with the test file and the running test's name when Vitest
// knows them. When they happened is not known, so they are never collapsed as teardown; they are
// printed in full after the tests (DEC-0863, WP-06 evaluation N-2).
const unhandledErrors = vitest.state.getUnhandledErrors().map((e) => unhandledError(appDir, e));
const unhandled = unhandledErrors.map(({ file, message, test }) => ({ file, message, unhandled: test === undefined ? {} : { test } }));
const log = errorLog(appDir, files as never, unhandledErrors.map((u) => u.full));
writeFileSync(out, JSON.stringify({ tests: summary.tests, fileErrors: [...summary.fileErrors, ...unhandled], errorLog: log }));
await vitest.close();
process.exit(0);
