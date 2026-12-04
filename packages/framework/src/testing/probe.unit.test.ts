/**
 * The observe-only probe client (PL-30, G3 Q3-15 (a); testing.d.ts `connectProbeStage`,
 * `probeTestApp`; DEC-0910, DEC-0911): `GET` and `HEAD` only, signed out (no mock sign-in, no
 * cookie or authorization header, no cookie kept), redirects not followed, and every refusal
 * before anything is sent.
 *
 * Edge cases (resources/edge-cases.md): methods in other cases (`get`, `head`) and every unsafe
 * one (`POST`, `PUT`, `PATCH`, `DELETE`) plus `OPTIONS`, which is not in the allowed pair; a body
 * on an allowed method; credential headers in any case; a URL on another origin, `//host`;
 * a redirect answer; a `Set-Cookie` answer followed by another request (no jar); any stage name
 * (production included); a missing or malformed connection. Not applicable: boundaries and
 * paging (no sizes), time (no expiry), concurrency (the client keeps no state).
 */
import { describe, expect, it } from "vitest";
import type { TestApp } from "./test-app.js";
import { PROBE_CONNECTION_ENV, PROBE_USER_AGENT, probeClientWith, probeTestApp, readProbeConnection, type ProbeConnection } from "./probe.js";

interface Sent {
  readonly url: string;
  readonly init: RequestInit;
}

function recorder(answer: () => Response = () => new Response(null, { status: 204 })) {
  const sent: Sent[] = [];
  const fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    sent.push({ url: String(input), init: init ?? {} });
    return Promise.resolve(answer());
  };
  return { sent, fetch };
}

const PROD: ProbeConnection = { target: "cloudflare", stage: "prod", baseUrl: "https://app-prod.acct.workers.dev" };

describe("probe client on a stage: GET and HEAD only, signed out", () => {
  it("sends GET by default to the stage's origin with the probe User-Agent and no redirect followed, on a production stage too", async () => {
    const { sent, fetch } = recorder();
    const probe = probeClientWith(PROD, fetch);
    const res = await probe.request("/api/__framework/health");
    expect(res.status).toBe(204);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("https://app-prod.acct.workers.dev/api/__framework/health");
    expect(sent[0]?.init.method).toBe("GET");
    expect(sent[0]?.init.redirect).toBe("manual");
    expect(new Headers(sent[0]?.init.headers).get("user-agent")).toBe(PROBE_USER_AGENT);
  });

  it("sends HEAD, and accepts the methods in any case", async () => {
    const { sent, fetch } = recorder();
    const probe = probeClientWith(PROD, fetch);
    await probe.request("/api/hello", { method: "HEAD" });
    await probe.request("/api/hello", { method: "get" as never });
    await probe.request("/api/hello", { method: "head" as never });
    expect(sent.map((s) => s.init.method)).toEqual(["HEAD", "GET", "HEAD"]);
  });

  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "post"]) {
    it(`refuses ${method} before anything is sent, naming the method, the path and why`, async () => {
      const { sent, fetch } = recorder();
      const probe = probeClientWith(PROD, fetch);
      await expect(probe.request("/api/notes", { method: method as never })).rejects.toThrow(
        new RegExp(`${method.toUpperCase()} /api/notes.*only GET and HEAD`),
      );
      expect(sent).toEqual([]);
    });
  }

  it("refuses a body, even on GET, before anything is sent", async () => {
    const { sent, fetch } = recorder();
    const probe = probeClientWith(PROD, fetch);
    await expect(probe.request("/api/hello", { body: "x" } as never)).rejects.toThrow(/body/);
    expect(sent).toEqual([]);
  });

  for (const header of ["cookie", "Cookie", "authorization", "AUTHORIZATION"]) {
    it(`refuses a ${header} header (the probe runs signed out) before anything is sent`, async () => {
      const { sent, fetch } = recorder();
      const probe = probeClientWith(PROD, fetch);
      await expect(probe.request("/api/notes", { headers: { [header]: "session=abc" } })).rejects.toThrow(/signed out/);
      expect(sent).toEqual([]);
    });
  }

  it("refuses a URL on another origin before anything is sent", async () => {
    const { sent, fetch } = recorder();
    const probe = probeClientWith(PROD, fetch);
    await expect(probe.request("https://evil.example/api/hello")).rejects.toThrow(/evil\.example/);
    await expect(probe.request("//evil.example/api/hello")).rejects.toThrow(/evil\.example/);
    expect(sent).toEqual([]);
  });

  it("keeps no cookie: a Set-Cookie answer is not sent back on the next request", async () => {
    const { sent, fetch } = recorder(() => new Response(null, { status: 200, headers: { "set-cookie": "s=1; Path=/" } }));
    const probe = probeClientWith(PROD, fetch);
    await probe.request("/api/hello");
    await probe.request("/api/hello");
    expect(sent.map((s) => new Headers(s.init.headers).get("cookie"))).toEqual([null, null]);
  });

  it("returns a redirect answer as it is, without following it", async () => {
    const { sent, fetch } = recorder(() => new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } }));
    const probe = probeClientWith(PROD, fetch);
    const res = await probe.request("/api/auth/login");
    expect(res.status).toBe(302);
    expect(sent).toHaveLength(1);
  });

  it("names the method and URL when the stage does not answer", async () => {
    const probe = probeClientWith(PROD, () => Promise.reject(new TypeError("fetch failed", { cause: new Error("ECONNREFUSED") })));
    await expect(probe.request("/api/hello")).rejects.toThrow(/GET https:\/\/app-prod\.acct\.workers\.dev\/api\/hello: no response \(fetch failed: ECONNREFUSED\)/);
  });

  it("has no sign-in member: no as(), no mock login", () => {
    const probe = probeClientWith(PROD, recorder().fetch) as unknown as Record<string, unknown>;
    expect(probe.as).toBeUndefined();
    expect(Object.keys(probe)).toEqual(["request"]);
  });
});

