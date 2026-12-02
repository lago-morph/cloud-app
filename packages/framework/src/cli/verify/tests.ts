/**
 * `verify` step 4 (CLI-REQ-002, LOCAL-REQ-003): the app's tests (PAR-116: Vitest, glob
 * `tests/**\/*.test.ts`) once per SQL dialect, each in its own process. The dialect is fixed
 * per process by `PROTOTYPE_FRAMEWORK_DIALECT` (DEC-0133). The child
 * (`test-runner-child.ts`) runs Vitest through its Node API with the framework's options only
 * (the app's Vitest configuration is not read), and writes a summary file the parent reads.
 *
 * `test` (CLI-REQ-008, DEC-0862) runs a subset through the same child and options: the files it
 * names (exactly, from those the include glob finds) and Vitest's test name pattern. Every run
 * records, per test, how many errors the test itself raised (the custom runner,
 * `cause-first-runner.ts`), so the output shows the cause first and counts the errors after it
 * (PL-23, DEC-0863); their full text goes to `.framework/test-logs/<dialect>.log`.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Dialect } from "../../sql/dialect.js";
import type { TestCase, TestRun } from "../commands/verify.js";

/** PAR-116. */
export const TEST_GLOB = "tests/**/*.test.ts";

/** What a `test` run selects (CLI-REQ-008); `verify` selects everything. */
export interface TestSelection {
  /** App-relative test files, and folders ending in "/"; empty: every test file. */
  readonly files: readonly string[];
  /** Vitest's test name pattern (`-t`). */
  readonly namePattern?: string;
}

/** Where a run's full error text goes, relative to the app (DEC-0863). */
export const testLogPath = (dialect: Dialect): string => `.framework/test-logs/${dialect}.log`;

const RUNNER = fileURLToPath(new URL("./cause-first-runner.js", import.meta.url));

/**
 * Vitest options for an app's test run. Opening PGlite the first time in a process takes
 * several seconds, so tests and hooks get 60 s (the template's own setting). A subset run
 * (`test`) uses the same options; `-t` adds only the name pattern.
 */
export function testRunnerOptions(appDir: string, selection: TestSelection = { files: [] }) {
  return {
    ...(selection.namePattern === undefined ? {} : { testNamePattern: selection.namePattern }),
    root: appDir,
    config: false as const,
    include: [TEST_GLOB],
    watch: false,
    passWithNoTests: true,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fsModuleCache: false,
    silent: true,
    reporters: [{}],
    runner: RUNNER,
  };
}

/**
 * The test files of `found` (absolute, from the include glob) that `files` selects: a file whole,
 * a folder (ending in "/") as a prefix. Empty `files`: all of them.
 */
export function selectTestFiles(appDir: string, found: readonly string[], files: readonly string[]): string[] {
  if (files.length === 0) return [...found];
  const rel = (f: string): string => relative(appDir, f).split(sep).join("/");
  return found.filter((f) => files.some((s) => (s.endsWith("/") ? rel(f).startsWith(s) : rel(f) === s)));
}

/** The parts of a Vitest error the summary and the log read. */
interface ErrorLike {
  readonly message?: string;
  readonly stack?: string;
}

/** The parts of Vitest's task tree the summary reads. */
interface TaskLike {
  readonly type: string;
  readonly name: string;
  readonly mode?: string;
  readonly filepath?: string;
  readonly tasks?: readonly TaskLike[];
  /** `ownErrors`: how many of the errors the test itself raised (`cause-first-runner.ts`). */
  readonly meta?: { readonly ownErrors?: unknown };
  readonly result?: { readonly state?: string; readonly errors?: readonly ErrorLike[] };
}

const messages = (t: TaskLike): string[] => (t.result?.errors ?? []).map((e) => e.message ?? "unknown error");

/**
 * How many of a failed test's errors are its own (body, timeout); the rest came after them
 * (afterEach hooks, fixture cleanup). Without a record, or when the test raised none itself (an
 * afterEach failure after a passing body is then the cause), every error counts as its own.
 */
function ownErrorCount(t: TaskLike, total: number): number {
  const own = t.meta?.ownErrors;
  return typeof own === "number" && Number.isInteger(own) && own > 0 && own < total ? own : total;
}

const fileOf = (appDir: string, f: TaskLike): string => relative(appDir, f.filepath ?? f.name).split("\\").join("/");

export function summarizeFiles(appDir: string, files: readonly TaskLike[]): Omit<TestRun, "error" | "log"> {
  const tests: TestCase[] = [];
  const fileErrors: { file: string; message: string; afterFailure?: true }[] = [];
  for (const f of files) {
    const file = fileOf(appDir, f);
    const push = (message: string, afterFailure: boolean): void => {
      fileErrors.push(afterFailure ? { file, message, afterFailure } : { file, message });
    };
    /** Adds the tests of `tasks`, and their suites' own errors; true when a test among them failed. */
    const walk = (tasks: readonly TaskLike[], path: readonly string[]): boolean => {
      let failed = false;
      for (const t of tasks) {
        if (t.type === "test") {
          const state = t.result?.state;
          const all = messages(t);
          const own = ownErrorCount(t, all.length);
          tests.push({
            file,
            name: [...path, t.name].join(" > "),
            state: state === "pass" ? "passed" : state === "fail" ? "failed" : "skipped",
            errors: all.slice(0, own),
            ...(own < all.length ? { teardownErrors: all.length - own } : {}),
          });
          if (state === "fail") failed = true;
        } else {
          // A suite's own error (a hook) is teardown only after a failure among its own tests
          // (an afterAll); a beforeAll error leaves its tests skipped, so it stays a cause (B-1).
          const inner = walk(t.tasks ?? [], [...path, t.name]);
          for (const message of messages(t)) push(`${[...path, t.name].join(" > ")}: ${message}`, inner);
          failed ||= inner;
        }
      }
      return failed;
    };
    const failedInFile = walk(f.tasks ?? [], []);
    for (const message of messages(f)) push(message, failedInFile);
  }
  return { tests, fileErrors };
}

