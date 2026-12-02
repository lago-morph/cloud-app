/**
 * `test` (CLI-REQ-007, PL-22, DEC-0862): a subset run of the app's tests with `verify`'s test
 * runner, on one dialect by default.
 *
 * Edge cases listed before writing (testing-standards resources/edge-cases.md):
 * - boundaries: no arguments (every test, one dialect); one file; several files; the same file twice
 *   (run once); `tests` itself and a folder; a path outside `tests/`; a `.ts` file that is not a
 *   `*.test.ts` file; a missing path; `-t` and `--dialect` with no value or given twice;
 * - text: `..` escaping `tests/` (refused); `./tests/a.test.ts` and an absolute path inside the app
 *   (same file); a folder whose name is a prefix of a file's (`tests/note/` vs `tests/notes.test.ts`,
 *   the folder keeps its trailing slash); an invalid `-t` pattern (refused, not echoed);
 * - order: dialects run SQLite first, then Postgres, as in `verify`;
 * - access, repetition, time: not applicable (a local command with no users, state or clock);
 * - failures: an unknown option is refused without being echoed (CLI-REQ-004); no test matched;
 *   the runner itself failed.
 */
import { describe, expect, it } from "vitest";
import { captureIo } from "../io.test-support.js";
import type { TestRun } from "./verify.js";
import { parseTestArgs, testCommand, type TestDeps, type TestSelection } from "./test.js";

const APP = "/apps/one";
const passing: TestRun = { tests: [{ file: "tests/hello.test.ts", name: "says hello", state: "passed", errors: [] }], fileErrors: [] };

const DISK: Readonly<Record<string, "file" | "directory">> = {
  [`${APP}/tests`]: "directory",
  [`${APP}/tests/hello.test.ts`]: "file",
  [`${APP}/tests/notes.test.ts`]: "file",
  [`${APP}/tests/note`]: "directory",
  [`${APP}/tests/helpers.ts`]: "file",
  [`${APP}/src/server/app.ts`]: "file",
};
const pathKind = (path: string): "file" | "directory" | undefined => DISK[path];

function deps(runTests: TestDeps["runTests"] = async () => passing): TestDeps {
  return { runTests, pathKind };
}

