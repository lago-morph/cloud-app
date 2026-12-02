/**
 * `localTestControls` (testing.d.ts; CORE-REQ-009, DEC-0881): the e2e helper over the local
 * server's test controls, with a recording fake `fetch`. Against a real `dev` server it is covered by
 * E2E-049 (tests/compliance/e2e/E2E-049-test-controls.spec.ts).
 *
 * Edge cases (resources/edge-cases.md): a base URL on another host, on https, with a path, or not
 * a URL (refused before anything is sent); 127.0.0.1 and [::1] (allowed); a 404 (a server without
 * controls: a deployed stage or an older framework); an error envelope; a Date and a number for
 * `set`; a negative step (refused before sending); no seed and an empty seed.
 * Added by the WP-08 evaluator (from CORE-REQ-009 and testing.d.ts `localTestControls`): base
 * URLs that only look local (a loopback name as a subdomain, as userinfo, after a backslash or a
 * fragment; `localhost.`; 0.0.0.0; an IPv4-mapped IPv6 loopback; another scheme; no scheme) are
 * refused before sending; a redirect from the server is never followed (it would let a local URL
 * lead elsewhere).
 */
import { describe, expect, it } from "vitest";
import { tag } from "../../../../tests/support/tags.js";
import { createLocalTestControls, localTestControls } from "./controls.js";

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: unknown;
}

function fakeFetch(respond: (s: Sent) => Response = () => Response.json({ now: 42 })) {
  const sent: Sent[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const s: Sent = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    sent.push(s);
    return respond(s);
  };
  return { sent, fetch };
}

