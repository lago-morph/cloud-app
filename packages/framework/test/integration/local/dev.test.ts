/**
 * The local target as the owner runs it: `npx <package> dev` and `reset-local` on a fixture
 * app (LOCAL-REQ-002, LOCAL-REQ-004). Fixture layer: `test/fixtures/local/app`.
 */
import { createServer, type AddressInfo, type Server } from "node:net";
import { networkInterfaces } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
// The compiled package, as the CLI binary runs it (DEC-0111): the fixture app's build loads the
// framework from dist/, and a second copy of the framework from src/ would not share its config keys.
import { devCommand } from "../../../dist/cli/commands/dev.js";
import { realDevDeps } from "../../../dist/cli/dev/runtime.js";
import { captureIo } from "../../../dist/cli/io.test-support.js";
import { FixtureApp } from "../../fixtures/support/app.js";
import { canConnect, http, listeningSockets, startDev, type DevServer } from "../../fixtures/support/dev.js";

const TIMEOUT = 900_000;

describe("dev picks no port before binding it (MIG-AC-002 root cause, 2026-10-20-mig-ac-002-workerd-crash.md)", () => {
  let app: FixtureApp | undefined;
  const held: Server[] = [];

  afterAll(async () => {
    for (const s of held) await new Promise<void>((resolve) => s.close(() => resolve()));
    await app?.dispose();
  });

  it(
    "serves even when every port freePort returns is taken by another socket before dev binds it",
    async () => {
      app = await FixtureApp.create({ layers: ["apps/base", "local/app"] });
      // Three ports picked the way dev's former `freePort` picked them (listen on port 0, read the
      // port, close), each then held by another listening socket: the state when another process
      // takes a picked port before the server binds it (record F2). A dev that still picks its
      // client, Worker and inspector ports gets exactly these through `freePort`; a dev that lets
      // each server bind port 0 itself never gets a port that is in use.
      const heldPorts: number[] = [];
      for (let i = 0; i < 3; i++) {
        const pick = createServer();
        await new Promise<void>((resolve) => pick.listen(0, "127.0.0.1", () => resolve()));
        const port = (pick.address() as AddressInfo).port;
        await new Promise<void>((resolve) => pick.close(() => resolve()));
        const holder = createServer((socket) => socket.destroy());
        await new Promise<void>((resolve, reject) => {
          holder.once("error", reject);
          holder.listen(port, "127.0.0.1", () => resolve());
        });
        held.push(holder);
        heldPorts.push(port);
      }
      let next = 0;
      const freePort = async (): Promise<number> => heldPorts[next++ % heldPorts.length] ?? 0;
      let stop!: () => void;
      const stopped = new Promise<void>((resolve) => (stop = resolve));
      const deps = { ...realDevDeps(), freePort, stopRequested: () => stopped };
      const io = captureIo(app.dir);
      let finished: number | Error | undefined;
      const running = devCommand(deps)([], io).then(
        (code) => (finished = code),
        (error: unknown) => (finished = error instanceof Error ? error : new Error(String(error))),
      );
      const deadline = Date.now() + 240_000;
      let port: number | undefined;
      while (port === undefined && finished === undefined && Date.now() < deadline) {
        const m = /http:\/\/localhost:(\d+)/.exec(io.out);
        if (m) port = Number(m[1]);
        else await new Promise((r) => setTimeout(r, 200));
      }
      try {
        expect(finished, `dev ended before serving:\n${String(finished)}\n${io.out}\n${io.err}`).toBeUndefined();
        expect(port, `dev printed no URL in time:\n${io.out}\n${io.err}`).toBeDefined();
        expect(heldPorts, "dev was served on a port another socket holds").not.toContain(port);
        const hello = await http(port ?? 0, "/api/hello");
        expect(hello.status, hello.body).toBe(200);
        expect(JSON.parse(hello.body)).toEqual({ greeting: "hello" });
      } finally {
        stop();
        await running;
      }
      expect(finished, io.err).toBe(0);
    },
    TIMEOUT,
  );
});