/**
 * One unhandled error as `getUnhandledErrors()` returns it (serialized: a plain object, or an Error
 * in tests): its file (app-relative, or "(test run)"), message, full text, and the test that was
 * running (`VITEST_TEST_PATH`, `VITEST_TEST_NAME`).
 */
export function unhandledError(appDir: string, e: unknown): { file: string; message: string; full: string; test?: string } {
  if (typeof e !== "object" || e === null) return { file: "(test run)", message: String(e), full: String(e) };
  const o = e as { message?: unknown; stack?: unknown; VITEST_TEST_PATH?: unknown; VITEST_TEST_NAME?: unknown };
  const message = typeof o.message === "string" ? o.message : String(e);
  const full = typeof o.stack === "string" ? o.stack : message;
  const file = typeof o.VITEST_TEST_PATH === "string" ? relative(appDir, o.VITEST_TEST_PATH).split(sep).join("/") : "(test run)";
  return typeof o.VITEST_TEST_NAME === "string" ? { file, message, full, test: o.VITEST_TEST_NAME } : { file, message, full };
}

/** The full text (messages and stacks) of every error of a run, in run order, for the log file (DEC-0863). */
export function errorLog(appDir: string, files: readonly TaskLike[], unhandled: readonly string[]): string {
  const out: string[] = [];
  const full = (e: ErrorLike): string => e.stack ?? e.message ?? "unknown error";
  const block = (title: string, errors: readonly ErrorLike[], own = errors.length): void => {
    if (errors.length === 0) return;
    out.push(`== ${title}`);
    errors.forEach((e, i) => out.push(`-- error ${String(i + 1)} of ${String(errors.length)}${i < own ? "" : " (after the test's own failure)"}`, full(e)));
    out.push("");
  };
  for (const f of files) {
    const file = fileOf(appDir, f);
    // A suite's own errors (its hooks) after its tests' errors, as an afterAll runs after them.
    const walk = (tasks: readonly TaskLike[], path: readonly string[]): void => {
      for (const t of tasks) {
        const errors = t.result?.errors ?? [];
        const title = `${file} > ${[...path, t.name].join(" > ")}`;
        if (t.type === "test") block(title, errors, ownErrorCount(t, errors.length));
        else {
          walk(t.tasks ?? [], [...path, t.name]);
          block(`${title} (outside any test)`, errors);
        }
      }
    };
    walk(f.tasks ?? [], []);
    block(`${file} (outside any test)`, f.result?.errors ?? []);
  }
  unhandled.forEach((u, i) => out.push(`== (test run) unhandled error ${String(i + 1)} of ${String(unhandled.length)}`, u, ""));
  return out.length === 0 ? "no errors\n" : `${out.join("\n")}\n`;
}

/** The child's summary file: the run's summary and the full error text. */
export interface ChildSummary extends Omit<TestRun, "error" | "log"> {
  readonly errorLog?: string;
}

const CHILD = fileURLToPath(new URL("./test-runner-child.js", import.meta.url));

/** Writes the run's full error text to the app's log file: its app-relative path, or undefined if it could not be written. */
function writeLog(appDir: string, dialect: Dialect, text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const rel = testLogPath(dialect);
  try {
    mkdirSync(join(appDir, ".framework", "test-logs"), { recursive: true });
    writeFileSync(join(appDir, ...rel.split("/")), text);
    return rel;
  } catch {
    return undefined;
  }
}

/** Runs the app's tests (all of them, or `selection`'s) on one dialect in a separate process. */
export async function runAppTests(appDir: string, dialect: Dialect, selection: TestSelection = { files: [] }): Promise<TestRun> {
  const dir = mkdtempSync(join(tmpdir(), "verify-tests-"));
  const out = join(dir, "summary.json");
  try {
    const { status, output } = await new Promise<{ status: number | null; output: string }>((resolvePromise, reject) => {
      const child = spawn(process.execPath, [CHILD, appDir, out, JSON.stringify(selection)], {
        cwd: appDir,
        env: { ...process.env, PROTOTYPE_FRAMEWORK_DIALECT: dialect, NO_COLOR: "1", FORCE_COLOR: "0" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      child.stdout.on("data", (d: Buffer) => (output += d.toString("utf8")));
      child.stderr.on("data", (d: Buffer) => (output += d.toString("utf8")));
      child.on("error", reject);
      child.on("close", (code) => resolvePromise({ status: code, output }));
    });
    let parsed: ChildSummary | undefined;
    try {
      parsed = JSON.parse(readFileSync(out, "utf8")) as ChildSummary;
    } catch {
      parsed = undefined;
    }
    if (parsed === undefined) return { tests: [], fileErrors: [], error: `the test runner exited with status ${String(status)} without results:\n${output.trim()}` };
    const { errorLog: text, ...rest } = parsed;
    const log = writeLog(appDir, dialect, text);
    const summary: TestRun = log === undefined ? rest : { ...rest, log };
    if (status !== 0) return { ...summary, error: `the test runner exited with status ${String(status)}:\n${output.trim()}` };
    return summary;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