describe("probe connection from the probe command", () => {
  it("reads target, stage and base URL", () => {
    expect(readProbeConnection({ [PROBE_CONNECTION_ENV]: JSON.stringify(PROD) })).toEqual(PROD);
  });

  it("outside a probe run it says how to start one", () => {
    expect(() => readProbeConnection({})).toThrow(/npm run probe/);
  });

  it("a malformed connection is named", () => {
    expect(() => readProbeConnection({ [PROBE_CONNECTION_ENV]: "{nope" })).toThrow(/malformed/);
    expect(() => readProbeConnection({ [PROBE_CONNECTION_ENV]: JSON.stringify({ target: "local" }) })).toThrow(/malformed/);
  });
});

describe("probeTestApp: the same client in-process (under verify)", () => {
  function fakeApp() {
    const calls: { path: string; init: RequestInit | undefined }[] = [];
    const app = {
      request: (path: string, init?: RequestInit) => {
        calls.push({ path, init });
        return Promise.resolve(new Response("ok", { status: 200 }));
      },
    } as unknown as TestApp;
    return { app, calls };
  }

  it("passes GET and HEAD to the test app", async () => {
    const { app, calls } = fakeApp();
    const probe = probeTestApp(app);
    expect((await probe.request("/api/hello")).status).toBe(200);
    await probe.request("/api/hello", { method: "HEAD", headers: { accept: "application/json" } });
    expect(calls.map((c) => c.init?.method)).toEqual(["GET", "HEAD"]);
    expect(new Headers(calls[1]?.init?.headers).get("accept")).toBe("application/json");
  });

  it("refuses the same requests as on a stage, before the test app sees them", async () => {
    const { app, calls } = fakeApp();
    const probe = probeTestApp(app);
    await expect(probe.request("/api/notes", { method: "POST" as never })).rejects.toThrow(/only GET and HEAD/);
    await expect(probe.request("/api/notes", { headers: { cookie: "s=1" } })).rejects.toThrow(/signed out/);
    await expect(probe.request("/api/notes", { body: "{}" } as never)).rejects.toThrow(/body/);
    expect(calls).toEqual([]);
  });
});

/**
 * Evaluator's cases (WP-12 test-case author, written from PL-30, G3 Q3-15 (a), testing.d.ts and
 * cli.md, not from the implementation). Edge cases added to the list above: credential headers
 * given as a `Headers` object or as tuples; other origins spelt with backslashes, and the stage's
 * host over another scheme; dot segments and percent-encoding in the path; a same-origin redirect
 * (also returned, not followed); an empty-string body; the in-process form refusing what the stage
 * form refuses (`OPTIONS`, `DELETE` in lower case, `authorization`) and accepting methods in any case.
 */
