/**
 * The Cloudflare runtime's own parts (D-01), run in-process against local D1 and R2 bindings
 * from Wrangler's getPlatformProxy (DEC-0105), as workerd passes them in `env`: the R2 log
 * writer to the shared log bucket binding, Worker-secret reading per request, and the cloud
 * cookie attributes. No Cloudflare account is contacted.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { tag } from "../../../../../tests/support/tags.js";
import { defineApp } from "../../index.js";
import { createDeployment } from "../../core/identity.js";
import type { ResolvedConfig } from "../../config/resolve.js";
import { isLogEntry } from "../../log/entry.js";
import { d1MigrationDatabase, migrateLocal, type D1Like } from "../../mig/apply.js";
import { createAuthMock, createCloudflareWorker } from "./public.js";
import { BINDINGS } from "./bindings.js";

const app = defineApp({
  name: "cfunit",
  config: {},
  secrets: ["apiKey"],
  tables: {},
  routes: (api) => {
    api.post("/log", async (c) => {
      c.var.log.write("APP", "warn", "from the route");
      return c.json({ requestId: c.var.requestId });
    });
    api.get("/secret", async (c) => c.json({ value: await c.var.secrets.get("apiKey") }));
    api.get("/now", (c) => c.json({ now: c.var.clock.now() }));
  },
});

function resolved(stage: string): ResolvedConfig {
  return { deployment: createDeployment({ app: "cfunit", stage, target: "cloudflare" }), values: {}, secrets: [{ name: "apiKey", location: "SECRET_API_KEY" }] };
}

interface R2Like {
  list(options?: { prefix?: string }): Promise<{ objects: { key: string; httpMetadata?: { contentType?: string } }[] }>;
  get(key: string): Promise<{ text(): Promise<string>; httpMetadata?: { contentType?: string } } | null>;
}

type Proxy = Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Like; LOGS: R2Like }>>>;
let proxy: Proxy;
let bindings: Record<string, unknown>;
const ORIGIN = "https://cfunit-test-unit.example.workers.dev";

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "d01-cf-"));
  const configPath = join(dir, "wrangler.jsonc");
  writeFileSync(
    configPath,
    JSON.stringify({
      name: "cfunit",
      compatibility_date: "2026-10-01",
      d1_databases: [{ binding: "DB", database_name: "cf", database_id: "00000000-0000-0000-0000-000000000000" }],
      r2_buckets: [
        { binding: "FILES", bucket_name: "cfunit-files" },
        { binding: BINDINGS.logs, bucket_name: "prototype-logs" },
      ],
    }),
  );
  proxy = await getPlatformProxy<{ DB: D1Like; LOGS: R2Like }>({ configPath, persist: false });
  await migrateLocal(d1MigrationDatabase(proxy.env.DB), join(dir, "migrations"));
  bindings = {
    ...proxy.env,
    FRAMEWORK_PUBLIC_ORIGIN: ORIGIN,
    SECRET_API_KEY: "api-value",
    SECRET_FRAMEWORK_SESSION_KEY: "s".repeat(43),
  };
}, 60_000);
afterAll(async () => {
  await proxy.dispose();
});

function context(): { ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void; props: object }; pending: Promise<unknown>[] } {
  const pending: Promise<unknown>[] = [];
  return { pending, ctx: { waitUntil: (p) => void pending.push(p), passThroughOnException: () => undefined, props: {} } };
}

const worker = createCloudflareWorker(app, resolved("test-unit"), { mock: createAuthMock });

describe("Cloudflare runtime: R2 log writer", { timeout: 60_000 }, () => {
  it(tag(["LOG-AC-002", "LOG-AC-004"], "local R2: an entry written in a request is one schema-valid object under <app>/<stage>/<UTC date>/<time>-<severity>-<requestId>.json, written through waitUntil"), async () => {
    const { ctx, pending } = context();
    const res = await worker.fetch(new Request(`${ORIGIN}/api/log`, { method: "POST" }), bindings, ctx);
    expect(res.status).toBe(200);
    const { requestId } = (await res.json()) as { requestId: string };
    expect(pending.length).toBeGreaterThan(0);
    await Promise.all(pending);
    const listed = await proxy.env.LOGS.list({ prefix: "cfunit/test-unit/" });
    const keys = listed.objects.map((o) => o.key).filter((k) => k.endsWith(`-warn-${requestId}.json`));
    expect(keys).toHaveLength(1);
    const key = keys[0] ?? "";
    const object = await proxy.env.LOGS.get(key);
    const entry = JSON.parse((await object?.text()) ?? "null") as Record<string, unknown>;
    expect(isLogEntry(entry)).toBe(true);
    expect(entry).toMatchObject({ app: "cfunit", stage: "test-unit", target: "cloudflare", component: "APP", severity: "warn", message: "from the route", requestId });
    const iso = new Date(String(entry.time)).toISOString();
    expect(key).toBe(`cfunit/test-unit/${iso.slice(0, 4)}/${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}.${iso.slice(20, 23)}-warn-${requestId}.json`);
    expect(object?.httpMetadata?.contentType).toBe("application/json");
  });

  it(tag("LOG-AC-005", "local R2: an uncaught plain Error leaves a framework error entry in the log bucket"), async () => {
    const failing = defineApp({
      name: "cfunit",
      config: {},
      secrets: [],
      tables: {},
      routes: (api) => {
        api.get("/boom", () => {
          throw new Error("plain failure");
        });
      },
    });
    const { ctx, pending } = context();
    const res = await createCloudflareWorker(failing, resolved("test-boom")).fetch(new Request(`${ORIGIN}/api/boom`), bindings, ctx);
    expect(res.status).toBe(500);
    const { error } = (await res.json()) as { error: { requestId: string } };
    await Promise.all(pending);
    const keys = (await proxy.env.LOGS.list({ prefix: "cfunit/test-boom/" })).objects.map((o) => o.key);
    expect(keys.filter((k) => k.endsWith(`-error-${error.requestId}.json`))).toHaveLength(1);
  });

  it(tag("LOG-AC-001", "unit (Cloudflare runtime): a log bucket whose writes fail does not fail the request"), async () => {
    const failingBucket = { put: () => Promise.reject(new Error("r2 down")) };
    const { ctx, pending } = context();
    const res = await worker.fetch(new Request(`${ORIGIN}/api/log`, { method: "POST" }), { ...bindings, [BINDINGS.logs]: failingBucket }, ctx);
    expect(res.status).toBe(200);
    await expect(Promise.all(pending)).resolves.toBeDefined();
  });
});

describe("Cloudflare runtime: cloud cookie attributes", { timeout: 60_000 }, () => {
  const mockLogin = { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ level: "user", id: "m" }) };

  function attributes(cookie: string): string[] {
    return cookie.split(";").slice(1).map((part) => part.trim().split("=")[0]?.toLowerCase() ?? "");
  }

  it(tag("AUTH-AC-006", "unit (Cloudflare runtime): the session cookie is __Host-session, HttpOnly, SameSite=Lax, Secure, Path=/, host-only; logout clears it"), async () => {
    const res = await worker.fetch(new Request(`${ORIGIN}/api/auth/mock-login`, mockLogin), bindings, context().ctx);
    expect(res.status).toBe(204);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^__Host-session=[^;]+; /);
    expect(cookie).toMatch(/; Path=\/(;|$)/);
    expect(cookie).toMatch(/; SameSite=Lax(;|$)/);
    expect(attributes(cookie)).toEqual(expect.arrayContaining(["httponly", "secure", "max-age"]));
    expect(attributes(cookie)).not.toContain("domain");
    const session = cookie.split(";")[0] ?? "";

    const me = await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: session } }), bindings, context().ctx);
    expect(((await me.json()) as { level: string }).level).toBe("user");

    const out = await worker.fetch(new Request(`${ORIGIN}/api/auth/logout`, { method: "POST", headers: { cookie: session, origin: ORIGIN } }), bindings, context().ctx);
    const cleared = out.headers.get("set-cookie") ?? "";
    expect(cleared).toMatch(/^__Host-session=; /);
    expect(cleared).toMatch(/Max-Age=0/);
    expect(attributes(cleared)).toEqual(expect.arrayContaining(["httponly", "secure"]));
  });
});

describe("Cloudflare runtime: Worker secrets", { timeout: 60_000 }, () => {
  async function secret(env: Record<string, unknown>): Promise<{ status: number; body: { value?: string; error?: { code: string } } }> {
    const res = await worker.fetch(new Request(`${ORIGIN}/api/secret`), env, context().ctx);
    return { status: res.status, body: (await res.json()) as { value?: string; error?: { code: string } } };
  }

  it(tag("SEC-AC-001", "unit (Cloudflare runtime): a declared secret is read from the Worker secret SECRET_<NAME>"), async () => {
    expect(await secret(bindings)).toEqual({ status: 200, body: { value: "api-value" } });
  });

  it(tag("SEC-AC-005", "unit (Cloudflare runtime): values are not cached across requests; the next request sees a new value, and a deleted secret is SEC.MISSING"), async () => {
    expect((await secret({ ...bindings, SECRET_API_KEY: "first" })).body.value).toBe("first");
    expect((await secret({ ...bindings, SECRET_API_KEY: "second" })).body.value).toBe("second");
    const { SECRET_API_KEY: _deleted, ...withoutSecret } = bindings;
    const missing = await secret(withoutSecret);
    expect(missing.status).toBe(500);
    expect(missing.body.error?.code).toBe("SEC.MISSING");
  });

  it("an empty Worker secret counts as missing", async () => {
    expect((await secret({ ...bindings, SECRET_API_KEY: "" })).body.error?.code).toBe("SEC.MISSING");
  });

  it(tag("SEC-AC-002", "unit (Cloudflare runtime): a secret value in an error message reaches neither the response nor the stored log entry"), async () => {
    const leaky = defineApp({
      name: "cfunit",
      config: {},
      secrets: ["apiKey"],
      tables: {},
      routes: (api) => {
        api.get("/leak", async (c) => {
          throw new Error(`leaking ${await c.var.secrets.get("apiKey")}`);
        });
      },
    });
    const { ctx, pending } = context();
    const res = await createCloudflareWorker(leaky, resolved("test-leak")).fetch(new Request(`${ORIGIN}/api/leak`), bindings, ctx);
    expect(await res.text()).not.toContain("api-value");
    await Promise.all(pending);
    const keys = (await proxy.env.LOGS.list({ prefix: "cfunit/test-leak/" })).objects.map((o) => o.key);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(await (await proxy.env.LOGS.get(key))?.text()).not.toContain("api-value");
  });
});

describe("Cloudflare runtime: the scheduled export (CORE-REQ-010, DEC-0888)", { timeout: 60_000 }, () => {
  const ran: { name: string; secret: string; scheduledTime: string; deployment: unknown; hasUser: boolean }[] = [];
  const scheduledApp = defineApp({
    name: "cfunit",
    config: {},
    secrets: ["apiKey"],
    tables: {},
    routes: () => {},
    schedules: {
      refresh: {
        cron: "0 6 * * *",
        run: async (job) => {
          ran.push({ name: job.name, secret: await job.secrets.get("apiKey"), scheduledTime: job.scheduledTime.toISOString(), deployment: job.deployment, hasUser: "user" in job });
          job.log.write("APP", "info", "refreshed");
        },
      },
      digest: { cron: "0 6 * * *", run: () => Promise.reject(new Error("digest down")) },
      weekly: { cron: "0 7 * * MON", run: (job) => void ran.push({ name: job.name, secret: "", scheduledTime: "", deployment: null, hasUser: false }) },
    },
  });

  async function entries(stage: string, runId?: string): Promise<Record<string, unknown>[]> {
    const keys = (await proxy.env.LOGS.list({ prefix: `cfunit/${stage}/` })).objects.map((o) => o.key);
    const all = await Promise.all(keys.map(async (k) => JSON.parse((await (await proxy.env.LOGS.get(k))?.text()) ?? "null") as Record<string, unknown>));
    return runId === undefined ? all : all.filter((e) => e.requestId === runId);
  }

  it(tag("CORE-AC-012", "local R2: the fired cron's jobs run with the stage's services and no user; every entry of a run carries its run ID; a failure is an error entry naming the job"), async () => {
    ran.length = 0;
    const { ctx, pending } = context();
    const scheduledTime = Date.parse("2026-12-01T06:00:00Z");
    await createCloudflareWorker(scheduledApp, resolved("test-sched")).scheduled({ cron: "0 6 * * *", scheduledTime }, bindings, ctx);
    expect(ran).toStrictEqual([{ name: "refresh", secret: "api-value", scheduledTime: "2026-12-01T06:00:00.000Z", deployment: { app: "cfunit", stage: "test-sched", publicOrigin: ORIGIN }, hasUser: false }]);
    await Promise.all(pending);
    const all = await entries("test-sched");
    for (const e of all) expect(isLogEntry(e)).toBe(true);
    const refreshed = all.find((e) => e.message === "refreshed");
    expect(refreshed?.requestId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    // The framework writes no entry for a run that succeeds (DEC-0888): only the job's own.
    expect((await entries("test-sched", String(refreshed?.requestId))).map((e) => e.message)).toEqual(["refreshed"]);
    const failure = all.find((e) => e.severity === "error");
    expect(failure).toMatchObject({ component: "CORE", severity: "error" });
    expect(String(failure?.message)).toMatch(/^schedule digest failed with CORE\.INTERNAL\nError: digest down/);
    expect(failure?.requestId).not.toBe(refreshed?.requestId);
  });

  it("the stage's override decides which jobs a cron runs; a cron matching no job is an error entry without a run", async () => {
    ran.length = 0;
    const overridden: ResolvedConfig = { ...resolved("test-over"), schedules: { refresh: "off", weekly: "0 6 * * *" } };
    const { ctx, pending } = context();
    const w = createCloudflareWorker(scheduledApp, overridden);
    await w.scheduled({ cron: "0 6 * * *", scheduledTime: Date.now() }, bindings, ctx);
    expect(ran.map((r) => r.name)).toEqual(["weekly"]);
    await w.scheduled({ cron: "0 7 * * MON", scheduledTime: Date.now() }, bindings, ctx);
    expect(ran.map((r) => r.name), "weekly's declared cron is replaced on this stage").toEqual(["weekly"]);
    await Promise.all(pending);
    const unmatched = (await entries("test-over")).filter((e) => String(e.message).startsWith("a scheduled event for cron"));
    expect(unmatched).toHaveLength(1);
    expect(unmatched[0]).toMatchObject({ severity: "error", component: "CORE", message: 'a scheduled event for cron "0 7 * * MON" matched no job on stage test-over' });
    expect(unmatched[0]?.requestId).toBeUndefined();
  });
});

/*
 * Evaluator's test (WP-09, testing-standards rule 1, test-case author), from CORE-REQ-010 (core.md
 * "No deployed stage has a trigger") and DEC-0889 ("No deployed trigger"): the local dev trigger route
 * must not exist on a Cloudflare stage, so no request can start a job there. Edge cases: the request
 * carries the trigger header and origin exactly as run-schedule sends them, and names a declared job,
 * so only the route's absence can explain the refusal.
 */
