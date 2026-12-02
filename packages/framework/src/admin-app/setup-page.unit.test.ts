/**
 * Admin page 1, account setup (v0.2.0 plan §5.2 page 1; DEC-0719): with the page's own scopes,
 * deploys the auth app and its D1 database, creates the shared resources without anything
 * email-related, puts the signing credential in Secrets Store (F's function), and writes the setup
 * record at `ACCOUNT_SETUP_VERSION`. Fake Cloudflare enforcing scopes in front of C's FakeCloud.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { readAccountSettings } from "../provision/cloudflare/account-settings.js";
import type { CloudflareApi } from "../provision/cloudflare/api.js";
import { ACCOUNT as CLOUD_ACCOUNT, FakeCloud } from "../provision/cloudflare/fake-cloud.test-support.js";
import { CLIENT_SECRET_NAMES } from "../provision/cloudflare/oauth-clients.js";
import { ACCOUNT_SETUP_VERSION } from "../provision/cloudflare/permissions.js";
import { SIGNING_SECRET_NAMES } from "../provision/cloudflare/r2-token.js";
import { d1Client } from "../provision/cloudflare/d1/client.js";
import { acquireSetupLock, LOCK_DATABASE, lockHeldText, readSetupLock } from "../provision/cloudflare/setup-lock.js";
import { handleAdminRequest, type AdminDeps } from "./app.js";
import { API_BASE, CLIENT_ID, CLIENT_SECRET, DISCOVERY, fakeCloudflare, ORIGIN, type FakeCloudflare } from "./fake-cloudflare.test-support.js";
import { SETUP_PAGE_API_REQUEST_CAP, SETUP_PAGE_LOCK_TTL_SECONDS, SETUP_PAGE_SUBREQUEST_BUDGET } from "./params.js";
import { PAGE_SCOPES } from "./scopes.js";
import { createSetupPage } from "./setup-page.js";

const ACCOUNT = CLOUD_ACCOUNT;
const AUTH_SOURCE = 'export default { fetch() { return new Response("auth app"); } };';
let cf: FakeCloudflare;
let cloud: FakeCloud;
let logs: string[];
const jar = new Map<string, string>();

/** The account's API behind the fake Cloudflare: C's FakeCloud, whose D1 runs on real SQLite (the setup lock's too, DEC-0819). */
const account: CloudflareApi = async (method, path, body) => {
  await beforeRequest?.(method, path);
  return cloud.api(method, path, body);
};
/** Runs before each account request reaches FakeCloud (a test looks at the lock mid-run). */
let beforeRequest: ((method: string, path: string) => Promise<void>) | undefined;
/** The account's D1 databases other than the setup lock's. */
const dbs = () => cloud.d1Databases.filter((d) => d.name !== LOCK_DATABASE);

const setupPage = createSetupPage({ authAppSource: () => AUTH_SOURCE, frameworkVersion: "0.2.0-test" });
/** The page under test (a test may replace it with one built with other options). */
let currentPage = setupPage;
const deps = (): AdminDeps => ({
  fetch: cf.fetch,
  now: Date.now,
  log: (l) => logs.push(l),
  config: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, accountId: ACCOUNT, origin: ORIGIN, discoveryUrl: DISCOVERY, apiBase: API_BASE },
  pages: [currentPage],
});

