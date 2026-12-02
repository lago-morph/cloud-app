/**
 * CLI-AC-010: `probe` runs the template's `tests/probe/**` against the running `dev` server and
 * against a deployed stage (a `test-` stage standing in for production; never an app's real
 * production stage), writes an evidence record whose command and results are named `probe`, and
 * prints the stage's log location for the day (docs/components/cli.md §4; PL-30, DEC-0910, DEC-0914).
 *
 * As CLI-AC-005 (smoke.test.ts): the template runs from a scratch copy that is a git repository of its
 * own; locally the copy runs `dev`; on a cloud it is deployed to a further `test-<random>` stage and
 * removed afterwards (core/support/stages.ts). The probe accepts any stage name, so a `test-` stage
 * exercises the same path a production stage takes; the production name itself is covered by the
 * unit tests (probe.unit.test.ts).
 */
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateEvidence } from "../../../../packages/framework/src/evidence/public.js";
import { tag } from "../../harness/index.js";
import { cli, scratchCopy, startDev, type CommandResult, type DevSession } from "../core/support/processes.js";
import { isLocal, runDeployment, TEMPLATE_APP_NAME, TEMPLATE_DIR, uniqueValue, utcDay } from "../core/support/repo.js";
import { withFurtherStage } from "../core/support/stages.js";

async function evidenceRecords(root: string, targetName: string): Promise<{ path: string; record: Record<string, unknown> }[]> {
  const dir = join(root, "validation", targetName);
  if (!existsSync(dir)) return [];
  const out: { path: string; record: Record<string, unknown> }[] = [];
  for (const name of (await readdir(dir)).filter((n) => n.endsWith(".json"))) {
    out.push({ path: join(dir, name), record: JSON.parse(await readFile(join(dir, name), "utf8")) as Record<string, unknown> });
  }
  return out;
}

function checkProbe(result: CommandResult, records: { path: string; record: Record<string, unknown> }[], targetName: string, stage: string, logLocation: string): void {
  expect(result.status, `probe --target ${targetName} --stage ${stage}:\n${result.output.slice(-3000)}`).toBe(0);
  expect(result.output, "probe says it only observes").toContain("observe only: GET and HEAD, signed out");
  expect(records.length, "probe wrote one evidence record").toBe(1);
  const { path, record } = records[0] ?? { path: "", record: {} };
  expect(validateEvidence(record), `${path} validates against evidence.schema.json`).toEqual([]);
  expect(record.target, path).toBe(targetName);
  expect(record.command, path).toBe(`probe --target ${targetName} --stage ${stage}`);
  expect(record.exitStatus, path).toBe(0);
  const results = Array.isArray(record.results) ? (record.results as { id?: string; status?: string }[]) : [];
  expect(results.length, `${path}: probe results`).toBeGreaterThan(0);
  expect(results.filter((r) => r.status !== "passed" || !(r.id ?? "").startsWith("probe: tests/probe/")), `${path}: results that are not passed probe results`).toEqual([]);
  expect(result.output, "probe prints the stage's log location for the day").toContain(logLocation);
}

describe("CLI: probe", () => {
  if (isLocal()) {
    it(
      tag("CLI-AC-010", "locally, probe runs the template's probe tests against the running dev server, writes an evidence record named probe and prints today's log file"),
      async () => {
        const copy = await scratchCopy(TEMPLATE_DIR, "cli-ac-010", { git: true });
        let dev: DevSession | undefined;
        try {
          const set = await cli(["secrets", "set", "apiKey", "--target", "local", "--stage", "local"], { cwd: copy.dir, stdin: `${uniqueValue("probeKey")}\n`, timeoutMs: 120_000 });
          expect(set.status, set.output).toBe(0);
          dev = await startDev(copy.dir);
          const result = await cli(["probe", "--target", "local", "--stage", "local"], { cwd: copy.dir, timeoutMs: 15 * 60_000 });
          checkProbe(result, await evidenceRecords(copy.dir, "local"), "local", "local", `.logs/${utcDay(new Date())}.log`);
        } finally {
          if (dev !== undefined) await dev.stop();
          await copy.remove();
        }
      },
      20 * 60_000,
    );
  } else {
    it(
      tag("CLI-AC-010", "on the cloud, probe runs the template's probe tests against a deployed stage (a test- stage standing in for production), writes an evidence record named probe and prints the stage's log location for the day"),
      async () => {
        const run = runDeployment();
        await withFurtherStage(
          TEMPLATE_DIR,
          TEMPLATE_APP_NAME,
          { apiKey: uniqueValue("probeKey") },
          async (stage) => {
            const result = await cli(["probe", "--target", run.target, "--stage", stage.stage], { cwd: stage.copy.dir, timeoutMs: 15 * 60_000, env: { NODE_USE_ENV_PROXY: "1" } });
            const [y, m, d] = utcDay(new Date()).split("-");
            checkProbe(result, await evidenceRecords(stage.copy.dir, run.target), run.target, stage.stage, `${TEMPLATE_APP_NAME}/${stage.stage}/${y ?? ""}/${m ?? ""}/${d ?? ""}/`);
          },
          { git: true },
        );
      },
      60 * 60_000,
    );
  }
});
