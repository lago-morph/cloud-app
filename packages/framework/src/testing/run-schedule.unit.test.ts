/**
 * `TestApp.runSchedule` and the stage scheduler behind it (testing.d.ts; core.md §2 "Scheduled
 * jobs"; CORE-REQ-010, DEC-0886, DEC-0889): a job runs in this process over the test app's fresh
 * local storage with the services a request gets, no user, and its run ID on every log entry; a
 * failure is logged as an error naming the job. This process runs the SQLite dialect; the
 * integration suite (`test/integration/testing/`) runs both.
 *
 * Edge cases (edge-cases.md):
 * - boundaries: an app with no jobs (runSchedule rejects with "declared: none"); one job; a job turned
 *   off on the stage still runs when triggered;
 * - text: a name that is a prefix of a declared one ("refresh" vs "refreshAll") and a different case
 *   are unknown names; a job name with a dash is refused at createTestApp;
 * - order and time: `scheduledTime` defaults to the test clock (after `clock.advance`), or is the given one;
 * - access: the job has no user at all (no `user` member), whatever `as()` or the `user` option says;
 * - repetition: repeated and concurrent runs get distinct run IDs and both take effect;
 * - failures: a thrown Error (CORE.INTERNAL), a thrown FrameworkError (its own code and component),
 *   an unavailable capability (`setUnavailable(["sql"])` gives SQL.UNAVAILABLE), a rejected promise;
 *   after `dispose` it rejects. Local vs cloud: the Cloudflare `scheduled` export is covered in
 *   targets/cloudflare/scheduled.workerd.unit.test.ts.
 */
import { afterEach, describe, expect, it } from "vitest";
import { tag } from "../../../../tests/support/tags.js";
import { configString, defineApp, defineTable, FrameworkError, id, newId, text } from "../index.js";
import { mockUsers } from "../auth/testing.js";
import type { ScheduleContext } from "../index.js";
import { createTestApp, type TestApp } from "./test-app.js";

const notes = defineTable("notes", { id: id(), title: text() });

const seen: ScheduleContext[] = [];

const app = defineApp({
  name: "scheduleunit",
  config: { greeting: configString({ default: "hello" }) },
  secrets: ["apiKey"],
  tables: { notes },
  routes: (api) => {
    api.get("/notes", async (c) => c.json({ titles: (await c.var.sql.select().from(notes)).map((n) => n.title) }));
    api.get("/kv", async (c) => c.json({ value: await c.var.kv.get("refreshed") }));
  },
  schedules: {
    refreshAll: {
      cron: "0 6 * * *",
      run: async (job) => {
        seen.push(job);
        const secret = await job.secrets.get("apiKey");
        await job.sql.insert(notes).values({ id: newId(), title: `${job.config.get("greeting")} ${secret}` });
        await job.kv.put("refreshed", job.runId);
        job.log.write("APP", "info", "refreshed the notes");
      },
    },
    boom: {
      cron: "*/5 * * * *",
      run: () => {
        throw new Error("the upstream feed is down");
      },
    },
    conflict: {
      cron: "*/5 * * * *",
      run: async () => {
        await Promise.resolve();
        throw new FrameworkError("HTTP.CONFLICT", "already refreshed");
      },
    },
  },
});

const apps: TestApp[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.dispose();
  seen.length = 0;
});

async function make(options: Parameters<typeof createTestApp>[1] = {}): Promise<TestApp> {
  const t = await createTestApp(app, { secrets: { apiKey: "k1" }, ...options });
  apps.push(t);
  return t;
}

