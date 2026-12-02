/**
 * The local server's test controls (CORE-REQ-009, DEC-0879, DEC-0880): the clock routes, the
 * reset-and-seed route, and the movable clock behind them, over fake services. The routes over
 * real local storage are in test/integration/testing/test-controls.suite.ts (both dialects) and
 * test/integration/local/dev.test.ts (workerd, under `dev`).
 *
 * Edge cases (resources/edge-cases.md):
 * - boundaries: advance 0 (allowed), a negative step (refused), an empty seed, a table with no rows
 *   in the seed (allowed), no seed at all;
 * - text: an unknown table key in the seed, a key that is a prefix of a real one (`note` vs `notes`);
 * - order and time: delete order with references (child before parent), seed order (parent before
 *   child), a self reference; set back in time; back to real time;
 * - access: not applicable here: the routes exist only on the local server, which has no other
 *   access control (mock login); refusal on deployed stages is a bundle test (CORE-AC-006) and E2E-049;
 * - repetition: two resets in a row; a reset after a seed;
 * - failures: malformed JSON, a body that is not an object, a non-finite or non-number time, two
 *   operations at once; nothing is cleared when the seed is refused.
 */
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import type { RuntimeEnv } from "../../core/assemble.js";
import { coreErrorHandler } from "../../core/error-handler.js";
import { defineTable, id, ref, text } from "../../sql/public.js";
import { tableDefinition } from "../../sql/table.js";
import type { Column } from "../../sql/types.js";
import { createMovableClock } from "./clock.js";
import { deleteOrder, registerTestControls, TEST_CONTROLS_PATH } from "./test-controls.js";

const authors = defineTable("tc_authors", { id: id(), name: text() });
const posts = defineTable("tc_posts", { id: id(), authorId: ref(() => authors.id), title: text() });
const comments = defineTable("tc_comments", { id: id(), postId: ref(() => posts.id), parentId: ref((): Column<string, false> => comments.id).nullable(), body: text() });
// Declared children first, so a correct order cannot come from declaration order.
const TABLES = { comments, posts, authors };

const nameOf = (t: unknown): string => tableDefinition(t)?.name ?? "(framework table)";

interface Recorded {
  readonly ops: string[];
  readonly files: Set<string>;
}

