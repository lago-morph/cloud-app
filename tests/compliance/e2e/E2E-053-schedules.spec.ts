/**
 * E2E-053 — Scheduled jobs run on their own (docs/acceptance/e2e-scenarios.md; Where: Local; cloud
 * (milestone)). CORE-REQ-010, DEC-0886..DEC-0889.
 *
 * Local part (operator flow, CLI and API): in a copy of the reference app (so the tree stays clean),
 * with `dev` running, `run-schedule heartbeat` runs the job once and the app's API then shows its
 * effect (`GET /api/ref/schedule`, the run ID the command printed); the run's log entry in `.logs/`
 * carries that run ID. Expected errors: `run-schedule refFail` (a job that throws) exits 1 naming the
 * code and the run ID, and its error entry names the job; an undeclared name exits 2 listing the
 * declared jobs; with `dev` stopped, `run-schedule` exits 1 and says to start `dev`. Edge cases
 * (edge-cases.md): two runs in a row get distinct run IDs and the second overwrites the first; a name
 * that is a prefix of a declared one (`heart`) is not a match; no argument is a usage error; the
 * trigger without its header is refused (a web page of another origin cannot start a job).
 *
 * Cloud part: on the run's reference test stage, whose values file runs `heartbeat` every minute,
 * the job fires on its own: `GET /api/ref/schedule` shows a run for this stage scheduled after the
 * deploy. A new Cron Trigger can take up to 15 minutes to reach Cloudflare's network, so the wait
 * is long. That `remove` deletes the trigger is CORE-AC-014's live check (docs/RELEASING.md live pass).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { client, tag, target, waitFor } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { copyApp, removeDir } from "./support/apps.js";
import { frameworkCli, REFERENCE_DIR, startDev, tail, type DevServer } from "./support/process.js";

const CLI_MS = 120_000;

interface Heartbeat {
  readonly runId: string;
  readonly scheduledTime: string;
  readonly stage: string;
}

/** Every log entry `dev` captured into `.logs/` (one JSON object per line). */
function localEntries(appDir: string): Record<string, unknown>[] {
  const dir = join(appDir, ".logs");
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return [];
  }
  return files.flatMap((f) =>
    readFileSync(join(dir, f), "utf8")
      .split("\n")
      .filter((l) => l.trim().startsWith("{"))
      .map((l) => JSON.parse(l) as Record<string, unknown>),
  );
}

if (target().target === "local") {
  test(tag(["E2E-053", "CORE-AC-013"], "local part: run-schedule runs a job in dev and the API shows its effect; a failing job, an undeclared name and a stopped dev are reported"), async () => {
    test.setTimeout(15 * 60_000);
    const copy = copyApp(REFERENCE_DIR, "e2e053");
    let dev: DevServer | undefined;
    try {
      dev = await startDev(copy);
      const read = async (): Promise<Heartbeat | null> => {
        const r = await fetch(`${dev?.origin ?? ""}/api/ref/schedule`);
        expect(r.status).toBe(200);
        return ((await r.json()) as { heartbeat: Heartbeat | null }).heartbeat;
      };
      expect(await read(), "nothing ran before the trigger: locally no job runs on its cron").toBeNull();

      // Happy path, twice: each run has its own ID and the API shows the latest.
      const ids: string[] = [];
      for (let i = 0; i < 2; i++) {
        const ran = await frameworkCli(copy, ["run-schedule", "heartbeat"], { timeoutMs: CLI_MS });
        expect(ran.status, `run-schedule heartbeat:\n${tail(ran.output)}`).toBe(0);
        const runId = /job heartbeat succeeded \(run ([0-9a-f-]{36})\)/.exec(ran.output)?.[1];
        expect(runId, ran.output).toBeDefined();
        ids.push(runId ?? "");
        expect(await read()).toEqual({ runId, scheduledTime: expect.any(String), stage: "local" });
      }
      expect(new Set(ids).size).toBe(2);
      const recorded = await waitFor(async () => {
        const entries = localEntries(copy).filter((e) => e.requestId === ids[1]);
        return entries.length > 0 ? entries : undefined;
      }, { what: "the run's log entry in .logs/", timeoutMs: 30_000, intervalMs: 500 });
      expect(recorded.map((e) => e.message)).toEqual(["heartbeat recorded"]);

      // A job that throws: exit 1 with its code and run ID; its error entry names the job.
      const failed = await frameworkCli(copy, ["run-schedule", "refFail"], { timeoutMs: CLI_MS });
      expect(failed.status, tail(failed.output)).toBe(1);
      const failedId = /job refFail failed with CORE\.INTERNAL \(run ([0-9a-f-]{36})\)/.exec(failed.output)?.[1];
      expect(failedId, failed.output).toBeDefined();
      const error = await waitFor(async () => localEntries(copy).find((e) => e.requestId === failedId && e.severity === "error"), {
        what: "refFail's error entry in .logs/",
        timeoutMs: 30_000,
        intervalMs: 500,
      });
      expect(String(error.message)).toMatch(/^schedule refFail failed with CORE\.INTERNAL\n/);

      // An undeclared name (a prefix of a declared one) and no name: usage errors, nothing runs.
      const unknown = await frameworkCli(copy, ["run-schedule", "heart"], { timeoutMs: CLI_MS });
      expect(unknown.status, tail(unknown.output)).toBe(2);
      expect(unknown.output).toContain('the app declares no scheduled job "heart"; declared: heartbeat, refFail');
      const none = await frameworkCli(copy, ["run-schedule"], { timeoutMs: CLI_MS });
      expect(none.status).toBe(2);
      expect((await read())?.runId, "the refused calls ran nothing").toBe(ids[1]);

      // The trigger without its header (what a cross-site page could send) is refused.
      const forged = await fetch(`${dev.origin}/api/__framework/schedules/heartbeat`, { method: "POST" });
      expect(forged.status).toBe(403);
      expect((await read())?.runId).toBe(ids[1]);

      await dev.stop();
      dev = undefined;
      const stopped = await frameworkCli(copy, ["run-schedule", "heartbeat"], { timeoutMs: CLI_MS });
      expect(stopped.status, tail(stopped.output)).toBe(1);
      expect(stopped.output).toContain("no dev server is running for this app; start `dev`");
    } finally {
      if (dev !== undefined) await dev.stop();
      removeDir(copy);
    }
  });
} else {
  test(tag(["E2E-053", "CORE-AC-014"], "cloud part: the reference test stage's heartbeat job fires on its cron with no request"), async () => {
    test.setTimeout(25 * 60_000);
    const t = target();
    const deployedBefore = Date.now();
    const api = client();
    const beat = await waitFor(
      async () => {
        const r = await api.get("/api/ref/schedule");
        const heartbeat = r.status === 200 ? r.json<{ heartbeat: Heartbeat | null }>().heartbeat : null;
        return heartbeat !== null && heartbeat.stage === t.stage && Date.parse(heartbeat.scheduledTime) >= deployedBefore - 120_000 ? heartbeat : undefined;
      },
      { what: "the heartbeat job to fire on the test stage (a new Cron Trigger takes up to 15 minutes to propagate)", timeoutMs: 20 * 60_000, intervalMs: 30_000 },
    );
    expect(beat.runId).toMatch(/^[0-9a-f-]{36}$/);
  });
}