describe("TestApp.runSchedule (CORE-REQ-010)", () => {
  it(tag("CORE-AC-012", "a run gets the request services (SQL, KV, config, secrets, log) and its effect is visible to requests"), async () => {
    const t = await make();
    const run = await t.runSchedule("refreshAll");
    expect(run).toStrictEqual({ name: "refreshAll", runId: expect.any(String), outcome: "succeeded" });
    expect(await (await t.request("/api/notes")).json()).toStrictEqual({ titles: ["hello k1"] });
    expect(await (await t.request("/api/kv")).json()).toStrictEqual({ value: run.runId });
  });

  it(tag("CORE-AC-012", "the handler gets no user, the app and stage, its name, the run ID and the scheduled time"), async () => {
    const t = await make({ user: mockUsers.admin() });
    t.clock.advance(3_600_000);
    const before = t.clock.now();
    const run = await t.as(mockUsers.user()).runSchedule("refreshAll");
    const job = seen[0];
    expect(job).toBeDefined();
    expect(Object.keys(job ?? {}).sort()).toStrictEqual(["clock", "config", "deployment", "files", "kv", "log", "name", "runId", "scheduledTime", "secrets", "sql"]);
    // The job reads the test app's clock (WP-08's `TestApp.clock`), moved an hour ahead above.
    expect(Math.abs((job?.clock.now() ?? 0) - t.clock.now())).toBeLessThan(60_000);
    // WP-02/PL-17 (merged first): the deployment identity also carries the public origin.
    expect(job?.deployment).toStrictEqual({ app: "scheduleunit", stage: "local", publicOrigin: "http://localhost:8787" });
    expect(job?.name).toBe("refreshAll");
    expect(job?.runId).toBe(run.runId);
    expect(job?.scheduledTime.getTime()).toBeGreaterThanOrEqual(before);
    expect(job?.scheduledTime.getTime()).toBeLessThan(before + 60_000);
    const at = new Date("2026-12-01T06:00:00Z");
    await t.runSchedule("refreshAll", { scheduledTime: at });
    expect(seen[1]?.scheduledTime).toStrictEqual(at);
  });

  it(tag("CORE-AC-012", "every log entry of a run carries its run ID as requestId; a run that succeeds adds no framework entry"), async () => {
    const t = await make();
    const run = await t.runSchedule("refreshAll");
    expect(t.logs().map((e) => [e.component, e.severity, e.message, e.requestId])).toStrictEqual([["APP", "info", "refreshed the notes", run.runId]]);
  });

  it(tag("CORE-AC-012", "a job that throws resolves as failed and leaves one error entry naming the job, with the run ID"), async () => {
    const t = await make();
    const run = await t.runSchedule("boom");
    expect(run).toStrictEqual({ name: "boom", runId: expect.any(String), outcome: "failed", code: "CORE.INTERNAL" });
    const errors = t.logs().filter((e) => e.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]?.requestId).toBe(run.runId);
    expect(errors[0]?.component).toBe("CORE");
    expect(errors[0]?.message).toMatch(/^schedule boom failed with CORE\.INTERNAL\nError: the upstream feed is down\n/);
  });

  it("a job's FrameworkError keeps its code and owning component; a later run is unaffected", async () => {
    const t = await make();
    const failed = await t.runSchedule("conflict");
    expect(failed).toMatchObject({ outcome: "failed", code: "HTTP.CONFLICT" });
    const error = t.logs().find((e) => e.severity === "error");
    expect(error?.component).toBe("HTTP");
    expect(error?.message).toMatch(/^schedule conflict failed with HTTP\.CONFLICT\n/);
    expect((await t.runSchedule("refreshAll")).outcome).toBe("succeeded");
  });

  it("an unavailable capability fails the run with its *.UNAVAILABLE code (setUnavailable applies)", async () => {
    const t = await make();
    t.setUnavailable(["sql"]);
    expect(await t.runSchedule("refreshAll")).toMatchObject({ outcome: "failed", code: "SQL.UNAVAILABLE" });
    t.setUnavailable([]);
    expect((await t.runSchedule("refreshAll")).outcome).toBe("succeeded");
  });

  it("repeated and concurrent runs get distinct run IDs and each takes effect", async () => {
    const t = await make();
    const runs = await Promise.all([t.runSchedule("refreshAll"), t.runSchedule("refreshAll"), t.runSchedule("refreshAll")]);
    expect(new Set(runs.map((r) => r.runId)).size).toBe(3);
    expect(((await (await t.request("/api/notes")).json()) as { titles: string[] }).titles).toHaveLength(3);
  });

  it(tag("CORE-AC-013", "an undeclared name rejects, listing the declared jobs; a prefix or another case is not a match"), async () => {
    const t = await make();
    for (const name of ["refresh", "RefreshAll", "refreshall", ""]) {
      await expect(t.runSchedule(name), name).rejects.toThrow(`runSchedule: the app declares no scheduled job ${JSON.stringify(name)}; declared: refreshAll, boom, conflict`);
    }
    expect(seen).toHaveLength(0);
  });

  it("an app without jobs: runSchedule rejects with declared: none", async () => {
    const plain = defineApp({ name: "noschedules", config: {}, secrets: [], tables: {}, routes: () => {} });
    const t = await createTestApp(plain);
    apps.push(t);
    await expect(t.runSchedule("refresh")).rejects.toThrow("declared: none");
  });

  it("a job turned off on the stage still runs when triggered", async () => {
    const t = await make({ config: { framework: { schedules: { refreshAll: "off" } } } });
    expect((await t.runSchedule("refreshAll")).outcome).toBe("succeeded");
  });

  it(tag("CORE-AC-011", "createTestApp refuses an invalid declaration and an override for an undeclared job"), async () => {
    const bad = defineApp({ name: "badschedule", config: {}, secrets: [], tables: {}, routes: () => {}, schedules: { "daily-digest": { cron: "0 6 * * 0", run: () => {} } } });
    await expect(createTestApp(bad)).rejects.toThrow(/job "daily-digest": job names are lowerCamelCase[\s\S]*1 = Sunday/);
    await expect(make({ config: { framework: { schedules: { refresh: "off" } } } })).rejects.toThrow('framework.schedules: job "refresh" is not declared by the app');
  });

  it("rejects after dispose", async () => {
    const t = await createTestApp(app, { secrets: { apiKey: "k" } });
    await t.dispose();
    await expect(t.runSchedule("refreshAll")).rejects.toThrow("disposed");
  });
});

