import { describe, expect, it } from "vitest";
import { captureIo } from "../io.test-support.js";
import { jsonMode } from "../outcome.js";
import { parseOutcome } from "../outcome.test-support.js";
import { verifyCommand, type TestRun, type VerifyDeps } from "./verify.js";

const passing: TestRun = { tests: [{ file: "tests/hello.test.ts", name: "says hello", state: "passed", errors: [] }], fileErrors: [] };

function deps(overrides: Partial<VerifyDeps> = {}, calls: string[] = []): VerifyDeps {
  return {
    typeCheck: async (dir) => (calls.push(`types ${dir}`), []),
    portabilityRules: async (dir) => (calls.push(`rules ${dir}`), []),
    migrationChecker: async (dir) => (calls.push(`migrations ${dir}`), []),
    zodVersion: async (dir) => (calls.push(`zod ${dir}`), { expected: "4.6.7", installed: "4.6.7" }),
    runTests: async (dir, dialect) => (calls.push(`tests ${dialect} ${dir}`), passing),
    ...overrides,
  };
}

describe("verify (CLI-REQ-002)", () => {
  it("[CLI-AC-002] passes when every step passes, running the app tests once per dialect", async () => {
    const calls: string[] = [];
    const io = captureIo("/apps/one");
    expect(await verifyCommand(deps({}, calls))([], io)).toBe(0);
    expect(calls).toEqual(["types /apps/one", "rules /apps/one", "migrations /apps/one", "zod /apps/one", "tests sqlite /apps/one", "tests postgres /apps/one"]);
    expect(io.out).toMatch(/verify passed/);
  });

  it("[CLI-AC-002] fails on type errors and on rule diagnostics, and reports both in one run (DEC-0238)", async () => {
    const io = captureIo();
    const code = await verifyCommand(
      deps({
        typeCheck: async () => [{ file: "src/server/fs-use.ts", line: 1, column: 20, rule: "TS2307", message: "Cannot find module 'node:fs'." }],
        portabilityRules: async () => [
          { file: "src/server/fs-use.ts", line: 1, column: 1, rule: "prototype-framework/allowed-imports", message: "import of node:fs", reference: "skill/reference/portability.md" },
        ],
      }),
    )([], io);
    expect(code).toBe(1);
    expect(io.out).toContain("src/server/fs-use.ts:1:20  error  Cannot find module 'node:fs'.  TS2307");
    expect(io.out).toContain("src/server/fs-use.ts:1:1  error  import of node:fs  prototype-framework/allowed-imports  (read skill/reference/portability.md)");
    expect(io.out).toMatch(/verify failed: type checking, portability rules/);
  });

  it("prints the portability rules' warnings (an unchecked dependency tree) without failing the step", async () => {
    const io = captureIo();
    const code = await verifyCommand(deps({ portabilityRules: async (_dir, warn) => (warn("no package-lock.json; the installed dependency tree was not checked"), []) }))([], io);
    expect(code).toBe(0);
    expect(io.out).toContain("verify: warning: no package-lock.json; the installed dependency tree was not checked\n");
    expect(io.out).toContain("verify: portability rules: passed");
  });

  it("[CLI-AC-002] fails on migration-checker diagnostics and on a zod version other than PAR-112's", async () => {
    const io = captureIo();
    const code = await verifyCommand(
      deps({
        migrationChecker: async () => [{ file: "migrations/postgres/0000_schema.sql", line: 1, column: 1, rule: "migration-dialects", message: "column extra differs", reference: "skill/reference/sql.md" }],
        zodVersion: async () => ({ expected: "4.6.7", installed: "4.1.0" }),
      }),
    )([], io);
    expect(code).toBe(1);
    expect(io.out).toContain("migrations/postgres/0000_schema.sql:1:1  error  column extra differs  migration-dialects");
    expect(io.out).toMatch(/zod 4\.1\.0 is installed.*4\.6\.7/);
    expect(io.out).toMatch(/verify failed: migration checker, zod version/);
  });

  it("[CLI-AC-002][LOCAL-AC-003] a test failing on one dialect only fails verify, naming the test, its error and the dialect", async () => {
    const io = captureIo();
    const code = await verifyCommand(
      deps({
        runTests: async (_dir, dialect) =>
          dialect === "sqlite"
            ? passing
            : { tests: [{ file: "tests/items.test.ts", name: "items > negative limit returns every item", state: "failed", errors: ["LIMIT must not be negative"] }], fileErrors: [] },
      }),
    )([], io);
    expect(code).toBe(1);
    expect(io.out).toContain("negative limit returns every item");
    expect(io.out).toContain("LIMIT must not be negative");
    expect(io.out).toMatch(/verify failed: tests \(postgres\)/);
  });

  it("[CLI-AC-002] fails when no test ran (zero tests, or only skipped ones)", async () => {
    for (const run of [
      { tests: [], fileErrors: [] },
      { tests: [{ file: "tests/a.test.ts", name: "later", state: "skipped" as const, errors: [] }], fileErrors: [] },
    ]) {
      const io = captureIo();
      expect(await verifyCommand(deps({ runTests: async () => run }))([], io)).toBe(1);
      expect(io.out).toMatch(/no tests ran/);
    }
  });

  it("fails when a test file cannot run or the test runner itself fails", async () => {
    const broken = captureIo();
    const fileError: TestRun = { tests: passing.tests, fileErrors: [{ file: "tests/broken.test.ts", message: "Cannot find module './nope'" }] };
    expect(await verifyCommand(deps({ runTests: async () => fileError }))([], broken)).toBe(1);
    expect(broken.out).toContain("tests/broken.test.ts");
    expect(broken.out).toContain("Cannot find module './nope'");

    const crashed = captureIo();
    expect(await verifyCommand(deps({ runTests: async () => ({ tests: [], fileErrors: [], error: "the test runner exited with status 3" }) }))([], crashed)).toBe(1);
    expect(crashed.out).toContain("the test runner exited with status 3");
  });

  it("prints failing and skipped tests in a fixed order, so two runs print the same text", async () => {
    const shuffled: TestRun = {
      tests: [
        { file: "tests/b.test.ts", name: "two", state: "failed", errors: ["boom"] },
        { file: "tests/a.test.ts", name: "z", state: "skipped", errors: [] },
        { file: "tests/a.test.ts", name: "a", state: "failed", errors: ["bang"] },
        { file: "tests/a.test.ts", name: "ok", state: "passed", errors: [] },
      ],
      fileErrors: [],
    };
    const first = captureIo();
    const second = captureIo();
    await verifyCommand(deps({ runTests: async () => shuffled }))([], first);
    await verifyCommand(deps({ runTests: async () => ({ ...shuffled, tests: [...shuffled.tests].reverse() }) }))([], second);
    expect(second.out).toBe(first.out);
    expect(first.out.indexOf("tests/a.test.ts > a")).toBeLessThan(first.out.indexOf("tests/a.test.ts > z"));
    expect(first.out).toMatch(/tests \(sqlite\): 2 failed \(1 passed, 2 failed, 1 skipped\)/);
  });

  it("does not name passing test files: only problems name files (DEC-0237 reads lines naming a file as diagnostics)", async () => {
    const io = captureIo();
    expect(await verifyCommand(deps())([], io)).toBe(0);
    expect(io.out).not.toContain("hello.test.ts");
    expect(io.out).toMatch(/tests \(postgres\): passed \(1 passed, 0 failed, 0 skipped\)/);
  });

  it("a missing zod installation fails the zod step", async () => {
    const io = captureIo();
    expect(await verifyCommand(deps({ zodVersion: async () => ({ expected: "4.6.7", installed: undefined }) }))([], io)).toBe(1);
    expect(io.out).toMatch(/zod is not installed/);
  });

  it("prints the .env.cloudflare git warnings first and again before the verdict, and never changes the exit status (DEC-0572)", async () => {
    const warning = ".env.cloudflare is tracked by git, so the Cloudflare tokens in it are in the repository's history";
    const banner = `${"=".repeat(78)}\nverify: WARNING: ${warning}\n${"=".repeat(78)}\n`;
    const passingIo = captureIo();
    expect(await verifyCommand(deps({ gitSafetyWarnings: () => [warning] }))([], passingIo)).toBe(0);
    expect(passingIo.out.startsWith(banner)).toBe(true);
    expect(passingIo.out.endsWith(`${banner}verify passed\n`)).toBe(true);

    const failingIo = captureIo();
    expect(await verifyCommand(deps({ gitSafetyWarnings: () => [warning], zodVersion: async () => ({ expected: "4.6.7", installed: undefined }) }))([], failingIo)).toBe(1);
    expect(failingIo.out).toContain(`${banner}verify failed: zod version\n`);

    const throwingIo = captureIo();
    const throwing = (): never => {
      throw new Error("git exploded");
    };
    expect(await verifyCommand(deps({ gitSafetyWarnings: throwing }))([], throwingIo)).toBe(0);
    expect(throwingIo.out).not.toContain("WARNING");
  });

  it("[CLI-AC-012] prints a failed test's own error first and collapses the errors after it into one line naming the log (PL-23)", async () => {
    const io = captureIo();
    const run: TestRun = {
      tests: [{ file: "tests/slow.test.ts", name: "times out", state: "failed", errors: ["Test timed out in 60000ms."], teardownErrors: 12 }],
      fileErrors: [
        { file: "tests/slow.test.ts", message: "database is closed\n    at dispose", afterFailure: true },
        { file: "(test run)", message: "connection terminated", afterFailure: true },
      ],
      log: ".framework/test-logs/postgres.log",
    };
    expect(await verifyCommand(deps({ runTests: async (_dir, dialect) => (dialect === "postgres" ? run : passing) }))([], io)).toBe(1);
    const section = io.out.slice(io.out.indexOf("verify: tests (postgres)\n"));
    expect(section).toBe(
      [
        "verify: tests (postgres)",
        "  FAIL  tests/slow.test.ts > times out",
        "        Test timed out in 60000ms.",
        "        + 12 more errors after this failure (teardown); full text in .framework/test-logs/postgres.log",
        "  + 2 more errors outside the tests after a failure (teardown in (test run), tests/slow.test.ts); full text in .framework/test-logs/postgres.log",
        "verify: tests (postgres): 1 failed (0 passed, 1 failed, 0 skipped)",
        "verify failed: tests (postgres)",
        "",
      ].join("\n"),
    );
    expect(io.out).not.toContain("database is closed");
    expect(io.out).not.toContain("connection terminated");
  });

  it("[CLI-AC-012] unhandled errors are never collapsed: printed in full after the tests, naming the test that ran (WP-06 evaluation N-2)", async () => {
    const io = captureIo();
    const run: TestRun = {
      tests: [{ file: "tests/a.test.ts", name: "fails", state: "failed", errors: ["own"] }],
      fileErrors: [
        { file: "tests/a.test.ts", message: "rejected while running", unhandled: { test: "fails" } },
        { file: "(test run)", message: "late rejection", unhandled: {} },
      ],
      log: ".framework/test-logs/sqlite.log",
    };
    expect(await verifyCommand(deps({ runTests: async () => run }))([], io)).toBe(1);
    const fail = io.out.indexOf("  FAIL  tests/a.test.ts > fails\n        own\n");
    expect(fail).toBeGreaterThanOrEqual(0);
    expect(io.out.indexOf('  ERROR  tests/a.test.ts (an unhandled error while "fails" ran)\n        rejected while running\n')).toBeGreaterThan(fail);
    expect(io.out).toContain("  ERROR  (test run) (an unhandled error)\n        late rejection\n");
    expect(io.out).not.toContain("more error");
  });

  it("[CLI-AC-012] an error outside the tests with no failed test before it is the cause, printed in full", async () => {
    const io = captureIo();
    const run: TestRun = { tests: passing.tests, fileErrors: [{ file: "tests/after-pass.test.ts", message: "afterAll failed" }], log: ".framework/test-logs/sqlite.log" };
    expect(await verifyCommand(deps({ runTests: async () => run }))([], io)).toBe(1);
    expect(io.out).toContain("  FAIL  tests/after-pass.test.ts (the file did not run)\n        afterAll failed\n");
    expect(io.out).not.toContain("more error");
  });
});

