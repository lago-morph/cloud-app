/**
 * The local server's test controls (CORE-REQ-009; DEC-0879, DEC-0880): routes under
 * `/api/__framework/test/` that let an e2e test move the app's clock and reset (and seed) the
 * app's local state while `dev` runs. Registered only by `createLocalWorker` (the local entry),
 * never by a cloud runtime, so no deployed stage (test stages included) contains or answers them
 * (DEC-0189). The `./testing` helper `localTestControls` calls them.
 *
 * - `GET  /api/__framework/test/clock` → `{ now }`
 * - `POST /api/__framework/test/clock` with exactly one of `{ advance: ms }` (0 or more),
 *   `{ set: msSinceEpoch }` or `{ real: true }` → `{ now }`
 * - `POST /api/__framework/test/reset` with optional `{ seed: { <table key>: rows[] } }` →
 *   `{ seeded: { <table key>: count } }`. It clears the same data `reset-local` clears, without
 *   stopping `dev`: every app table, the KV entries and every stored file (the local log and the
 *   migration record stay); then it inserts the seed rows through the app's tables (their value
 *   checks apply) and returns the clock to real time.
 *
 * Refusals are `HTTP.INVALID_INPUT`; a seed is checked before anything is cleared.
 * LOCAL ONLY (CORE-REQ-006). Workers-compatible.
 */
import type { Context, Hono } from "hono";
import type { RuntimeEnv } from "../../core/assemble.js";
import { FrameworkError } from "../../core/errors.js";
import { frameworkTables } from "../../mig/framework.js";
import { adapterOf } from "../../sql/handle.js";
import { referencedTables, tableDefinition } from "../../sql/table.js";
import { MAX_TIME_MS, type MovableClock } from "./clock.js";

/** Where the controls live, under `/api` (the reserved `/api/__framework/` prefix). */
export const TEST_CONTROLS_PATH = "/__framework/test";

/** Every POST under this full path needs the local origin, session or not (DEC-0883; AUTH's forgery check). */
export const TEST_CONTROLS_PREFIX = `/api${TEST_CONTROLS_PATH}/`;

export interface TestControlsOptions {
  /** The local runtime's clock: `c.var.clock` and AUTH's time read it. */
  readonly clock: MovableClock;
  /** The app's tables (`AppDefinition.tables`), by the keys app code uses. */
  readonly tables: Readonly<Record<string, unknown>>;
}

type Seed = Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;

function invalid(message: string): never {
  throw new FrameworkError("HTTP.INVALID_INPUT", message);
}

function tableName(table: unknown, key: string): string {
  return tableDefinition(table)?.name ?? key;
}

/**
 * The app's tables in an order whole-table deletes succeed in: every table that references
 * another comes before the table it references (a self reference does not count). Unrelated
 * tables keep their declaration order. A reference cycle between tables keeps the rest in
 * declaration order (its deletes then fail as the database refuses them).
 */
export function deleteOrder(tables: Readonly<Record<string, unknown>>): [string, unknown][] {
  const entries = Object.entries(tables);
  const byName = new Map(entries.map(([key, table]) => [tableName(table, key), key]));
  // referencedBy[k]: keys of the tables that reference table k.
  const referencedBy = new Map<string, Set<string>>(entries.map(([key]) => [key, new Set<string>()]));
  for (const [key, table] of entries) {
    for (const name of referencedTables(table)) {
      const target = byName.get(name);
      if (target !== undefined && target !== key) referencedBy.get(target)?.add(key);
    }
  }
  const done = new Set<string>();
  const order: [string, unknown][] = [];
  while (order.length < entries.length) {
    const next = entries.find(([key]) => !done.has(key) && [...(referencedBy.get(key) ?? [])].every((k) => done.has(k)))
      ?? entries.find(([key]) => !done.has(key));
    if (next === undefined) break;
    done.add(next[0]);
    order.push(next);
  }
  return order;
}

async function jsonObject(c: Context<RuntimeEnv>): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (text.trim() === "") return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    invalid("the request body is not valid JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid("the request body must be a JSON object");
  return value as Record<string, unknown>;
}