async function send(path: string, post = false): Promise<Response> {
  const headers = new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") });
  if (post) headers.set("origin", ORIGIN);
  const res = await handleAdminRequest(new Request(path.startsWith("http") ? path : `${ORIGIN}${path}`, { method: post ? "POST" : "GET", headers }), deps());
  for (const c of res.headers.getSetCookie()) {
    const [pair = ""] = c.split(";");
    const eq = pair.indexOf("=");
    if (/Max-Age=0/.test(c)) jar.delete(pair.slice(0, eq));
    else jar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return res;
}

async function setup(untick: string[] = []): Promise<Response> {
  if (!jar.has("__Host-admin-session")) {
    const s = await send("/signin", true);
    await send(cf.consent(s.headers.get("location")!, { sub: "owner" }));
  }
  const start = await send("/setup", true);
  return send(cf.consent(start.headers.get("location")!, { sub: "owner", untick }));
}

/** The account as the bootstrap leaves it: a workers.dev subdomain and the sign-in client in Secrets Store. */
function afterBootstrap(): void {
  cloud.subdomain = "pf-sub";
  const store = cloud.secretStores.get("store1")!;
  store.secrets.set(CLIENT_SECRET_NAMES.signin.id, { id: "s1", value: "signin-client", comment: "signin-client" });
  store.secrets.set(CLIENT_SECRET_NAMES.signin.secret, { id: "s2", value: "signin-secret-value", comment: "signin-client" });
}

beforeEach(async () => {
  jar.clear();
  beforeRequest = undefined;
  currentPage = setupPage;
  logs = [];
  cloud = new FakeCloud();
  afterBootstrap();
  cf = await fakeCloudflare({ account });
  cf.members.set("owner", { sub: "owner", email: "owner@example.com", roles: ["Super Administrator - All Privileges"] });
});

describe("page 1: account setup", () => {
  it("asks Cloudflare for exactly the page's scopes", async () => {
    await setup();
    const asked = cf.issued.at(-1)!.scope.filter((s) => !["openid", "user-details.read", "memberships.read", "offline_access"].includes(s));
    expect(asked.sort()).toEqual([...PAGE_SCOPES.setup].sort());
  });

  it("deploys the auth app with its D1, creates the shared resources, puts the signing credential in Secrets Store and writes the setup record", async () => {
    const r = await setup();
    const html = await r.text();
    expect(r.status, html).toBe(200);
    const auth = cloud.workers.get("prototype-auth")!;
    expect(auth.modules?.get("worker.js")).toBe(AUTH_SOURCE);
    expect(dbs().map((d) => d.name)).toEqual(["prototype-auth"]);
    expect(auth.bindings).toContainEqual({ type: "d1", name: "DB", id: dbs()[0]!.uuid });
    for (const b of ["prototype-logs", "sst-state", "prototype-backups"]) expect(cloud.buckets.has(b), b).toBe(true);
    expect(cloud.buckets.has("prototype-mailsink")).toBe(false);
    expect(cloud.lifecycles.get("prototype-backups")?.length).toBeGreaterThan(0);
    const store = cloud.secretStores.get("store1")!;
    for (const name of Object.values(SIGNING_SECRET_NAMES)) expect(store.secrets.has(name), name).toBe(true);
    const record = cloud.objectBodies.get("sst-state/framework/account.json") as Record<string, unknown>;
    expect(record).toMatchObject({ setupVersion: ACCOUNT_SETUP_VERSION, frameworkVersion: "0.2.0-test" });
    expect(record.completedSteps).toEqual(["log-bucket", "state-bucket", "backup-bucket", "backup-lifecycle", "subdomain", "signing-record"]);
    expect(html).toContain("https://prototype-auth.pf-sub.workers.dev");
    expect(html).toContain(`setup version ${String(ACCOUNT_SETUP_VERSION)}`);
  });

  it("ACCOUNT_SETUP_VERSION is raised to 2 for v0.2.0's account setup (PAR-332)", () => {
    expect(ACCOUNT_SETUP_VERSION).toBe(2);
  });

  it("run again: creates nothing new, uploads the auth app again, the record stays current", async () => {
    await setup();
    const tokensBefore = cloud.tokens.size;
    const r = await setup();
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("already there");
    expect(cloud.tokens.size).toBe(tokensBefore);
    expect(dbs()).toHaveLength(1);
  });

  it("keeps the record's other fields and a newer setup version", async () => {
    cloud.buckets.set("sst-state", new Set(["framework/account.json"]));
    cloud.objectBodies.set("sst-state/framework/account.json", { emailDomain: "old.example", setupVersion: 9, other: "kept" });
    await setup();
    expect(cloud.objectBodies.get("sst-state/framework/account.json")).toMatchObject({ emailDomain: "old.example", setupVersion: 9, other: "kept" });
  });

  const writes = () => cloud.requests.filter((r) => !r.startsWith("GET "));

  it("without the sign-in client (the bootstrap did not finish): says so, writes nothing", async () => {
    cloud.secretStores.get("store1")!.secrets.clear();
    const r = await setup();
    expect(r.status).toBe(502);
    expect(await r.text()).toContain("run npm run cloudflare-setup first");
    expect(writes()).toEqual([]);
    expect(cloud.d1Databases).toEqual([]);
  });

  it("without a Secrets Store (no bootstrap): points to the bootstrap and creates no store", async () => {
    cloud.secretStores.clear();
    const r = await setup();
    expect(r.status).toBe(502);
    expect(await r.text()).toContain("npm run cloudflare-setup");
    expect(writes()).toEqual([]);
  });

  it("without a workers.dev subdomain (no bootstrap): points to the bootstrap, not to v0.1.x's setup-account", async () => {
    cloud.subdomain = undefined;
    const r = await setup();
    expect(r.status).toBe(502);
    const html = await r.text();
    expect(html).toContain("npm run cloudflare-setup");
    expect(html).not.toContain("setup-account");
    expect(writes()).toEqual([]);
  });

  it("a foreign bucket stops the run before anything is written", async () => {
    cloud.override.set(`GET /accounts/${ACCOUNT}/r2/buckets/sst-state`, { status: 403, body: { success: false, errors: [{ code: 10000, message: "Authentication error" }] } });
    const r = await setup();
    expect(r.status).toBe(502);
    expect(await r.text()).toContain("R2 bucket sst-state belongs to another account");
    expect(writes()).toEqual([]);
    expect(cloud.d1Databases).toEqual([]);
  });

  it("the record on a new account has no emailDomain, so the deploy preflight's reader accepts it", async () => {
    await setup();
    const record = cloud.objectBodies.get("sst-state/framework/account.json") as Record<string, unknown>;
    expect(record).not.toHaveProperty("emailDomain");
    await expect(readAccountSettings(cloud.api, ACCOUNT)).resolves.toEqual({});
  });

  it("moves a 0.1.x signing credential held in the record into Secrets Store", async () => {
    cloud.buckets.set("sst-state", new Set());
    cloud.addSigningCredential();
    const r = await setup();
    expect(await r.text()).toContain("Moved the R2 signing credential prototype-r2-signing into Secrets Store.");
    const store = cloud.secretStores.get("store1")!;
    for (const name of Object.values(SIGNING_SECRET_NAMES)) expect(store.secrets.has(name), name).toBe(true);
    const record = cloud.objectBodies.get("sst-state/framework/r2-signing.json") as Record<string, unknown>;
    expect(record).not.toHaveProperty("secretAccessKey");
    expect(record).toHaveProperty("secretsStore");
  });

  it("a record a newer release wrote is left as it is", async () => {
    cloud.buckets.set("sst-state", new Set(["framework/account.json"]));
    const newer = { setupVersion: ACCOUNT_SETUP_VERSION + 5, frameworkVersion: "9.9.9", appliedAt: "2030-01-01T00:00:00.000Z", completedSteps: ["log-bucket"] };
    cloud.objectBodies.set("sst-state/framework/account.json", { ...newer });
    const html = await (await setup()).text();
    expect(cloud.objectBodies.get("sst-state/framework/account.json")).toEqual(newer);
    expect(html).toContain(`newer setup version ${String(ACCOUNT_SETUP_VERSION + 5)}`);
  });

  it("an unticked scope runs nothing", async () => {
    const r = await setup(["account-api-tokens.write"]);
    expect(r.status).toBe(403);
    expect(cloud.buckets.size).toBe(0);
    expect(cloud.workers.size).toBe(0);
  });

  it("no secret value reaches the page or the logs", async () => {
    const html = await (await setup()).text();
    const all = [html, ...logs].join("\n");
    for (const s of cloud.secretStores.get("store1")!.secrets.values()) expect(all).not.toContain(s.value);
    for (const t of cf.issued) expect(all).not.toContain(t.access);
  });
});

/**
 * The Workers limit of 50 subrequests per request (Workers Free; bug ca-cvw.18, DEC-0918): every
 * fetch the page's callback request makes counts, the OAuth ones and each Cloudflare API call. From
 * WP-13's acceptance: the page stays within PAR-536's budget (42, below 50 with headroom) in each
 * account state; its own cap on API requests (PAR-537) stops it before the runtime would, so the
 * lock is still freed and the tokens still revoked; and its lock expires PAR-538 (3 minutes) after
 * its last renewal, so a request the runtime kills does not hold the account's setup for 10 minutes.
 */
describe("the Workers subrequest limit (PAR-536, PAR-537, PAR-538)", () => {
  /** Runs the page once (signing in first); what its callback request sent. */
  async function measured(): Promise<{ status: number; html: string; fetches: number; api: string[] }> {
    if (!jar.has("__Host-admin-session")) {
      const s = await send("/signin", true);
      await send(cf.consent(s.headers.get("location")!, { sub: "owner" }));
    }
    const start = await send("/setup", true);
    const before = cf.requests.length;
    const apiBefore = cloud.requests.length;
    const r = await send(cf.consent(start.headers.get("location")!, { sub: "owner" }));
    return { status: r.status, html: await r.text(), fetches: cf.requests.length - before, api: cloud.requests.slice(apiBefore) };
  }
  const BUDGET = 42;

  it("the budget is 42 subrequests, and the cap with the OAuth requests around it stays within Cloudflare's 50", () => {
    expect(SETUP_PAGE_SUBREQUEST_BUDGET).toBe(BUDGET);
    expect(SETUP_PAGE_API_REQUEST_CAP).toBe(43);
    // Before the page: discovery, token, JWKS, /user (an ID token without email), memberships; after: two revocations.
    expect(5 + SETUP_PAGE_API_REQUEST_CAP + 2).toBeLessThanOrEqual(50);
    expect(SETUP_PAGE_LOCK_TTL_SECONDS).toBe(180);
  });

  it("a new account with no lock database yet (the most requests): the whole setup within the budget", async () => {
    const r = await measured();
    expect(r.status, r.html).toBe(200);
    expect(r.html).toContain(`Recorded account setup version ${String(ACCOUNT_SETUP_VERSION)}.`);
    expect(r.fetches).toBeLessThanOrEqual(BUDGET);
  });

  it("an account already set up: within the budget", async () => {
    await measured();
    const r = await measured();
    expect(r.status, r.html).toBe(200);
    expect(r.fetches).toBeLessThanOrEqual(BUDGET);
  });

  it("a 0.1.x account whose signing credential moves into Secrets Store: within the budget", async () => {
    cloud.buckets.set("sst-state", new Set());
    cloud.addSigningCredential();
    const r = await measured();
    expect(r.html).toContain("Moved the R2 signing credential prototype-r2-signing into Secrets Store.");
    expect(r.fetches).toBeLessThanOrEqual(BUDGET);
  });

  it("under the lock it inspects again only what it found missing: on a set-up account each bucket is read once", async () => {
    await measured();
    const r = await measured();
    expect(r.status, r.html).toBe(200);
    for (const b of ["prototype-logs", "sst-state", "prototype-backups"]) expect(r.api.filter((x) => x === `GET /accounts/${ACCOUNT}/r2/buckets/${b}`), b).toHaveLength(1);
  });

  it("an account with only the buckets: under the lock it still sees what is missing and creates it", async () => {
    for (const b of ["prototype-logs", "sst-state", "prototype-backups"]) cloud.buckets.set(b, new Set());
    cloud.lifecycles.set("prototype-backups", []);
    const r = await measured();
    expect(r.status, r.html).toBe(200);
    expect(r.html).toContain("Created the R2 signing credential");
    expect(cloud.lifecycles.get("prototype-backups")?.length).toBeGreaterThan(0);
    expect(r.fetches).toBeLessThanOrEqual(BUDGET);
  });

  it("the cap reached after the lock: the page stops naming the limit and how to finish, keeps what it did, frees the lock; the next run finishes", async () => {
    currentPage = createSetupPage({ authAppSource: () => AUTH_SOURCE, frameworkVersion: "0.2.0-test", maxApiRequests: 20 });
    const r = await measured();
    expect(r.status).toBe(502);
    expect(r.html).toContain("50 requests");
    expect(r.html).toContain("run Account setup on the admin app again to finish");
    expect(r.api.length).toBeLessThanOrEqual(20);
    expect(cloud.workers.has("prototype-auth")).toBe(true);
    expect(await readSetupLock(cloud.api, ACCOUNT)).toBeUndefined();
    for (const t of cf.issued) expect(t.revokedAccess && t.revokedRefresh).toBe(true);
    currentPage = setupPage;
    const again = await measured();
    expect(again.status, again.html).toBe(200);
    expect(again.html).toContain(`Recorded account setup version ${String(ACCOUNT_SETUP_VERSION)}.`);
  });

  it("the cap reached before the lock: the page stops and writes nothing", async () => {
    currentPage = createSetupPage({ authAppSource: () => AUTH_SOURCE, frameworkVersion: "0.2.0-test", maxApiRequests: 4 });
    const r = await measured();
    expect(r.status).toBe(502);
    expect(r.html).toContain("run Account setup on the admin app again to finish");
    expect(r.api.length).toBeLessThanOrEqual(4);
    expect(cloud.requests.filter((x) => !x.startsWith("GET "))).toEqual([]);
    expect(cloud.d1Databases).toEqual([]);
  });

  it("the cap reached inside a lock request: the message says the run stopped at the cap, not that D1 gave no answer", async () => {
    // Seven reads on a new account, then the lock database lookup is the request the cap stops.
    currentPage = createSetupPage({ authAppSource: () => AUTH_SOURCE, frameworkVersion: "0.2.0-test", maxApiRequests: 8 });
    const r = await measured();
    expect(r.status).toBe(502);
    expect(r.html).toContain("this run stopped before Cloudflare&#39;s limit of 50 requests");
    expect(r.html).toContain("run Account setup on the admin app again to finish");
    expect(r.html).not.toContain("no answer from the D1 API");
    expect(r.html).not.toContain("may have been applied");
  });

  it("the page's lock expires 3 minutes after it was taken or renewed, not 10", async () => {
    const seen: number[] = [];
    beforeRequest = async (method, path) => {
      if (method === "PUT" && path.endsWith("/workers/scripts/prototype-auth")) {
        const lock = await readSetupLock(cloud.api, ACCOUNT);
        expect(lock?.holder).toBe("the admin app");
        seen.push(lock!.remainingSeconds);
      }
    };
    const r = await measured();
    expect(r.status, r.html).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeGreaterThan(170);
    expect(seen[0]).toBeLessThanOrEqual(180);
  });
});

/**
 * WP-13 requirement tests by the independent test-case author (SETUP-REQ-001 amendment, DEC-0918,
 * PAR-536…PAR-538), written from the work package's acceptance and the amendment's text:
 * - "a run that reaches [PAR-537] stops, keeps what it did, frees the lock": wherever the cap falls;
 * - "one page request MUST stay within" Cloudflare's 50 in an account state beyond the budget's
 *   (a paged list), thanks to the cap;
 * - the lock after a renewal lasts PAR-538 too;
 * - a request the runtime cuts off (no `finally` runs) holds the lock at most PAR-538: another
 *   path is told "within 3 minutes", and takes it over once it has expired.
 */
describe("evaluator: WP-13 requirement tests (PAR-537, PAR-538, a request stopped midway)", () => {
  async function run(): Promise<{ status: number; html: string; fetches: number; api: string[] }> {
    if (!jar.has("__Host-admin-session")) {
      const s = await send("/signin", true);
      await send(cf.consent(s.headers.get("location")!, { sub: "owner" }));
    }
    const start = await send("/setup", true);
    const before = cf.requests.length;
    const apiBefore = cloud.requests.length;
    const r = await send(cf.consent(start.headers.get("location")!, { sub: "owner" }));
    return { status: r.status, html: await r.text(), fetches: cf.requests.length - before, api: cloud.requests.slice(apiBefore) };
  }
  async function fresh(): Promise<void> {
    jar.clear();
    beforeRequest = undefined;
    cloud = new FakeCloud();
    afterBootstrap();
    cf = await fakeCloudflare({ account });
    cf.members.set("owner", { sub: "owner", email: "owner@example.com", roles: ["Super Administrator - All Privileges"] });
  }

  it("wherever the cap falls on a new account, the page either finishes or stops saying how to finish, within the cap, with the lock freed and the tokens revoked; the next run finishes", async () => {
    for (let cap = 3; cap <= 45; cap++) {
      await fresh();
      currentPage = createSetupPage({ authAppSource: () => AUTH_SOURCE, frameworkVersion: "0.2.0-test", maxApiRequests: cap });
      const r = await run();
      expect(r.api.length, `cap ${String(cap)}`).toBeLessThanOrEqual(cap);
      if (r.status !== 200) {
        expect(r.html, `cap ${String(cap)}`).toContain("50 requests");
        expect(r.html, `cap ${String(cap)}`).toContain("run Account setup on the admin app again to finish");
      }
      expect(await readSetupLock(cloud.api, ACCOUNT), `cap ${String(cap)}: lock freed`).toBeUndefined();
      for (const t of cf.issued) expect(t.revokedAccess && t.revokedRefresh, `cap ${String(cap)}: revoked`).toBe(true);
      currentPage = setupPage;
      const again = await run();
      expect(again.status, `cap ${String(cap)}, next run: ${again.html}`).toBe(200);
      expect(again.html).toContain(`Recorded account setup version ${String(ACCOUNT_SETUP_VERSION)}.`);
    }
  });

  it("an account state past the budget (the API token list pages twelve times): the default cap keeps the page's request within Cloudflare's 50, frees the lock and revokes the tokens", async () => {
    for (let n = 1; n <= 12; n++) cloud.override.set(`GET /accounts/${ACCOUNT}/tokens?per_page=50&page=${String(n)}`, { status: 200, body: { success: true, errors: [], messages: [], result: [], result_info: { page: n, total_pages: 12 } } });
    const r = await run();
    expect(r.fetches).toBeLessThanOrEqual(50);
    expect(r.api.length).toBeLessThanOrEqual(SETUP_PAGE_API_REQUEST_CAP);
    if (r.status !== 200) expect(r.html).toContain("run Account setup on the admin app again to finish");
    expect(await readSetupLock(cloud.api, ACCOUNT)).toBeUndefined();
    for (const t of cf.issued) expect(t.revokedAccess && t.revokedRefresh).toBe(true);
  });

  it("after a renewal the page's lock again lasts PAR-538 (180 s), not the CLI's 600 s", async () => {
    const seen: number[] = [];
    beforeRequest = async (method, path) => {
      if (method === "PUT" && path.includes(`/r2/buckets/sst-state/objects/`)) seen.push((await readSetupLock(cloud.api, ACCOUNT))!.remainingSeconds);
    };
    const r = await run();
    expect(r.status, r.html).toBe(200);
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) {
      expect(s).toBeGreaterThan(170);
      expect(s).toBeLessThanOrEqual(180);
    }
  });

  it("a page request cut off midway (no finally runs): the lock is held at most PAR-538, another path is told within 3 minutes, and takes it over once expired", async () => {
    let reached = false;
    let cut: (e: Error) => void = () => undefined;
    const hang = new Promise<void>((_, reject) => {
      cut = reject;
    });
    beforeRequest = async (method, path) => {
      if (method === "PUT" && path.endsWith("/workers/scripts/prototype-auth")) {
        reached = true;
        await hang;
      }
    };
    const pending = run();
    for (let i = 0; i < 500 && !reached; i++) await new Promise((r) => setTimeout(r, 10));
    expect(reached).toBe(true);
    const cli = { owner: "cli-run", holder: "laptop" };
    const first = await acquireSetupLock(cloud.api, ACCOUNT, cli);
    expect("held" in first).toBe(true);
    const held = (first as { held: Parameters<typeof lockHeldText>[0] }).held;
    expect(held.holder).toBe("the admin app");
    expect(held.remainingSeconds).toBeLessThanOrEqual(SETUP_PAGE_LOCK_TTL_SECONDS);
    expect(lockHeldText(held, "npm run cloudflare-setup")).toContain("frees itself within 3 minutes");
    // The lock's expiry passes (D1's clock): the next run takes it over.
    const d1 = d1Client(cloud.api, ACCOUNT);
    const uuid = (await d1.list(LOCK_DATABASE)).find((d) => d.name === LOCK_DATABASE)!.id;
    await d1.batch(uuid, [{ sql: "UPDATE setup_lock SET expires_at = unixepoch() - 1 WHERE id = 1" }]);
    const second = await acquireSetupLock(cloud.api, ACCOUNT, cli);
    expect("lock" in second).toBe(true);
    // The cut-off page's request ending later does not free the lock another run now holds.
    cut(new Error("the runtime ended the request"));
    await pending.catch(() => undefined);
    expect((await readSetupLock(cloud.api, ACCOUNT))?.owner).toBe("cli-run");
  });
});