describe("test argument parsing (CLI-REQ-007)", () => {
  it("no arguments: every test, SQLite only", () => {
    expect(parseTestArgs([], APP, pathKind)).toEqual({ selection: { files: [] }, dialects: ["sqlite"] });
  });

  it("files and folders become app-relative selections; a folder keeps a trailing slash; duplicates run once", () => {
    const parsed = parseTestArgs(["tests/notes.test.ts", "./tests/notes.test.ts", `${APP}/tests/hello.test.ts`, "tests/note", "tests"], APP, pathKind);
    expect(parsed.selection.files).toEqual(["tests/notes.test.ts", "tests/hello.test.ts", "tests/note/", "tests/"]);
  });

  it("-t selects tests by name, in both forms", () => {
    expect(parseTestArgs(["-t", "negative limit"], APP, pathKind).selection).toEqual({ files: [], namePattern: "negative limit" });
    expect(parseTestArgs(["-t=items > lists"], APP, pathKind).selection).toEqual({ files: [], namePattern: "items > lists" });
  });

  it("--dialect chooses sqlite, postgres or both (SQLite first, as verify)", () => {
    expect(parseTestArgs(["--dialect", "postgres"], APP, pathKind).dialects).toEqual(["postgres"]);
    expect(parseTestArgs(["--dialect=sqlite"], APP, pathKind).dialects).toEqual(["sqlite"]);
    expect(parseTestArgs(["--dialect", "both"], APP, pathKind).dialects).toEqual(["sqlite", "postgres"]);
  });

  it("everything after -- is a path, even when it starts with a dash", () => {
    expect(() => parseTestArgs(["--", "tests/-t.test.ts"], APP, pathKind)).toThrow(/no test file or folder tests\/-t\.test\.ts/);
  });

  it("refuses paths outside tests/, non-test files and missing paths, naming the test file pattern", () => {
    expect(() => parseTestArgs(["src/server/app.ts"], APP, pathKind)).toThrow(/not under tests\/.*tests\/\*\*\/\*\.test\.ts/);
    expect(() => parseTestArgs(["tests/../src/server/app.ts"], APP, pathKind)).toThrow(/not under tests\//);
    expect(() => parseTestArgs(["../other/tests/a.test.ts"], APP, pathKind)).toThrow(/not under tests\//);
    expect(() => parseTestArgs(["tests/helpers.ts"], APP, pathKind)).toThrow(/tests\/helpers\.ts is not a test file.*tests\/\*\*\/\*\.test\.ts/);
    expect(() => parseTestArgs(["tests/nope.test.ts"], APP, pathKind)).toThrow(/no test file or folder tests\/nope\.test\.ts/);
  });

  it("refuses unknown options, bad dialects, invalid patterns and repeated or empty options, without echoing the value", () => {
    const secretLooking = "--sk-live-123";
    expect(() => parseTestArgs([secretLooking], APP, pathKind)).toThrow(/unknown option; accepted: -t <name>, --dialect sqlite\|postgres\|both/);
    try {
      parseTestArgs([secretLooking], APP, pathKind);
    } catch (error) {
      expect(String(error)).not.toContain("sk-live-123");
    }
    expect(() => parseTestArgs(["--dialect", "mysql"], APP, pathKind)).toThrow(/--dialect must be one of: sqlite, postgres, both/);
    expect(() => parseTestArgs(["-t", "("], APP, pathKind)).toThrow(/-t is not a valid pattern/);
    expect(() => parseTestArgs(["-t", "a", "-t", "b"], APP, pathKind)).toThrow(/-t is given more than once/);
    expect(() => parseTestArgs(["--dialect"], APP, pathKind)).toThrow(/--dialect needs a value/);
    expect(() => parseTestArgs(["-t"], APP, pathKind)).toThrow(/-t needs a value/);
    expect(() => parseTestArgs(["-t="], APP, pathKind)).toThrow(/-t needs a value/);
  });
});

describe("test (CLI-REQ-007)", () => {
  it("runs the selection on SQLite only by default, says a subset run is not verify, and passes", async () => {
    const calls: { dialect: string; selection: TestSelection }[] = [];
    const io = captureIo(APP);
    const code = await testCommand(deps(async (dir, dialect, selection) => (calls.push({ dialect, selection }), expect(dir).toBe(APP), passing)))(["tests/hello.test.ts"], io);
    expect(code).toBe(0);
    expect(calls).toEqual([{ dialect: "sqlite", selection: { files: ["tests/hello.test.ts"] } }]);
    expect(io.out).toContain("test: tests (sqlite): passed (1 passed, 0 failed, 0 skipped)\n");
    expect(io.out).toMatch(/test passed \(a subset run; `npm run verify` is still the check before work is done\)\n$/);
  });

  it("--dialect both runs SQLite then Postgres and fails naming the dialect that failed", async () => {
    const io = captureIo(APP);
    const failing: TestRun = { tests: [{ file: "tests/hello.test.ts", name: "orders by id", state: "failed", errors: ["expected [2, 1] to equal [1, 2]"] }], fileErrors: [] };
    const code = await testCommand(deps(async (_dir, dialect) => (dialect === "postgres" ? failing : passing)))(["--dialect", "both"], io);
    expect(code).toBe(1);
    expect(io.out.indexOf("test: tests (sqlite)")).toBeLessThan(io.out.indexOf("test: tests (postgres)"));
    expect(io.out).toContain("  FAIL  tests/hello.test.ts > orders by id\n        expected [2, 1] to equal [1, 2]\n");
    expect(io.out).toMatch(/test failed: tests \(postgres\) \(a subset run; `npm run verify` is still the check before work is done\)\n$/);
  });

  it("fails when no test matched the files or name given", async () => {
    const io = captureIo(APP);
    const onlySkipped: TestRun = { tests: [{ file: "tests/hello.test.ts", name: "says hello", state: "skipped", errors: [] }], fileErrors: [] };
    expect(await testCommand(deps(async () => onlySkipped))(["-t", "nothing like this"], io)).toBe(1);
    expect(io.out).toContain("test: tests (sqlite): no test ran (no test matched the files or -t name given)");
  });

  it("with -t, does not list the tests the name left out (they are counted as skipped)", async () => {
    const io = captureIo(APP);
    const run: TestRun = {
      tests: [
        { file: "tests/hello.test.ts", name: "says hello", state: "passed", errors: [] },
        { file: "tests/hello.test.ts", name: "says goodbye", state: "skipped", errors: [] },
      ],
      fileErrors: [],
    };
    expect(await testCommand(deps(async () => run))(["-t", "hello"], io)).toBe(0);
    expect(io.out).not.toContain("says goodbye");
    expect(io.out).toContain("(1 passed, 0 failed, 1 skipped)");
  });

  it("fails when the test runner itself fails", async () => {
    const io = captureIo(APP);
    expect(await testCommand(deps(async () => ({ tests: [], fileErrors: [], error: "the test runner exited with status 3" })))([], io)).toBe(1);
    expect(io.out).toContain("the test runner exited with status 3");
    expect(io.out).toContain("test: tests (sqlite): the test runner failed");
  });

  it("a usage mistake throws before any test runs (exit 2 through the dispatcher)", async () => {
    let ran = false;
    await expect(testCommand(deps(async () => ((ran = true), passing)))(["--watch"], captureIo(APP))).rejects.toThrow(/unknown option/);
    expect(ran).toBe(false);
  });
});