function finiteNumber(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) invalid(`${what} must be a finite number of milliseconds`);
  return value;
}

function checkSeed(raw: unknown, tables: Readonly<Record<string, unknown>>): Seed {
  if (raw === undefined) return {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) invalid("seed must be an object of rows per table key, such as { \"notes\": [{ … }] }");
  const known = Object.keys(tables);
  for (const [key, rows] of Object.entries(raw)) {
    if (!known.includes(key)) {
      invalid(`seed: unknown table key ${JSON.stringify(key)}; the app's tables are ${known.length === 0 ? "(none)" : known.map((k) => JSON.stringify(k)).join(", ")}`);
    }
    if (!Array.isArray(rows)) invalid(`seed.${key} must be an array of rows`);
    for (const row of rows) if (typeof row !== "object" || row === null || Array.isArray(row)) invalid(`seed.${key}: every row must be an object`);
  }
  return raw as Seed;
}

/** Clears the app's local state through the request's services, then inserts `seed`. */
export async function resetLocalState(c: Context<RuntimeEnv>, tables: Readonly<Record<string, unknown>>, seed: Seed): Promise<Record<string, number>> {
  const sql = c.var.sql as unknown as {
    delete(table: unknown): PromiseLike<unknown>;
    insert(table: unknown): { values(row: unknown): PromiseLike<unknown> };
  };
  const order = deleteOrder(tables);
  for (const [, table] of order) await sql.delete(table);
  // KV's entries are rows of the framework's KV table on the same database (KV §2).
  await sql.delete(frameworkTables(adapterOf(c.var.sql)?.dialect ?? "sqlite").kv);
  // Every stored file: the names first, then the deletes, so paging is not disturbed.
  const names: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await c.var.files.list("", cursor === undefined ? {} : { cursor });
    for (const item of page.items) names.push(item.name);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  for (const name of names) await c.var.files.delete(name);
  // Referenced tables first; one row per statement (D1 limits bound parameters per query).
  const seeded: Record<string, number> = {};
  for (const [key, table] of [...order].reverse()) {
    const rows = seed[key];
    if (rows === undefined) continue;
    for (const row of rows) await sql.insert(table).values(row);
    seeded[key] = rows.length;
  }
  return seeded;
}

/** Registers the controls on the framework's `/api` router. Local runtime only. */
export function registerTestControls(api: Hono<RuntimeEnv>, options: TestControlsOptions): void {
  const { clock, tables } = options;
  api.get(`${TEST_CONTROLS_PATH}/clock`, (c) => c.json({ now: clock.now() }));
  api.post(`${TEST_CONTROLS_PATH}/clock`, async (c) => {
    const body = await jsonObject(c);
    const ops = Object.keys(body);
    if (ops.length !== 1 || !["advance", "set", "real"].includes(ops[0] ?? "")) {
      invalid("send exactly one of { \"advance\": ms }, { \"set\": msSinceEpoch } or { \"real\": true }");
    }
    if ("advance" in body) {
      const ms = finiteNumber(body["advance"], "advance");
      if (ms < 0) invalid("advance moves the clock forward only; use { \"set\": msSinceEpoch } to move it back");
      if (clock.now() + ms > MAX_TIME_MS) invalid(`advance would move the clock past Date's range (${String(MAX_TIME_MS)} ms)`);
      clock.advance(ms);
    } else if ("set" in body) {
      const ms = finiteNumber(body["set"], "set");
      if (Math.abs(ms) > MAX_TIME_MS) invalid(`set must be within Date's range (±${String(MAX_TIME_MS)} ms)`);
      clock.set(ms);
    } else {
      if (body["real"] !== true) invalid("real must be true");
      clock.useRealTime();
    }
    return c.json({ now: clock.now() });
  });
  api.post(`${TEST_CONTROLS_PATH}/reset`, async (c) => {
    const body = await jsonObject(c);
    for (const key of Object.keys(body)) if (key !== "seed") invalid(`unknown field ${JSON.stringify(key)}; reset takes only an optional seed`);
    const seed = checkSeed(body["seed"], tables);
    const seeded = await resetLocalState(c, tables, seed);
    clock.useRealTime();
    return c.json({ seeded });
  });
}