describe("Cloudflare runtime: no schedule trigger on a deployed stage (CORE-REQ-010, DEC-0889)", { timeout: 60_000 }, () => {
  it(tag("CORE-AC-013", "POST /api/__framework/schedules/<declared job> with the trigger header is 404 on a Cloudflare stage and runs nothing"), async () => {
    const ran: string[] = [];
    const jobsApp = defineApp({
      name: "cfunit",
      config: {},
      secrets: [],
      tables: {},
      routes: () => {},
      schedules: { refresh: { cron: "0 6 * * *", run: (job) => void ran.push(job.name) } },
    });
    const w = createCloudflareWorker(jobsApp, resolved("test-notrig"));
    const { ctx, pending } = context();
    const res = await w.fetch(
      new Request(`${ORIGIN}/api/__framework/schedules/refresh`, { method: "POST", headers: { origin: ORIGIN, "X-Framework-Run-Schedule": "1" } }),
      bindings,
      ctx,
    );
    await Promise.all(pending);
    expect(res.status).toBe(404);
    expect(ran, "no request may start a job on a deployed stage").toStrictEqual([]);
  });
});

/*
 * Evaluator's test (WP-09), from CORE-AC-012 ("a failing job ... does not stop another job of the same
 * cron") and DEC-0888 ("the other jobs of the cron still run"). The existing tests put the failing job
 * last in its cron or in another cron, so a scheduler that stopped at the first failure passed them.
 * Edge cases: the failing job is declared first; it fails by a rejected promise and by a sync throw.
 */
