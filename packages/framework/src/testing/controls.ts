/**
 * `localTestControls` (testing.d.ts; CORE-REQ-009, DEC-0881): the e2e helper over the local
 * `dev` server's test controls (`/api/__framework/test/*`, targets/local/test-controls.ts). It
 * moves the app's clock and resets (and seeds) the app's local state from a Playwright test. It
 * refuses any base URL that is not `http://` on a loopback host before sending anything, and a
 * deployed stage has no such routes (404), so it never reaches a cloud stage. Node only.
 */
import { SMOKE_USER_AGENT } from "./connect.js";

/** Rows to insert after a reset, by the app's table keys (`AppDefinition.tables`). */
export type TestSeed = Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;

/** The local server's clock as an e2e test drives it; every call resolves to the server's new time. */
export interface LocalTestClock {
  /** The server's current time, in ms since the epoch. */
  now(): Promise<number>;
  /** Moves the server's clock forward by `ms` (finite, 0 or more). */
  advance(ms: number): Promise<number>;
  /** Moves the server's clock to `time` (ms since the epoch, or a `Date`), forward or back. */
  set(time: number | Date): Promise<number>;
  /** Back to real time. */
  useRealTime(): Promise<number>;
}

export interface LocalTestControls {
  readonly clock: LocalTestClock;
  /**
   * Clears the app's local data (every app table, KV, every stored file; not the log), inserts
   * `seed` through the app's tables, and returns the clock to real time.
   */
  resetState(options?: { readonly seed?: TestSeed }): Promise<void>;
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const BASE = "/api/__framework/test";

function localOrigin(baseUrl: string): string {
  let url: URL | undefined;
  try {
    url = new URL(baseUrl);
  } catch {
    url = undefined;
  }
  if (url === undefined || url.protocol !== "http:" || !LOOPBACK.has(url.hostname)) {
    throw new Error(
      `localTestControls(${JSON.stringify(baseUrl)}): test controls work only against the local \`dev\` server (http://localhost:<port>, the e2e config's baseURL); a deployed stage, test stages included, has none`,
    );
  }
  return url.origin;
}

function checkStep(ms: number): void {
  if (typeof ms !== "number" || !Number.isFinite(ms)) throw new Error(`clock.advance(ms): ms must be a finite number of milliseconds, got ${String(ms)}`);
  if (ms < 0) throw new Error(`clock.advance(ms) moves the clock forward only (got ${String(ms)}); use clock.set(time) to move it back`);
}

/** As `localTestControls`, over the given `fetch` (unit tests). */
export function createLocalTestControls(baseUrl: string, fetch: Fetch): LocalTestControls {
  const origin = localOrigin(baseUrl);
  const call = async (method: "GET" | "POST", path: string, body?: unknown): Promise<Record<string, unknown>> => {
    const headers: Record<string, string> = { "user-agent": SMOKE_USER_AGENT };
    if (method === "POST") Object.assign(headers, { origin, "content-type": "application/json" });
    const res = await fetch(`${origin}${BASE}${path}`, { method, headers, redirect: "manual", ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}) });
    const text = await res.text();
    if (res.status === 404) {
      throw new Error(`${method} ${BASE}${path}: ${origin} has no test controls; they exist only on the local \`dev\` server (a deployed stage refuses them), from framework 0.2.0-rc03 on`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    const value = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
    if (!res.ok) {
      const error = (value["error"] ?? {}) as { code?: unknown; message?: unknown; requestId?: unknown };
      throw new Error(`${method} ${BASE}${path} answered ${String(res.status)} ${String(error.code ?? "")}: ${String(error.message ?? text.slice(0, 200))} (requestId ${String(error.requestId ?? "none")})`);
    }
    return value;
  };
  const time = async (method: "GET" | "POST", body?: unknown): Promise<number> => Number((await call(method, "/clock", body))["now"]);
  return {
    clock: {
      now: () => time("GET"),
      advance: async (ms) => {
        checkStep(ms);
        return time("POST", { advance: ms });
      },
      set: async (when) => {
        const ms = when instanceof Date ? when.getTime() : when;
        if (typeof ms !== "number" || !Number.isFinite(ms)) throw new Error(`clock.set(time): time must be a finite number of milliseconds or a valid Date, got ${String(when)}`);
        return time("POST", { set: ms });
      },
      useRealTime: () => time("POST", { real: true }),
    },
    resetState: async (options = {}) => {
      await call("POST", "/reset", options.seed === undefined ? {} : { seed: options.seed });
    },
  };
}

/** The local `dev` server's test controls at `baseUrl` (Playwright's `baseURL`). */
export function localTestControls(baseUrl: string): LocalTestControls {
  return createLocalTestControls(baseUrl, (input, init) => fetch(input, init));
}
