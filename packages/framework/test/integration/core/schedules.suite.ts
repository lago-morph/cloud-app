/**
 * Scheduled jobs on real local storage, one SQL dialect per process (CORE-REQ-008; core.md §2
 * "Scheduled jobs"; testing.d.ts `TestApp.runSchedule`; DEC-0886..DEC-0889). Written from the
 * contracts and the criteria, not from the code: a job's SQL and KV writes land in the dialect's
 * database and are visible to requests, a job reads config and secrets, its log entries carry the
 * run ID, a failure (a thrown error, a SQL constraint, an unavailable capability) is one `error`
 * entry naming the job, and other runs are unaffected.
 *
 * Edge cases: one run; repeated runs (each one row more, distinct run IDs); a run that violates a
 * unique constraint (SQL.CONFLICT, the row count unchanged); `unavailable: ["kv"]` (KV.UNAVAILABLE);
 * an undeclared name. Imports the framework: load only after the dialect is selected.
 */
import { afterEach, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import { configString, defineApp, defineTable, id, text } from "../../../src/index.js";
import { createTestApp, type TestApp } from "../../../src/testing/index.js";
import { DIALECT_LABEL, type Dialect } from "../sql/support/dialect.js";

const runs = defineTable("runs", { id: id(), label: text() });

const app = defineApp({
  name: "schedsuite",
  config: { label: configString({ default: "nightly" }) },
  secrets: ["feedKey"],
  tables: { runs },
  routes: (api) => {
    api.get("/runs", async (c) => c.json({ labels: (await c.var.sql.select().from(runs)).map((r) => r.label).sort() }));
    api.get("/last", async (c) => c.json({ last: await c.var.kv.get("last") }));
  },
  schedules: {
    record: {
      cron: "0 3 * * *",
      run: async (job) => {
        await job.sql.insert(runs).values({ id: job.runId, label: `${job.config.get("label")}:${await job.secrets.get("feedKey")}` });
        await job.kv.put("last", job.runId);
        job.log.write("APP", "info", `recorded ${job.runId}`);
      },
    },
    duplicate: {
      cron: "0 4 * * *",
      run: async (job) => {
        const fixed = "00000000-0000-4000-8000-000000000001";
        await job.sql.insert(runs).values({ id: fixed, label: "first" });
        await job.sql.insert(runs).values({ id: fixed, label: "second" });
      },
    },
  },
});

export function defineSchedulesSuite(dialect: Dialect): void {
  const on = `(${DIALECT_LABEL[dialect]})`;
  const apps: TestApp[] = [];
  afterEach(async () => {
    for (const a of apps.splice(0)) await a.dispose();
  });
  const make = async (options: Parameters<typeof createTestApp>[1] = {}) => {
    const t = await createTestApp(app, { secrets: { feedKey: "fk" }, ...options });
    apps.push(t);
    return t;
  };

  describe(`scheduled jobs ${on}`, { timeout: 120_000 }, () => {
    it(tag("CORE-AC-010", `a run writes SQL and KV that requests then read, with config and secrets, and logs under its run ID ${on}`), async () => {
      const t = await make();
      const first = await t.runSchedule("record");
      const second = await t.runSchedule("record");
      expect([first.outcome, second.outcome]).toEqual(["succeeded", "succeeded"]);
      expect(first.runId).not.toBe(second.runId);
      expect(await (await t.request("/api/runs")).json()).toEqual({ labels: ["nightly:fk", "nightly:fk"] });
      expect(await (await t.request("/api/last")).json()).toEqual({ last: second.runId });
      const own = t.logs().filter((e) => e.component === "APP");
      expect(own.map((e) => [e.message, e.requestId])).toEqual([
        [`recorded ${first.runId}`, first.runId],
        [`recorded ${second.runId}`, second.runId],
      ]);
    });

    it(tag("CORE-AC-010", `a SQL constraint failure in a job is one error entry naming the job with SQL.CONFLICT; nothing partial is kept beyond what the job committed ${on}`), async () => {
      const t = await make();
      const run = await t.runSchedule("duplicate");
      expect(run).toMatchObject({ outcome: "failed", code: "SQL.CONFLICT" });
      const errors = t.logs().filter((e) => e.severity === "error");
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ component: "SQL", requestId: run.runId });
      expect(errors[0]?.message).toMatch(/^schedule duplicate failed with SQL\.CONFLICT\n/);
      expect(await (await t.request("/api/runs")).json()).toEqual({ labels: ["first"] });
      expect((await t.runSchedule("record")).outcome).toBe("succeeded");
    });

    it(`an unavailable capability fails the run with its code ${on}`, async () => {
      const t = await make({ unavailable: ["kv"] });
      expect(await t.runSchedule("record")).toMatchObject({ outcome: "failed", code: "KV.UNAVAILABLE" });
      expect(t.logs().filter((e) => e.severity === "error").map((e) => e.message.split("\n")[0])).toContain("schedule record failed with KV.UNAVAILABLE");
    });

    it(tag("CORE-AC-009", `createTestApp refuses a bad job name, a day of week 0, a missing handler and an override for an undeclared job, naming each ${on}`), async () => {
      const bad = defineApp({
        name: "schedbad",
        config: {},
        secrets: [],
        tables: {},
        routes: () => {},
        schedules: { "nightly-sync": { cron: "0 3 * * *", run: async () => {} }, weekly: { cron: "0 3 * * 0", run: async () => {} }, noHandler: { cron: "0 3 * * *" } as never },
      });
      const refused = createTestApp(bad);
      await expect(refused).rejects.toThrow(/job "nightly-sync": job names are lowerCamelCase/);
      await expect(refused).rejects.toThrow(/job "weekly": cron field 5 \(day of week\)/);
      await expect(refused).rejects.toThrow(/job "noHandler": run must be a function/);
      await expect(make({ config: { framework: { schedules: { recrd: "off" } } } })).rejects.toThrow('framework.schedules: job "recrd" is not declared by the app');
    });

    it(tag("CORE-AC-011", `an undeclared name rejects and runs nothing ${on}`), async () => {
      const t = await make();
      await expect(t.runSchedule("recrd")).rejects.toThrow('no scheduled job "recrd"; declared: record, duplicate');
      expect(await (await t.request("/api/runs")).json()).toEqual({ labels: [] });
    });
  });
}
