/**
 * `test [files…] [-t <name>] [--dialect sqlite|postgres|both]` (CLI-REQ-008, PL-22, DEC-0862):
 * a subset run of the app's tests for the edit-test loop. It uses `verify`'s test runner and
 * options (the PAR-116 include, 60 s test and hook timeouts, a process per dialect, the app's
 * Vitest configuration not read), so a result here means what it means in `verify`; it runs one
 * dialect (SQLite) unless told otherwise. It is not `verify`: no static steps, no e2e tests, and
 * its output says so. `verify` is unchanged.
 */
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Dialect } from "../../sql/dialect.js";
import { UsageError } from "../args.js";
import { EXIT, type Command } from "../io.js";
import type { TestSelection } from "../verify/tests.js";
import { formatTestRun, testCounts, testRunProblem, VERIFY_DIALECTS, type TestRun } from "./verify.js";

export type { TestSelection } from "../verify/tests.js";

export interface TestDeps {
  runTests(appDir: string, dialect: Dialect, selection: TestSelection): Promise<TestRun>;
  /** What is at an absolute path: a file, a folder, or nothing. */
  pathKind(path: string): "file" | "directory" | undefined;
}

const DIALECT_CHOICES = ["sqlite", "postgres", "both"] as const;
const ACCEPTED = "accepted: -t <name>, --dialect sqlite|postgres|both, and test files or folders under tests/";
const PATTERN = "test files are tests/**/*.test.ts (PAR-116)";

export interface ParsedTestArgs {
  readonly selection: TestSelection;
  readonly dialects: readonly Dialect[];
}

/** One test path, checked and made app-relative ("/"-separated; a folder ends in "/"). */
function testPath(arg: string, appDir: string, pathKind: TestDeps["pathKind"]): string {
  const abs = resolve(appDir, arg);
  const rel = relative(appDir, abs).split(sep).join("/");
  if (isAbsolute(rel) || !(rel === "tests" || rel.startsWith("tests/"))) throw new UsageError(`${arg} is not under tests/: ${PATTERN}`);
  const kind = pathKind(abs);
  if (kind === undefined) throw new UsageError(`no test file or folder ${rel}: ${PATTERN}`);
  if (kind === "directory") return `${rel}/`;
  if (!rel.endsWith(".test.ts")) throw new UsageError(`${rel} is not a test file: ${PATTERN}`);
  return rel;
}

/**
 * Parses `test`'s arguments. Messages never repeat an option the command did not expect
 * (CLI-REQ-004); a path it was given is named, since paths are its arguments.
 */
export function parseTestArgs(args: readonly string[], appDir: string, pathKind: TestDeps["pathKind"]): ParsedTestArgs {
  const files: string[] = [];
  let namePattern: string | undefined;
  let dialect: (typeof DIALECT_CHOICES)[number] | undefined;
  let onlyPaths = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (onlyPaths || !arg.startsWith("-")) {
      const path = testPath(arg, appDir, pathKind);
      if (!files.includes(path)) files.push(path);
      continue;
    }
    if (arg === "--") {
      onlyPaths = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const key = eq === -1 ? arg : arg.slice(0, eq);
    if (key !== "-t" && key !== "--dialect") throw new UsageError(`unknown option; ${ACCEPTED}`);
    const value = eq === -1 ? args[++i] : arg.slice(eq + 1);
    if (value === undefined || value === "" || (eq === -1 && value.startsWith("-"))) throw new UsageError(`${key} needs a value`);
    if (key === "-t") {
      if (namePattern !== undefined) throw new UsageError("-t is given more than once");
      try {
        new RegExp(value);
      } catch {
        throw new UsageError("-t is not a valid pattern (Vitest reads it as a regular expression)");
      }
      namePattern = value;
    } else {
      if (dialect !== undefined) throw new UsageError("--dialect is given more than once");
      if (!(DIALECT_CHOICES as readonly string[]).includes(value)) throw new UsageError(`--dialect must be one of: ${DIALECT_CHOICES.join(", ")}`);
      dialect = value as (typeof DIALECT_CHOICES)[number];
    }
  }
  const dialects: readonly Dialect[] = dialect === undefined ? ["sqlite"] : dialect === "both" ? VERIFY_DIALECTS : [dialect];
  return { selection: namePattern === undefined ? { files } : { files, namePattern }, dialects };
}

export function testCommand(deps: TestDeps): Command {
  return async (args, io) => {
    const dir = io.cwd;
    const { selection, dialects } = parseTestArgs(args, dir, deps.pathKind);
    const subset = selection.files.length > 0 || selection.namePattern !== undefined;
    const noTests = subset ? "no test ran (no test matched the files or -t name given)" : "no tests ran (zero tests)";
    const failed: string[] = [];
    for (const dialect of dialects) {
      const label = `tests (${dialect})`;
      io.stdout(`test: ${label}\n`);
      const run = await deps.runTests(dir, dialect, selection);
      const text = formatTestRun(run, { skipped: selection.namePattern === undefined });
      if (text !== "") io.stdout(text);
      const problem = testRunProblem(run, noTests);
      if (problem !== undefined) failed.push(label);
      io.stdout(`test: ${label}: ${problem ?? "passed"} (${testCounts(run)})\n`);
    }
    const note = "(a subset run; `npm run verify` is still the check before work is done)";
    if (failed.length > 0) {
      io.stdout(`test failed: ${failed.join(", ")} ${note}\n`);
      return EXIT.failed;
    }
    io.stdout(`test passed ${note}\n`);
    return EXIT.ok;
  };
}
