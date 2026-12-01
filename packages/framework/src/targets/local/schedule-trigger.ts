/**
 * The local dev trigger of scheduled jobs (local.md §2, CORE-REQ-008, DEC-0889):
 * `POST /api/__framework/schedules/<name>` runs job `<name>` once in the running `dev` Worker,
 * with the same services a cron run gets on a deployed stage, and answers with the run's outcome.
 * `run-schedule <name>` is its client. The request must carry `X-Framework-Run-Schedule: 1`: a
 * browser page of another origin cannot send that header without a CORS preflight, which this
 * route never answers, so no web page can start a job. LOCAL ONLY (CORE-REQ-006): only the local
 * runtime registers it; no deployed stage has it.
 */
import type { Hono } from "hono";
import type { RuntimeEnv } from "../../core/assemble.js";
import { FrameworkError } from "../../core/errors.js";
import { UnknownScheduleError, type StageScheduler } from "../stage.js";

/** The trigger's path under `/api`; `<name>` follows. */
export const SCHEDULE_TRIGGER_PATH = "/api/__framework/schedules/";
/** The header (value `1`) every trigger request carries. */
export const SCHEDULE_TRIGGER_HEADER = "X-Framework-Run-Schedule";

/** The trigger's JSON answer: 200 for a succeeded run, 500 for a failed one (its entries are in the log). */
export interface ScheduleTriggerResult {
  readonly schedule: string;
  readonly runId: string;
  readonly outcome: "succeeded" | "failed";
  readonly code?: string;
}

/** Registers the trigger on the framework's `/api` router; `scheduler` is read when a request arrives. */
export function registerScheduleTrigger(api: Hono<RuntimeEnv>, scheduler: () => StageScheduler): void {
  api.post(`${SCHEDULE_TRIGGER_PATH.slice("/api".length)}:name`, async (c) => {
    if (c.req.header(SCHEDULE_TRIGGER_HEADER) !== "1") {
      throw new FrameworkError("AUTH.REQUEST_FORGERY", `the schedule trigger needs the header ${SCHEDULE_TRIGGER_HEADER}: 1 (use run-schedule <name>)`);
    }
    const name = c.req.param("name") ?? "";
    try {
      const run = await scheduler().run(name, c.env, { waitUntil: (pending) => c.executionCtx.waitUntil(pending) });
      const body: ScheduleTriggerResult = { schedule: run.name, runId: run.runId, outcome: run.outcome, ...(run.code === undefined ? {} : { code: run.code }) };
      return c.json(body, run.outcome === "succeeded" ? 200 : 500);
    } catch (error) {
      if (error instanceof UnknownScheduleError) throw new FrameworkError("HTTP.NOT_FOUND", error.message);
      throw error;
    }
  });
}
