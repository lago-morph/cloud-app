/**
 * The app's clock in-process (CORE-REQ-008, CORE-AC-009; DEC-0878) and the local test controls'
 * reset and seed over real local storage, on one SQL dialect per process (CORE-REQ-009,
 * CORE-AC-010; DEC-0880): local D1 and R2 through Miniflare, or PGlite for SQL.
 * The controls are registered on an app's routes here (the local entry registers them under
 * `/api/__framework/test/`; the same handlers run), over `createTestApp`'s services. The local
 * server itself, under `dev` on workerd, is covered by test/integration/local/dev.test.ts and E2E-049.
 *
 * Written from core.md CORE-REQ-009 and testing.d.ts `LocalTestControls.resetState`.
 * Edge cases (resources/edge-cases.md): rows in a parent and a child table (references, so delete
 * order matters), a self reference, a KV entry, files whose names are prefixes of each other (paging
 * over several pages: the unit test); the framework's migration record survives; a seed with a parent and a
 * child; an invalid seed row is refused by the table's value checks; an unknown table key leaves
 * every row in place; a second reset after a seed.
 * Imports the framework: load only after the dialect is selected.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Hono } from "hono";
import { tag } from "../../../../../tests/support/tags.js";
import { defineApp, defineTable, id, newId, ref, text, type Column } from "../../../src/index.js";
import type { TestApp } from "../../../src/testing/index.js";
import { createTestAppWithInternals } from "../../../src/testing/test-app.js";
import type { RuntimeEnv } from "../../../src/core/assemble.js";
import { createMovableClock } from "../../../src/targets/local/clock.js";
import { registerTestControls } from "../../../src/targets/local/test-controls.js";
import { frameworkTables } from "../../../src/mig/framework.js";
import { DIALECT_LABEL, type Dialect } from "../sql/support/dialect.js";

const HOOK = 120_000;

const owners = defineTable("tcowners", { id: id(), name: text() });
const pets = defineTable("tcpets", { id: id(), ownerId: ref(() => owners.id), name: text(), parentId: ref((): Column<string, false> => pets.id).nullable() });
const tables = { pets, owners };
const clock = createMovableClock();

const app = defineApp({
  name: "testcontrols",
  config: {},
  secrets: [],
  tables,
  routes: (api) => {
    api.get("/now", (c) => c.json({ now: c.var.clock.now() }));
    api.get("/me", (c) => c.json(c.var.user));
    api.post("/fill", async (c) => {
      const owner = newId();
      const pet = newId();
      await c.var.sql.insert(owners).values({ id: owner, name: "Ann" });
      await c.var.sql.insert(pets).values({ id: pet, ownerId: owner, name: "Rex", parentId: null });
      await c.var.sql.insert(pets).values({ id: newId(), ownerId: owner, name: "Pup", parentId: pet });
      await c.var.kv.put("k", "v");
      // Names that are prefixes of each other (paging over several pages is a unit test).
      for (const name of ["a", "a/b", "a/b/c", "ab"]) await c.var.files.put(name, new TextEncoder().encode(name), { contentType: "text/plain" });
      return c.body(null, 204);
    });
    api.get("/state", async (c) => {
      const dialect = (await import("../../../src/sql/handle.js")).adapterOf(c.var.sql)?.dialect ?? "sqlite";
      const migrations = await (c.var.sql as unknown as { select(): { from(t: unknown): Promise<unknown[]> } }).select().from(frameworkTables(dialect).migrations);
      return c.json({
        owners: (await c.var.sql.select({ name: owners.name }).from(owners)).map((r) => r.name).sort(),
        pets: (await c.var.sql.select({ name: pets.name }).from(pets)).map((r) => r.name).sort(),
        kv: await c.var.kv.get("k"),
        files: (await c.var.files.list("", { limit: 2 })).items.length,
        migrations: migrations.length,
      });
    });
  },
});

export function defineTestControlsSuite(dialect: Dialect): void {
  const on = `(${DIALECT_LABEL[dialect]})`;
  const apps: TestApp[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((a) => a.dispose()));
    // One clock is shared by the suite's test apps (the controls' clock): back to real time after each test.
    clock.useRealTime();
  }, HOOK);
  const open = async (): Promise<TestApp> => {
    // The controls are framework routes, as in the local entry (app routes under /api/__framework/
    // are refused, DEC-0831); the test app's clock is the controls' clock.
    const a = await createTestAppWithInternals(app, {}, { clock, frameworkRoutes: (api: Hono<RuntimeEnv>) => registerTestControls(api, { clock, tables }) });
    apps.push(a);
    return a;
  };
  const post = (a: TestApp, path: string, body: unknown) => a.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const state = async (a: TestApp) => (await a.request("/api/state")).json() as Promise<Record<string, unknown>>;

  describe(`the app's clock in-process ${on}`, { timeout: HOOK }, () => {
    const now = async (a: TestApp): Promise<number> => ((await (await a.request("/api/now")).json()) as { now: number }).now;

    it(tag("CORE-AC-009", `c.var.clock is real time by default and follows TestApp.clock (advance, set back and forward) ${on}`), async () => {
      const a = await open();
      expect(Math.abs((await now(a)) - Date.now())).toBeLessThan(5_000);
      a.clock.advance(7 * 86_400_000);
      expect((await now(a)) - Date.now()).toBeGreaterThan(7 * 86_400_000 - 5_000);
      a.clock.set(Date.UTC(1999, 11, 31, 23, 59, 59));
      expect(Math.abs((await now(a)) - Date.UTC(1999, 11, 31, 23, 59, 59))).toBeLessThan(5_000);
      a.clock.set(new Date(Date.UTC(2040, 0, 1)));
      expect(Math.abs((await now(a)) - Date.UTC(2040, 0, 1))).toBeLessThan(5_000);
    });

    it(tag("CORE-AC-009", `AUTH reads the same clock: a mock-login session ends just past its lifetime (PAR-250) on TestApp.clock ${on}`), async () => {
      const a = await open();
      const login = await post(a, "/api/auth/mock-login", { level: "user", id: "u_clocksuite" });
      expect(login.status).toBe(204);
      const cookie = (login.headers.getSetCookie().find((c) => c.startsWith("session_local=")) ?? "").split(";")[0] ?? "";
      const me = async (): Promise<unknown> => (await a.request("/api/me", { headers: { cookie } })).json();
      expect(await me()).toMatchObject({ level: "user", id: "u_clocksuite" });
      a.clock.advance(12 * 60 * 60 * 1000 - 60_000);
      expect(await me()).toMatchObject({ level: "user", id: "u_clocksuite" });
      a.clock.advance(120_000);
      expect(await me()).toEqual({ level: "anonymous" });
    });

    it(tag("CORE-AC-009", `the runner's fake Date still moves c.var.clock and TestApp.clock ${on}`), async () => {
      const a = await open();
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(Date.UTC(2031, 2, 3));
        expect(await now(a)).toBe(Date.UTC(2031, 2, 3));
        a.clock.advance(500);
        expect(await now(a)).toBe(Date.UTC(2031, 2, 3) + 500);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe(`local test controls: reset and seed over real local storage ${on}`, { timeout: HOOK }, () => {
    it(tag("CORE-AC-010", `reset clears every app table (references included), KV and every file, keeps the migration record, and returns the clock to real time ${on}`), async () => {
      const a = await open();
      expect((await a.request("/api/fill", { method: "POST" })).status).toBe(204);
      const before = await state(a);
      expect(before).toMatchObject({ owners: ["Ann"], pets: ["Pup", "Rex"], kv: "v", files: 2 });
      expect(before["migrations"]).toBeGreaterThan(0);
      clock.advance(3_600_000);
      const res = await post(a, "/api/__framework/test/reset", {});
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await res.json()).toEqual({ seeded: {} });
      expect(await state(a)).toEqual({ owners: [], pets: [], kv: null, files: 0, migrations: before["migrations"] });
      expect(clock.offset).toBe(0);
    });

    it(tag("CORE-AC-010", `reset with a seed inserts parents before children through the app's tables, and a second reset clears the seed ${on}`), async () => {
      const a = await open();
      await a.request("/api/fill", { method: "POST" });
      const owner = newId();
      const parent = newId();
      const seed = {
        pets: [
          { id: newId(), ownerId: owner, name: "Kit", parentId: parent },
          { id: parent, ownerId: owner, name: "Cat", parentId: null },
        ],
        owners: [{ id: owner, name: "Bo" }],
      };
      // A child row listed before its parent in the same table: inserted in the order given, so the
      // seed must list a self-referenced parent first. This order is refused by the database.
      const refused = await post(a, "/api/__framework/test/reset", { seed });
      expect(refused.status).toBeGreaterThanOrEqual(400);
      const ordered = { ...seed, pets: [seed.pets[1], seed.pets[0]] };
      const res = await post(a, "/api/__framework/test/reset", { seed: ordered });
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await res.json()).toEqual({ seeded: { owners: 1, pets: 2 } });
      expect(await state(a)).toMatchObject({ owners: ["Bo"], pets: ["Cat", "Kit"], kv: null, files: 0 });
      expect((await post(a, "/api/__framework/test/reset", {})).status).toBe(200);
      expect(await state(a)).toMatchObject({ owners: [], pets: [] });
    });

    it(`a seed row the table's value checks refuse fails the reset with SQL.INVALID_VALUE ${on}`, async () => {
      const a = await open();
      const res = await post(a, "/api/__framework/test/reset", { seed: { owners: [{ id: "not-an-id", name: "X" }] } });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("SQL.INVALID_VALUE");
    });

    // Added by the WP-08 evaluator, from DEC-0879 "Access" (state-changing requests pass the forgery
    // check) and AUTH-REQ-007's purpose: a page on another site that the developer visits must not
    // be able to wipe the local data or move the clock with an anonymous cross-site POST (a
    // `text/plain` fetch needs no preflight). Expected: refused as AUTH.REQUEST_FORGERY, nothing changed.
    it(tag("CORE-AC-010", `an anonymous reset or clock POST from another origin is refused (AUTH.REQUEST_FORGERY) and changes nothing ${on}`), async () => {
      const a = await open();
      await a.request("/api/fill", { method: "POST" });
      clock.useRealTime();
      for (const [path, body] of [["/api/__framework/test/reset", "{}"], ["/api/__framework/test/clock", JSON.stringify({ advance: 86_400_000 })]] as const) {
        const res = await a.request(path, { method: "POST", headers: { origin: "http://evil.example", "content-type": "text/plain" }, body });
        expect(res.status, `${path}: ${await res.clone().text()}`).toBe(403);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe("AUTH.REQUEST_FORGERY");
      }
      expect(await state(a)).toMatchObject({ owners: ["Ann"], pets: ["Pup", "Rex"], kv: "v", files: 2 });
      expect(clock.offset).toBe(0);
    });

    it(`an unknown table key in the seed is refused and nothing is cleared ${on}`, async () => {
      const a = await open();
      await a.request("/api/fill", { method: "POST" });
      const res = await post(a, "/api/__framework/test/reset", { seed: { owner: [] } });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("HTTP.INVALID_INPUT");
      expect(await state(a)).toMatchObject({ owners: ["Ann"], pets: ["Pup", "Rex"], kv: "v", files: 2 });
    });
  });
}
