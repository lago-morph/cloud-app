/**
 * `probe --target <t> --stage <s>` (PL-30, G3 Q3-15 (a); cli.md `probe`; DEC-0912): `smoke`'s runner
 * with the probe's spec. Target and stage handling (any cloud stage, production included; local is
 * the running `dev` server), the connection the tests get, the evidence record's content, and the
 * exit status.
 *
 * Edge cases (resources/edge-cases.md): a production stage name, a `test-` stage name, `local`
 * with and without `--stage`, a missing `--stage` on a cloud, an unknown target; no recorded
 * deploy output; no `dev` server; dirty tree; no test ran; one failing test; a file-level
 * failure; a runner crash. Not applicable: text and paging (stage names are checked by `deploy`).
 */
import { describe, expect, it } from "vitest";
import { validateEvidence } from "../../evidence/schema.js";
import type { GitState, WriteEvidenceInput } from "../../evidence/writer.js";
import type { SmokeConnection } from "../../testing/connect.js";
import { PROBE_CONNECTION_ENV } from "../../testing/probe.js";
import { UsageError } from "../args.js";
import { captureIo } from "../io.test-support.js";
import { jsonMode } from "../outcome.js";
import { parseOutcome } from "../outcome.test-support.js";
import { PROBE_GLOB, PROBE_SPEC, probeCommand } from "./probe.js";
import type { SmokeDeps, SmokeTestRun } from "./smoke.js";

const PASSING: SmokeTestRun = {
  tests: [
    { file: "tests/probe/probe.test.ts", name: "the app is healthy", state: "passed", errors: [] },
    { file: "tests/probe/probe.test.ts", name: "anyone can read the greeting", state: "passed", errors: [] },
  ],
  fileErrors: [],
};

function harness(over: Partial<SmokeDeps> & { run?: SmokeTestRun; dirty?: string[] } = {}) {
  const ran: SmokeConnection[] = [];
  const written: WriteEvidenceInput[] = [];
  const asked: { target: string; stage: string }[] = [];
  const git: GitState = { commit: () => "c0ffee", changedTrackedFiles: () => over.dirty ?? [] };
  const deps: SmokeDeps = {
    devServer: () => ({ origin: "http://localhost:5179" }),
    deployedOrigin: (_dir, target, stage) => {
      asked.push({ target, stage });
      return `https://template-${stage}.owner-sub.workers.dev`;
    },
    appName: async () => "template",
    repo: () => ({ root: "/repo", git }),
    runTests: async (_appDir, connection) => {
      ran.push(connection);
      return over.run ?? PASSING;
    },
    writeEvidence: (input) => {
      written.push(input);
      return { recordPath: `/repo/validation/${input.record.target}/${input.record.runId}.json`, rawDir: "" };
    },
    newRunId: () => "abcdefghijklmno",
    now: () => new Date("2026-12-01T08:09:10.000Z"),
    versions: () => ({ node: "v22.22.0" }),
    ...over,
  };
  return { deps, ran, written, asked, probe: probeCommand(deps) };
}

