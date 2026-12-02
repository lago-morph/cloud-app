/**
 * The admin app's Account setup page under local workerd against Cloudflare's Workers Free limit of
 * 50 subrequests per request (bug ca-cvw.18, DEC-0918). The admin app runs as the bundle the
 * bootstrap uploads; mock-oauth2-server is the issuer; the edge (support.ts) is the Cloudflare API,
 * enforcing the granted scopes, with the account behind it as the unit tests' FakeCloud (its D1, the
 * setup lock's included, on real SQLite).
 *
 * Local workerd does not enforce `limits.subrequests` (checked 2026-12-01: 60 fetches pass with a
 * limit of 5), so every fetch the Worker sends goes through Miniflare's `outboundService`, which
 * counts it: OAuth (discovery, token, JWKS, memberships, revocations) and each Cloudflare API call.
 *
 * Covers: a new account (no lock database yet: the most requests) is set up in one page request
 * within PAR-536 (and so within 50), with the lock freed and the tokens revoked; a second run on the
 * set-up account also stays within it. Not evidence for a criterion whose Where column says Cloud.
 */
import { fetch as outbound, Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bundleAdminApp } from "../../../src/admin-app/bundle.js";
import { SETUP_PAGE_SUBREQUEST_BUDGET } from "../../../src/admin-app/params.js";
import { ADMIN_APP_COMPATIBILITY_DATE, ADMIN_APP_COMPATIBILITY_FLAGS } from "../../../src/provision/cloudflare/admin-app-deploy.js";
import { FakeCloud } from "../../../src/provision/cloudflare/fake-cloud.test-support.js";
import { CLIENT_SECRET_NAMES } from "../../../src/provision/cloudflare/oauth-clients.js";
import { readSetupLock } from "../../../src/provision/cloudflare/setup-lock.js";
import { startMockOAuth2, type MockOAuth2 } from "../../../../../tests/support/mock-oauth2/launcher.js";
import { ACCOUNT_ID, startEdge, type Edge } from "./support.js";

const ORIGIN = "http://localhost:8791";
const CLIENT_ID = "admin-client";
const CLIENT_SECRET = "admin-client-secret-for-integration-0123456789";
/** Cloudflare's Workers Free limit of subrequests per request. */
const WORKERS_FREE_SUBREQUESTS = 50;

let oauth: MockOAuth2;
let edge: Edge;
let mf: Miniflare;
let cloud: FakeCloud;
/** Every fetch the admin Worker has sent. */
let sent = 0;

beforeAll(async () => {
  cloud = new FakeCloud();
  // The account as cloudflare-setup's first part leaves it: a workers.dev subdomain and the sign-in client in Secrets Store.
  cloud.subdomain = "pf-sub";
  const store = cloud.secretStores.get("store1")!;
  store.secrets.set(CLIENT_SECRET_NAMES.signin.id, { id: "s1", value: "signin-client", comment: "signin-client" });
  store.secrets.set(CLIENT_SECRET_NAMES.signin.secret, { id: "s2", value: "signin-secret-value", comment: "signin-client" });
  oauth = await startMockOAuth2();
  edge = await startEdge(oauth.baseUrl, { account: cloud.api });
  edge.members.set("owner", { roles: ["Super Administrator - All Privileges"] });
  const text = (value: string) => ({ type: "text" as const, value });
  mf = new Miniflare({
    workers: [
      {
        dev: {
          outboundService: {
            type: "fetcher",
            handler: async (request) => {
              sent += 1;
              return outbound(request);
            },
          },
        },
        config: {
          name: "admin",
          compatibilityDate: ADMIN_APP_COMPATIBILITY_DATE,
          compatibilityFlags: [...ADMIN_APP_COMPATIBILITY_FLAGS],
          manifest: { mainModule: "worker.js", modules: { "worker.js": { type: "esm" as const, contents: await bundleAdminApp() } } },
          env: {
            ADMIN_CLIENT_ID: text(CLIENT_ID),
            ADMIN_CLIENT_SECRET: text(CLIENT_SECRET),
            ADMIN_ACCOUNT_ID: text(ACCOUNT_ID),
            ADMIN_APP_ORIGIN: text(ORIGIN),
            ADMIN_DISCOVERY_URL: text(edge.discoveryUrl),
            ADMIN_API_BASE: text(edge.apiBase),
          },
        },
      },
    ],
  });
}, 600_000);

afterAll(async () => {
  await mf?.dispose();
  await edge?.close();
  await oauth?.stop();
});

const jar = new Map<string, string>();

async function go(pathOrUrl: string, method: "GET" | "POST" = "GET"): Promise<{ status: number; location: string | null; text: string }> {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${ORIGIN}${pathOrUrl}`;
  const headers: Record<string, string> = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
  if (method === "POST") headers.origin = ORIGIN;
  const res = await (await mf.getWorker("admin")).fetch(url, { method, headers, redirect: "manual" });
  for (const c of res.headers.getSetCookie()) {
    const pair = c.split(";")[0] ?? "";
    const eq = pair.indexOf("=");
    if (/Max-Age=0/.test(c)) jar.delete(pair.slice(0, eq));
    else jar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return { status: res.status, location: res.headers.get("location"), text: await res.text() };
}

/** Starts a grant, plays the person at the issuer, and follows the callback: one Worker request, whose fetches `subrequests` counts. */
async function grant(path: string): Promise<{ status: number; text: string; subrequests: number }> {
  const start = await go(path, "POST");
  expect(start.status, start.text).toBe(302);
  edge.noteAuthorize(start.location!);
  const login = await fetch(start.location!, { method: "POST", redirect: "manual", body: new URLSearchParams({ username: "owner", claims: JSON.stringify({ sub: "owner", email: "owner@example.com", email_verified: true }) }) });
  expect(login.status).toBe(302);
  const before = sent;
  const r = await go(login.headers.get("location")!);
  return { ...r, subrequests: sent - before };
}

describe("the Account setup page within the Workers Free subrequest limit", () => {
  it("a new account is set up in one page request within the budget; the lock is freed and the tokens revoked", async () => {
    expect((await grant("/signin")).status).toBe(303);
    const r = await grant("/setup");
    expect(r.status, r.text).toBe(200);
    expect(r.text).toContain("Recorded account setup version");
    expect(r.subrequests).toBeGreaterThan(30);
    expect(r.subrequests).toBeLessThanOrEqual(SETUP_PAGE_SUBREQUEST_BUDGET);
    expect(r.subrequests).toBeLessThan(WORKERS_FREE_SUBREQUESTS);
    expect(cloud.workers.has("prototype-auth")).toBe(true);
    for (const b of ["prototype-logs", "sst-state", "prototype-backups"]) expect(cloud.buckets.has(b), b).toBe(true);
    expect(await readSetupLock(cloud.api, ACCOUNT_ID)).toBeUndefined();
    const last = edge.issued.at(-1)!;
    expect(last.revoked.has(last.access) && last.revoked.has(last.refresh)).toBe(true);
  });

  it("run again on the set-up account: within the budget", async () => {
    const r = await grant("/setup");
    expect(r.status, r.text).toBe(200);
    expect(r.text).toContain("already there");
    expect(r.subrequests).toBeLessThanOrEqual(SETUP_PAGE_SUBREQUEST_BUDGET);
    expect(await readSetupLock(cloud.api, ACCOUNT_ID)).toBeUndefined();
  });
});
