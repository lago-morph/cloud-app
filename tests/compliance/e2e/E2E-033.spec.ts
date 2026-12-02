/**
 * E2E-033 — App-chosen error responses reach the browser client (Where: Local, cloud; DEC-0849).
 *
 * API-first (project e2e-api, no browser): the reference app's `AppError` routes over HTTP, and
 * the package's real `/client` `api()` helper run in Node. `api()` calls relative `/api/...` URLs,
 * as on the page; while a test runs, `fetch` resolves them against the target's base URL, which is
 * what the browser does against the page's origin. The browser itself is HTTP-AC-006's browser test.
 */
import { client, tag, target } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The route's body (apps/reference/src/server/routes/ref.ts, ROUTES.md). */
const APP_ERROR_BODY = { message: "reference upstream unavailable", retryAfter: 30 } as const;

interface Caught {
  readonly isApiError: boolean;
  readonly code: string;
  readonly status: number | null;
  readonly requestId: string | null;
  readonly body: unknown;
}

/** Runs `api(path)` from the package's `/client` with relative URLs resolved against the target; returns what it threw. */
async function apiError(path: string): Promise<Caught> {
  const fw = await import("@lago-morph/prototype-framework/client");
  const base = target().baseUrl;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => realFetch(new URL(String(input), base), init);
  try {
    await fw.api(path);
  } catch (e) {
    const err = e as { code: string; status: number | null; requestId: string | null; body: unknown };
    return { isApiError: e instanceof fw.ApiError, code: err.code, status: err.status, requestId: err.requestId, body: err.body };
  } finally {
    globalThis.fetch = realFetch;
  }
  throw new Error(`api("${path}") did not throw`);
}

test(tag("E2E-033", "over HTTP, an AppError(502, body) route answers 502 with exactly its body plus the request's own requestId, JSON and no-store"), async () => {
  const c = client();
  const first = await c.get("/api/ref/app-error");
  const second = await c.get("/api/ref/app-error");
  for (const r of [first, second]) {
    expect(r.status).toBe(502);
    expect(r.headers.get("content-type") ?? "").toMatch(/^application\/json\b/);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.json()).toEqual({ ...APP_ERROR_BODY, requestId: expect.stringMatching(UUID) });
  }
  expect(first.json<{ requestId: string }>().requestId).not.toBe(second.json<{ requestId: string }>().requestId);
});

test(tag("E2E-033", "through api(), the app error is HTTP.APP_ERROR with status 502, its body and its request ID"), async () => {
  const e = await apiError("/ref/app-error");
  expect(e).toMatchObject({ isApiError: true, code: "HTTP.APP_ERROR", status: 502 });
  expect(e.requestId).toMatch(UUID);
  expect(e.body).toEqual({ ...APP_ERROR_BODY, requestId: e.requestId });
});

test(tag("E2E-033", "expected error: a body with its own requestId keeps it, over HTTP and through api()"), async () => {
  const r = await client().get("/api/ref/app-error-own-id");
  expect(r.status).toBe(422);
  expect(r.json()).toEqual({ requestId: "reference-chosen-id", fields: ["title"] });
  const e = await apiError("/ref/app-error-own-id");
  expect(e).toEqual({ isApiError: true, code: "HTTP.APP_ERROR", status: 422, requestId: "reference-chosen-id", body: { requestId: "reference-chosen-id", fields: ["title"] } });
});

test(tag("E2E-033", "expected error: a framework error through api() keeps its code, with its ErrorResponse as body"), async () => {
  const e = await apiError("/errors/HTTP.NOT_FOUND");
  expect(e).toMatchObject({ isApiError: true, code: "HTTP.NOT_FOUND", status: 404 });
  expect(e.requestId).toMatch(UUID);
  expect(e.body).toEqual({ error: { code: "HTTP.NOT_FOUND", message: "reference error route: no such resource", requestId: e.requestId } });
});

test(tag("E2E-033", "edge case: an unknown /api path is still the framework's 404 ErrorResponse"), async () => {
  const r = await client().get("/api/e2e-033-no-such-route");
  expect(r.status).toBe(404);
  expect(r.json()).toEqual({ error: { code: "HTTP.NOT_FOUND", message: expect.any(String), requestId: expect.stringMatching(UUID) } });
});
