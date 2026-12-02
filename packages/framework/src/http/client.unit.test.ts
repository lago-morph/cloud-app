import { afterEach, describe, expect, it, vi } from "vitest";
import { tag } from "../../../../tests/support/tags.js";
import { ApiError, api } from "./client.js";

/** Stubs `fetch` with `respond`, recording each call's URL and init. */
function stubFetch(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond(url, init);
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

async function caught(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected the call to throw");
}

describe("api: successful responses", () => {
  it("calls /api<path> on the app's own origin with the session cookie and parses the JSON response", async () => {
    const calls = stubFetch(() => Response.json({ id: "n1" }));
    expect(await api("/notes/n1")).toEqual({ id: "n1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/api/notes/n1");
    expect(calls[0]!.init.method).toBe("GET");
    expect(calls[0]!.init.credentials).toBe("same-origin");
  });

  it("sends the body as JSON and appends the query", async () => {
    const calls = stubFetch(() => Response.json({ ok: true }, { status: 201 }));
    await api("/notes", { method: "POST", body: { title: "a b" }, query: { tag: "x&y", page: "2" } });
    expect(calls[0]!.url).toBe("/api/notes?tag=x%26y&page=2");
    expect(calls[0]!.init.method).toBe("POST");
    expect(new Headers(calls[0]!.init.headers).get("content-type")).toBe("application/json");
    expect(calls[0]!.init.body).toBe('{"title":"a b"}');
  });

  it("resolves undefined for a 2xx with no body", async () => {
    stubFetch(() => new Response(null, { status: 204 }));
    expect(await api("/notes/n1", { method: "DELETE" })).toBeUndefined();
    stubFetch(() => new Response("", { status: 200 }));
    expect(await api("/ping")).toBeUndefined();
  });
});

const errorBody = (code: string, message = "nope", requestId = "req-9") => ({ error: { code, message, requestId } });

describe("api: failures", () => {
  it(tag("HTTP-AC-006", "unit part: an ErrorResponse becomes ApiError with the server's code, status, message and request ID"), async () => {
    stubFetch(() => Response.json(errorBody("HTTP.NOT_FOUND", "no such note"), { status: 404 }));
    const e = await caught(api("/notes/x"));
    expect(e.code).toBe("HTTP.NOT_FOUND");
    expect(e.status).toBe(404);
    expect(e.requestId).toBe("req-9");
    expect(e.message).toBe("no such note");
    expect(e.name).toBe("ApiError");
  });

  it(tag("HTTP-AC-006", "unit part: an unreachable API throws HTTP.NETWORK_ERROR with status and requestId null"), async () => {
    stubFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    const e = await caught(api("/notes"));
    expect(e.code).toBe("HTTP.NETWORK_ERROR");
    expect(e.status).toBeNull();
    expect(e.requestId).toBeNull();
  });

  it(tag("HTTP-AC-006", "unit part: a 2xx that is not JSON throws HTTP.NETWORK_ERROR with that status, requestId null, the not-from-the-app message and the text as body"), async () => {
    const cases: [number, Response, string][] = [
      [200, new Response("<html>app shell</html>", { status: 200, headers: { "Content-Type": "text/html" } }), "<html>app shell</html>"],
      [200, new Response("{broken", { status: 200, headers: { "Content-Type": "application/json" } }), "{broken"],
      [201, new Response("created", { status: 201 }), "created"],
    ];
    for (const [status, res, text] of cases) {
      stubFetch(() => res);
      const e = await caught(api("/notes"));
      expect(e.code, String(status)).toBe("HTTP.NETWORK_ERROR");
      expect(e.status).toBe(status);
      expect(e.requestId).toBeNull();
      expect(e.message).toBe(`response did not come from the app (status ${status})`);
      expect(e.body).toBe(text);
    }
  });

  it(tag("HTTP-AC-006", "unit part: an error status without a valid ErrorResponse throws HTTP.APP_ERROR with that status and the body (JSON parsed, else text)"), async () => {
    const cases: [number, Response, unknown][] = [
      [502, new Response("<html>Bad gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } }), "<html>Bad gateway</html>"],
      [500, Response.json({ error: { code: "NOT.A_CODE", message: "m", requestId: "r" } }, { status: 500 }), { error: { code: "NOT.A_CODE", message: "m", requestId: "r" } }],
      [404, Response.json({ error: { code: "HTTP.NOT_FOUND", message: "m" } }, { status: 404 }), { error: { code: "HTTP.NOT_FOUND", message: "m" } }],
      [400, Response.json({ error: errorBody("HTTP.INVALID_INPUT").error, extra: 1 }, { status: 400 }), { error: errorBody("HTTP.INVALID_INPUT").error, extra: 1 }],
      [503, new Response(null, { status: 503 }), ""],
      [500, new Response("{broken", { status: 500, headers: { "Content-Type": "application/json" } }), "{broken"],
      [422, Response.json(["a", "b"], { status: 422 }), ["a", "b"]],
      [418, new Response("short and stout", { status: 418, headers: { "Content-Type": "text/plain" } }), "short and stout"],
    ];
    for (const [status, res, body] of cases) {
      stubFetch(() => res);
      const e = await caught(api("/notes"));
      expect(e.code, String(status)).toBe("HTTP.APP_ERROR");
      expect(e.status).toBe(status);
      expect(e.requestId).toBeNull();
      expect(e.message).toBe(`error response with status ${status}`);
      expect(e.body).toEqual(body);
    }
  });

  it(tag("HTTP-AC-006", "unit part: an app error's JSON body reaches ApiError.body, and its string requestId becomes ApiError.requestId"), async () => {
    const appBody = { message: "billing is down", retryAfter: 30, requestId: "req-app-1" };
    stubFetch(() => Response.json(appBody, { status: 502, headers: { "Content-Type": "application/problem+json" } }));
    const e = await caught(api("/invoices"));
    expect(e.code).toBe("HTTP.APP_ERROR");
    expect(e.status).toBe(502);
    expect(e.requestId).toBe("req-app-1");
    expect(e.body).toEqual(appBody);

    stubFetch(() => Response.json({ requestId: 7 }, { status: 409 }));
    expect((await caught(api("/invoices"))).requestId).toBeNull();
  });

  it(tag("HTTP-AC-006", "unit part: an ErrorResponse's parsed body is ApiError.body; an unreachable API has body null"), async () => {
    stubFetch(() => Response.json(errorBody("HTTP.CONFLICT", "full"), { status: 409 }));
    expect((await caught(api("/notes"))).body).toEqual(errorBody("HTTP.CONFLICT", "full"));
    stubFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    expect((await caught(api("/notes"))).body).toBeNull();
  });
});

describe("api: evaluator edge cases (HTTP-REQ-006 as amended, DEC-0848)", () => {
  it(tag("HTTP-AC-006", "unit part (evaluator): an error status with a JSON Content-Type and an empty body is HTTP.APP_ERROR with body \"\""), async () => {
    stubFetch(() => new Response("", { status: 500, headers: { "Content-Type": "application/json" } }));
    const e = await caught(api("/notes"));
    expect([e.code, e.status, e.requestId, e.body]).toEqual(["HTTP.APP_ERROR", 500, null, ""]);
  });

  it(tag("HTTP-AC-006", "unit part (evaluator): JSON error bodies that are not objects (null, a number, a string) are HTTP.APP_ERROR with that value as body"), async () => {
    for (const value of [null, 42, "plain"]) {
      stubFetch(() => Response.json(value, { status: 400 }));
      const e = await caught(api("/notes"));
      expect(e.code, JSON.stringify(value)).toBe("HTTP.APP_ERROR");
      expect(e.status).toBe(400);
      expect(e.requestId).toBeNull();
      expect(e.body).toEqual(value);
    }
  });

  it(tag("HTTP-AC-006", "unit part (evaluator): status bounds: 399, 400 and 599 (outside 2xx) without an ErrorResponse are HTTP.APP_ERROR"), async () => {
    stubFetch(() => Response.json({ a: 1 }, { status: 399 }));
    const e399 = await caught(api("/notes"));
    expect(e399.code).toBe("HTTP.APP_ERROR");
    for (const status of [400, 599]) {
      stubFetch(() => Response.json({ message: "m" }, { status }));
      const e = await caught(api("/notes"));
      expect([e.code, e.status, e.body], String(status)).toEqual(["HTTP.APP_ERROR", status, { message: "m" }]);
    }
  });

  it(tag("HTTP-AC-006", "unit part (evaluator): a 2xx JSON body is returned, not thrown; a 204 is undefined"), async () => {
    stubFetch(() => Response.json({ ok: true }, { status: 201 }));
    await expect(api("/notes")).resolves.toEqual({ ok: true });
    stubFetch(() => new Response(null, { status: 204 }));
    await expect(api("/notes")).resolves.toBeUndefined();
  });
});

describe("ApiError", () => {
  it("defaults to HTTP.NETWORK_ERROR with status, requestId and body null; init sets each", () => {
    const plain = new ApiError("m");
    expect([plain.code, plain.status, plain.requestId, plain.body]).toEqual(["HTTP.NETWORK_ERROR", null, null, null]);
    const full = new ApiError("m", { code: "HTTP.APP_ERROR", status: 502, requestId: "r", body: { a: 1 } });
    expect([full.code, full.status, full.requestId, full.body]).toEqual(["HTTP.APP_ERROR", 502, "r", { a: 1 }]);
  });
});
