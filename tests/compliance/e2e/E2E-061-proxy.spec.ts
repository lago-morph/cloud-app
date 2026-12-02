/**
 * E2E-061 — A cloud command behind a declared proxy (Where: Local; DEC-0902, PL-34, pair P-18).
 *
 * The package binary (`node packages/framework/bin/prototype-framework.js`, as `npx` runs it) runs
 * `setup-account --target cloudflare` in an empty folder with `HTTPS_PROXY` naming a real forward
 * proxy (support/forward-proxy.mjs, its own process) and **no** `NODE_USE_ENV_PROXY`. The proxy is
 * the only way to `api.cloudflare.com`: it tunnels that host to a local HTTPS server standing in for
 * the Cloudflare API (a throwaway certificate for `api.cloudflare.com`, trusted through
 * `NODE_EXTRA_CA_CERTS`), which answers every request as Cloudflare answers an invalid token. So the
 * command's requests can only reach the fake API through the proxy, and nothing reaches a real cloud.
 *
 * Checks (scenario text, docs/acceptance/e2e-scenarios.md): the proxy tunnelled `api.cloudflare.com:443`
 * and the fake API received the command's requests (with the token as a bearer token); the command
 * reports the API's answer, exits 1, and never asks for `NODE_USE_ENV_PROXY`; lower-case
 * `https_proxy` works the same; with `NODE_USE_ENV_PROXY=1` also set (the old instruction) nothing
 * changes. Expected error: a proxy that refuses the host makes the command fail with exit 1, naming
 * no proxy variable to set, and the fake API receives nothing.
 *
 * Edge cases listed before writing (resources/edge-cases.md):
 * - text/case: `HTTPS_PROXY` and lower-case `https_proxy`; a `NO_PROXY` entry that only ends like
 *   the API's host (`i.cloudflare.com`: not a parent domain of `api.cloudflare.com`, so still proxied);
 * - repetition: the old `NODE_USE_ENV_PROXY=1` together with the variable;
 * - failures: the proxy refusing the host (above). A `NO_PROXY` that does name the API's host would
 *   send the request straight to the real Cloudflare, which a test must not do: that case is the
 *   integration test's, against local hosts (packages/framework/test/integration/cli/proxy.test.ts);
 * - not applicable: boundaries (no sizes or counts), order and time, access (no app users; the
 *   token's own access is E2E-017's).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tag } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { selfSignedCertificate, startForwardProxy, type ForwardProxy, type SelfSignedCertificate } from "./support/forward-proxy.js";
import { noCredentials } from "./support/offline-env.js";
import { frameworkCli, tail } from "./support/process.js";

const API_HOST = "api.cloudflare.com";
const TOKEN = "e2e061-not-a-real-token-0123456789abcdef";
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const API_ERROR = "E2E-061 fake API: Invalid API Token";

let cert: SelfSignedCertificate;
let api: Server;
const apiRequests: { path: string; authorization: string | undefined }[] = [];
let proxy: ForwardProxy;
let refusing: ForwardProxy;
const dirs: string[] = [];

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  cert = selfSignedCertificate(API_HOST);
  api = createServer({ key: cert.key, cert: cert.cert }, (req, res) => {
    apiRequests.push({ path: req.url ?? "", authorization: req.headers.authorization });
    req.resume();
    res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ success: false, errors: [{ code: 1000, message: API_ERROR }], messages: [], result: null }));
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  const apiPort = (api.address() as AddressInfo).port;
  proxy = await startForwardProxy({ [`${API_HOST}:443`]: `127.0.0.1:${String(apiPort)}` });
  refusing = await startForwardProxy({});
});

test.afterAll(async () => {
  await proxy.stop();
  await refusing.stop();
  await new Promise<void>((resolve) => api.close(() => resolve()));
  cert.dispose();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

test.beforeEach(async () => {
  apiRequests.length = 0;
  await proxy.clear();
  await refusing.clear();
});

/** The environment with no proxy, cloud or compliance variable of the enclosing run, a fresh HOME, the fake API's certificate, and `extra`. */
function environment(extra: Record<string, string>): Record<string, string> {
  const home = mkdtempSync(join(tmpdir(), "e2e061-home-"));
  dirs.push(home);
  const base = noCredentials(process.env, home);
  for (const key of Object.keys(base)) if (/^(https?|all|no)_proxy$/i.test(key) || key === "NODE_USE_ENV_PROXY") delete base[key];
  return { ...base, NODE_EXTRA_CA_CERTS: cert.certFile, CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, ...extra };
}

async function setupAccount(extra: Record<string, string>): Promise<{ status: number; output: string }> {
  const dir = mkdtempSync(join(tmpdir(), "e2e061-"));
  dirs.push(dir);
  return frameworkCli(dir, ["setup-account", "--target", "cloudflare"], { env: environment(extra), timeoutMs: 120_000 });
}

const tunnelled = async (p: ForwardProxy): Promise<string[]> => (await p.log()).map((e) => `${e.method} ${e.target} ${e.outcome}`);

function expectThroughProxy(result: { status: number; output: string }): void {
  expect(result.status, tail(result.output)).toBe(1);
  expect(result.output).toContain(API_ERROR);
  expect(result.output).not.toContain("NODE_USE_ENV_PROXY");
  expect(apiRequests.length, tail(result.output)).toBeGreaterThan(0);
  for (const r of apiRequests) {
    expect(r.path.startsWith("/client/v4/")).toBe(true);
    expect(r.authorization).toBe(`Bearer ${TOKEN}`);
  }
  expect(result.output).not.toContain(TOKEN);
}

test(tag("E2E-061", "HTTPS_PROXY, no NODE_USE_ENV_PROXY: the command's requests reach the API only through the proxy, and it reports the API's answer"), async () => {
  const result = await setupAccount({ HTTPS_PROXY: proxy.url });
  expectThroughProxy(result);
  const seen = await tunnelled(proxy);
  expect(seen.length).toBeGreaterThan(0);
  expect(new Set(seen)).toEqual(new Set([`CONNECT ${API_HOST}:443 tunnelled`]));
});

test(tag("E2E-061", "lower-case https_proxy, and a NO_PROXY entry that only ends like the API's host, still go through the proxy"), async () => {
  expectThroughProxy(await setupAccount({ https_proxy: proxy.url, NO_PROXY: "i.cloudflare.com" }));
  expect(await tunnelled(proxy)).toContain(`CONNECT ${API_HOST}:443 tunnelled`);
});

test(tag("E2E-061", "with the old NODE_USE_ENV_PROXY=1 also set, nothing changes"), async () => {
  expectThroughProxy(await setupAccount({ HTTPS_PROXY: proxy.url, NODE_USE_ENV_PROXY: "1" }));
  expect(await tunnelled(proxy)).toContain(`CONNECT ${API_HOST}:443 tunnelled`);
});

test(tag("E2E-061", "a proxy that refuses the API's host: exit 1, no proxy variable to set is named, and the API receives nothing"), async () => {
  const result = await setupAccount({ HTTPS_PROXY: refusing.url });
  expect(result.status, tail(result.output)).toBe(1);
  expect(result.output).not.toContain("NODE_USE_ENV_PROXY");
  expect(await tunnelled(refusing)).toContain(`CONNECT ${API_HOST}:443 refused`);
  expect(apiRequests).toEqual([]);
});