describe("local state (LOCAL-REQ-002)", () => {
  let app: FixtureApp | undefined;

  afterAll(async () => {
    await app?.dispose();
  });

  it(
    tag("LOCAL-AC-002", "persistence clause: SQL, KV and file data survive a restart of dev, and reset-local clears them"),
    async () => {
      app = await FixtureApp.create({ layers: ["apps/base", "local/app"] });
      const read = async (dev: DevServer): Promise<unknown> => {
        const res = await http(dev.port, "/api/state");
        expect(res.status, res.body).toBe(200);
        return JSON.parse(res.body);
      };

      let dev = await startDev(app);
      try {
        const write = await http(dev.port, "/api/state", { method: "POST", headers: { origin: dev.origin } });
        expect(write.status, write.body).toBe(204);
        expect(await read(dev)).toEqual({ rows: 1, kv: "kept", file: "kept" });
      } finally {
        await dev.process.stop();
      }

      dev = await startDev(app);
      try {
        expect(await read(dev), "data did not survive a restart of dev").toEqual({ rows: 1, kv: "kept", file: "kept" });
      } finally {
        await dev.process.stop();
      }

      const reset = await app.cli(["reset-local"]);
      expect(reset.code, reset.output).toBe(0);

      dev = await startDev(app);
      try {
        expect(await read(dev), "reset-local did not clear local data").toEqual({ rows: 0, kv: null, file: null });
      } finally {
        await dev.process.stop();
      }
    },
    TIMEOUT,
  );
});

