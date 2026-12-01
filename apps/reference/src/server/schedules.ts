import type { AppDefinition } from "@lago-morph/prototype-framework";
import type { config, Secret } from "./env";

type Schedules = NonNullable<AppDefinition<typeof config, Secret>["schedules"]>;

/** The KV key where `heartbeat` records its last run (read by `GET /ref/schedule`). */
export const HEARTBEAT_KEY = "ref:schedule:heartbeat";

/**
 * The reference app's scheduled jobs (ROUTES.md "Scheduled jobs", CORE-AC-010…012, E2E-053):
 * `heartbeat` records its last run in KV; `refFail` always throws (its cron is off on every
 * deployed stage, so it runs only when triggered).
 */
export const schedules: Schedules = {
  heartbeat: {
    cron: "*/30 * * * *",
    run: async (job) => {
      await job.kv.put(HEARTBEAT_KEY, JSON.stringify({ runId: job.runId, scheduledTime: job.scheduledTime.toISOString(), stage: job.deployment.stage }));
      job.log.write("reference", "info", "heartbeat recorded");
    },
  },
  refFail: {
    cron: "0 0 1 1 *",
    run: () => {
      throw new Error("reference schedule failure");
    },
  },
};