describe("probe: target and stage", () => {
  it("runs against a production stage, from its recorded deploy output", async () => {
    const h = harness();
    const io = captureIo("/repo/apps/template");
    expect(await h.probe(["--target", "cloudflare", "--stage", "prod"], io)).toBe(0);
    expect(h.asked).toEqual([{ target: "cloudflare", stage: "prod" }]);
    expect(h.ran).toEqual([{ target: "cloudflare", stage: "prod", baseUrl: "https://template-prod.owner-sub.workers.dev" }]);
    expect(io.out).toContain("probe: running tests/probe/**/*.test.ts against https://template-prod.owner-sub.workers.dev (target cloudflare, stage prod); observe only: GET and HEAD, signed out");
    expect(io.err).toBe("");
  });

  it("runs against a test stage too", async () => {
    const h = harness();
    expect(await h.probe(["--target", "cloudflare", "--stage", "test-1"], captureIo())).toBe(0);
    expect(h.ran[0]?.stage).toBe("test-1");
  });

  it("locally runs against the running dev server; --stage may be left out and can only be local", async () => {
    const h = harness();
    expect(await h.probe(["--target", "local"], captureIo())).toBe(0);
    expect(await h.probe(["--target", "local", "--stage", "local"], captureIo())).toBe(0);
    expect(h.ran).toEqual([
      { target: "local", stage: "local", baseUrl: "http://localhost:5179" },
      { target: "local", stage: "local", baseUrl: "http://localhost:5179" },
    ]);
    await expect(h.probe(["--target", "local", "--stage", "prod"], captureIo())).rejects.toThrow(UsageError);
  });

  it("a cloud target needs --stage, and an unknown target is a usage error", async () => {
    await expect(harness().probe(["--target", "cloudflare"], captureIo())).rejects.toThrow(/--stage is missing/);
    await expect(harness().probe(["--target", "nowhere", "--stage", "prod"], captureIo())).rejects.toThrow(/--target must be one of/);
    await expect(harness().probe([], captureIo())).rejects.toThrow(/--target is missing/);
  });

  it("with no recorded deploy output it says to deploy first, and runs nothing", async () => {
    const h = harness({ deployedOrigin: () => undefined });
    const io = captureIo();
    expect(await h.probe(["--target", "cloudflare", "--stage", "prod"], io)).toBe(1);
    expect(io.err).toContain("probe: no recorded deploy output for stage prod on cloudflare");
    expect(h.ran).toEqual([]);
  });

  it("with no dev server it says to start one, and runs nothing", async () => {
    const h = harness({ devServer: () => undefined });
    const io = captureIo();
    expect(await h.probe(["--target", "local"], io)).toBe(1);
    expect(io.err).toContain("probe: no running `dev` server found for this app: start it with `npm run dev` in another terminal, then run probe again");
    expect(h.ran).toEqual([]);
  });

  it("refuses a dirty tree, because the record names a commit", async () => {
    const h = harness({ dirty: ["src/app.ts"] });
    const io = captureIo();
    expect(await h.probe(["--target", "cloudflare", "--stage", "prod"], io)).toBe(1);
    expect(io.err).toContain("src/app.ts");
    expect(io.err).toContain("then run probe again");
    expect(h.ran).toEqual([]);
  });
});

describe("probe: the test run and its evidence", () => {
  it("runs the probe glob with the probe's flag and connection variable", () => {
    expect(PROBE_GLOB).toBe("tests/probe/**/*.test.ts");
    expect(PROBE_SPEC).toMatchObject({ name: "probe", glob: PROBE_GLOB, testStagesOnly: false, provide: "prototypeFrameworkProbe", connectionEnv: PROBE_CONNECTION_ENV });
    expect(PROBE_CONNECTION_ENV).toBe("PROTOTYPE_FRAMEWORK_PROBE_CONNECTION");
  });

  it("writes a schema-valid evidence record naming the probe command, with one probe result per test, and the account subdomain redacted", async () => {
    const h = harness();
    const io = captureIo("/repo/apps/template");
    expect(await h.probe(["--target", "cloudflare", "--stage", "prod"], io)).toBe(0);
    expect(h.written).toHaveLength(1);
    const input = h.written[0];
    const record = input?.record;
    expect(validateEvidence(JSON.parse(JSON.stringify(record)))).toEqual([]);
    expect(record).toMatchObject({
      commit: "c0ffee",
      target: "cloudflare",
      stage: "prod",
      command: "probe --target cloudflare --stage prod",
      exitStatus: 0,
      results: [
        { id: "probe: tests/probe/probe.test.ts > the app is healthy", status: "passed" },
        { id: "probe: tests/probe/probe.test.ts > anyone can read the greeting", status: "passed" },
      ],
    });
    expect(Object.keys(input?.raw ?? {}).sort()).toEqual(["probe.log", "tests.json"]);
    expect(input?.raw?.["probe.log"]).toContain("probe: 2 passed, 0 failed");
    expect(input?.redactions).toEqual([{ value: "owner-sub", replacement: "<account-subdomain>" }]);
    expect(io.out).toContain("probe: evidence: /repo/validation/cloudflare/abcdefghijklmno.json");
    expect(io.out).toContain("probe: log for today: R2 bucket");
  });

  it("a failing test fails the probe (exit 1), and the record says which", async () => {
    const run: SmokeTestRun = {
      tests: [
        { file: "tests/probe/probe.test.ts", name: "the app is healthy", state: "passed", errors: [] },
        { file: "tests/probe/probe.test.ts", name: "notes are private", state: "failed", errors: ["probe: POST /api/notes refused: the probe client sends only GET and HEAD requests"] },
      ],
      fileErrors: [],
    };
    const h = harness({ run });
    const io = captureIo();
    expect(await h.probe(["--target", "cloudflare", "--stage", "prod"], io)).toBe(1);
    expect(io.err).toContain("FAILED notes are private: probe: POST /api/notes refused");
    expect(h.written[0]?.record.exitStatus).toBe(1);
    expect(h.written[0]?.record.results[1]).toMatchObject({ id: "probe: tests/probe/probe.test.ts > notes are private", status: "failed" });
  });

  it("no probe test ran: exit 1, saying so", async () => {
    const h = harness({ run: { tests: [], fileErrors: [] } });
    const io = captureIo();
    expect(await h.probe(["--target", "local"], io)).toBe(1);
    expect(io.err).toContain("probe: no probe test ran (tests/probe/**/*.test.ts)");
  });

  it("a file-level failure and a runner crash each fail it", async () => {
    const files = harness({ run: { tests: PASSING.tests, fileErrors: [{ file: "tests/probe/x.test.ts", message: "SyntaxError" }] } });
    expect(await files.probe(["--target", "local"], captureIo())).toBe(1);
    expect(files.written[0]?.record.results.at(-1)).toMatchObject({ id: "probe: tests/probe/x.test.ts", status: "failed" });
    const crash = harness({ runTests: () => Promise.reject(new Error("vitest exploded")) });
    const io = captureIo();
    expect(await crash.probe(["--target", "local"], io)).toBe(1);
    expect(io.err).toContain("probe: the test runner failed: vitest exploded");
  });
});