describe("localTestControls", () => {
  it(tag("CORE-AC-010", "refuses, before sending anything, a base URL that is not the local dev server"), () => {
    for (const url of ["https://notes-test-a.example.workers.dev", "http://example.com:5173", "https://localhost:5173", "not a url", "http://10.0.0.5:5173"]) {
      const { sent, fetch } = fakeFetch();
      expect(() => createLocalTestControls(url, fetch), url).toThrow(/only.*local `dev` server/);
      expect(sent).toEqual([]);
    }
    expect(() => localTestControls("https://notes-prod.example.workers.dev")).toThrow(/only.*local `dev` server/);
  });

  it(tag("CORE-AC-010", "refuses, before sending anything, base URLs that only look like the local server"), () => {
    for (const url of [
      "http://localhost.evil.example:5173",
      "http://127.0.0.1.nip.io:5173",
      "http://localhost@evil.example:5173",
      "http://localhost:5173@evil.example/",
      "http://evil.example\\@localhost:5173",
      "http://evil.example#@localhost:5173",
      "http://localhost.:5173",
      "http://0.0.0.0:5173",
      "http://[::ffff:127.0.0.1]:5173",
      "ws://localhost:5173",
      "file:///localhost",
      "//localhost:5173",
      "localhost:5173",
    ]) {
      const { sent, fetch } = fakeFetch();
      expect(() => createLocalTestControls(url, fetch), url).toThrow(/only.*local `dev` server/);
      expect(sent, url).toEqual([]);
    }
  });

  it(tag("CORE-AC-010", "never follows a redirect: it asks fetch not to, and a 3xx answer rejects without a second request"), async () => {
    const inits: (RequestInit | undefined)[] = [];
    const urls: string[] = [];
    const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      urls.push(String(input));
      inits.push(init);
      return new Response(null, { status: 302, headers: { location: "https://notes-prod.example.workers.dev/api/__framework/test/reset" } });
    };
    const controls = createLocalTestControls("http://localhost:5173", fetch);
    await expect(controls.resetState()).rejects.toThrow(/302/);
    await expect(controls.clock.advance(1)).rejects.toThrow(/302/);
    await expect(controls.clock.now()).rejects.toThrow(/302/);
    expect(urls).toHaveLength(3);
    for (const url of urls) expect(url.startsWith("http://localhost:5173/api/__framework/test/"), url).toBe(true);
    for (const init of inits) expect(init?.redirect).toBe("manual");
  });

  it("accepts localhost, 127.0.0.1 and [::1] on any port, and ignores a trailing path", async () => {
    for (const url of ["http://localhost:5173", "http://127.0.0.1:9000/", "http://[::1]:4000/app/"]) {
      const { sent, fetch } = fakeFetch();
      await createLocalTestControls(url, fetch).clock.now();
      expect(sent[0]?.url).toBe(`${new URL(url).origin}/api/__framework/test/clock`);
    }
  });

  it(tag("CORE-AC-010", "clock calls: now reads, advance/set/useRealTime post one operation with the app's Origin, each resolving to the server's time"), async () => {
    const { sent, fetch } = fakeFetch();
    const controls = createLocalTestControls("http://localhost:5173", fetch);
    expect(await controls.clock.now()).toBe(42);
    expect(await controls.clock.advance(1_000)).toBe(42);
    expect(await controls.clock.set(Date.UTC(2030, 0, 1))).toBe(42);
    expect(await controls.clock.set(new Date(Date.UTC(2031, 0, 1)))).toBe(42);
    expect(await controls.clock.useRealTime()).toBe(42);
    expect(sent.map((s) => [s.method, s.body])).toEqual([
      ["GET", undefined],
      ["POST", { advance: 1_000 }],
      ["POST", { set: Date.UTC(2030, 0, 1) }],
      ["POST", { set: Date.UTC(2031, 0, 1) }],
      ["POST", { real: true }],
    ]);
    for (const s of sent.slice(1)) {
      expect(s.headers.get("origin")).toBe("http://localhost:5173");
      expect(s.headers.get("content-type")).toBe("application/json");
    }
    for (const s of sent) expect(s.headers.get("user-agent")).toMatch(/prototype-framework/);
  });

  it("refuses a negative or non-finite step and an invalid Date before sending", async () => {
    const { sent, fetch } = fakeFetch();
    const controls = createLocalTestControls("http://localhost:5173", fetch);
    await expect(controls.clock.advance(-1)).rejects.toThrow(/forward only/);
    await expect(controls.clock.advance(Number.NaN)).rejects.toThrow(/finite/);
    await expect(controls.clock.set(new Date("nope"))).rejects.toThrow(/finite/);
    expect(sent).toEqual([]);
  });

  it(tag("CORE-AC-010", "resetState posts the seed (or an empty body) to the reset route"), async () => {
    const { sent, fetch } = fakeFetch(() => Response.json({ seeded: {} }));
    const controls = createLocalTestControls("http://localhost:5173", fetch);
    await controls.resetState();
    await controls.resetState({ seed: { notes: [{ id: "x", title: "t" }] } });
    expect(sent.map((s) => [s.method, s.url, s.body])).toEqual([
      ["POST", "http://localhost:5173/api/__framework/test/reset", {}],
      ["POST", "http://localhost:5173/api/__framework/test/reset", { seed: { notes: [{ id: "x", title: "t" }] } }],
    ]);
  });

  it(tag("CORE-AC-010", "a 404 says the server has no test controls (a deployed stage refuses them)"), async () => {
    const { fetch } = fakeFetch(() => new Response("not found", { status: 404 }));
    const controls = createLocalTestControls("http://localhost:5173", fetch);
    await expect(controls.clock.now()).rejects.toThrow(/no test controls.*only on the local `dev` server/);
    await expect(controls.resetState()).rejects.toThrow(/no test controls/);
  });

  it("an error response names the method, path, status, code and message", async () => {
    const { fetch } = fakeFetch(() => Response.json({ error: { code: "HTTP.INVALID_INPUT", message: "seed: unknown table key \"x\"", requestId: "r1" } }, { status: 400 }));
    const controls = createLocalTestControls("http://localhost:5173", fetch);
    await expect(controls.resetState({ seed: { x: [] } })).rejects.toThrow(/POST \/api\/__framework\/test\/reset.*400.*HTTP\.INVALID_INPUT.*unknown table key/);
  });
});
