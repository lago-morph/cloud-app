/**
 * `test` (CLI-REQ-007, CLI-AC-010; PL-22, PL-23; DEC-0862, DEC-0863), run as `npx <package> test`
 * in fixture apps on real SQLite and PGlite (the app's own tests open them through createTestApp).
 *
 * Edge cases listed before writing (testing-standards resources/edge-cases.md):
 * - boundaries: no selection (every file, one dialect); one file; a folder; a test slower than
 *   Vitest's own 5 s default (passes: the 60 s timeouts of `verify`, DEC-0208); a test whose own
 *   short timeout expires (the timeout reason comes first);
 * - text: a file whose name is a prefix of another's (`tests/note.test.ts` vs `tests/notes.test.ts`):
 *   only the named one runs; a missing file and a file outside `tests/` (exit 2);
 * - order: SQLite before Postgres with `--dialect both`;
 * - failures: three afterEach errors and an afterAll error after a failing test are counted in one
 *   line each, never printed, and their full text is in `.framework/test-logs/<dialect>.log`;
 *   an unknown option (exit 2, not echoed);
 * - access, repetition, time: not applicable (a local command with no users; the clock is not used).
 */
import { readFile } from "node:fs/promises";
import { afterAll, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import { FixtureApp, type RunResult } from "../../fixtures/support/app.js";

const TIMEOUT = 600_000;

const apps: FixtureApp[] = [];
async function fixture(files: Record<string, string | null>): Promise<FixtureApp> {
  const app = await FixtureApp.create({ layers: ["apps/base"], files });
  apps.push(app);
  return app;
}

afterAll(async () => {
  for (const app of apps) await app.dispose();
});

function show(result: RunResult): string {
  return `test exit ${String(result.code)}:\n${result.output.slice(-20_000)}`;
}

/** A test slower than Vitest's 5 s default that writes and reads through the app on the run's dialect. */
const SLOW = `import { expect, it } from "vitest";
import { createTestApp } from "@lago-morph/prototype-framework/testing";
import app from "../src/app";

it("slow write and read on " + String(process.env.PROTOTYPE_FRAMEWORK_DIALECT), async () => {
  const t = await createTestApp(app);
  try {
    await new Promise((r) => setTimeout(r, 6_000));
    const res = await t.request("/api/items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "slow" }) });
    expect(res.status).toBe(201);
  } finally {
    await t.dispose();
  }
});
`;

const FAILING = `import { expect, it } from "vitest";

it("deliberately failing check", () => {
  expect(1 + 1).toBe(3);
});
`;

/** Vitest stops a file's afterEach hooks at the first that throws; each onTestFinished callback runs and adds its own error. */
const NOISY = `import { afterAll, afterEach, it } from "vitest";

afterEach(() => { throw new Error("teardown noise 1"); });
afterAll(() => { throw new Error("teardown noise after all"); });

it("waits for something that never comes", async ({ onTestFinished }) => {
  onTestFinished(() => { throw new Error("teardown noise 2"); });
  onTestFinished(() => { throw new Error("teardown noise 3"); });
  await new Promise(() => undefined);
}, 500);
`;

describe("test: subset runs with verify's configuration (CLI-REQ-007)", () => {
  it(
    tag("CLI-AC-010", "a named file runs on both dialects with verify's 60 s timeouts; the file whose name it prefixes and the other files do not run"),
    async () => {
      const app = await fixture({ "tests/note.test.ts": SLOW, "tests/notes.test.ts": FAILING });
      const result = await app.cli(["test", "tests/note.test.ts", "--dialect", "both"]);
      expect(result.code, show(result)).toBe(0);
      expect(result.output).toContain("test: tests (sqlite): passed (1 passed, 0 failed, 0 skipped)");
      expect(result.output).toContain("test: tests (postgres): passed (1 passed, 0 failed, 0 skipped)");
      expect(result.output.indexOf("test: tests (sqlite)")).toBeLessThan(result.output.indexOf("test: tests (postgres)"));
      expect(result.output).not.toContain("deliberately failing check");
      expect(result.output).toContain("`npm run verify` is still the check before work is done");
    },
    TIMEOUT,
  );

  it(
    tag("CLI-AC-010", "with no dialect it runs SQLite only; -t runs only the matching tests; a folder selects the files under it"),
    async () => {
      const app = await fixture({ "tests/more/notes.test.ts": FAILING });
      const named = await app.cli(["test", "-t", "hello route"]);
      expect(named.code, show(named)).toBe(0);
      expect(named.output).toContain("test: tests (sqlite): passed (1 passed, 0 failed, 2 skipped)");
      expect(named.output).not.toContain("tests (postgres)");
      expect(named.output).not.toContain("items can be created");

      const folder = await app.cli(["test", "tests/more"]);
      expect(folder.code, show(folder)).toBe(1);
      expect(folder.output).toContain("  FAIL  tests/more/notes.test.ts > deliberately failing check");
      expect(folder.output).toContain("test: tests (sqlite): 1 failed (0 passed, 1 failed, 0 skipped)");
    },
    TIMEOUT,
  );

  it(
    tag("CLI-AC-010", "a failing test shows its own error (the timeout reason) first; the errors after it are one line each, and the log holds their full text"),
    async () => {
      const app = await fixture({ "tests/noisy.test.ts": NOISY });
      const result = await app.cli(["test", "tests/noisy.test.ts"]);
      expect(result.code, show(result)).toBe(1);
      const lines = result.output.split("\n");
      const fail = lines.findIndex((l) => l === "  FAIL  tests/noisy.test.ts > waits for something that never comes");
      expect(fail, show(result)).toBeGreaterThanOrEqual(0);
      expect(lines[fail + 1]).toMatch(/^ {8}Test timed out in 500ms\./);
      expect(result.output).toContain("        + 3 more errors after this failure (teardown); full text in .framework/test-logs/sqlite.log");
      expect(result.output).toContain("  + 1 more error outside the tests after a failure (teardown in tests/noisy.test.ts); full text in .framework/test-logs/sqlite.log");
      expect(result.output).not.toContain("teardown noise");
      expect(result.output).toContain("test: tests (sqlite): 1 failed (0 passed, 1 failed, 0 skipped)");
      const log = await readFile(app.path(".framework/test-logs/sqlite.log"), "utf8");
      for (const text of ["Test timed out in 500ms.", "teardown noise 1", "teardown noise 2", "teardown noise 3", "teardown noise after all"]) expect(log).toContain(text);
      expect(log.indexOf("Test timed out in 500ms.")).toBeLessThan(log.indexOf("teardown noise"));
    },
    TIMEOUT,
  );

  it(
    tag("CLI-AC-010", "a missing file, a file outside tests/ and an unknown option are usage errors (exit 2) that run nothing"),
    async () => {
      const app = await fixture({});
      const missing = await app.cli(["test", "tests/nope.test.ts"]);
      expect(missing.code, show(missing)).toBe(2);
      expect(missing.output).toContain("no test file or folder tests/nope.test.ts");
      const outside = await app.cli(["test", "src/app.ts"]);
      expect(outside.code, show(outside)).toBe(2);
      expect(outside.output).toContain("is not under tests/");
      const flag = await app.cli(["test", "--watch-me-please"]);
      expect(flag.code, show(flag)).toBe(2);
      expect(flag.output).toContain("unknown option");
      expect(flag.output).not.toContain("watch-me-please");
      for (const r of [missing, outside, flag]) expect(r.output).not.toContain("test: tests (");
    },
    TIMEOUT,
  );
});
