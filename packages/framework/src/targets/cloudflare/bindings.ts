/**
 * Reading a Worker's `env` (cloudflare.md §2 "Worker settings"; config.md §2 "Delivery"): the
 * D1 binding `DB`, the R2 binding `FILES`, the assets binding `ASSETS`, the framework variable `FRAMEWORK_PUBLIC_ORIGIN`,
 * and secrets as `SECRET_<NAME>` (SEC-REQ-003). Shared by the local and Cloudflare Workers
 * (local.md §2). Missing bindings are `CORE.MISCONFIGURED`, raised on first use.
 */
import type { AnyD1Database } from "drizzle-orm/d1";
import type { RuntimeEnv } from "../../core/assemble.js";
import { FrameworkError } from "../../core/errors.js";
import type { FilesStore } from "../../files/service.js";
import type { LogService } from "../../log/public.js";
import type { LogBucket } from "../../log/cloudflare/sink.js";
import { sqliteDb } from "../../sql/d1.js";
import type { PortableDb } from "../../sql/types.js";
import { ADJUSTABLE_HEADERS, storageOrigin } from "../../http/headers.js";

type Env = RuntimeEnv["Bindings"];

/** Binding and variable names the build writes into the Worker settings. */
export const BINDINGS = Object.freeze({
  database: "DB",
  files: "FILES",
  /** R2 write binding to the account's shared log bucket (`prototype-logs`, LOG-REQ-004). */
  logs: "LOGS",
  publicOrigin: "FRAMEWORK_PUBLIC_ORIGIN",
  /** The static-assets binding (the built client); SST names it `ASSETS` (DEC-0831). */
  assets: "ASSETS",
  /** Cloudflare only: the account ID and stage bucket name the R2 transfer tickets address (D-02, D-05). */
  r2AccountId: "FRAMEWORK_R2_ACCOUNT_ID",
  filesBucket: "FRAMEWORK_FILES_BUCKET",
  /** Cloudflare production stages only: the service binding to the account's auth app (entrypoint `AuthApp`, DEC-0660, DEC-0667). */
  authApp: "AUTH",
  /** Cloudflare production stages only: the auth app's public origin, where sign-in starts (`/start`, DEC-0667). */
  authAppOrigin: "FRAMEWORK_AUTH_APP_ORIGIN",
} as const);

function binding(env: Env, name: string, what: string): unknown {
  const value = env[name];
  if (value === undefined || value === null) {
    throw new FrameworkError("CORE.MISCONFIGURED", `the Worker has no ${what} binding ${JSON.stringify(name)}`);
  }
  return value;
}

/** The D1 binding itself (the password provider's database, password.md §2). */
export function workerD1(env: Env): AnyD1Database {
  return binding(env, BINDINGS.database, "D1") as AnyD1Database;
}

/** The app's SQL handle (with the request's log) and KV's own handle, over the D1 binding. */
export function workerSql(env: Env, log: LogService): { readonly sql: PortableDb; readonly kv: PortableDb } {
  const db = workerD1(env);
  return { sql: sqliteDb(db, { log }), kv: sqliteDb(db) };
}

export function workerStore(env: Env): FilesStore {
  return binding(env, BINDINGS.files, "R2") as FilesStore;
}

/** The shared log bucket's write binding, or undefined when the Worker has none (LOG never fails the caller). */
export function workerLogBucket(env: Env): LogBucket | undefined {
  const value = env[BINDINGS.logs];
  return value === undefined || value === null ? undefined : (value as LogBucket);
}

/** The public origin from the Worker variable set at deploy (or by `dev`). */
export function workerPublicOrigin(env: Env): string {
  const value = env[BINDINGS.publicOrigin];
  if (typeof value !== "string" || value === "") {
    throw new FrameworkError("CORE.MISCONFIGURED", `the Worker variable ${BINDINGS.publicOrigin} (the stage's public origin) is not set`);
  }
  return value;
}

/** The part of Cloudflare's assets binding the client-page fallback uses. */
interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

/**
 * The client page from the assets binding (DEC-0831): the asset served at `/` (`index.html`), for
 * the request's method, with a mutable copy of its headers. Undefined when the Worker has no
 * assets binding (an app without a client), so the request gets 404.
 */
export async function workerClientPage(env: Env, request: Request): Promise<Response | undefined> {
  const assets = env[BINDINGS.assets] as AssetsBinding | undefined | null;
  if (assets === undefined || assets === null || typeof assets.fetch !== "function") return undefined;
  const page = await assets.fetch(new Request(new URL("/", request.url), { method: request.method === "HEAD" ? "HEAD" : "GET", headers: request.headers }));
  const copy = new Response(page.body, page);
  // The assets layer attached `_headers`' values for `/`; the security middleware sets this path's own (HTTP-REQ-009, WP-14 evaluation B-2).
  for (const name of ADJUSTABLE_HEADERS) copy.headers.delete(name);
  return copy;
}

/** The stage's storage origin for the default security policy: the account's R2 host (HTTP-REQ-009). */
export function workerStorageOrigin(env: Env): string | undefined {
  const account = env[BINDINGS.r2AccountId];
  return storageOrigin(typeof account === "string" ? account : undefined);
}

/** Every secret value in the Worker env, for redaction. */
export function workerSecretValues(env: Env): string[] {
  return Object.entries(env)
    .filter(([name, value]) => name.startsWith("SECRET_") && typeof value === "string" && value !== "")
    .map(([, value]) => value as string);
}

/** The platform's scheduled event, as the `scheduled` handler receives it (Workers `ScheduledController`). */
export interface ScheduledEventLike {
  /** The cron expression of the trigger that fired. */
  readonly cron: string;
  /** When the event was scheduled, in ms since the epoch (UTC). */
  readonly scheduledTime: number;
}

/** The execution context the platform passes to `scheduled`. */
export interface ScheduledContextLike {
  waitUntil(pending: Promise<unknown>): void;
}

/**
 * The minimal Workers handler shape the generated entry exports: `fetch`, and `scheduled` for the
 * app's scheduled jobs (CORE-REQ-010, DEC-0888; every bundle has it, an app without jobs logs the
 * unexpected event).
 */
export interface WorkerHandler {
  fetch(request: Request, env: Env, ctx: unknown): Response | Promise<Response>;
  scheduled(event: ScheduledEventLike, env: Env, ctx: ScheduledContextLike): Promise<void>;
}