// Evaluator's cases (WP-12 test-case author, from cli.md `probe` "exit 0 only when at least one test
// ran and every test passed" and DEC-0910 "evidence like smoke"): a skipped probe test fails the run
// and is recorded not-run; the local run's record names `probe --target local --stage local` and
// nothing in it or the output is named `smoke`; the connection passed on is the stage's.
describe("evaluator: probe evidence edge cases", () => {
  it("a skipped probe test fails the run (exit 1) and is recorded not-run", async () => {
    const run: SmokeTestRun = {
      tests: [...PASSING.tests, { file: "tests/probe/probe.test.ts", name: "later", state: "skipped", errors: [] }],
      fileErrors: [],
    };
    const h = harness({ run });
    const io = captureIo();
    expect(await h.probe(["--target", "cloudflare", "--stage", "prod"], io)).toBe(1);
    expect(h.written[0]?.record.exitStatus).toBe(1);
    expect(h.written[0]?.record.results.at(-1)).toMatchObject({ id: "probe: tests/probe/probe.test.ts > later", status: "not-run" });
  });

  it("locally, the record names the probe command with stage local, and nothing is named smoke", async () => {
    const h = harness();
    const io = captureIo("/repo/apps/template");
    expect(await h.probe(["--target", "local"], io)).toBe(0);
    expect(h.ran).toEqual([{ target: "local", stage: "local", baseUrl: "http://localhost:5179" }]);
    const input = h.written[0];
    expect(input?.record.command).toBe("probe --target local --stage local");
    expect(JSON.stringify(input?.record)).not.toMatch(/smoke/);
    expect(Object.keys(input?.raw ?? {})).not.toContain("smoke.log");
    expect(`${io.out}${io.err}`).not.toMatch(/smoke/);
  });

  it("on a production stage, the tests get the stage's recorded origin", async () => {
    const h = harness();
    expect(await h.probe(["--target", "cloudflare", "--stage", "production"], captureIo())).toBe(0);
    expect(h.asked).toEqual([{ target: "cloudflare", stage: "production" }]);
    expect(h.ran).toEqual([{ target: "cloudflare", stage: "production", baseUrl: "https://template-production.owner-sub.workers.dev" }]);
  });

  it("--json (CLI-REQ-009, DEC-0950): one probe outcome with the evidence's absolute path and the counts; a failed test is reason tests-failed", async () => {
    const io = captureIo("/repo/apps/template");
    const json = jsonMode(io);
    json.emit("probe", await harness().probe(["--target", "cloudflare", "--stage", "production"], json.io));
    expect(parseOutcome(io.out)).toMatchObject({
      command: "probe",
      status: "ok",
      stage: "production",
      evidence: "/repo/validation/cloudflare/abcdefghijklmno.json",
      tests: { passed: 2, failed: 0, skipped: 0 },
    });

    const failing = captureIo();
    const failingJson = jsonMode(failing);
    const run: SmokeTestRun = { tests: [{ file: "tests/probe/a.test.ts", name: "a", state: "failed", errors: ["boom"] }], fileErrors: [] };
    failingJson.emit("probe", await harness({ run }).probe(["--target", "local"], failingJson.io));
    expect(parseOutcome(failing.out)).toMatchObject({ command: "probe", status: "failed", reason: "tests-failed" });
  });
});