describe("Cloudflare runtime: a failing job does not stop the next job of its cron (CORE-AC-012)", { timeout: 60_000 }, () => {
  it(tag("CORE-AC-012", "the jobs declared after a failing job of the same cron still run, and the event resolves"), async () => {
    const ran: string[] = [];
    const ordered = defineApp({
      name: "cfunit",
      config: {},
      secrets: [],
      tables: {},
      routes: () => {},
      schedules: {
        firstRejects: { cron: "15 3 * * *", run: () => Promise.reject(new Error("first down")) },
        secondThrows: {
          cron: "15 3 * * *",
          run: () => {
            throw new Error("second down");
          },
        },
        third: { cron: "15 3 * * *", run: (job) => void ran.push(job.name) },
      },
    });
    const { ctx, pending } = context();
    await expect(createCloudflareWorker(ordered, resolved("test-order")).scheduled({ cron: "15 3 * * *", scheduledTime: Date.now() }, bindings, ctx)).resolves.toBeUndefined();
    await Promise.all(pending);
    expect(ran).toStrictEqual(["third"]);
    const keys = (await proxy.env.LOGS.list({ prefix: "cfunit/test-order/" })).objects.map((o) => o.key);
    expect(keys.filter((k) => k.includes("-error-")), "one error entry per failing job").toHaveLength(2);
  });
});

