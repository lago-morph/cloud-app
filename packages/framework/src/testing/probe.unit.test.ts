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