/*
 * Evaluator's test (WP-09, testing-standards rule 1, test-case author), from CORE-REQ-010 ("A job MUST
 * get the same services as a request handler ... and no current user") and PL-14 ("the same services as
 * a request"). The check is relative to what a request handler actually gets (`c.var`), not to a fixed
 * list, so a service added to requests but not to jobs fails it. Edge cases: a signed-in user on the
 * test app (the job still has none); the request-only members are exactly `user` and `requestId`.
 */
describe("TestApp.runSchedule: a job's services are a request's (CORE-REQ-010)", () => {
  it(tag("CORE-AC-012", "the job context has every member of a request's c.var except user and requestId, plus name, runId and scheduledTime"), async () => {
    let jobKeys: string[] = [];
    const parity = defineApp({
      name: "scheduleparity",
      config: {},
      secrets: [],
      tables: {},
      routes: (api) => {
        api.get("/vars", (c) => c.json({ keys: Object.keys(c.var).sort() }));
      },
      schedules: { inspect: { cron: "0 6 * * *", run: (job) => void (jobKeys = Object.keys(job).sort()) } },
    });
    const t = await createTestApp(parity, { user: mockUsers.admin() });
    apps.push(t);
    const { keys: requestKeys } = (await (await t.request("/api/vars")).json()) as { keys: string[] };
    expect(requestKeys, "the request context this test compares with").toEqual(expect.arrayContaining(["user", "requestId", "sql", "kv", "files", "config", "secrets", "log", "deployment"]));
    expect((await t.runSchedule("inspect")).outcome).toBe("succeeded");
    // `session` (WP-15, DEC-0934) is per-request browser state like `user`, so a job has none.
    const expected = [...requestKeys.filter((k) => k !== "user" && k !== "requestId" && k !== "session"), "name", "runId", "scheduledTime"].sort();
    expect(jobKeys).toStrictEqual(expected);
    expect(jobKeys, "a job has no browser session (DEC-0934)").not.toContain("session");
  });
});