describe("evaluator: probe client edge cases", () => {
  it("refuses credential headers however they are given (Headers object, tuples, mixed case)", async () => {
    const { sent, fetch } = recorder();
    const probe = probeClientWith(PROD, fetch);
    await expect(probe.request("/api/notes", { headers: new Headers({ Cookie: "s=1" }) })).rejects.toThrow(/signed out.*cookie/);
    await expect(probe.request("/api/notes", { headers: [["Authorization", "Bearer x"]] })).rejects.toThrow(/signed out.*authorization/);
    await expect(probe.request("/api/notes", { headers: [["accept", "*/*"], ["cOoKiE", "s=1"]] })).rejects.toThrow(/signed out/);
    expect(sent).toEqual([]);
  });

  it("refuses another origin spelt with backslashes, and the stage's host over another scheme", async () => {
    const { sent, fetch } = recorder();
    const probe = probeClientWith(PROD, fetch);
    await expect(probe.request("\\\\evil.example/api/hello")).rejects.toThrow(/evil\.example/);
    await expect(probe.request("/\\evil.example/api/hello")).rejects.toThrow(/evil\.example/);
    await expect(probe.request("http://app-prod.acct.workers.dev/api/hello")).rejects.toThrow(/not the app's origin/);
    expect(sent).toEqual([]);
  });

  it("stays on the stage's origin for paths with dot segments and percent-encoding", async () => {
    const { sent, fetch } = recorder();
    const probe = probeClientWith(PROD, fetch);
    await probe.request("/api/../api/%2e%2e/hello");
    expect(sent).toHaveLength(1);
    expect(new URL(sent[0]?.url ?? "").origin).toBe("https://app-prod.acct.workers.dev");
  });

  it("returns a same-origin redirect as it is too (no redirect is followed)", async () => {
    const { sent, fetch } = recorder(() => new Response(null, { status: 307, headers: { location: "/api/other" } }));
    const probe = probeClientWith(PROD, fetch);
    const res = await probe.request("/api/hello");
    expect(res.status).toBe(307);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.init.redirect).toBe("manual");
  });

  it("refuses an empty-string body (a body, even an empty one)", async () => {
    const { sent, fetch } = recorder();
    const probe = probeClientWith(PROD, fetch);
    await expect(probe.request("/api/hello", { body: "" } as never)).rejects.toThrow(/body/);
    expect(sent).toEqual([]);
  });

  it("in-process: refuses OPTIONS, delete and authorization, and accepts get/head in any case, before the test app sees anything", async () => {
    const calls: (RequestInit | undefined)[] = [];
    const app = {
      request: (_path: string, init?: RequestInit) => {
        calls.push(init);
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    } as unknown as TestApp;
    const probe = probeTestApp(app);
    await expect(probe.request("/api/notes", { method: "OPTIONS" as never })).rejects.toThrow(/OPTIONS \/api\/notes.*only GET and HEAD/);
    await expect(probe.request("/api/notes", { method: "delete" as never })).rejects.toThrow(/DELETE \/api\/notes.*only GET and HEAD/);
    await expect(probe.request("/api/notes", { headers: { Authorization: "Bearer x" } })).rejects.toThrow(/signed out/);
    expect(calls).toEqual([]);
    await probe.request("/api/hello", { method: "get" as never });
    await probe.request("/api/hello", { method: "head" as never });
    expect(calls.map((c) => c?.method)).toEqual(["GET", "HEAD"]);
  });
});

/**
 * Method-override headers are refused (WP-12 evaluation N-5, bead ca-cvw.40, DEC-0975): a GET
 * carrying one could become a write on an app that installs method-override middleware. Edge
 * cases: each of the three common names (`X-HTTP-Method-Override`, `X-HTTP-Method`,
 * `X-Method-Override`) in any case, given as a record, a `Headers` object or tuples, with any value
 * (`GET` too, and empty); on HEAD as on GET; on a stage and in-process; nothing is sent; other
 * headers still go. Not applicable: boundaries, paging, time, concurrency (no state).
 */
describe("probe client refuses method-override headers (N-5)", () => {
  const names = ["X-HTTP-Method-Override", "x-http-method", "X-METHOD-OVERRIDE"];
  for (const name of names) {
    it(`refuses ${name} on a stage before anything is sent`, async () => {
      const { sent, fetch } = recorder();
      const probe = probeClientWith(PROD, fetch);
      await expect(probe.request("/api/notes", { headers: { [name]: "DELETE" } })).rejects.toThrow(
        new RegExp(`GET /api/notes refused: .*${name.toLowerCase()}`),
      );
      await expect(probe.request("/api/notes", { method: "HEAD", headers: new Headers({ [name]: "GET" }) })).rejects.toThrow(/HEAD \/api\/notes refused/);
      await expect(probe.request("/api/notes", { headers: [["accept", "*/*"], [name, ""]] })).rejects.toThrow(/refused/);
      expect(sent).toEqual([]);
    });
  }

  it("in-process: refuses a method-override header before the test app sees it", async () => {
    const calls: (RequestInit | undefined)[] = [];
    const app = {
      request: (_path: string, init?: RequestInit) => {
        calls.push(init);
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    } as unknown as TestApp;
    const probe = probeTestApp(app);
    for (const name of names) {
      await expect(probe.request("/api/notes", { headers: { [name]: "POST" } })).rejects.toThrow(/refused/);
    }
    expect(calls).toEqual([]);
  });

  it("still sends other headers", async () => {
    const { sent, fetch } = recorder();
    await probeClientWith(PROD, fetch).request("/api/hello", { headers: { accept: "application/json", "x-request-id": "r1" } });
    expect(new Headers(sent[0]?.init.headers).get("x-request-id")).toBe("r1");
  });
});