describe("verify --json (CLI-REQ-009, PL-13; DEC-0950, DEC-0951)", () => {
  async function verifyJson(d: VerifyDeps): Promise<{ code: number; err: string; outcome: Record<string, unknown> }> {
    const io = captureIo("/apps/one");
    const json = jsonMode(io);
    const code = await verifyCommand(d)([], json.io);
    json.emit("verify", code);
    return { code, err: io.err, outcome: parseOutcome(io.out) };
  }

  it("a pass: status ok, nothing else; the human lines go to stderr", async () => {
    const r = await verifyJson(deps());
    expect(r.outcome).toEqual({ schema: "prototype-framework/command-outcome/1", command: "verify", status: "ok", exitCode: 0 });
    expect(r.err).toContain("verify passed");
  });

  it("a failure: reason checks-failed, every failed check in order, the first as the step", async () => {
    const r = await verifyJson(
      deps({
        migrationChecker: async () => [{ file: "migrations/sqlite/0001.sql", line: 1, column: 1, rule: "MIG.MISMATCH", message: "mismatch" }],
        runTests: async (_dir, dialect) => (dialect === "postgres" ? { tests: [{ file: "tests/a.test.ts", name: "a", state: "failed", errors: ["boom"] }], fileErrors: [] } : passing),
      }),
    );
    expect(r.code).toBe(1);
    expect(r.outcome).toMatchObject({ status: "failed", reason: "checks-failed", step: "migration checker", failedSteps: ["migration checker", "tests (postgres)"] });
  });
});