// Added by the WP-08 evaluator, from CORE-REQ-008 ("on every deployed stage it MUST be real time")
// and CORE-REQ-009 ("no deployed stage, test stages included, may contain or answer them"): the
// Cloudflare runtime itself, on a test stage with the mock and on a production stage, answers the
// test-control routes 404 and its clock stays real time after the attempts.
describe("Cloudflare runtime: no local test controls, real clock (CORE-REQ-008, CORE-REQ-009)", { timeout: 60_000 }, () => {
  const stages = [
    { label: "test stage with the mock", stageWorker: worker },
    { label: "production stage", stageWorker: createCloudflareWorker(app, resolved("prod")) },
  ];
  for (const { label, stageWorker } of stages) {
    it(tag(["CORE-AC-006", "CORE-AC-009"], `unit (Cloudflare runtime, ${label}): /api/__framework/test/* answers 404 and c.var.clock is real time`), async () => {
      const call = async (method: string, path: string, body?: unknown): Promise<Response> =>
        stageWorker.fetch(
          new Request(`${ORIGIN}${path}`, body === undefined ? { method } : { method, headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) }),
          bindings,
          context().ctx,
        );
      expect((await call("GET", "/api/__framework/test/clock")).status).toBe(404);
      expect((await call("POST", "/api/__framework/test/clock", { set: Date.UTC(2001, 0, 1) })).status).toBe(404);
      expect((await call("POST", "/api/__framework/test/clock", { advance: 86_400_000 })).status).toBe(404);
      expect((await call("POST", "/api/__framework/test/reset", {})).status).toBe(404);
      expect((await call("POST", "/api/__framework/test/reset", { seed: {} })).status).toBe(404);
      const res = await call("GET", "/api/now");
      expect(res.status).toBe(200);
      const { now } = (await res.json()) as { now: number };
      expect(Math.abs(now - Date.now())).toBeLessThan(5_000);
    });
  }
});

