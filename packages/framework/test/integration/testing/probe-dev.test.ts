/**
 * `connectProbeStage()` against a real local `dev` server (PL-30, G3 Q3-15 (a); testing.d.ts;
 * cli.md §2 "probe"; DEC-0910, DEC-0911): the connection `probe --target local` passes in
 * `PROTOTYPE_FRAMEWORK_PROBE_CONNECTION`, `GET` and `HEAD` answered by the app, signed out (a
 * cookie from an answer is not sent back), and every refusal made before anything reaches the
 * server, shown against a port where nothing listens: a sent request would fail with "no
 * response" instead. Untagged: the CLI criterion (CLI-AC-010) is evidenced by `probe` itself.
 *
 * Edge cases: each unsafe method and `OPTIONS`; a body; cookie and authorization headers; another
 * origin; a stage named like production (any name is accepted); a missing and a malformed
 * connection; the server not answering. Not applicable: sizes, paging, time, concurrency.
 */
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { connectProbeStage, type ProbeClient } from "../../../src/testing/index.js";
import { devFixtureFiles, makeTempApp, requireBuiltFramework, startDev, type DevServer, type TempApp } from "../core/harness/harness.js";

const CONNECTION_ENV = "PROTOTYPE_FRAMEWORK_PROBE_CONNECTION";

let app: TempApp | undefined;
let devStart: Promise<DevServer> | undefined;
/** Starts `dev` on first use, so a failing start fails each test rather than skipping them. */
function server(): Promise<DevServer> {
  requireBuiltFramework();
  devStart ??= makeTempApp(devFixtureFiles({ name: "probesuite" })).then((a) => {
    app = a;
    return startDev(a.dir);
  });
  return devStart;
}
let before: string | undefined;
beforeAll(() => {
  before = process.env[CONNECTION_ENV];
});
afterEach(() => {
  if (before === undefined) delete process.env[CONNECTION_ENV];
  else process.env[CONNECTION_ENV] = before;
});
afterAll(async () => {
  await devStart?.then((d) => d.stop(), () => undefined);
  await app?.remove();
}, 60_000);

const connect = (target: string, stage: string, baseUrl: string): Promise<ProbeClient> => {
  process.env[CONNECTION_ENV] = JSON.stringify({ target, stage, baseUrl });
  return connectProbeStage();
};

async function closedPort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

describe("connectProbeStage against the local dev server", { timeout: 300_000 }, () => {
  it("GET and HEAD reach the app signed out", async () => {
    const dev = await server();
    const probe = await connect("local", "local", dev.baseUrl);
    // (The fixture declares `unsetSecret` with no value, so its health route answers 500 by design.)
    expect((await probe.request("/api/auth/me")).status).toBe(200);
    const whoami = await probe.request("/api/whoami");
    expect(whoami.status).toBe(200);
    expect(await whoami.json()).toEqual({ level: "anonymous" });
    const head = await probe.request("/api/whoami", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  it("refuses unsafe methods, bodies, credential headers and other origins before anything is sent; any stage name is accepted", async () => {
    const port = await closedPort();
    // A production-like stage name: the probe accepts any stage. Nothing listens on the port, so a
    // request that was sent would fail with "no response", never with a refusal.
    const probe = await connect("cloudflare", "prod", `http://127.0.0.1:${port}`);
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      await expect(probe.request("/api/notes", { method: method as never }), method).rejects.toThrow(new RegExp(`${method} /api/notes refused: the probe client sends only GET and HEAD`));
    }
    await expect(probe.request("/api/notes", { body: "{}" } as never)).rejects.toThrow(/refused: a probe request has no body/);
    await expect(probe.request("/api/notes", { headers: { cookie: "s=1" } })).rejects.toThrow(/signed out/);
    await expect(probe.request("/api/notes", { headers: { authorization: "Bearer x" } })).rejects.toThrow(/signed out/);
    await expect(probe.request("https://evil.example/api/hello")).rejects.toThrow(/evil\.example/);
    await expect(probe.request("/api/hello")).rejects.toThrow(/GET http:\/\/127\.0\.0\.1:\d+\/api\/hello: no response/);
  });

  it("keeps no cookie and follows no redirect", async () => {
    const seen: (string | undefined)[] = [];
    const stub = createHttpServer((req, res) => {
      seen.push(req.headers.cookie);
      if (req.url === "/redirect") {
        res.writeHead(302, { location: "/elsewhere" });
        res.end();
        return;
      }
      res.writeHead(200, { "set-cookie": "session=abc; Path=/", "content-type": "text/plain" });
      res.end("ok");
    });
    await new Promise<void>((r) => stub.listen(0, "127.0.0.1", () => r()));
    try {
      const port = (stub.address() as { port: number }).port;
      const probe = await connect("cloudflare", "prod", `http://127.0.0.1:${port}`);
      await probe.request("/a");
      await probe.request("/b");
      const redirect = await probe.request("/redirect");
      expect(redirect.status).toBe(302);
      expect(seen, "no cookie sent back, and /elsewhere never requested").toEqual([undefined, undefined, undefined]);
    } finally {
      await new Promise<void>((r) => stub.close(() => r()));
    }
  });

  it("outside a probe run it says how to start one; a malformed connection is named", async () => {
    delete process.env[CONNECTION_ENV];
    await expect(connectProbeStage()).rejects.toThrow(/npm run probe/);
    process.env[CONNECTION_ENV] = "{not json";
    await expect(connectProbeStage()).rejects.toThrow(/malformed/);
  });
});
