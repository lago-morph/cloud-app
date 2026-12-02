/**
 * The Vitest runner of `verify`'s and `test`'s app test runs (`tests.ts`, PL-23, DEC-0863): the
 * default runner, plus one record per test. Vitest calls `onTaskFinished` after the test's body
 * (and its timeout) and before its afterEach hooks and fixture cleanup, so the number of errors
 * the test has then is the number it raised itself; the summary prints those first and counts
 * the ones after them (teardown) in one line.
 */
import { TestRunner, type RunnerTestCase } from "vitest";

export default class CauseFirstRunner extends TestRunner {
  onTaskFinished(test: RunnerTestCase): void {
    (test.meta as Record<string, unknown>).ownErrors = test.result?.errors?.length ?? 0;
  }
}