describe("local test controls under dev, on workerd (CORE-REQ-009)", () => {
  let app: FixtureApp | undefined;
  let dev: DevServer | undefined;

  beforeAll(async () => {
    app = await FixtureApp.create({ layers: ["apps/base", "local/app"] });
    dev = await startDev(app);
  }, TIMEOUT);

  afterAll(async () => {
    await dev?.process.stop();
    await app?.dispose();
  });

  const json = async (path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    if (dev === undefined) throw new Error("dev did not start");
    const res = await http(dev.port, path, body === undefined ? {} : { method: "POST", headers: { origin: dev.origin, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: res.body === "" ? {} : (JSON.parse(res.body) as Record<string, unknown>) };
  };

  it(tag("CORE-AC-010", "the clock routes move c.var.clock in the Worker, and a session ends when the clock passes its lifetime"), async () => {
    const appNow = async (): Promise<number> => (await json("/api/clock")).body["now"] as number;
    expect(Math.abs((await appNow()) - Date.now())).toBeLessThan(60_000);
    const set = await json("/api/__framework/test/clock", { set: Date.UTC(2030, 0, 1) });
    expect(set.status).toBe(200);
    expect(Math.abs((await appNow()) - Date.UTC(2030, 0, 1))).toBeLessThan(60_000);
    expect(Math.abs(((await json("/api/__framework/test/clock")).body["now"] as number) - Date.UTC(2030, 0, 1))).toBeLessThan(60_000);
    expect((await json("/api/__framework/test/clock", { real: true })).status).toBe(200);

    if (dev === undefined) return;
    const login = await http(dev.port, "/api/auth/mock-login", {
      method: "POST",
      headers: { origin: dev.origin, "content-type": "application/json" },
      body: JSON.stringify({ level: "user", id: "u_clocktest" }),
    });
    expect(login.status, login.body).toBe(204);
    const cookie = (([] as string[]).concat(login.headers["set-cookie"] ?? []).find((c) => c.startsWith("session_local=")) ?? "").split(";")[0] ?? "";
    const whoami = async (): Promise<unknown> => JSON.parse((await http(dev?.port ?? 0, "/api/whoami", { headers: { cookie } })).body);
    expect(await whoami()).toMatchObject({ level: "user", id: "u_clocktest" });
    expect((await json("/api/__framework/test/clock", { advance: 12 * 60 * 60 * 1000 + 60_000 })).status).toBe(200);
    expect(await whoami()).toEqual({ level: "anonymous" });
    expect((await json("/api/__framework/test/clock", { real: true })).status).toBe(200);
    expect(await whoami()).toMatchObject({ level: "user", id: "u_clocktest" });
  });

  it(tag("CORE-AC-010", "reset clears SQL, KV and files in the running Worker without a restart, and a seed is what the app then reads"), async () => {
    expect((await json("/api/state", {})).status).toBe(204);
    expect((await json("/api/state")).body).toEqual({ rows: 1, kv: "kept", file: "kept" });
    const reset = await json("/api/__framework/test/reset", {});
    expect(reset.status, JSON.stringify(reset.body)).toBe(200);
    expect((await json("/api/state")).body).toEqual({ rows: 0, kv: null, file: null });
    const seeded = await json("/api/__framework/test/reset", { seed: { items: [{ id: "6f9619ff-8b86-4011-b42d-00c04fc964ff", title: "persisted-row", createdAt: 0 }] } });
    expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
    expect(seeded.body).toEqual({ seeded: { items: 1 } });
    expect((await json("/api/state")).body).toEqual({ rows: 1, kv: null, file: null });
    expect((await json("/api/__framework/test/reset", {})).status).toBe(200);
  });

  // Added by the WP-08 evaluator, from DEC-0879 "Access" and AUTH-REQ-007's purpose: the local
  // server listens on loopback, but any site the developer visits can send it an anonymous
  // cross-site POST (`text/plain`, no preflight; a DNS-rebound name also carries a foreign Origin).
  // The controls must refuse a POST whose Origin is not the local server's, or that has none.
  it(tag("CORE-AC-010", "a reset or clock POST from another origin, or with no Origin, is refused (AUTH.REQUEST_FORGERY) and changes nothing"), async () => {
    if (dev === undefined) throw new Error("dev did not start");
    const port = dev.port;
    expect((await json("/api/state", {})).status).toBe(204);
    expect((await json("/api/__framework/test/clock", { real: true })).status).toBe(200);
    const attempts: { path: string; body: string; headers: Record<string, string> }[] = [];
    for (const headers of [{ origin: "http://evil.example", "content-type": "text/plain" }, { "content-type": "text/plain" }]) {
      attempts.push({ path: "/api/__framework/test/reset", body: "{}", headers });
      attempts.push({ path: "/api/__framework/test/clock", body: JSON.stringify({ set: Date.UTC(2001, 0, 1) }), headers });
    }
    for (const { path, body, headers } of attempts) {
      const res = await http(port, path, { method: "POST", headers, body });
      expect(res.status, `${path} ${JSON.stringify(headers)}: ${res.body}`).toBe(403);
      expect((JSON.parse(res.body) as { error: { code: string } }).error.code).toBe("AUTH.REQUEST_FORGERY");
    }
    expect((await json("/api/state")).body).toMatchObject({ rows: 1, kv: "kept", file: "kept" });
    expect(Math.abs(((await json("/api/clock")).body["now"] as number) - Date.now())).toBeLessThan(60_000);
    expect((await json("/api/__framework/test/reset", {})).status).toBe(200);
  });

  // Added by the WP-08 evaluator at re-evaluation (DEC-0883): the fix probed as an attacker would.
  // Origins: none, `null`, a different port, 127.0.0.1 for localhost, a local-looking suffix, a
  // trailing slash, upper case, a DNS-rebound Host with its own Origin; every content type a page
  // can send without a preflight, and JSON; other methods; GET with operations in the query; path
  // spellings that might route to a control while missing the origin-rule prefix. None may change
  // the data or the clock; the controls still work for localTestControls with the right origin.
  it(tag("CORE-AC-010", "attacker probes: no origin, method, content type, query or path spelling changes the data or the clock; localTestControls still works"), async () => {
    if (dev === undefined) throw new Error("dev did not start");
    const { port, origin } = dev;
    expect((await json("/api/state", {})).status).toBe(204);
    expect((await json("/api/__framework/test/clock", { real: true })).status).toBe(200);
    const unchanged = async (what: string): Promise<void> => {
      expect((await json("/api/state")).body, what).toMatchObject({ rows: 1, kv: "kept", file: "kept" });
      expect(Math.abs(((await json("/api/clock")).body["now"] as number) - Date.now()), what).toBeLessThan(60_000);
    };
    const badOrigins: (string | undefined)[] = [
      undefined,
      "null",
      `http://localhost:${String(port + 1)}`,
      `http://127.0.0.1:${String(port)}`,
      `http://[::1]:${String(port)}`,
      `${origin}.evil.example`,
      `${origin}/`,
      origin.toUpperCase(),
      `https://localhost:${String(port)}`,
    ];
    const bodies: [string, string][] = [
      ["text/plain", "{}"],
      ["application/x-www-form-urlencoded", "seed=x"],
      ["multipart/form-data; boundary=b", "--b\r\nContent-Disposition: form-data; name=\"x\"\r\n\r\n1\r\n--b--\r\n"],
      ["application/json", "{}"],
    ];
    for (const bad of badOrigins) {
      for (const [type, body] of bodies) {
        for (const [path, payload] of [["/api/__framework/test/reset", body], ["/api/__framework/test/clock", type === "application/json" ? JSON.stringify({ set: Date.UTC(2001, 0, 1) }) : body]] as const) {
          const headers: Record<string, string> = { "content-type": type };
          if (bad !== undefined) headers["origin"] = bad;
          const res = await http(port, path, { method: "POST", headers, body: payload });
          expect(res.status, `${path} origin=${String(bad)} ${type}: ${res.body}`).toBe(403);
          expect((JSON.parse(res.body) as { error: { code: string } }).error.code).toBe("AUTH.REQUEST_FORGERY");
        }
      }
    }
    // A DNS-rebound name: the attacker's Host and its matching Origin.
    const rebound = await http(port, "/api/__framework/test/reset", { method: "POST", host: "127.0.0.1", headers: { host: `evil.example:${String(port)}`, origin: `http://evil.example:${String(port)}`, "content-type": "text/plain" }, body: "{}" });
    expect(rebound.status, rebound.body).toBe(403);
    await unchanged("after cross-origin POSTs");

    // Other methods, with the right origin too: never a success.
    for (const method of ["PUT", "DELETE", "PATCH"]) {
      for (const path of ["/api/__framework/test/reset", "/api/__framework/test/clock"]) {
        for (const headers of [{ origin: "http://evil.example", "content-type": "text/plain" }, { origin, "content-type": "application/json" }]) {
          const res = await http(port, path, { method, headers, body: JSON.stringify({ set: Date.UTC(2001, 0, 1) }) });
          expect(res.status >= 400, `${method} ${path} ${headers.origin}: ${String(res.status)} ${res.body}`).toBe(true);
        }
      }
    }
    await unchanged("after PUT, DELETE and PATCH");

    // GET has no side effects, whatever the query says.
    for (const path of ["/api/__framework/test/reset", "/api/__framework/test/reset?seed=x", "/api/__framework/test/clock?set=0", "/api/__framework/test/clock?advance=86400000"]) {
      const res = await http(port, path, { headers: { origin: "http://evil.example" } });
      // The clock read answers 200; the reset route has no GET (404 or 405). The state check below is what counts.
      expect(path.includes("/clock") ? res.status === 200 : res.status === 404 || res.status === 405, `GET ${path}: ${String(res.status)}`).toBe(true);
    }
    await unchanged("after GETs");

    // Path spellings, from another origin: none may reach a control.
    for (const path of [
      "/api/__framework/test//reset",
      "/api/__framework//test/reset",
      "/api//__framework/test/reset",
      "/api/__framework/test/reset/",
      "/api/__framework/test/./reset",
      "/api/__framework/x/../test/reset",
      "/api/__framework/test/%72eset",
      "/api/%5F%5Fframework/test/reset",
      "/api/__framework/%74est/reset",
      "/API/__framework/test/reset",
      "/api/__framework/test/reset?x=1",
      "/api/__framework/test/reset#x",
    ]) {
      const res = await http(port, path, { method: "POST", headers: { origin: "http://evil.example", "content-type": "text/plain" }, body: "{}" });
      // Any refusal will do (403, 404, or the server's 400 for a raw `#`); the state check below is what counts.
      expect(res.status >= 400 && res.status < 500, `POST ${path}: ${String(res.status)} ${res.body}`).toBe(true);
    }
    await unchanged("after path spellings");

    // The helper, with the server's own origin, still works.
    const { localTestControls } = await import("../../../dist/testing/controls.js");
    const controls = localTestControls(origin);
    expect(Math.abs((await controls.clock.set(Date.UTC(2030, 0, 1))) - Date.UTC(2030, 0, 1))).toBeLessThan(60_000);
    expect(Math.abs((await controls.clock.useRealTime()) - Date.now())).toBeLessThan(60_000);
    await controls.resetState();
    expect((await json("/api/state")).body).toEqual({ rows: 0, kv: null, file: null });
  });
});

describe("consistent local origin (LOCAL-REQ-004)", () => {
  let app: FixtureApp | undefined;
  let dev: DevServer | undefined;

  beforeAll(async () => {
    app = await FixtureApp.create({ layers: ["apps/base", "local/app"] });
    dev = await startDev(app);
  }, TIMEOUT);

  afterAll(async () => {
    await dev?.process.stop();
    await app?.dispose();
  });

  it(tag("LOCAL-AC-004", "login and API calls work at http://localhost:<port>"), async () => {
    expect(dev).toBeDefined();
    if (dev === undefined) return;
    expect(dev.origin).toMatch(/^http:\/\/localhost:\d+$/);

    const hello = await http(dev.port, "/api/hello");
    expect(hello.status).toBe(200);
    expect(JSON.parse(hello.body)).toEqual({ greeting: "hello" });

    const login = await http(dev.port, "/api/auth/mock-login", {
      method: "POST",
      headers: { origin: dev.origin, "content-type": "application/json" },
      body: JSON.stringify({ level: "user", id: "u_localorigintest", displayName: "Local Tester" }),
    });
    expect(login.status, login.body).toBe(204);
    const setCookie = ([] as string[]).concat(login.headers["set-cookie"] ?? []);
    const session = setCookie.find((c) => c.startsWith("session_local="));
    expect(session, `no session_local cookie in ${JSON.stringify(setCookie)}`).toBeDefined();
    expect(session ?? "", "a Secure cookie would not be sent back over http://localhost").not.toMatch(/;\s*Secure/i);
    const cookie = (session ?? "").split(";")[0] ?? "";

    const whoami = await http(dev.port, "/api/whoami", { headers: { cookie } });
    expect(whoami.status, whoami.body).toBe(200);
    expect(JSON.parse(whoami.body)).toEqual({ level: "user", id: "u_localorigintest", displayName: "Local Tester" });

    const me = await http(dev.port, "/api/auth/me", { headers: { cookie } });
    expect(me.status, me.body).toBe(200);
    expect(JSON.parse(me.body)).toMatchObject({ level: "user", id: "u_localorigintest" });

    const created = await http(dev.port, "/api/items", {
      method: "POST",
      headers: { cookie, origin: dev.origin, "content-type": "application/json" },
      body: JSON.stringify({ title: "from a logged-in browser" }),
    });
    expect(created.status, created.body).toBe(201);
  });

  it(tag("LOCAL-AC-004", "the dev servers listen on loopback only and are not reachable on a non-loopback address"), async () => {
    expect(dev).toBeDefined();
    if (dev === undefined) return;
    const sockets = listeningSockets(dev.process.pid);
    expect(sockets.some((s) => s.port === dev?.port), `the printed port is not among the dev listeners: ${JSON.stringify(sockets)}`).toBe(true);
    expect(sockets.filter((s) => !s.loopback), "listeners bound to a non-loopback address").toEqual([]);

    // Non-loopback addresses of this machine: every non-internal IPv4 address, and IPv6 ones
    // other than link-local (which need a zone). B-T5 (flag F5): the probe must run at least
    // once, so a machine with no such address fails this test instead of passing vacuously.
    const external = Object.values(networkInterfaces())
      .flat()
      .filter((i) => i !== undefined && !i.internal && (i.family === "IPv4" || !/^fe80:/i.test(i.address)))
      .map((i) => i?.address ?? "")
      .filter((a) => a !== "");
    expect(
      external,
      "no non-loopback address on this machine, so reachability on a non-loopback address cannot be checked; run this suite where a non-loopback interface exists (not inside `unshare -n`)",
    ).not.toEqual([]);

    // Positive control: a listener on all addresses is reachable on each probed address, so a
    // `false` below means "not reachable", not "the probe cannot connect at all".
    const control = createServer((socket) => socket.end());
    await new Promise<void>((resolve) => control.listen(0, resolve));
    try {
      const controlPort = (control.address() as AddressInfo).port;
      for (const address of external) {
        expect(await canConnect(address, controlPort), `control: a wildcard listener is not reachable on ${address}`).toBe(true);
      }
    } finally {
      await new Promise<void>((resolve) => control.close(() => resolve()));
    }

    let probes = 0;
    for (const address of external) {
      for (const s of sockets) {
        expect(await canConnect(address, s.port), `${address}:${s.port} accepted a connection`).toBe(false);
        probes++;
      }
    }
    expect(probes, `probed ${external.join(", ")} on ports ${sockets.map((s) => s.port).join(", ")}`).toBe(external.length * sockets.length);
    expect(probes).toBeGreaterThan(0);
  });

  it(tag("LOCAL-AC-004", "a request with Host: evil.example is rejected"), async () => {
    expect(dev).toBeDefined();
    if (dev === undefined) return;
    const control = await http(dev.port, "/api/hello", { headers: { host: `localhost:${dev.port}` } });
    expect(control.status).toBe(200);

    for (const path of ["/api/hello", "/"]) {
      let status: number;
      let body = "";
      try {
        const res = await http(dev.port, path, { headers: { host: "evil.example" } });
        status = res.status;
        body = res.body;
      } catch {
        status = -1; // connection closed without a response: also a rejection
      }
      expect(status === -1 || status >= 400, `${path} with Host: evil.example answered ${status}`).toBe(true);
      expect(body).not.toContain('"greeting"');
    }
  });
});
