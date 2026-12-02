# Example: scheduled jobs

Every file below is copied unchanged from the framework's compliance reference app (`apps/reference`). The framework's CI type-checks and tests that app (`npm run verify` runs its `verify`), so this code compiles and passes as shown. Do not copy code from any other app.

What it shows ([schedules.md](../reference/schedules.md)):

- Two jobs passed to `defineApp({ schedules })` (the app's `src/app.ts` adds `schedules` next to `routes`): `heartbeat` writes to KV and the log; `refFail` always throws.
- Per-stage crons: test stages run `heartbeat` every minute and never `refFail`; the production-check stage runs neither.
- Tests that run each job with `runSchedule`, check its effect through the API and its run ID in the log, and check the failure's error entry.

## `apps/reference/src/server/schedules.ts`

<!-- example-source: apps/reference/src/server/schedules.ts -->
```ts
import type { AppDefinition } from "@lago-morph/prototype-framework";
import type { config, Secret } from "./env";

type Schedules = NonNullable<AppDefinition<typeof config, Secret>["schedules"]>;

/** The KV key where `heartbeat` records its last run (read by `GET /ref/schedule`). */
export const HEARTBEAT_KEY = "ref:schedule:heartbeat";

/**
 * The reference app's scheduled jobs (ROUTES.md "Scheduled jobs", CORE-AC-012…014, E2E-053):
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
```

## `apps/reference/config/cloudflare/test.json`

<!-- example-source: apps/reference/config/cloudflare/test.json -->
```json
{
  "values": { "greeting": "Hello from a test stage" },
  "framework": { "schedules": { "heartbeat": "* * * * *", "refFail": "off" } }
}
```

## `apps/reference/config/cloudflare/prodcheck.json`

<!-- example-source: apps/reference/config/cloudflare/prodcheck.json -->
```json
{
  "values": { "greeting": "Hello from prodcheck" },
  "framework": { "schedules": { "heartbeat": "off", "refFail": "off" } }
}
```

## `apps/reference/tests/schedules.test.ts`

<!-- example-source: apps/reference/tests/schedules.test.ts -->
```ts
import { describe, expect, it } from "vitest";
import { open } from "./support";

describe("scheduled jobs", () => {
  it("heartbeat records its run, which GET /ref/schedule returns", async () => {
    const t = await open();
    expect(await (await t.request("/api/ref/schedule")).json()).toEqual({ heartbeat: null });
    const at = new Date("2026-12-01T06:30:00.000Z");
    const run = await t.runSchedule("heartbeat", { scheduledTime: at });
    expect(run.outcome).toBe("succeeded");
    expect(await (await t.request("/api/ref/schedule")).json()).toEqual({ heartbeat: { runId: run.runId, scheduledTime: at.toISOString(), stage: "local" } });
    expect(t.logs().filter((e) => e.requestId === run.runId).map((e) => e.message)).toEqual(["heartbeat recorded"]);
  });

  it("refFail fails, and its error entry names the job", async () => {
    const t = await open();
    const run = await t.runSchedule("refFail");
    expect(run).toMatchObject({ outcome: "failed", code: "CORE.INTERNAL" });
    const error = t.logs().find((e) => e.severity === "error");
    expect(error?.requestId).toBe(run.runId);
    expect(error?.message).toMatch(/^schedule refFail failed with CORE\.INTERNAL\nError: reference schedule failure/);
  });
});
```