/** A Hono app with fake `c.var` services that record what the controls do. */
function harness(options: { readonly files?: readonly string[]; readonly failInsert?: boolean } = {}) {
  const rec: Recorded = { ops: [], files: new Set(options.files ?? []) };
  const thenable = (op: string, fail = false) => ({
    then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => {
      rec.ops.push(op);
      return (fail ? Promise.reject(new Error("insert failed")) : Promise.resolve(undefined)).then(ok, ko);
    },
  });
  const sql = {
    delete: (t: unknown) => thenable(`delete ${nameOf(t)}`),
    insert: (t: unknown) => ({ values: (row: Record<string, unknown>) => thenable(`insert ${nameOf(t)} ${String(row["id"])}`, options.failInsert === true) }),
  };
  const files = {
    list: async (_prefix: string, opts?: { cursor?: string }) => {
      const names = [...rec.files].sort();
      const start = opts?.cursor === undefined ? 0 : Number(opts.cursor);
      const page = names.slice(start, start + 2);
      return { items: page.map((name) => ({ name, size: 1, contentType: "text/plain" })), nextCursor: start + 2 < names.length ? String(start + 2) : null };
    },
    delete: async (name: string) => {
      rec.ops.push(`file ${name}`);
      rec.files.delete(name);
    },
  };
  const clock = createMovableClock();
  const app = new Hono<RuntimeEnv>();
  app.onError(coreErrorHandler);
  app.use(async (c, next) => {
    c.set("requestId", "req-1");
    c.set("log", { write: () => undefined });
    c.set("sql", sql as never);
    c.set("files", files as never);
    await next();
  });
  const api = new Hono<RuntimeEnv>();
  registerTestControls(api, { clock, tables: TABLES });
  app.route("/api", api);
  const call = async (path: string, body?: unknown, raw?: string) => {
    const res = await app.request(`/api${TEST_CONTROLS_PATH}${path}`, body === undefined && raw === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: raw ?? JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return { rec, clock, call };
}

const codeOf = (body: Record<string, unknown>): unknown => (body["error"] as { code?: unknown } | undefined)?.code;

describe("movable clock", () => {
  it("starts at real time, advances, sets back and forward, and returns to real time", () => {
    const clock = createMovableClock();
    expect(Math.abs(clock.now() - Date.now())).toBeLessThan(50);
    clock.advance(0);
    clock.advance(60_000);
    expect(clock.now() - Date.now()).toBeGreaterThanOrEqual(59_950);
    clock.set(Date.UTC(2001, 0, 1));
    expect(Math.abs(clock.now() - Date.UTC(2001, 0, 1))).toBeLessThan(50);
    clock.useRealTime();
    expect(clock.offset).toBe(0);
  });

  it("refuses a negative or non-finite step and a time that is not a finite number", () => {
    const clock = createMovableClock();
    expect(() => clock.advance(-1)).toThrow(/forward only/);
    expect(() => clock.advance(Number.NaN)).toThrow(/finite/);
    expect(() => clock.set(Number.POSITIVE_INFINITY)).toThrow(/finite/);
    expect(() => clock.set(new Date("nope"))).toThrow(/not valid/);
    expect(() => clock.set("2020-01-01" as unknown as number)).toThrow(/finite/);
    expect(() => clock.set(8.64e15 + 1)).toThrow(/Date's range/);
    expect(() => clock.set(-8.64e15 - 1)).toThrow(/Date's range/);
    expect(() => clock.advance(8.64e15)).toThrow(/Date's range/);

    expect(clock.offset).toBe(0);
  });
});

describe("delete order (DEC-0880)", () => {
  it("deletes every table that references another before the table it references; a self reference does not block", () => {
    const order = deleteOrder(TABLES).map(([key]) => key);
    expect(order).toEqual(["comments", "posts", "authors"]);
  });

  it("keeps unrelated tables in declaration order", () => {
    const a = defineTable("tc_a", { id: id() });
    const b = defineTable("tc_b", { id: id() });
    expect(deleteOrder({ b, a }).map(([key]) => key)).toEqual(["b", "a"]);
    expect(deleteOrder({})).toEqual([]);
  });
});

describe("clock routes (CORE-REQ-009)", () => {
  it(tag("CORE-AC-010", "GET reads the local clock; POST advance, set and real move it, each answering the new time"), async () => {
    const { call, clock } = harness();
    const read = await call("/clock");
    expect(read.status).toBe(200);
    expect(Math.abs((read.body["now"] as number) - Date.now())).toBeLessThan(1_000);

    const advanced = await call("/clock", { advance: 3_600_000 });
    expect(advanced.status).toBe(200);
    expect((advanced.body["now"] as number) - Date.now()).toBeGreaterThan(3_590_000);
    expect(Math.abs((advanced.body["now"] as number) - clock.now())).toBeLessThan(1_000);

    const set = await call("/clock", { set: Date.UTC(2028, 1, 29) });
    expect(Math.abs((set.body["now"] as number) - Date.UTC(2028, 1, 29))).toBeLessThan(1_000);

    const real = await call("/clock", { real: true });
    expect(Math.abs((real.body["now"] as number) - Date.now())).toBeLessThan(1_000);
    expect(clock.offset).toBe(0);
  });

  it("refuses with HTTP.INVALID_INPUT: bad JSON, a non-object, no operation, two operations, a negative step, a non-finite time, real other than true", async () => {
    const { call, clock } = harness();
    for (const [body, raw] of [
      [undefined, "{"],
      [[1], undefined],
      [{}, undefined],
      [{ advance: 1, set: 2 }, undefined],
      [{ advance: -5 }, undefined],
      [{ set: "2020-01-01" }, undefined],
      [{ advance: null }, undefined],
      [{ real: false }, undefined],
      [{ speed: 2 }, undefined],
      [{ set: 8.64e15 + 1 }, undefined],
      [{ set: -8.64e15 - 1 }, undefined],
      [{ advance: 8.64e15 }, undefined],
    ] as const) {
      const res = await call("/clock", body, raw);
      expect(res.status, JSON.stringify(body ?? raw)).toBe(400);
      expect(codeOf(res.body)).toBe("HTTP.INVALID_INPUT");
    }
    expect(clock.offset).toBe(0);
  });
});

describe("reset route (CORE-REQ-009, DEC-0880)", () => {
  it(tag("CORE-AC-010", "reset deletes child tables before parents, clears KV and every file, and returns the clock to real time"), async () => {
    const { call, rec, clock } = harness({ files: ["a.txt", "b.txt", "c/d.txt"] });
    clock.advance(10_000_000);
    const res = await call("/reset", {});
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ seeded: {} });
    expect(rec.ops.filter((o) => o.startsWith("delete"))).toEqual(["delete tc_comments", "delete tc_posts", "delete tc_authors", "delete (framework table)"]);
    expect(rec.ops.filter((o) => o.startsWith("file")).sort()).toEqual(["file a.txt", "file b.txt", "file c/d.txt"]);
    expect(rec.files.size).toBe(0);
    expect(clock.offset).toBe(0);
  });

  it("reset with no body at all is the same as an empty one; a second reset in a row also succeeds", async () => {
    const { call } = harness();
    expect((await call("/reset", undefined, "")).status).toBe(200);
    expect((await call("/reset", {})).status).toBe(200);
  });

  it(tag("CORE-AC-010", "seed inserts rows after clearing, parents before children, row by row, and reports the counts per table"), async () => {
    const { call, rec } = harness();
    const A = "11111111-1111-4111-8111-111111111111";
    const P = "22222222-2222-4222-8222-222222222222";
    const C = "33333333-3333-4333-8333-333333333333";
    const res = await call("/reset", {
      seed: { comments: [{ id: C, postId: P, parentId: null, body: "hi" }], posts: [{ id: P, authorId: A, title: "t" }], authors: [{ id: A, name: "Ann" }] },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ seeded: { authors: 1, posts: 1, comments: 1 } });
    const inserts = rec.ops.filter((o) => o.startsWith("insert"));
    expect(inserts).toEqual([`insert tc_authors ${A}`, `insert tc_posts ${P}`, `insert tc_comments ${C}`]);
    expect(rec.ops.indexOf(inserts[0] ?? "")).toBeGreaterThan(rec.ops.lastIndexOf("delete (framework table)"));
  });

  it("an empty seed and a table with no rows are allowed", async () => {
    const { call, rec } = harness();
    const res = await call("/reset", { seed: { posts: [] } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ seeded: { posts: 0 } });
    expect(rec.ops.filter((o) => o.startsWith("insert"))).toEqual([]);
  });

  it("refuses an unknown table key (a prefix of a real one too) or rows that are not objects, before anything is cleared", async () => {
    const { call, rec } = harness({ files: ["kept.txt"] });
    for (const body of [{ seed: { note: [] } }, { seed: { post: [{}] } }, { seed: { posts: {} } }, { seed: { posts: [1] } }, { seed: [] }, { seed: { posts: [null] } }, { other: 1 }]) {
      const res = await call("/reset", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(codeOf(res.body)).toBe("HTTP.INVALID_INPUT");
    }
    const unknown = await call("/reset", { seed: { note: [] } });
    expect(JSON.stringify(unknown.body)).toMatch(/comments.*posts.*authors|authors|posts/);
    expect(rec.ops).toEqual([]);
    expect(rec.files.has("kept.txt")).toBe(true);
  });
});
