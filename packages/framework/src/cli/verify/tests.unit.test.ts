import { describe, expect, it } from "vitest";
import { errorLog, selectTestFiles, summarizeFiles, TEST_GLOB, testRunnerOptions } from "./tests.js";

describe("verify's app test runs (CLI-REQ-002 step 4, LOCAL-REQ-003, PAR-116)", () => {
  it("summarizes the runner's task tree: suite paths, states, error messages; file-level errors separately", () => {
    const files = [
      {
        type: "suite",
        name: "tests/items.test.ts",
        filepath: "/apps/one/tests/items.test.ts",
        result: { state: "fail" },
        tasks: [
          { type: "test", name: "lists", mode: "run", result: { state: "pass" } },
          {
            type: "suite",
            name: "items",
            mode: "run",
            tasks: [{ type: "test", name: "negative limit", mode: "run", result: { state: "fail", errors: [{ message: "LIMIT must not be negative" }] } }],
          },
          { type: "test", name: "later", mode: "skip" },
        ],
      },
      { type: "suite", name: "tests/broken.test.ts", filepath: "/apps/one/tests/broken.test.ts", result: { state: "fail", errors: [{ message: "Cannot find module './nope'" }] }, tasks: [] },
    ];
    expect(summarizeFiles("/apps/one", files)).toEqual({
      tests: [
        { file: "tests/items.test.ts", name: "lists", state: "passed", errors: [] },
        { file: "tests/items.test.ts", name: "items > negative limit", state: "failed", errors: ["LIMIT must not be negative"] },
        { file: "tests/items.test.ts", name: "later", state: "skipped", errors: [] },
      ],
      fileErrors: [{ file: "tests/broken.test.ts", message: "Cannot find module './nope'" }],
    });
  });

  it("runs only tests/**/*.test.ts from the app root, ignores app test configuration, keeps no cache, and allows a slow first Postgres open", () => {
    expect(TEST_GLOB).toBe("tests/**/*.test.ts");
    const options = testRunnerOptions("/apps/one");
    expect(options).toMatchObject({ root: "/apps/one", config: false, include: ["tests/**/*.test.ts"], watch: false, passWithNoTests: true });
    expect(options.testTimeout).toBeGreaterThanOrEqual(60_000);
    expect(options.hookTimeout).toBeGreaterThanOrEqual(60_000);
  });

  it("[CLI-AC-010] a subset run uses the same options; -t adds only the name pattern; every run records which errors the test itself raised (PL-22, PL-23)", () => {
    const all = testRunnerOptions("/apps/one");
    const named = testRunnerOptions("/apps/one", { files: ["tests/a.test.ts"], namePattern: "negative limit" });
    expect(all.runner).toMatch(/cause-first-runner\.js$/);
    const { testNamePattern, ...rest } = named;
    expect(testNamePattern).toBe("negative limit");
    expect(rest).toEqual(all);
    expect("testNamePattern" in all).toBe(false);
  });

  it("[CLI-AC-010] selects exactly the files and folders given: a folder is a prefix with its slash, a file is matched whole", () => {
    const found = ["/apps/one/tests/notes.test.ts", "/apps/one/tests/note/a.test.ts", "/apps/one/tests/sub/tests/notes.test.ts", "/apps/one/tests/Notes.test.ts", "/apps/one/tests/hello.test.ts"];
    expect(selectTestFiles("/apps/one", found, [])).toEqual(found);
    expect(selectTestFiles("/apps/one", found, ["tests/notes.test.ts"])).toEqual(["/apps/one/tests/notes.test.ts"]);
    expect(selectTestFiles("/apps/one", found, ["tests/note/"])).toEqual(["/apps/one/tests/note/a.test.ts"]);
    expect(selectTestFiles("/apps/one", found, ["tests/note/", "tests/hello.test.ts"])).toEqual(["/apps/one/tests/note/a.test.ts", "/apps/one/tests/hello.test.ts"]);
    expect(selectTestFiles("/apps/one", found, ["tests/missing.test.ts"])).toEqual([]);
  });

  it("[CLI-AC-010] splits a failed test's errors: its own (the cause) first, the ones after it (afterEach, cleanup) only counted (PL-23)", () => {
    const files = [
      {
        type: "suite",
        name: "tests/slow.test.ts",
        filepath: "/apps/one/tests/slow.test.ts",
        result: { state: "fail", errors: [{ message: "database is closed", stack: "Error: database is closed\n    at dispose (pglite.js:1:1)" }] },
        tasks: [
          {
            type: "test",
            name: "times out",
            meta: { ownErrors: 1 },
            result: { state: "fail", errors: [{ message: "Test timed out in 60000ms." }, { message: "t.dispose failed: connection terminated" }, { message: "afterEach: pool closed" }] },
          },
          { type: "test", name: "two own", meta: { ownErrors: 2 }, result: { state: "fail", errors: [{ message: "first soft" }, { message: "second soft" }] } },
          { type: "test", name: "afterEach only", meta: { ownErrors: 0 }, result: { state: "fail", errors: [{ message: "afterEach threw" }] } },
          { type: "test", name: "no record", result: { state: "fail", errors: [{ message: "a" }, { message: "b" }] } },
        ],
      },
      {
        type: "suite",
        name: "tests/after-pass.test.ts",
        filepath: "/apps/one/tests/after-pass.test.ts",
        result: { state: "fail", errors: [{ message: "afterAll failed" }] },
        tasks: [{ type: "test", name: "ok", result: { state: "pass" } }],
      },
    ];
    expect(summarizeFiles("/apps/one", files)).toEqual({
      tests: [
        { file: "tests/slow.test.ts", name: "times out", state: "failed", errors: ["Test timed out in 60000ms."], teardownErrors: 2 },
        { file: "tests/slow.test.ts", name: "two own", state: "failed", errors: ["first soft", "second soft"] },
        { file: "tests/slow.test.ts", name: "afterEach only", state: "failed", errors: ["afterEach threw"] },
        { file: "tests/slow.test.ts", name: "no record", state: "failed", errors: ["a", "b"] },
        { file: "tests/after-pass.test.ts", name: "ok", state: "passed", errors: [] },
      ],
      fileErrors: [
        { file: "tests/slow.test.ts", message: "database is closed", afterFailure: true },
        { file: "tests/after-pass.test.ts", message: "afterAll failed" },
      ],
    });
    const log = errorLog("/apps/one", files, []);
    expect(log).toContain("tests/slow.test.ts > times out");
    expect(log).toContain("t.dispose failed: connection terminated");
    expect(log).toContain("at dispose (pglite.js:1:1)");
    expect(log.indexOf("Test timed out in 60000ms.")).toBeLessThan(log.indexOf("t.dispose failed"));
    // The file's own (afterAll) error comes after its tests' errors, in run order.
    expect(log.indexOf("t.dispose failed")).toBeLessThan(log.indexOf("database is closed"));
  });
});
