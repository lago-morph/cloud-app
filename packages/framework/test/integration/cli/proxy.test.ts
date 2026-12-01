/**
 * CLI-AC-010 (integration): the declared proxy is used automatically (DEC-0902, PL-34). In this
 * process, with no `NODE_USE_ENV_PROXY`, `installDeclaredProxy` makes Node's own global `fetch` (the
 * one every cloud command uses) send its requests through a real forward proxy running as its own
 * process (`tests/compliance/e2e/support/forward-proxy.mjs`), except what `NO_PROXY` names and the
 * loopback addresses; the cloud commands' fallback check then finds nothing to stop.
 *
 * Edge cases listed before writing (resources/edge-cases.md):
 * - a plain `http:` URL with `HTTP_PROXY` (tunnelled; the proxy alone can resolve the host) and an `https:` URL (CONNECT tunnel; the proxy
 *   refuses the host, so nothing leaves the machine);
 * - `NO_PROXY` naming the host, and a host that only ends in the same letters (`xsvc.invalid` against
 *   `svc.invalid`: a suffix that is not a subdomain still goes through the proxy);
 * - loopback (`127.0.0.1`, `localhost`) always direct, with no `NO_PROXY`;
 * - lower-case `https_proxy` alone;
 * - with no proxy declared nothing is installed (the request is not seen by the proxy).
 * Not applicable: access, order, repetition (no state), concurrency (one dispatcher per process).
 * The command itself through the package binary, over HTTPS to a fake Cloudflare API, is E2E-061.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startForwardProxy, type ForwardProxy } from "../../../../../tests/compliance/e2e/support/forward-proxy.js";
import { tag } from "../../../../../tests/support/tags.js";
import { cloudProcessProblems } from "../../../src/cli/commands/smoke-cloud.js";
import { installDeclaredProxy } from "../../../src/cli/proxy.js";

let upstream: Server;
let upstreamPort: number;
const upstreamPaths: string[] = [];
let proxy: ForwardProxy;
const original = getGlobalDispatcher();

beforeAll(async () => {
  upstream = createServer((req, res) => {
    upstreamPaths.push(req.url ?? "");
    res.writeHead(200, { "content-type": "text/plain" }).end("from upstream");
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  upstreamPort = (upstream.address() as AddressInfo).port;
  // Only the proxy knows where `upstream.invalid` is: a request that bypasses it cannot resolve the name.
  proxy = await startForwardProxy({ "upstream.invalid:80": `127.0.0.1:${String(upstreamPort)}` });
});

afterEach(async () => {
  setGlobalDispatcher(original);
  await proxy.clear();
  upstreamPaths.length = 0;
});

afterAll(async () => {
  await proxy.stop();
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

const targets = async (): Promise<string[]> => (await proxy.log()).map((e) => `${e.method} ${e.target} ${e.outcome}`);

describe(tag(["CLI-AC-010"], "declared proxy, in process (DEC-0902)"), () => {
  it("[CLI-AC-010] HTTPS_PROXY and HTTP_PROXY: an http: request goes through the proxy, without NODE_USE_ENV_PROXY", async () => {
    const env = { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url };
    expect(installDeclaredProxy(env)).toBe(true);
    const res = await fetch("http://upstream.invalid/hello?x=1");
    expect(await res.text()).toBe("from upstream");
    // undici tunnels plain HTTP through the proxy too (CONNECT host:80).
    expect(await targets()).toEqual(["CONNECT upstream.invalid:80 tunnelled"]);
    expect(upstreamPaths).toEqual(["/hello?x=1"]);
    expect(cloudProcessProblems(env)).toEqual([]);
  });

  it("[CLI-AC-010] an https: request is tunnelled through the proxy with CONNECT (a refused host fails the request)", async () => {
    installDeclaredProxy({ HTTPS_PROXY: proxy.url });
    await expect(fetch("https://svc.invalid/client/v4/")).rejects.toThrow();
    expect(await targets()).toEqual(["CONNECT svc.invalid:443 refused"]);
  });

  it("[CLI-AC-010] lower-case https_proxy alone is used the same way", async () => {
    installDeclaredProxy({ https_proxy: proxy.url });
    await expect(fetch("https://svc.invalid/")).rejects.toThrow();
    expect(await targets()).toEqual(["CONNECT svc.invalid:443 refused"]);
  });

  it("[CLI-AC-010] NO_PROXY is honoured: a named host goes direct, a host that only ends the same way does not", async () => {
    installDeclaredProxy({ HTTPS_PROXY: proxy.url, NO_PROXY: "svc.invalid" });
    await expect(fetch("https://svc.invalid/")).rejects.toThrow();
    await expect(fetch("https://api.svc.invalid/")).rejects.toThrow();
    await expect(fetch("https://xsvc.invalid/")).rejects.toThrow();
    expect(await targets()).toEqual(["CONNECT xsvc.invalid:443 refused"]);
  });

  it("[CLI-AC-010] loopback addresses always go direct, with no NO_PROXY (dev and a local smoke keep working)", async () => {
    installDeclaredProxy({ HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url });
    for (const host of ["127.0.0.1", "localhost"]) {
      const res = await fetch(`http://${host}:${String(upstreamPort)}/local`);
      expect(await res.text()).toBe("from upstream");
    }
    expect(await targets()).toEqual([]);
    expect(upstreamPaths).toEqual(["/local", "/local"]);
  });

  it("with no proxy declared nothing is installed, and the proxy sees nothing", async () => {
    expect(installDeclaredProxy({})).toBe(false);
    expect(getGlobalDispatcher()).toBe(original);
    await expect(fetch("http://upstream.invalid/")).rejects.toThrow();
    expect(await targets()).toEqual([]);
  });
});