describe("Cloudflare runtime: scheduled jobs read the stage's clock and match crons in any name case (CORE-REQ-010)", { timeout: 60_000 }, () => {
  it(tag("CORE-AC-012", "a job declared with lower-case day names runs when the platform reports the upper-case cron, and its clock is real time"), async () => {
    const seen: { name: string; now: number }[] = [];
    const named = defineApp({
      name: "cfunit",
      config: {},
      secrets: [],
      tables: {},
      routes: () => {},
      schedules: { weekdays: { cron: "0 9 * jan,jul mon-fri", run: (job) => void seen.push({ name: job.name, now: job.clock.now() }) } },
    });
    const { ctx, pending } = context();
    const w = createCloudflareWorker(named, resolved("test-case"));
    await w.scheduled({ cron: "0 9 * JAN,JUL MON-FRI", scheduledTime: Date.now() }, bindings, ctx);
    await w.scheduled({ cron: "0 9 * jan,jul mon-fri", scheduledTime: Date.now() }, bindings, ctx);
    await Promise.all(pending);
    expect(seen.map((s) => s.name)).toStrictEqual(["weekdays", "weekdays"]);
    for (const s of seen) expect(Math.abs(s.now - Date.now())).toBeLessThan(5_000);
  });
});

describe("Cloudflare runtime: the session key by sign-in mode (AUTH-REQ-011, DEC-0937)", { timeout: 60_000 }, () => {
  const noSignIn = defineApp({ name: "cfunit", config: {}, secrets: ["apiKey"], tables: {}, auth: "none", routes: () => {} });
  const withoutKey = (): Record<string, unknown> => {
    const { SECRET_FRAMEWORK_SESSION_KEY: _dropped, ...rest } = bindings;
    return rest;
  };

  it(tag("AUTH-AC-017", 'auth "none": the health check passes without a session key, which nothing reads'), async () => {
    const res = await createCloudflareWorker(noSignIn, resolved("test-none")).fetch(new Request(`${ORIGIN}/api/__framework/health`), withoutKey(), context().ctx);
    expect(res.status).toBe(204);
  });

  it("the default mode still requires the session key", async () => {
    const res = await createCloudflareWorker(app, resolved("test-key")).fetch(new Request(`${ORIGIN}/api/__framework/health`), withoutKey(), context().ctx);
    expect(res.status).toBeGreaterThanOrEqual(500);
  });
});
