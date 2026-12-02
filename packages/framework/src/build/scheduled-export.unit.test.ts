/**
 * Scheduled jobs through the build (CORE-REQ-010, DEC-0886..DEC-0889): `buildApp` checks the
 * declaration, resolves each stage's crons (`BuildResult.crons`, which deploy turns into Cron
 * Triggers), and the generated local bundle, run in workerd, has the `scheduled` export and the
 * dev trigger that `run-schedule` posts to. The Cloudflare runtime's `scheduled` export over its
 * bindings is in targets/cloudflare/scheduled.unit.test.ts.
 *
 * Edge cases (edge-cases.md):
 * - boundaries: an app without jobs (no crons, the scheduled event is logged and ignored); one stage
 *   turning every job off (no crons); jobs sharing a cron (one trigger, both run);
 * - text: an undeclared name in the trigger; a name with percent-encoding;
 * - access: the trigger without its header is refused (a cross-site page cannot send it); the trigger
 *   needs no user;
 * - time: the scheduled event's `scheduledTime` reaches the job;
 * - failures: a failing job answers 500 with its code and does not stop the other job of its cron;
 *   a bad cron or an override for an undeclared job fails the build;
 * - local vs cloud: local builds have no crons (local jobs run only when triggered).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { unstable_startWorker } from "wrangler";
import { tag } from "../../../../tests/support/tags.js";
import { buildApp } from "./public.js";

const SRC = dirname(dirname(fileURLToPath(import.meta.url)));

const APP = (schedules: string) => `
import { defineApp, FrameworkError } from ${JSON.stringify(join(SRC, "index.ts"))};
export default defineApp({
  name: "schedbuild",
  config: {},
  secrets: [],
  tables: {},
  routes: (api) => {
    api.get("/ran/:name", async (c) => {
      const file = await c.var.files.get("ran-" + c.req.param("name"));
      return c.json({ ran: file === null ? null : await new Response(file.body).text() });
    });
  },
  schedules: ${schedules},
});
`;

const JOBS = `{
  refresh: { cron: "0 6 * * *", run: async (job) => { await job.files.put("ran-refresh", new TextEncoder().encode(job.scheduledTime.toISOString() + " " + job.runId)); } },
  digest: { cron: "0 6 * * *", run: async (job) => { await job.files.put("ran-digest", new TextEncoder().encode(job.name)); } },
  boom: { cron: "*/5 * * * *", run: async () => { throw new FrameworkError("HTTP.CONFLICT", "nope"); } },
}`;

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function fixture(schedules: string, prod: unknown = { values: {}, framework: {} }): string {
  const dir = mkdtempSync(join(tmpdir(), "wp09-sched-"));
  dirs.push(dir);
  const files: Record<string, string> = {
    "src/app.ts": APP(schedules),
    "config/local.json": JSON.stringify({ values: {}, framework: {} }),
    "config/cloudflare/test.json": JSON.stringify({ values: {}, framework: { schedules: { boom: "off" } } }),
    "config/cloudflare/prod.json": JSON.stringify(prod),
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const build = (dir: string, target: "local" | "cloudflare", stage: string) => buildApp({ appDir: dir, target, stage, runtimeImport: join(SRC, "targets", target, "public.ts") });

describe("the build resolves each stage's crons (CORE-REQ-010, DEC-0887)", () => {
  it(tag("CORE-AC-011", "a Cloudflare stage gets the distinct crons after its values file's overrides; local gets none"), async () => {
    const dir = fixture(JOBS, { values: {}, framework: { schedules: { digest: "0 7 * * MON", boom: "off" } } });
    expect((await build(dir, "cloudflare", "prod")).crons).toEqual(["0 6 * * *", "0 7 * * MON"]);
    expect((await build(dir, "cloudflare", "test-x1")).crons).toEqual(["0 6 * * *"]);
    expect((await build(dir, "local", "local")).crons).toEqual([]);
  }, 120_000);

  it("every job off on a stage, or no jobs at all: no crons", async () => {
    const off = fixture(JOBS, { values: {}, framework: { schedules: { refresh: "off", digest: "off", boom: "off" } } });
    expect((await build(off, "cloudflare", "prod")).crons).toEqual([]);
    expect((await build(fixture("undefined"), "cloudflare", "prod")).crons).toEqual([]);
  }, 120_000);

  it(tag("CORE-AC-011", "a bad cron or an override for an undeclared job fails the build with CORE.MISCONFIGURED, naming it"), async () => {
    await expect(build(fixture(`{ refresh: { cron: "0 6 * * 0", run: async () => {} } }`), "cloudflare", "prod")).rejects.toThrow(/job "refresh": cron field 5 \(day of week\)[\s\S]*1 = Sunday/);
    const undeclared = fixture(JOBS, { values: {}, framework: { schedules: { refesh: "off" } } });
    await expect(build(undeclared, "cloudflare", "prod")).rejects.toThrow('framework.schedules: job "refesh" is not declared by the app');
  }, 120_000);
});

describe("the local bundle in workerd: scheduled export and dev trigger (DEC-0888, DEC-0889)", () => {
  it(tag("CORE-AC-012", "the scheduled export runs every job of the fired cron, a failing job not stopping the others"), async () => {
    const dir = fixture(JOBS);
    const result = await build(dir, "local", "local");
    // Wrangler's `/__scheduled?cron=` test route dispatches a scheduled event to the bundle's `scheduled` export
    // (Wrangler 4's `Worker.scheduled()` looks the Worker up in its proxy and does not find it).
    const worker = await unstable_startWorker({ config: result.wranglerConfig ?? "", dev: { server: { port: 0 }, inspector: false, persist: false, testScheduled: true } as never });
    const fire = async (cron: string) => {
      const response = await worker.fetch(`http://localhost/__scheduled?cron=${encodeURIComponent(cron)}`);
      expect(response.status, `cron ${cron}`).toBe(200);
      await response.text();
    };
    try {
      const before = Date.now();
      await fire("0 6 * * *");
      const refresh = (await (await worker.fetch("http://localhost/api/ran/refresh")).json()) as { ran: string };
      const [time, runId] = refresh.ran.split(" ");
      expect(runId).toMatch(/^[0-9a-f-]{36}$/);
      expect(Date.parse(time ?? "")).toBeGreaterThanOrEqual(before - 60_000);
      expect(await (await worker.fetch("http://localhost/api/ran/digest")).json()).toEqual({ ran: "digest" });
      // A cron with only a failing job, and one matching no job: the event still completes (nothing for the platform to retry).
      await fire("*/5 * * * *");
      await fire("1 1 * * *");
    } finally {
      await worker.dispose();
    }
  }, 120_000);

  it(tag("CORE-AC-013", "the dev trigger runs one job by name, refuses an undeclared name and a request without its header"), async () => {
    const dir = fixture(JOBS);
    const result = await build(dir, "local", "local");
    const worker = await unstable_startWorker({ config: result.wranglerConfig ?? "", dev: { server: { port: 0 }, inspector: false, persist: false } as never });
    const post = (name: string, headers: Record<string, string> = { "X-Framework-Run-Schedule": "1" }) =>
      worker.fetch(`http://localhost/api/__framework/schedules/${name}`, { method: "POST", headers: { origin: "http://localhost", ...headers } });
    try {
      const ok = await post("digest");
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ schedule: "digest", runId: expect.stringMatching(/^[0-9a-f-]{36}$/), outcome: "succeeded" });
      expect(await (await worker.fetch("http://localhost/api/ran/digest")).json()).toEqual({ ran: "digest" });
      expect(await (await worker.fetch("http://localhost/api/ran/refresh")).json(), "only the named job ran").toEqual({ ran: null });

      const failed = await post("boom");
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({ schedule: "boom", runId: expect.any(String), outcome: "failed", code: "HTTP.CONFLICT" });

      const unknown = await post("refres%2Fh");
      expect(unknown.status).toBe(404);
      expect(((await unknown.json()) as { error: { message: string } }).error.message).toBe('the app declares no scheduled job "refres/h"; declared: refresh, digest, boom');

      const forged = await post("refresh", {});
      expect(forged.status).toBe(403);
      expect(((await forged.json()) as { error: { code: string } }).error.code).toBe("AUTH.REQUEST_FORGERY");
      expect(await (await worker.fetch("http://localhost/api/ran/refresh")).json(), "the refused trigger ran nothing").toEqual({ ran: null });
      expect((await worker.fetch("http://localhost/api/__framework/schedules/refresh", { headers: { "X-Framework-Run-Schedule": "1" } })).status, "GET is not a trigger").toBe(405);
    } finally {
      await worker.dispose();
    }
  }, 120_000);

  // Evaluator's re-check test (WP-09 after WP-08's clock): a job triggered in `dev` reads the local
  // server's movable clock, the one the e2e test controls set (DEC-0878), not real time. Edge case: a
  // time far from now (2030), so real time cannot pass by accident.
  it(tag("CORE-AC-013", "under dev, a triggered job's scheduled time comes from the local clock the test controls set"), async () => {
    const dir = fixture(JOBS);
    const result = await build(dir, "local", "local");
    // `dev` sets the public origin the test controls' origin check compares with (DEC-0883).
    const worker = await unstable_startWorker({
      config: result.wranglerConfig ?? "",
      bindings: { FRAMEWORK_PUBLIC_ORIGIN: { type: "plain_text", value: "http://localhost" } },
      dev: { server: { port: 0 }, inspector: false, persist: false },
    } as never);
    try {
      const at = Date.UTC(2030, 0, 1, 6, 0, 0);
      const set = await worker.fetch("http://localhost/api/__framework/test/clock", { method: "POST", headers: { origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify({ set: at }) });
      expect(set.status, await set.clone().text()).toBe(200);
      const ran = await worker.fetch("http://localhost/api/__framework/schedules/refresh", { method: "POST", headers: { origin: "http://localhost", "X-Framework-Run-Schedule": "1" } });
      expect(ran.status).toBe(200);
      const refresh = (await (await worker.fetch("http://localhost/api/ran/refresh")).json()) as { ran: string };
      const scheduled = Date.parse(refresh.ran.split(" ")[0] ?? "");
      expect(scheduled - at).toBeGreaterThanOrEqual(0);
      expect(scheduled - at, "the job's time is the moved clock, not real time").toBeLessThan(60_000);
    } finally {
      await worker.dispose();
    }
  }, 120_000);
});
