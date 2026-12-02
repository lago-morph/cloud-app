/**
 * `cloudflare-setup` with the user's one token, against the fake Cloudflare (DEC-0795…DEC-0800;
 * setup.md SETUP-REQ-001…007): the credential's sources (environment, then the secrets file), the
 * no-credential template, the token and account checks, the permission check (missing named, more
 * silent), the whole account setup in one run, the token write guard (the user's token is never
 * deleted, rolled or updated), the local setup run first, git warnings that never fail, the network
 * check, and no token value, account ID, zone ID or workers.dev subdomain in any output (every
 * test's stdout and stderr are searched, DEC-0590). No network.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CloudflareRequestsStopped } from "../../provision/cloudflare/api.js";
import { ACCOUNT_ID_HELP, guardTokenWrites, NEXT_PROMPT, TOKEN_PAGE_CHOICES } from "../../provision/cloudflare/cloudflare-setup.js";
import { ACCOUNT, FakeDatabases } from "../../provision/cloudflare/fake-cloud.test-support.js";
import { CLIENT_NAMES } from "../../provision/cloudflare/oauth-clients.js";
import { SIGNING_RECORD_KEY } from "../../provision/cloudflare/r2-token.js";
import { ACCOUNT_SETUP_VERSION, deepLink, TOKEN, TOKEN_WITH_DOMAINS, type TokenPolicy } from "../../provision/cloudflare/permissions.js";
import { readSetupRecord, SETUP_STEPS } from "../../provision/cloudflare/setup-record.js";
import { acquireSetupLock, LOCK_DATABASE, readSetupLock } from "../../provision/cloudflare/setup-lock.js";
import { applySetupSteps } from "../../provision/cloudflare/setup-steps.js";
import { createCloudflareTarget } from "../../provision/cloudflare/target.js";
import { runSetupAccount } from "../../provision/core/setup-account.js";
import type { CloudflareApi } from "../../provision/cloudflare/api.js";
import { handleAdminRequest } from "../../admin-app/app.js";
import { API_BASE, CLIENT_ID, CLIENT_SECRET, DISCOVERY, fakeCloudflare, ORIGIN } from "../../admin-app/fake-cloudflare.test-support.js";
import { createSetupPage } from "../../admin-app/setup-page.js";
import { dashboardPolicies, groupNamed, OTHER_ACCOUNT, SetupWorld } from "../../provision/cloudflare/setup-world.test-support.js";
import { runLocalSetup } from "../../provision/core/local-setup.js";
import { readDevVars } from "../../secrets/dev-vars.js";
import { captureIo } from "../io.test-support.js";
import { EventEmitter } from "node:events";
import { cloudflareSetupCommand, processInterrupts, type CloudflareSetupCommandDeps } from "./cloudflare-setup.js";

const TOKEN_VALUE = "MARKER-user-token-value-00000000000001";
const OTHER_VALUE = "MARKER-other-token-value-0000000000003";
const TOKEN_ID = "MARKERtokenid";
const SUB = "pf-markersubdomain";
const ADMIN_URL = `https://prototype-admin.${SUB}.workers.dev`;
const NOW = new Date("2026-11-27T12:00:00.000Z");
const LINK = deepLink("token");
const AUTH_SOURCE = 'export default { fetch() { return new Response("auth app"); } };';

type Io = ReturnType<typeof captureIo>;
const runs: { io: Io; world: SetupWorld }[] = [];
const dirs: string[] = [];

afterEach(() => {
  // No output of any run holds a token value, an account ID, a token ID, a zone ID or the subdomain.
  for (const { io, world } of runs.splice(0)) {
    // The one place the subdomain is printed: the admin app's URL in the summary (DEC-0686). On standard output only.
    const text = io.out.split(ADMIN_URL).join("<admin app URL>") + io.err;
    const zoneIds = [...world.accounts.values()].flatMap((a) => [...a.cloud.zones.values()].map((z) => z.id));
    for (const secret of ["MARKER", ACCOUNT, OTHER_ACCOUNT, SUB, ...zoneIds]) expect(text, `output holds ${secret.slice(0, 6)}…`).not.toContain(secret);
    // The messages leave the values out themselves; the run's redaction (DEC-0590) is only a backstop.
    expect(text).not.toContain("[hidden]");
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const temp = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};

/** A project folder: a git repository with `.env.cloudflare` ignored (the local setup's line). */
function project(options: { repo?: boolean; gitignore?: string } = {}): string {
  const dir = temp("cf-setup-");
  if (options.repo !== false) execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
  if (options.gitignore !== undefined || options.repo !== false) writeFileSync(join(dir, ".gitignore"), options.gitignore ?? ".env.cloudflare\n");
  return dir;
}

/** A home directory, with the secrets file when `text` is given. */
function home(text?: string, mode = 0o600): string {
  const h = temp("cf-home-");
  if (text !== undefined) {
    mkdirSync(join(h, ".secrets"), { recursive: true });
    writeFileSync(join(h, ".secrets", "cloudflare"), text, { mode });
    chmodSync(join(h, ".secrets", "cloudflare"), mode);
  }
  return h;
}
const secretsOf = (h: string): string => join(h, ".secrets", "cloudflare");
const credential = (token = TOKEN_VALUE, account = ACCOUNT): string => `CLOUDFLARE_API_TOKEN=${token}\nCLOUDFLARE_ACCOUNT_ID=${account}\n`;

/** A world whose accounts have no setup yet (no subdomain, so setup registers `SUB`). */
function freshWorld(): SetupWorld {
  const world = new SetupWorld();
  world.cloud().subdomain = undefined;
  return world;
}

/** The account set up as an earlier run (or the admin app) left it: every step and the record. */
async function setUpAccount(world: SetupWorld, accountId = ACCOUNT): Promise<void> {
  const cloud = world.cloud(accountId);
  cloud.subdomain = undefined;
  await applySetupSteps(cloud.api, ACCOUNT, { steps: SETUP_STEPS, setupVersion: ACCOUNT_SETUP_VERSION, frameworkVersion: "0.0.0-test", now: () => NOW, newSubdomain: () => SUB });
}

/** A set-up account with the user's token (every permission of `TOKEN`). */
async function setUpWorld(): Promise<SetupWorld> {
  const world = freshWorld();
  await setUpAccount(world);
  world.addToken("token", TOKEN_VALUE, TOKEN_ID);
  return world;
}

/** The local setup without npm: the real git-ignore step, the others already done. */
const fakeLocalSetup: NonNullable<CloudflareSetupCommandDeps["localSetup"]> = async (dir, o) => {
  const r = await o.ensureIgnored(dir);
  return [
    { step: "dependencies", result: "already" },
    { step: "local-secrets", result: "already" },
    r === "added" ? { step: "gitignore", result: "applied", message: "added .env.cloudflare to .gitignore" } : r === "already" ? { step: "gitignore", result: "already" } : { step: "gitignore", result: "warned", message: `WARNING: ${r}` },
  ];
};

interface RunOptions {
  env?: Record<string, string>;
  home?: string;
  args?: string[];
  protectedTokenIds?: string[];
  reach?: (url: string) => Promise<void>;
  localSetup?: CloudflareSetupCommandDeps["localSetup"];
  apiFor?: CloudflareSetupCommandDeps["apiFor"];
  /** Further dependencies (the interrupt hook, the lock's holder name). */
  extra?: Partial<CloudflareSetupCommandDeps>;
}

async function run(world: SetupWorld, dir: string, options: RunOptions = {}): Promise<{ status: number; io: Io; reached: string[] }> {
  const io = captureIo(dir);
  runs.push({ io, world });
  const reached: string[] = [];
  const status = await cloudflareSetupCommand({
    env: options.env ?? {},
    home: options.home ?? home(),
    apiFor: options.apiFor ?? world.apiFor,
    reach: options.reach ?? (async (url) => void reached.push(url)),
    localSetup: options.localSetup ?? fakeLocalSetup,
    stepOptions: { newSubdomain: () => SUB },
    frameworkVersion: "0.0.0-test",
    authAppSource: () => AUTH_SOURCE,
    now: () => NOW,
    ...(options.protectedTokenIds === undefined ? {} : { protectedTokenIds: options.protectedTokenIds }),
    ...options.extra,
  })(options.args ?? [], io);
  return { status, io, reached };
}

/** Requests that change the user's token (update, roll, delete), sent with any token. */
const tokenWrites = (world: SetupWorld, id = TOKEN_ID): string[] => world.requests.filter((r) => /^\S+ (PUT|PATCH|POST|DELETE) /.test(r) && r.toLowerCase().includes(`/tokens/${id.toLowerCase()}`));

describe("cloudflare-setup: no credential (owner decision 2, DEC-0795)", () => {
  it("prints the two-line template with nothing after the =, the resolved secrets file, the environment variables, the token link and the next prompt; writes nothing, sends nothing; exit 1", async () => {
    const world = new SetupWorld();
    const dir = project();
    const h = home();
    const { status, io } = await run(world, dir, { home: h });
    expect(status).toBe(1);
    const lines = io.out.split("\n");
    const at = lines.indexOf("CLOUDFLARE_API_TOKEN=");
    expect(at).toBeGreaterThan(-1);
    expect(lines[at + 1]).toBe("CLOUDFLARE_ACCOUNT_ID=");
    expect(io.out).toContain("No Cloudflare credential was found.");
    expect(io.out).toContain(`in the file ${secretsOf(h)}, shared by every project`);
    expect(io.out).toContain("Environment variables");
    expect(io.out).toContain("The environment variables win over the file.");
    expect(lines.map((l) => l.trim())).toContain(LINK);
    expect(io.out).toContain(TOKEN_PAGE_CHOICES);
    expect(io.out).toContain(ACCOUNT_ID_HELP);
    expect(io.out).toContain(NEXT_PROMPT);
    expect(io.out).not.toMatch(/bootstrap/i);
    expect(world.requests).toEqual([]);
    expect(existsSync(join(dir, ".env.cloudflare"))).toBe(false);
    expect(readdirSync(h)).toEqual([]);
  });

  it("CLOUDFLARE_SECRETS_FILE set: its path is the one printed", async () => {
    const h = home();
    const { status, io } = await run(new SetupWorld(), project(), { home: h, env: { CLOUDFLARE_SECRETS_FILE: "~/keys/cf.env" } });
    expect(status).toBe(1);
    expect(io.out).toContain(`in the file ${join(h, "keys", "cf.env")}, shared by every project`);
  });

  it("only one of the two set: names the missing one, with the template and the link; no request; exit 1", async () => {
    const world = await setUpWorld();
    const onlyToken = await run(world, project(), { env: { CLOUDFLARE_API_TOKEN: TOKEN_VALUE } });
    expect(onlyToken.status).toBe(1);
    expect(onlyToken.io.out).toContain("CLOUDFLARE_ACCOUNT_ID is not set.");
    expect(onlyToken.io.out).toContain("CLOUDFLARE_API_TOKEN=\nCLOUDFLARE_ACCOUNT_ID=\n");
    expect(onlyToken.io.out).toContain(LINK);
    const onlyAccount = await run(world, project(), { home: home(`CLOUDFLARE_ACCOUNT_ID=${ACCOUNT}\n`) });
    expect(onlyAccount.status).toBe(1);
    expect(onlyAccount.io.out).toContain("CLOUDFLARE_API_TOKEN is not set.");
    expect(world.requests).toEqual([]);
  });
});

describe("cloudflare-setup: where the credential comes from (owner decision 1, DEC-0795; SETUP-REQ-002)", () => {
  it("from the secrets file: says so by path, never the value; a set-up account needs nothing; the file is left byte for byte", async () => {
    const world = await setUpWorld();
    const h = home(credential());
    const { status, io } = await run(world, project(), { home: h });
    expect(status).toBe(0);
    expect(io.out).toContain(`CLOUDFLARE_API_TOKEN: from the file ${secretsOf(h)}`);
    expect(io.out).toContain(`CLOUDFLARE_ACCOUNT_ID: from the file ${secretsOf(h)}`);
    expect(io.out).toContain("Everything is already set up and current: nothing to do.");
    expect(readFileSync(secretsOf(h), "utf8")).toBe(credential());
    expect(world.writes()).toEqual([]);
  });

  it("from the environment: says so by variable; no file is created", async () => {
    const world = await setUpWorld();
    const h = home();
    const dir = project();
    const { status, io } = await run(world, dir, { home: h, env: { CLOUDFLARE_API_TOKEN: TOKEN_VALUE, CLOUDFLARE_ACCOUNT_ID: ACCOUNT } });
    expect(status).toBe(0);
    expect(io.out).toContain("CLOUDFLARE_API_TOKEN: from the environment variable CLOUDFLARE_API_TOKEN");
    expect(io.out).toContain("CLOUDFLARE_ACCOUNT_ID: from the environment variable CLOUDFLARE_ACCOUNT_ID");
    expect(readdirSync(h)).toEqual([]);
    expect(existsSync(join(dir, ".env.cloudflare"))).toBe(false);
  });

  it("the environment wins over the file: a broken token in the file is not used, and the difference is noted by name", async () => {
    const world = await setUpWorld();
    const h = home(credential(OTHER_VALUE));
    const { status, io } = await run(world, project(), { home: h, env: { CLOUDFLARE_API_TOKEN: TOKEN_VALUE } });
    expect(status).toBe(0);
    expect(io.out).toContain("CLOUDFLARE_API_TOKEN: from the environment variable CLOUDFLARE_API_TOKEN");
    expect(io.out).toContain(`CLOUDFLARE_ACCOUNT_ID: from the file ${secretsOf(h)}`);
    expect(io.err).toContain("cloudflare-setup: note: CLOUDFLARE_API_TOKEN is set in both the environment and");
    expect(world.requests.some((r) => r.startsWith("? "))).toBe(false);
  });

  it.runIf(process.platform !== "win32")("a secrets file others can read: warned about on standard error, and the run's result is unchanged (DEC-0800)", async () => {
    const world = await setUpWorld();
    const h = home(credential(), 0o644);
    const { status, io } = await run(world, project(), { home: h });
    expect(status).toBe(0);
    expect(io.err).toContain(`cloudflare-setup: note: the secrets file ${secretsOf(h)} can be read by other users (mode 644); make it private with: chmod 600 ${secretsOf(h)}`);
  });

  it("an old .env.cloudflare and a CLOUDFLARE_BOOTSTRAP_TOKEN are not used: each gets a note, and the run goes on with the one credential (DEC-0799)", async () => {
    const world = await setUpWorld();
    world.addToken("token", OTHER_VALUE, "MARKERother");
    const dir = project();
    writeFileSync(join(dir, ".env.cloudflare"), `CLOUDFLARE_BOOTSTRAP_TOKEN=${OTHER_VALUE}\nCLOUDFLARE_API_TOKEN=${OTHER_VALUE}\n`);
    const { status, io } = await run(world, dir, { home: home(credential()), env: { CLOUDFLARE_BOOTSTRAP_TOKEN: OTHER_VALUE } });
    expect(status).toBe(0);
    expect(io.err).toContain("cloudflare-setup: note: .env.cloudflare in the project folder is no longer read");
    expect(io.err).toContain("cloudflare-setup: note: CLOUDFLARE_BOOTSTRAP_TOKEN is no longer used and was ignored");
    expect(world.requests.filter((r) => r.startsWith("MARKERother "))).toEqual([]);
    expect(readFileSync(join(dir, ".env.cloudflare"), "utf8")).toBe(`CLOUDFLARE_BOOTSTRAP_TOKEN=${OTHER_VALUE}\nCLOUDFLARE_API_TOKEN=${OTHER_VALUE}\n`);
  });
});

describe("cloudflare-setup: a fresh account, set up in one run with the one token (DEC-0798)", () => {
  it("makes the OAuth clients, the admin app, the auth app, the shared buckets, the signing credential and the setup record; never touches the user's token; a second run changes nothing", async () => {
    const world = freshWorld();
    const user = world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    const policiesBefore = JSON.stringify(user.policies);
    const h = home(credential());
    const { status, io, reached } = await run(world, project(), { home: h });
    expect(io.err).toBe("");
    expect(status).toBe(0);
    expect(io.out).toContain("CLOUDFLARE_API_TOKEN: has every permission the framework needs");
    expect(io.out).toContain(`OAuth clients: created ${CLIENT_NAMES.admin} and ${CLIENT_NAMES.signin}`);
    expect(io.out).toContain("admin app: deployed (Worker prototype-admin)");
    expect(io.out).toContain("account setup: The auth app is deployed at Worker prototype-auth on the account's workers.dev subdomain, with its new D1 database.");
    expect(io.out).toContain(`account setup: Recorded account setup version ${String(ACCOUNT_SETUP_VERSION)}.`);
    expect(io.out).toContain("Cloudflare setup is complete.");
    expect(io.out).toContain(`  admin app (optional; status and cleanup pages): ${ADMIN_URL}`);
    expect(io.out).toContain("Next step: deploy a test stage: npm run deploy -- --target cloudflare --stage test-first");
    expect(io.out).not.toMatch(/bootstrap token|everyday token|Everyday token page/i);
    const cloud = world.cloud();
    expect([...cloud.oauthClients.values()].map((c) => c.name).sort()).toEqual([CLIENT_NAMES.admin, CLIENT_NAMES.signin].sort());
    expect(cloud.workers.has("prototype-admin")).toBe(true);
    expect(cloud.workers.has("prototype-auth")).toBe(true);
    // The auth app's database, and the setup lock's (DEC-0811).
    expect(cloud.d1Databases.map((d) => d.name).sort()).toEqual(["prototype-auth", "prototype-setup-lock"]);
    const record = await readSetupRecord(cloud.api, ACCOUNT);
    expect(record?.setupVersion).toBe(ACCOUNT_SETUP_VERSION);
    // The user's token: never updated, rolled or deleted; still valid with the same policies.
    expect(tokenWrites(world)).toEqual([]);
    expect(user.deleted).toBe(false);
    expect(JSON.stringify(user.policies)).toBe(policiesBefore);
    expect(reached).toEqual(["https://api.cloudflare.com/client/v4/", `https://${ACCOUNT}.r2.cloudflarestorage.com/`, `https://prototype-framework-reachability.${SUB}.workers.dev/`]);
    expect(readFileSync(secretsOf(h), "utf8")).toBe(credential());

    world.requests.length = 0;
    const again = await run(world, project(), { home: h });
    expect(again.status).toBe(0);
    expect(again.io.out).toContain("Everything is already set up and current: nothing to do.");
    expect(world.writes()).toEqual([]);
  });

  it("an account set up by the admin app earlier (or 0.2.0-rc01) is current: nothing is written", async () => {
    const world = await setUpWorld();
    const { status, io } = await run(world, project(), { home: home(credential()) });
    expect(status).toBe(0);
    expect(io.out).toContain("Everything is already set up and current: nothing to do.");
    expect(io.out).not.toContain("admin app (optional");
    expect(world.writes()).toEqual([]);
  });

  it("a setup record from an older release: the setup runs again and records the current version", async () => {
    const world = freshWorld();
    await applySetupSteps(world.cloud().api, ACCOUNT, { steps: SETUP_STEPS, setupVersion: 1, frameworkVersion: "0.1.1", now: () => NOW, newSubdomain: () => SUB });
    world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    const { status, io } = await run(world, project(), { home: home(credential()) });
    expect(status).toBe(0);
    expect(io.out).toContain("Cloudflare setup is complete.");
    expect((await readSetupRecord(world.cloud().api, ACCOUNT))?.setupVersion).toBe(ACCOUNT_SETUP_VERSION);
    expect(tokenWrites(world)).toEqual([]);
  });

  it("a step that fails stops the run with exit 1 and its cause; the user's token is still untouched", async () => {
    const world = freshWorld();
    const user = world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    const apiFor = (value: string) => {
      const api = world.apiFor(value);
      return async (method: Parameters<typeof api>[0], path: string, body?: unknown) =>
        method === "PUT" && path.endsWith("/workers/scripts/prototype-auth") ? { status: 500, body: { success: false, errors: [{ code: 10000, message: "injected" }], result: null } } : api(method, path, body);
    };
    const { status, io } = await run(world, project(), { home: home(credential()), apiFor });
    expect(status).toBe(1);
    expect(io.err).toContain("cloudflare-setup failed: uploading the auth app (Worker prototype-auth) failed");
    expect(tokenWrites(world)).toEqual([]);
    expect(user.deleted).toBe(false);
  });

  it("the signing step replaces an old signing token found by name through the guard, and no other token (DEC-0618)", async () => {
    const world = freshWorld();
    world.cloud().tokens.set("old-sign-id", { name: "prototype-r2-signing", resources: {} });
    world.cloud().tokens.set("unrelated-id", { name: "someone-else", resources: {} });
    const api = guardTokenWrites(world.cloud().api, { protectedIds: new Set(), userTokenId: "user-id" });
    await applySetupSteps(api, ACCOUNT, { steps: SETUP_STEPS, setupVersion: ACCOUNT_SETUP_VERSION, frameworkVersion: "0.0.0-test", now: () => NOW, newSubdomain: () => SUB });
    expect(world.cloud().tokens.has("old-sign-id")).toBe(false);
    expect(world.cloud().tokens.has("unrelated-id")).toBe(true);
  });
});

describe("cloudflare-setup: one run at a time writes the account setup (DEC-0811)", () => {
  type Api = ReturnType<SetupWorld["apiFor"]>;
  /** A run's API that records the run's own requests and stops before the first one `pauseAt` matches until `resume()`. */
  function paused(world: SetupWorld, pauseAt: (method: string, path: string) => boolean) {
    const sent: string[] = [];
    let resume = () => {};
    const gate = new Promise<void>((r) => (resume = r));
    let reached = () => {};
    const atPause = new Promise<void>((r) => (reached = r));
    let waited = false;
    const apiFor = (value: string): Api => {
      const api = world.apiFor(value);
      return async (method, path, body) => {
        if (!waited && pauseAt(method, path)) {
          waited = true;
          reached();
          await gate;
        }
        sent.push(`${method} ${path}`);
        return api(method, path, body);
      };
    };
    return { apiFor, sent, atPause, resume: () => resume() };
  }
  const recording = (world: SetupWorld) => {
    const sent: string[] = [];
    const apiFor = (value: string): Api => {
      const api = world.apiFor(value);
      return async (method, path, body) => {
        sent.push(`${method} ${path}`);
        return api(method, path, body);
      };
    };
    return { apiFor, sent };
  };
  const writesIn = (sent: readonly string[]) => sent.filter((r) => !r.startsWith("GET "));
  const isLockRequest = (r: string) => /\/d1\/database(\/[^/]+\/query)?$/.test(r.split(" ")[1]!.split("?")[0]!);
  const atOAuthList = (method: string, path: string) => method === "GET" && path.includes("/oauth_clients");
  const lockNow = (world: SetupWorld) => readSetupLock(world.cloud().api, ACCOUNT);
  const expireLock = (world: SetupWorld) => {
    const cloud = world.cloud();
    cloud.d1Sql.get(cloud.d1Databases.find((d) => d.name === LOCK_DATABASE)!.uuid)!.exec("UPDATE setup_lock SET expires_at = unixepoch() - 1, acquired_at = unixepoch() - 700");
  };

  it("two runs on a fresh account at the same time: the second stops with exit 1 and 'another setup is running', writing nothing but its lock attempt; the first completes with one pair of clients; the lock is freed", async () => {
    const world = freshWorld();
    world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    const h = home(credential());
    const a = paused(world, atOAuthList);
    const first = run(world, project(), { home: h, apiFor: a.apiFor, extra: { lockHolder: "machine-a" } });
    await a.atPause;
    const b = recording(world);
    const second = await run(world, project(), { home: h, apiFor: b.apiFor, extra: { lockHolder: "machine-b" } });
    expect(second.status).toBe(1);
    expect(second.io.out).toContain("Another setup run is setting up this Cloudflare account (on machine-a, started less than a minute ago), so this run changed nothing.");
    expect(second.io.out).toContain("Wait for it to finish, then run npm run cloudflare-setup again.");
    expect(second.io.out).toContain("its lock frees itself within 10 minutes");
    expect(second.io.out).not.toContain("Cloudflare setup is complete.");
    expect(writesIn(b.sent).filter((r) => !isLockRequest(r))).toEqual([]);
    expect(b.sent.some((r) => r.includes("/oauth_clients"))).toBe(false);
    a.resume();
    const done = await first;
    expect(done.io.err).toBe("");
    expect(done.status).toBe(0);
    const cloud = world.cloud();
    expect([...cloud.oauthClients.values()].map((c) => c.name).sort()).toEqual([CLIENT_NAMES.admin, CLIENT_NAMES.signin].sort());
    const store = [...cloud.secretStores.values()];
    expect(store).toHaveLength(1);
    for (const c of cloud.oauthClients.values()) expect([...store[0]!.secrets.values()].some((s) => s.value === c.id)).toBe(true);
    expect(cloud.d1Databases.map((d) => d.name).sort()).toEqual([LOCK_DATABASE, "prototype-auth"].sort());
    expect(await lockNow(world)).toBeUndefined();
  });

  it("a run that waited until the other finished finds the account current after taking the lock: nothing more is written", async () => {
    const world = freshWorld();
    world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    const h = home(credential());
    // Run b reads the setup as not current, then run a does the whole setup before b takes the lock.
    let aDone: Promise<unknown> | undefined;
    const b = recording(world);
    const apiFor = (value: string): Api => {
      const api = b.apiFor(value);
      return async (method, path, body) => {
        if (aDone === undefined && method === "GET" && path.includes("/d1/database?")) {
          aDone = run(world, project(), { home: h });
          await aDone;
          b.sent.length = 0;
        }
        return api(method, path, body);
      };
    };
    const second = await run(world, project(), { home: h, apiFor });
    expect(second.status).toBe(0);
    expect(second.io.out).toContain("Everything is already set up and current: nothing to do.");
    expect(writesIn(b.sent).filter((r) => !isLockRequest(r))).toEqual([]);
    expect([...world.cloud().oauthClients.values()]).toHaveLength(2);
    expect(await lockNow(world)).toBeUndefined();
  });

  it("a step that fails: exit 1 with its cause, and the lock is freed", async () => {
    const world = freshWorld();
    world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    const apiFor = (value: string): Api => {
      const api = world.apiFor(value);
      return async (method, path, body) =>
        method === "PUT" && path.endsWith("/workers/scripts/prototype-auth") ? { status: 500, body: { success: false, errors: [{ code: 10000, message: "injected" }], result: null } } : api(method, path, body);
    };
    const { status, io } = await run(world, project(), { home: home(credential()), apiFor });
    expect(status).toBe(1);
    expect(io.err).toContain("uploading the auth app (Worker prototype-auth) failed");
    expect(world.cloud().d1Databases.some((d) => d.name === LOCK_DATABASE)).toBe(true);
    expect(await lockNow(world)).toBeUndefined();
  });

  it("Ctrl-C during the write phase: the interrupt handler frees the lock; the hook is removed when the run ends", async () => {
    const world = freshWorld();
    world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    let handler: (() => Promise<void>) | undefined;
    let removed = 0;
    const onInterrupt = (h: () => Promise<void>) => {
      handler = h;
      return () => void removed++;
    };
    const a = paused(world, atOAuthList);
    const first = run(world, project(), { home: home(credential()), apiFor: a.apiFor, extra: { onInterrupt } });
    await a.atPause;
    expect(handler).toBeDefined();
    expect((await lockNow(world))?.holder).toBeDefined();
    await handler!();
    expect(await lockNow(world)).toBeUndefined();
    a.resume();
    await first;
    expect(removed).toBe(1);
  });

  it("the CLI's hook (processInterrupts): SIGINT or SIGTERM frees the lock, then exits 130 or 143; removed, a signal does nothing; a release that hangs is cut off", async () => {
    const proc = Object.assign(new EventEmitter(), { exitCodes: [] as number[], exit(code: number) { this.exitCodes.push(code); } });
    let released = 0;
    const off = processInterrupts(proc, 50)(async () => void released++);
    proc.emit("SIGINT", "SIGINT");
    await new Promise((r) => setTimeout(r, 10));
    expect(released).toBe(1);
    expect(proc.exitCodes).toEqual([130]);
    off();
    expect(proc.listenerCount("SIGINT") + proc.listenerCount("SIGTERM")).toBe(0);
    processInterrupts(proc, 50)(async () => void released++);
    proc.emit("SIGTERM", "SIGTERM");
    await new Promise((r) => setTimeout(r, 10));
    expect(proc.exitCodes).toEqual([130, 143]);
    const hanging = Object.assign(new EventEmitter(), { exitCodes: [] as number[], exit(code: number) { this.exitCodes.push(code); } });
    processInterrupts(hanging, 30)(() => new Promise<void>(() => {}));
    hanging.emit("SIGINT", "SIGINT");
    await new Promise((r) => setTimeout(r, 80));
    expect(hanging.exitCodes).toEqual([130]);
  });

  it("no interrupt hook before the lock is taken: a current account takes no lock and registers nothing", async () => {
    const world = await setUpWorld();
    let registered = 0;
    const { status } = await run(world, project(), { home: home(credential()), extra: { onInterrupt: () => (registered++, () => {}) } });
    expect(status).toBe(0);
    expect(registered).toBe(0);
    expect(world.cloud().d1Databases.some((d) => d.name === LOCK_DATABASE)).toBe(false);
  });

  it("a crashed run's lock: a run before its expiry stops and says when it frees itself; a run after it takes it over and completes", async () => {
    const world = freshWorld();
    world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    const h = home(credential());
    const crashed = await acquireSetupLock(world.cloud().api, ACCOUNT, { owner: "crashed-run", holder: "old-laptop" });
    expect("lock" in crashed).toBe(true);
    const blocked = await run(world, project(), { home: h });
    expect(blocked.status).toBe(1);
    expect(blocked.io.out).toContain("(on old-laptop, started less than a minute ago)");
    expect(blocked.io.out).toContain("its lock frees itself within 10 minutes");
    expect(world.cloud().oauthClients.size).toBe(0);
    expireLock(world);
    const after = await run(world, project(), { home: h });
    expect(after.io.err).toBe("");
    expect(after.status).toBe(0);
    expect(after.io.out).toContain("Cloudflare setup is complete.");
    expect(await lockNow(world)).toBeUndefined();
  });

  it("a run whose lock expired and was taken over stops at its next step with exit 1, and leaves the other run's lock", async () => {
    const world = freshWorld();
    world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    const a = paused(world, atOAuthList);
    const first = run(world, project(), { home: home(credential()), apiFor: a.apiFor });
    await a.atPause;
    expireLock(world);
    const other = await acquireSetupLock(world.cloud().api, ACCOUNT, { owner: "run-c", holder: "machine-c" });
    expect("lock" in other).toBe(true);
    a.resume();
    const done = await first;
    expect(done.status).toBe(1);
    expect(done.io.err).toContain("this run's setup lock expired and another setup run took it over");
    expect(world.cloud().workers.has("prototype-admin")).toBe(false);
    expect((await lockNow(world))?.owner).toBe("run-c");
  });
});

describe("cloudflare-setup: the opt-in zone permissions of an app with custom domains (PL-15, Q3-12 (a), DEC-0942)", () => {
  const LINK_WITH_DOMAINS = deepLink("token", { domains: true });
  /** A project whose prod stage declares custom domains in zone example.test. */
  function projectWithDomains(hostnames = ["app.example.test", "www.example.test"]): string {
    const dir = project();
    mkdirSync(join(dir, "config", "cloudflare"), { recursive: true });
    writeFileSync(join(dir, "config", "cloudflare", "prod.json"), JSON.stringify({ values: {}, framework: { domains: { hostnames, canonical: hostnames[0] } } }));
    writeFileSync(join(dir, "config", "cloudflare", "test.json"), JSON.stringify({ values: {}, framework: {} }));
    return dir;
  }

  it("a token without the zone groups: names Zone Read and Zone Settings Read on the zone, with the link that ticks them; nothing written; exit 1", async () => {
    const world = await setUpWorld();
    const { status, io } = await run(world, projectWithDomains(), { home: home(credential()) });
    expect(status).toBe(1);
    expect(io.out).toContain("custom domains (app.example.test, www.example.test) need these zone permissions");
    // Without Zone Read the zones cannot be looked up: both groups are named for the domains' zones.
    expect(io.out).toContain('  - Zone Read on the zones of these domains (API name "Zone Read")');
    expect(io.out).toContain('  - Zone Settings Read on the zones of these domains (API name "Zone Settings Read")');
    expect(io.out).toContain(LINK_WITH_DOMAINS);
    expect(io.out).toContain(NEXT_PROMPT);
    expect(world.writes()).toEqual([]);
    expect(tokenWrites(world)).toEqual([]);
  });

  it("a token with Zone Read but not Zone Settings Read: names the missing group on the zone by name; exit 1", async () => {
    const world = await setUpWorld();
    world.token(TOKEN_ID).policies = dashboardPolicies(TOKEN_WITH_DOMAINS.filter((g) => g.name !== "Zone Settings Read"), ACCOUNT);
    const { status, io } = await run(world, projectWithDomains(), { home: home(credential()) });
    expect(status).toBe(1);
    expect(io.out).toContain('  - Zone Settings Read on zone example.test (API name "Zone Settings Read")');
    expect(io.out).not.toContain("  - Zone Read on");
    expect(io.out).toContain(LINK_WITH_DOMAINS);
  });

  it("a token made from the link with domains: has every permission, the zone ones too; exit 0", async () => {
    const world = await setUpWorld();
    world.token(TOKEN_ID).policies = dashboardPolicies(TOKEN_WITH_DOMAINS, ACCOUNT);
    const { status, io } = await run(world, projectWithDomains(), { home: home(credential()) });
    expect(status).toBe(0);
    expect(io.out).toContain("CLOUDFLARE_API_TOKEN: has the zone permissions for the custom domains (zone example.test)");
  });

  it("a hostname in no zone of the account stops, naming it; exit 1", async () => {
    const world = await setUpWorld();
    world.token(TOKEN_ID).policies = dashboardPolicies(TOKEN_WITH_DOMAINS, ACCOUNT);
    const { status, io } = await run(world, projectWithDomains(["app.elsewhere.example"]), { home: home(credential()) });
    expect(status).toBe(1);
    expect(io.out).toContain("custom domain app.elsewhere.example: no zone of this Cloudflare account holds it");
    expect(world.writes()).toEqual([]);
  });

  it("an app without custom domains is not asked for zone permissions, and its links tick none (opt-in)", async () => {
    const world = await setUpWorld();
    const { status, io } = await run(world, project(), { home: home(credential()) });
    expect(status).toBe(0);
    expect(io.out).not.toContain("zone permissions");
    expect(world.requests.some((r) => r.includes("/zones"))).toBe(false);
    world.token(TOKEN_ID).policies = dashboardPolicies(TOKEN.filter((g) => g.name !== "D1 Write"), ACCOUNT);
    const missing = await run(world, project(), { home: home(credential()) });
    expect(missing.io.out).toContain(LINK);
    expect(missing.io.out).not.toContain(LINK_WITH_DOMAINS);
  });

  it("an app with custom domains gets the link with the zone groups when account permissions are missing too", async () => {
    const world = await setUpWorld();
    world.token(TOKEN_ID).policies = dashboardPolicies(TOKEN.filter((g) => g.name !== "D1 Write"), ACCOUNT);
    const { status, io } = await run(world, projectWithDomains(), { home: home(credential()) });
    expect(status).toBe(1);
    expect(io.out).toContain(LINK_WITH_DOMAINS);
  });

  it("evaluator: no output of an app with custom domains, and no token link, carries the token's value", async () => {
    const world = await setUpWorld();
    const runs = [await run(world, projectWithDomains(), { home: home(credential()) })];
    world.token(TOKEN_ID).policies = dashboardPolicies(TOKEN_WITH_DOMAINS.filter((g) => g.name !== "Zone Settings Read"), ACCOUNT);
    runs.push(await run(world, projectWithDomains(), { home: home(credential()) }));
    runs.push(await run(world, projectWithDomains(["app.elsewhere.example"]), { home: home(credential()) }));
    world.token(TOKEN_ID).policies = dashboardPolicies(TOKEN_WITH_DOMAINS, ACCOUNT);
    runs.push(await run(world, projectWithDomains(), { home: home(credential()) }));
    for (const { io } of runs) {
      expect(io.out + io.err).not.toContain(TOKEN_VALUE);
      for (const link of (io.out + io.err).match(/https:\/\/\S+/g) ?? []) expect(link).not.toContain(TOKEN_VALUE);
    }
    expect(LINK_WITH_DOMAINS).not.toMatch(/token=|MARKER/);
  });
});

describe("cloudflare-setup: the token's permissions (owner decision 4, DEC-0797)", () => {
  it("missing two of the six: names exactly those two as the dashboard shows them, with the link; nothing written; exit 1", async () => {
    const world = await setUpWorld();
    world.token(TOKEN_ID).policies = dashboardPolicies(
      TOKEN.filter((g) => g.name !== "OAuth Client Write" && g.name !== "D1 Write"),
      ACCOUNT,
    );
    const { status, io } = await run(world, project(), { home: home(credential()) });
    expect(status).toBe(1);
    expect(io.out).toContain('CLOUDFLARE_API_TOKEN lacks these 2 permissions on the account "Main account":');
    expect(io.out).toContain('  - D1 Edit (account; API name "D1 Write")');
    expect(io.out).toContain('  - OAuth Client Edit (account; API name "OAuth Client Write")');
    expect(io.out.match(/^ {2}- /gm)).toHaveLength(2);
    expect(io.out).toContain(LINK);
    expect(io.out).toContain(NEXT_PROMPT);
    expect(world.writes()).toEqual([]);
    expect(tokenWrites(world)).toEqual([]);
  });

  it("missing one: says 'this permission'", async () => {
    const world = await setUpWorld();
    world.token(TOKEN_ID).policies = dashboardPolicies(TOKEN.filter((g) => g.name !== "Workers R2 Storage Write"), ACCOUNT);
    const { status, io } = await run(world, project(), { home: home(credential()) });
    expect(status).toBe(1);
    expect(io.out).toContain('CLOUDFLARE_API_TOKEN lacks this permission on the account "Main account":\n  - Workers R2 Storage Edit (account; API name "Workers R2 Storage Write")');
  });

  it("more permissions than needed (zone groups, extra account groups): nothing is said about them; exit 0", async () => {
    const world = await setUpWorld();
    world.token(TOKEN_ID).policies = [
      ...dashboardPolicies([...TOKEN, groupNamed("Secrets Store Read"), groupNamed("Workers Scripts Write")], ACCOUNT),
      { id: "pol-x", effect: "allow", resources: { [`com.cloudflare.api.account.${ACCOUNT}`]: "*" }, permission_groups: [{ id: "c8fed203ed3043cba015a93ad1616f1f", name: "Zone Read" }, { id: "extra", name: "Billing Read" }] },
    ];
    const { status, io } = await run(world, project(), { home: home(credential()) });
    expect(status).toBe(0);
    expect(io.out + io.err).not.toMatch(/more (permissions|than)|broad|too many|extra/i);
  });

  it("a token that cannot read its own permissions: names Account API Tokens Edit, says the others could not be checked, gives the link; exit 1", async () => {
    const world = await setUpWorld();
    world.token(TOKEN_ID).policies = dashboardPolicies(TOKEN.filter((g) => g.name !== "Account API Tokens Write"), ACCOUNT);
    const { status, io } = await run(world, project(), { home: home(credential()) });
    expect(status).toBe(1);
    expect(io.out).toContain("CLOUDFLARE_API_TOKEN cannot read its own permissions (HTTP 403");
    expect(io.out).toContain('  - Account API Tokens Edit (account; API name "Account API Tokens Write")');
    expect(io.out).toContain("Setup could not check its other permissions.");
    expect(io.out).toContain(LINK);
    expect(world.writes()).toEqual([]);
  });

  it("a deny policy takes a group away: it is named as missing", async () => {
    const world = await setUpWorld();
    const d1 = groupNamed("D1 Write");
    world.token(TOKEN_ID).policies = [...dashboardPolicies(TOKEN, ACCOUNT), { id: "deny", effect: "deny", resources: { [`com.cloudflare.api.account.${ACCOUNT}`]: "*" }, permission_groups: [{ id: d1.id }] } as TokenPolicy];
    const { status, io } = await run(world, project(), { home: home(credential()) });
    expect(status).toBe(1);
    expect(io.out).toContain('  - D1 Edit (account; API name "D1 Write")');
  });

  it("a user token (My Profile) that sees two accounts with every permission: the named account is used; its permissions are read from /user/tokens", async () => {
    const world = await setUpWorld();
    world.addAccount(OTHER_ACCOUNT, "Other account");
    world.addUserToken(OTHER_VALUE, "MARKERuser", [ACCOUNT, OTHER_ACCOUNT]);
    const { status, io } = await run(world, project(), { home: home(credential(OTHER_VALUE)) });
    expect(world.requests).toContain("MARKERuser GET /user/tokens/MARKERuser");
    expect(io.out).toContain("account: Main account");
    expect(status).toBe(0);
    expect(world.requests.filter((r) => r.includes(`/accounts/${OTHER_ACCOUNT}/`) && !r.endsWith("/tokens/verify"))).toEqual([]);
  });
});

describe("cloudflare-setup: a bad token or account (SETUP-REQ-003)", () => {
  it("a value that is not a token: says Cloudflare does not accept it, where it came from, and the link; exit 1; nothing written", async () => {
    const world = await setUpWorld();
    const h = home(credential("MARKER-not-a-token"));
    const { status, io } = await run(world, project(), { home: h });
    expect(status).toBe(1);
    expect(io.out).toContain(`CLOUDFLARE_API_TOKEN (from the file ${secretsOf(h)}): Cloudflare does not accept it as an API token (HTTP 401`);
    expect(io.out).toContain(LINK);
    expect(world.writes()).toEqual([]);
  });

  it("a token that is not active: named, with the link; exit 1", async () => {
    const world = await setUpWorld();
    world.token(TOKEN_ID).status = "disabled";
    const { status, io } = await run(world, project(), { env: { CLOUDFLARE_API_TOKEN: TOKEN_VALUE, CLOUDFLARE_ACCOUNT_ID: ACCOUNT } });
    expect(status).toBe(1);
    expect(io.out).toContain("CLOUDFLARE_API_TOKEN (from the environment variable CLOUDFLARE_API_TOKEN): the token is disabled, not active.");
    expect(io.out).toContain(LINK);
  });

  it("CLOUDFLARE_ACCOUNT_ID names an account the token cannot see: the accounts it sees by name only, how to find the ID, the link; exit 1; nothing sent to that account", async () => {
    const world = await setUpWorld();
    world.addAccount(OTHER_ACCOUNT, "Other account");
    const { status, io } = await run(world, project(), { home: home(credential(TOKEN_VALUE, OTHER_ACCOUNT)) });
    expect(status).toBe(1);
    expect(io.out).toContain("CLOUDFLARE_API_TOKEN cannot see the account CLOUDFLARE_ACCOUNT_ID names");
    expect(io.out).toContain("  1. Main account");
    expect(io.out).toContain(ACCOUNT_ID_HELP);
    expect(io.out).toContain(LINK);
    expect(world.requests.filter((r) => r.includes(`/accounts/${OTHER_ACCOUNT}/`))).toEqual([]);
    expect(world.writes()).toEqual([]);
  });

  it("an argument (the removed --switch-account, or a pasted token) is a usage error that never echoes it", async () => {
    for (const arg of ["--switch-account", TOKEN_VALUE]) {
      await expect(run(new SetupWorld(), project(), { args: [arg] })).rejects.toThrow(/takes no arguments/);
    }
    runs.length = 0;
  });
});

describe("cloudflare-setup: the token write guard never touches the user's token (owner decision 3, DEC-0796; DEC-0589)", () => {
  const recorder = () => {
    const sent: string[] = [];
    const api = guardTokenWrites(async (method, path) => (sent.push(`${method} ${path}`), { status: 200, body: { success: true, result: {} } }), { protectedIds: new Set(["owner"]), userTokenId: "mine" });
    return { sent, api };
  };

  it("refuses a DELETE, an update, a roll or any other write of the user's token, before sending", async () => {
    const { sent, api } = recorder();
    for (const [method, path] of [
      ["DELETE", "/accounts/a/tokens/mine"],
      ["PUT", "/accounts/a/tokens/mine"],
      ["PUT", "/accounts/a/tokens/mine/value"],
      ["POST", "/accounts/a/tokens/mine/value"],
      ["PATCH", "/accounts/a/tokens/mine"],
      ["DELETE", "/user/tokens/mine"],
      ["PUT", "/user/tokens/MINE/value"],
    ] as const) {
      await expect(api(method, path), `${method} ${path}`).rejects.toThrow(/setup refused to (delete|change) an API token: it is your token, which setup never deletes, rolls or updates/);
    }
    expect(sent).toEqual([]);
  });

  it("refuses protected IDs, any PUT, any roll, and a DELETE of a token it did not see as its own signing token", async () => {
    const { sent, api } = recorder();
    await expect(api("DELETE", "/accounts/a/tokens/owner")).rejects.toThrow(/its ID is protected/);
    await expect(api("PUT", "/accounts/a/tokens/other", {})).rejects.toThrow(/setup updates and rolls no token/);
    await expect(api("PUT", "/accounts/a/tokens/other/value", {})).rejects.toThrow(/setup updates and rolls no token/);
    await expect(api("DELETE", "/accounts/a/tokens/other")).rejects.toThrow(/setup deletes only the signing tokens it created/);
    expect(sent).toEqual([]);
  });

  it("deletes only the signing tokens it saw by name: listed or just created as prototype-r2-signing (DEC-0618); never the user's even if so named", async () => {
    const sent: string[] = [];
    const replies: Record<string, unknown> = {
      "GET /accounts/a/tokens?per_page=50&page=1": { success: true, result: [{ id: "old-sign", name: "prototype-r2-signing" }, { id: "other", name: "someone-else" }, { id: "mine", name: "prototype-r2-signing" }], result_info: { total_pages: 1 } },
      "POST /accounts/a/tokens": { success: true, result: { id: "new-sign", name: "prototype-r2-signing", value: "v" } },
    };
    const api = guardTokenWrites(async (method, path) => (sent.push(`${method} ${path}`), { status: 200, body: replies[`${method} ${path}`] ?? { success: true, result: {} } }), { protectedIds: new Set(), userTokenId: "mine" });
    await expect(api("DELETE", "/accounts/a/tokens/old-sign")).rejects.toThrow(/setup refused to delete/);
    await api("GET", "/accounts/a/tokens?per_page=50&page=1");
    await api("POST", "/accounts/a/tokens", { name: "prototype-r2-signing" });
    await api("DELETE", "/accounts/a/tokens/OLD-SIGN");
    await api("DELETE", "/accounts/a/tokens/new-sign");
    for (const path of ["/accounts/a/tokens/other", "/accounts/a/tokens/mine"]) await expect(api("DELETE", path), path).rejects.toThrow(/setup refused to delete/);
    expect(sent).toEqual(["GET /accounts/a/tokens?per_page=50&page=1", "POST /accounts/a/tokens", "DELETE /accounts/a/tokens/OLD-SIGN", "DELETE /accounts/a/tokens/new-sign"]);
  });

  it("hands every token ID a token list or create answer names to the run's redaction (SETUP-REQ-007)", async () => {
    const seen: string[] = [];
    const replies: Record<string, unknown> = {
      "GET /accounts/a/tokens?per_page=50&page=1": { success: true, result: [{ id: "old-sign", name: "prototype-r2-signing" }, { id: "other", name: "someone-else" }] },
      "POST /accounts/a/tokens": { success: true, result: { id: "new-sign", value: "v" } },
    };
    const api = guardTokenWrites(async (method, path) => ({ status: 200, body: replies[`${method} ${path}`] ?? { success: true, result: [{ id: "not-a-token" }] } }), { protectedIds: new Set(), onTokenId: (id) => seen.push(id) });
    await api("GET", "/accounts/a/tokens?per_page=50&page=1");
    await api("POST", "/accounts/a/tokens", { name: "prototype-r2-signing" });
    await api("GET", "/accounts/a/workers/scripts");
    expect(seen).toEqual(["old-sign", "other", "new-sign"]);
  });

  it("cannot be bypassed by a query string, slashes, encodings, dot segments, backslashes, control characters or case (DEC-0613)", async () => {
    const { sent, api } = recorder();
    for (const [method, path] of [
      ["DELETE", "/accounts/a/tokens/mine?force=1"],
      ["DELETE", "/accounts/a/tokens/mine/"],
      ["DELETE", "//accounts/a/tokens/mine"],
      ["DELETE", "/accounts/a/tokens/%6Dine"],
      ["DELETE", "/accounts/a/x/../tokens/mine"],
      ["DELETE", "/accounts/a/tokens/x/../mine"],
      ["DELETE", "/accounts/a/tokens\\mine"],
      ["DELETE", "/accounts\\a\\tokens\\mine"],
      ["DELETE", "/accounts/a/tok\tens/mine"],
      ["DELETE", "/accounts/a/tokens/mi\nne"],
      ["DELETE", "/user/./tokens/mine"],
      ["DELETE", "/accounts/a/%74okens/mine"],
      ["DELETE", "/accounts/a/tokens/x/%2e%2e/mine"],
      ["DELETE", "/accounts/a/tokens%2Fmine"],
      ["DELETE", "/accounts/a/tokens/%256Dine"],
      ["DELETE", "/../../accounts/a/tokens/mine"],
      ["DELETE", "/accounts/a/tokens/mine#x"],
      ["DELETE", "/accounts/a/tokens/MINE"],
      ["DELETE", "/accounts/a/TOKENS/mine"],
      ["DELETE", "/USER/tokens/mine"],
      ["PUT", "/accounts/a/tokens/mine/./value"],
      ["PUT", "/accounts/a/tokens/mine%2Fvalue"],
      ["POST", "/user/tokens/x/%2e%2e/mine/value"],
      ["DELETE", "/accounts/a/tokens/owner?x=1"],
      ["PUT", "/accounts/a/tokens/./owner"],
    ] as const) {
      await expect(api(method, path), JSON.stringify(`${method} ${path}`)).rejects.toThrow(/setup refused to/);
    }
    expect(sent).toEqual([]);
    // Creating a token (the signing step) and reading are not writes of an ID.
    await api("POST", "/accounts/a/tokens", {});
    await api("GET", "/accounts/a/tokens/mine?x=1");
    expect(sent).toEqual(["POST /accounts/a/tokens", "GET /accounts/a/tokens/mine?x=1"]);
  });

  it("a whole run with the user's token protected by PAR-361 and with the env setting: completes, and no token write names it", async () => {
    const world = freshWorld();
    world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    const { status } = await run(world, project(), { home: home(credential()), env: { PROTOTYPE_FRAMEWORK_PROTECTED_TOKEN_IDS: TOKEN_ID }, protectedTokenIds: [TOKEN_ID] });
    expect(status).toBe(0);
    expect(world.requests.filter((r) => r.includes(`/tokens/${TOKEN_ID}`) && !/ GET /.test(r))).toEqual([]);
  });
});

describe("cloudflare-setup: local setup, git and the network (plan §4.3 steps 0, 1, 8)", () => {
  it("runs the local setup first when it is missing: local secrets set before anything else", async () => {
    const world = await setUpWorld();
    const dir = project();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "app" }));
    const { status, io } = await run(world, dir, {
      home: home(credential()),
      localSetup: (d, o) => runLocalSetup(d, { ...o, npmInstall: async () => {}, declaredSecrets: async () => ["apiKey"], random: (n) => new Uint8Array(n).fill(7) }),
    });
    expect(status).toBe(0);
    expect(io.out.indexOf("local setup (local-secrets): set a random local value")).toBe(0);
    expect(io.out.indexOf("local setup")).toBeLessThan(io.out.indexOf("account: Main account"));
    expect(Object.keys(readDevVars(readFileSync(join(dir, ".dev.vars"), "utf8")))).toContain("SECRET_API_KEY");
  });

  it("adds .env.cloudflare to .gitignore when missing (an old file must never be committed)", async () => {
    const world = await setUpWorld();
    const dir = project({ gitignore: "node_modules/\n" });
    const { status, io } = await run(world, dir, { home: home(credential()) });
    expect(status).toBe(0);
    expect(io.out).toContain("local setup (gitignore): added .env.cloudflare to .gitignore");
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toContain("\n.env.cloudflare\n");
  });

  it("git warnings are prominent and never fail: not a repository, and an old tracked .env.cloudflare", async () => {
    const world = await setUpWorld();
    const notRepo = await run(world, project({ repo: false }), { home: home(credential()) });
    expect(notRepo.status).toBe(0);
    expect(notRepo.io.err).toMatch(/={78}\ncloudflare-setup: WARNING: This project is not a git repository/);
    expect(notRepo.io.out).not.toContain("WARNING: not-a-repo");

    const dir = project({ gitignore: "" });
    writeFileSync(join(dir, ".env.cloudflare"), "CLOUDFLARE_API_TOKEN=\n");
    execFileSync("git", ["add", "-f", ".env.cloudflare"], { cwd: dir, stdio: "ignore" });
    const tracked = await run(world, dir, { home: home(credential()) });
    expect(tracked.status).toBe(0);
    expect(tracked.io.err).toContain("cloudflare-setup: WARNING: .env.cloudflare is tracked by git");
  });

  it("a blocked host is named by its kind (never the subdomain) with where to change the network policy; exit 1", async () => {
    const world = await setUpWorld();
    const { status, io } = await run(world, project(), { home: home(credential()), reach: async (url) => (url.includes(".workers.dev") ? Promise.reject(new Error("blocked")) : undefined) });
    expect(status).toBe(1);
    expect(io.out).toContain("This environment cannot reach the account's workers.dev subdomain (<subdomain>.workers.dev), which deploy needs.");
    expect(io.out).toContain("Network access");
  });

  it("a stop of the request layer (a budget used up, a 429) ends the run instead of counting as a blocked host or unreadable setup (DEC-0619)", async () => {
    const world = await setUpWorld();
    const urls: string[] = [];
    const stopped = await run(world, project(), {
      home: home(credential()),
      reach: async (url) => {
        urls.push(url);
        throw new CloudflareRequestsStopped("live pass stopped: HTTP 429 on GET (rate limited)");
      },
    });
    expect(stopped.status).toBe(1);
    expect(urls).toHaveLength(1);
    expect(stopped.io.err).toContain("cloudflare-setup failed: live pass stopped: HTTP 429 on GET (rate limited)");
    expect(stopped.io.out).not.toContain("cannot reach");

    // While the setup record is read: the stop, never a run of the account setup.
    let stop = false;
    const apiFor = (value: string) => {
      const api = world.apiFor(value);
      return async (method: Parameters<typeof api>[0], path: string, body?: unknown) => {
        if (stop || path.includes("/objects/")) {
          stop = true;
          throw new CloudflareRequestsStopped("the pass budget is used");
        }
        return api(method, path, body);
      };
    };
    world.requests.length = 0;
    const r = await run(world, project(), { home: home(credential()), apiFor });
    expect(r.status).toBe(1);
    expect(r.io.err).toContain("cloudflare-setup failed: the pass budget is used");
    expect(r.reached).toEqual([]);
    expect(world.writes()).toEqual([]);
  });

  it("a failure whose message holds the account ID or the token is printed with them hidden (the redaction backstop)", async () => {
    const world = await setUpWorld();
    const io = captureIo(project());
    const apiFor = (value: string) => {
      const api = world.apiFor(value);
      return async (method: Parameters<typeof api>[0], path: string, body?: unknown) => {
        if (path.endsWith("/tokens/verify")) throw new Error(`Cloudflare API request GET ${path} with ${value} got no response`);
        return api(method, path, body);
      };
    };
    const status = await cloudflareSetupCommand({ env: {}, home: home(credential()), apiFor, reach: async () => {}, localSetup: fakeLocalSetup })([], io);
    expect(status).toBe(1);
    expect(io.err).toContain("cloudflare-setup failed: Cloudflare API request GET /accounts/[hidden]/tokens/verify with [hidden] got no response");
    expect(io.out + io.err).not.toContain(ACCOUNT);
    expect(io.out + io.err).not.toContain("MARKER");
  });

  it("behind a proxy whose requests would bypass it (no proxy dispatcher, no NODE_USE_ENV_PROXY=1): the local setup and the no-credential text still run; with a credential it stops before any request", async () => {
    const proxied = { HTTPS_PROXY: "http://proxy.invalid:3128" };
    const world = await setUpWorld();
    const none = await run(world, project(), { env: proxied });
    expect(none.status).toBe(1);
    expect(none.io.out).toContain("No Cloudflare credential was found.");
    const given = await run(world, project(), { env: proxied, home: home(credential()) });
    expect(given.status).toBe(1);
    expect(given.io.err).toContain("cloudflare-setup failed: HTTPS_PROXY is set, but requests from this process would bypass the proxy");
    expect(world.requests).toEqual([]);
  });
});

/**
 * DEC-0819: every path that writes the account setup takes the same lock as cloudflare-setup
 * (DEC-0811): `setup-account --target cloudflare` (the Cloudflare target's `lockSetup`) and the
 * admin app's Account setup page (`runAccountSetup` with `lock`, over the page's grant). The
 * interleavings are made deterministic by holding one run at a request after it took the lock.
 */
describe("the setup lock across paths: cloudflare-setup, setup-account and the admin app's Account setup page (DEC-0819)", () => {
  const RECORD = "sst-state/framework/account.json";
  const isLockRequest = (r: string) => /\/d1\/database(\/[^/]+\/query)?$/.test(r.split(" ")[1]!.split("?")[0]!);
  const writesBut = (sent: readonly string[]) => sent.filter((r) => !r.startsWith("GET ") && !isLockRequest(r));
  const lockNow = (world: SetupWorld) => readSetupLock(world.cloud().api, ACCOUNT);
  const atOAuthList = (method: string, path: string) => method === "GET" && path.includes("/oauth_clients");
  const atRecordWrite = (method: string, path: string) => method === "PUT" && path.endsWith("/objects/framework%2Faccount.json");
  const atAuthUpload = (method: string, path: string) => method === "PUT" && path.endsWith("/workers/scripts/prototype-auth");

  /** An API that records its requests and, when `pauseAt` matches one, holds it until `resume()`. */
  function gated(api: CloudflareApi, pauseAt: (method: string, path: string) => boolean = () => false) {
    const sent: string[] = [];
    let resume = () => {};
    const gate = new Promise<void>((r) => (resume = r));
    let reached = () => {};
    const atPause = new Promise<void>((r) => (reached = r));
    let waited = false;
    const wrapped: CloudflareApi = async (method, path, body) => {
      if (!waited && pauseAt(method, path)) {
        waited = true;
        reached();
        await gate;
      }
      sent.push(`${method} ${path}`);
      return api(method, path, body);
    };
    return { api: wrapped, sent, atPause, resume: () => resume() };
  }
  /** A cloudflare-setup run's `apiFor`, gated as `gated` is. */
  function paused(world: SetupWorld, pauseAt?: (method: string, path: string) => boolean) {
    const g = gated(async (method, path, body) => api!(method, path, body), pauseAt);
    let api: CloudflareApi | undefined;
    const apiFor = (value: string): CloudflareApi => {
      api = world.apiFor(value);
      return g.api;
    };
    return { ...g, apiFor };
  }
  const recording = (world: SetupWorld) => paused(world);

  /** An account cloudflare-setup set up, whose setup record an older release wrote (setup version 1): every path has something to write. */
  async function outdatedWorld(): Promise<SetupWorld> {
    const world = freshWorld();
    world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    const done = await run(world, project(), { home: home(credential()) });
    expect(done.status, done.io.err).toBe(0);
    const cloud = world.cloud();
    cloud.objectBodies.set(RECORD, { ...(cloud.objectBodies.get(RECORD) as object), setupVersion: 1 });
    return world;
  }

  /** `setup-account --target cloudflare` on the world's account, as the CLI builds it (this release's setup version). */
  async function setupAccount(api: CloudflareApi, options: { holder?: string; onInterrupt?: (release: () => Promise<void>) => () => void } = {}) {
    const target = createCloudflareTarget({
      api,
      accountId: ACCOUNT,
      env: { CLOUDFLARE_API_TOKEN: "placeholder", CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
      appDir: "/nonexistent",
      databases: new FakeDatabases(),
      files: { bucketCors: () => ({}), storagePreflight: async () => ({ ok: true }) },
      sleep: async () => {},
      now: () => NOW.getTime(),
      setupVersion: ACCOUNT_SETUP_VERSION,
      frameworkVersion: "0.0.0-test",
      ...(options.holder === undefined ? {} : { lockHolder: options.holder }),
    });
    const io = captureIo();
    const result = await runSetupAccount(target, io, options.onInterrupt === undefined ? {} : { onInterrupt: options.onInterrupt });
    return { ...result, io };
  }

  /** The admin app's Account setup page, run once by a signed-in administrator, its Cloudflare API calls going to `api`. */
  async function adminSetup(api: CloudflareApi): Promise<{ status: number; html: string }> {
    const cf = await fakeCloudflare({ account: api });
    cf.members.set("owner", { sub: "owner", email: "owner@example.com", roles: ["Super Administrator - All Privileges"] });
    const jar = new Map<string, string>();
    const deps = {
      fetch: cf.fetch,
      now: Date.now,
      log: () => {},
      config: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, accountId: ACCOUNT, origin: ORIGIN, discoveryUrl: DISCOVERY, apiBase: API_BASE },
      pages: [createSetupPage({ authAppSource: () => AUTH_SOURCE, frameworkVersion: "0.0.0-test" })],
    };
    const send = async (path: string, post = false): Promise<Response> => {
      const headers = new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") });
      if (post) headers.set("origin", ORIGIN);
      const res = await handleAdminRequest(new Request(path.startsWith("http") ? path : `${ORIGIN}${path}`, { method: post ? "POST" : "GET", headers }), deps);
      for (const c of res.headers.getSetCookie()) {
        const [pair = ""] = c.split(";");
        const eq = pair.indexOf("=");
        if (/Max-Age=0/.test(c)) jar.delete(pair.slice(0, eq));
        else jar.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
      return res;
    };
    const signin = await send("/signin", true);
    await send(cf.consent(signin.headers.get("location")!, { sub: "owner" }));
    const start = await send("/setup", true);
    const r = await send(cf.consent(start.headers.get("location")!, { sub: "owner" }));
    return { status: r.status, html: await r.text() };
  }
  /** The page's text without its markup. */
  const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

  it("cloudflare-setup writing, then setup-account: it stops with exit 1 and the same message, writing nothing but its lock attempt; cloudflare-setup completes; the lock is freed", async () => {
    const world = await outdatedWorld();
    const a = paused(world, atOAuthList);
    const first = run(world, project(), { home: home(credential()), apiFor: a.apiFor, extra: { lockHolder: "machine-a" } });
    await a.atPause;
    const b = gated(world.cloud().api);
    const second = await setupAccount(b.api);
    expect(second.status).toBe(1);
    expect(second.created).toEqual([]);
    expect(second.io.err).toContain("Another setup run is setting up this Cloudflare account (on machine-a, started less than a minute ago), so this run changed nothing.");
    expect(second.io.err).toContain("Wait for it to finish, then run setup-account --target cloudflare again.");
    expect(second.io.err).toContain("its lock frees itself within 10 minutes");
    expect(writesBut(b.sent)).toEqual([]);
    expect((await readSetupRecord(world.cloud().api, ACCOUNT))?.setupVersion).toBe(1);
    a.resume();
    const done = await first;
    expect(done.status, done.io.err).toBe(0);
    expect((await readSetupRecord(world.cloud().api, ACCOUNT))?.setupVersion).toBe(ACCOUNT_SETUP_VERSION);
    expect(await lockNow(world)).toBeUndefined();
  });

  it("setup-account writing, then cloudflare-setup: it stops with exit 1 and the same message, writing nothing but its lock attempt; setup-account completes; the lock is freed", async () => {
    const world = await outdatedWorld();
    const a = gated(world.cloud().api, atRecordWrite);
    const first = setupAccount(a.api, { holder: "machine-a" });
    await a.atPause;
    expect((await lockNow(world))?.holder).toBe("machine-a");
    const b = recording(world);
    const second = await run(world, project(), { home: home(credential()), apiFor: b.apiFor, extra: { lockHolder: "machine-b" } });
    expect(second.status).toBe(1);
    expect(second.io.out).toContain("Another setup run is setting up this Cloudflare account (on machine-a, started less than a minute ago), so this run changed nothing.");
    expect(second.io.out).toContain("Wait for it to finish, then run npm run cloudflare-setup again.");
    expect(writesBut(b.sent)).toEqual([]);
    a.resume();
    const done = await first;
    expect(done.status, done.io.err).toBe(0);
    expect(done.created).toEqual([`account setup record (setup version ${String(ACCOUNT_SETUP_VERSION)})`]);
    expect(await lockNow(world)).toBeUndefined();
  });

  it("cloudflare-setup writing, then the admin app's Account setup page: the page shows the same message and writes nothing but its lock attempt; cloudflare-setup completes", async () => {
    const world = await outdatedWorld();
    const a = paused(world, atOAuthList);
    const first = run(world, project(), { home: home(credential()), apiFor: a.apiFor, extra: { lockHolder: "machine-a" } });
    await a.atPause;
    const b = gated(world.cloud().api);
    const page = await adminSetup(b.api);
    expect(page.status).toBe(200);
    const text = textOf(page.html);
    expect(text).toContain("Another setup run is setting up this Cloudflare account (on machine-a, started less than a minute ago), so this run changed nothing.");
    expect(text).toContain("Wait for it to finish, then run Account setup on the admin app again.");
    expect(text).toContain("its lock frees itself within 10 minutes");
    expect(text).not.toContain("auth app is deployed");
    expect(writesBut(b.sent)).toEqual([]);
    a.resume();
    expect((await first).status).toBe(0);
    expect(await lockNow(world)).toBeUndefined();
  });

  it("the admin app's Account setup page writing, then cloudflare-setup and setup-account: both stop with the same message naming the admin app, writing nothing but their lock attempts; the page completes and frees the lock", async () => {
    const world = await outdatedWorld();
    const a = gated(world.cloud().api, atAuthUpload);
    const first = adminSetup(a.api);
    await a.atPause;
    const b = recording(world);
    const second = await run(world, project(), { home: home(credential()), apiFor: b.apiFor });
    expect(second.status).toBe(1);
    expect(second.io.out).toContain("Another setup run is setting up this Cloudflare account (on the admin app, started less than a minute ago), so this run changed nothing.");
    expect(writesBut(b.sent)).toEqual([]);
    const c = gated(world.cloud().api);
    const third = await setupAccount(c.api);
    expect(third.status).toBe(1);
    expect(third.io.err).toContain("(on the admin app, started less than a minute ago)");
    expect(writesBut(c.sent)).toEqual([]);
    a.resume();
    const page = await first;
    expect(page.status, page.html).toBe(200);
    expect(textOf(page.html)).toContain(`Recorded account setup version ${String(ACCOUNT_SETUP_VERSION)}.`);
    expect(await lockNow(world)).toBeUndefined();
  });

  it("setup-account that waited until cloudflare-setup finished finds the account set up under the lock: it records nothing and creates nothing", async () => {
    const world = await outdatedWorld();
    // setup-account reads the account as outdated; cloudflare-setup then does the whole setup before setup-account takes the lock.
    let other: Promise<unknown> | undefined;
    const b = gated(world.cloud().api);
    const api: CloudflareApi = async (method, path, body) => {
      if (other === undefined && method === "GET" && path.includes("/d1/database?")) {
        other = run(world, project(), { home: home(credential()) });
        expect((await (other as ReturnType<typeof run>)).status).toBe(0);
        b.sent.length = 0;
      }
      return b.api(method, path, body);
    };
    const done = await setupAccount(api);
    expect(done.status, done.io.err).toBe(0);
    expect(done.created).toEqual([]);
    expect(writesBut(b.sent)).toEqual([]);
    expect(await lockNow(world)).toBeUndefined();
  });

  it("setup-account on a current account takes no lock: no lock database, no interrupt hook", async () => {
    const world = freshWorld();
    world.addToken("token", TOKEN_VALUE, TOKEN_ID);
    expect((await run(world, project(), { home: home(credential()) })).status).toBe(0);
    const cloud = world.cloud();
    const lockDb = cloud.d1Databases.findIndex((d) => d.name === LOCK_DATABASE);
    cloud.d1Databases.splice(lockDb, 1);
    let registered = 0;
    const b = gated(cloud.api);
    const done = await setupAccount(b.api, { onInterrupt: () => (registered++, () => {}) });
    expect(done).toMatchObject({ status: 0, created: [] });
    expect(b.sent.filter((r) => !r.startsWith("GET "))).toEqual([]);
    expect(cloud.d1Databases.some((d) => d.name === LOCK_DATABASE)).toBe(false);
    expect(registered).toBe(0);
  });

  it("setup-account: a step that fails frees the lock; Ctrl-C while it holds the lock frees it, and the hook is removed when the run ends", async () => {
    const world = await outdatedWorld();
    const failing: CloudflareApi = async (method, path, body) =>
      atRecordWrite(method, path) ? { status: 500, body: { success: false, errors: [{ code: 10000, message: "injected" }], result: null } } : world.cloud().api(method, path, body);
    const failed = await setupAccount(failing);
    expect(failed.status).toBe(1);
    expect(failed.io.err).toContain("setup-account failed:");
    expect(await lockNow(world)).toBeUndefined();

    let handler: (() => Promise<void>) | undefined;
    let removed = 0;
    const a = gated(world.cloud().api, atRecordWrite);
    const first = setupAccount(a.api, { onInterrupt: (h) => ((handler = h), () => void removed++) });
    await a.atPause;
    expect(handler).toBeDefined();
    expect(await lockNow(world)).toBeDefined();
    await handler!();
    expect(await lockNow(world)).toBeUndefined();
    a.resume();
    await first;
    expect(removed).toBe(1);
  });

  it("the admin app's Account setup page: a step that fails frees the lock (no signals in a Worker: freed in finally)", async () => {
    const world = await outdatedWorld();
    const failing: CloudflareApi = async (method, path, body) =>
      atAuthUpload(method, path) ? { status: 500, body: { success: false, errors: [{ code: 10000, message: "injected" }], result: null } } : world.cloud().api(method, path, body);
    const b = gated(failing);
    const page = await adminSetup(b.api);
    expect(page.status).toBe(502);
    expect(textOf(page.html)).toContain("uploading the auth app");
    // It took the lock (one query to take it, one to free it) before the failing step.
    expect(b.sent.filter((r) => r.startsWith("POST ") && r.endsWith("/query"))).toHaveLength(2);
    expect(await lockNow(world)).toBeUndefined();
  });

  /** The signing record object, which a run that creates the signing credential replaces (and the token it names). */
  const SIGNING = `sst-state/${SIGNING_RECORD_KEY}`;
  /** Removes the signing record, as a lost or never-made one: every path then has the signing credential to create. */
  const dropSigning = (world: SetupWorld) => world.cloud().api("DELETE", `/accounts/${ACCOUNT}/r2/buckets/sst-state/objects/${encodeURIComponent(SIGNING_RECORD_KEY)}`);
  /** An API that, at its first lock database lookup (after the run's read-only checks, before it takes the lock), first lets a whole cloudflare-setup run finish. */
  function otherRunFirst(world: SetupWorld, api: CloudflareApi) {
    let other: Promise<{ status: number }> | undefined;
    const sent: string[] = [];
    const wrapped: CloudflareApi = async (method, path, body) => {
      if (other === undefined && method === "GET" && /\/d1\/database\?/.test(path)) {
        other = run(world, project(), { home: home(credential()) });
        expect((await other).status).toBe(0);
      }
      if (other !== undefined) sent.push(`${method} ${path}`);
      return api(method, path, body);
    };
    return { api: wrapped, sent };
  }

  it("setup-account that read the signing credential as absent, then waited for cloudflare-setup to make it, inspects again under the lock: it keeps that credential and creates nothing", async () => {
    const world = await outdatedWorld();
    await dropSigning(world);
    const b = otherRunFirst(world, world.cloud().api);
    const done = await setupAccount(b.api);
    const made = world.cloud().objectBodies.get(SIGNING);
    expect(made).toBeDefined();
    expect(done.status, done.io.err).toBe(0);
    expect(done.created).toEqual([]);
    expect(writesBut(b.sent)).toEqual([]);
    expect(world.cloud().objectBodies.get(SIGNING)).toEqual(made);
    expect(await lockNow(world)).toBeUndefined();
  });

  it("the admin app's Account setup page that read the signing credential as absent, then waited for cloudflare-setup to make it, inspects again under the lock: it keeps that credential", async () => {
    const world = await outdatedWorld();
    await dropSigning(world);
    const b = otherRunFirst(world, world.cloud().api);
    const page = await adminSetup(b.api);
    const made = world.cloud().objectBodies.get(SIGNING);
    expect(made).toBeDefined();
    expect(page.status, page.html).toBe(200);
    expect(textOf(page.html)).toContain("was already there");
    expect(textOf(page.html)).not.toMatch(/Created the [^.]*signing/i);
    expect(b.sent.filter((r) => r.includes(encodeURIComponent(SIGNING_RECORD_KEY)) && !r.startsWith("GET "))).toEqual([]);
    expect(world.cloud().objectBodies.get(SIGNING)).toEqual(made);
    expect(await lockNow(world)).toBeUndefined();
  });

  /** An API that records, in order, each request and, for the lock's queries, which lock operation it is. */
  function lockOps(api: CloudflareApi) {
    const log: string[] = [];
    const wrapped: CloudflareApi = async (method, path, body) => {
      const sql = JSON.stringify(body ?? "");
      log.push(path.endsWith("/query") && sql.includes("setup_lock") ? (sql.includes("UPDATE setup_lock") ? "renew" : sql.includes("DELETE FROM setup_lock") ? "release" : sql.includes("INSERT INTO setup_lock") ? "take" : "lock-read") : `${method} ${path}`);
      return api(method, path, body);
    };
    return { api: wrapped, log };
  }

  it("setup-account renews the lock between creating a shared resource and writing the setup record", async () => {
    const world = await outdatedWorld();
    await dropSigning(world);
    const b = lockOps(world.cloud().api);
    const done = await setupAccount(b.api);
    expect(done.status, done.io.err).toBe(0);
    const take = b.log.indexOf("take");
    const renew = b.log.indexOf("renew");
    const record = b.log.findIndex((r) => r.startsWith("PUT ") && r.endsWith("/objects/framework%2Faccount.json"));
    expect(take).toBeGreaterThanOrEqual(0);
    expect(renew).toBeGreaterThan(take);
    expect(record).toBeGreaterThan(renew);
    expect(b.log.at(-1)).toBe("release");
  });

  it("the admin app's Account setup page renews the lock after the auth app and after each created resource, before the setup record", async () => {
    const world = await outdatedWorld();
    await dropSigning(world);
    const b = lockOps(world.cloud().api);
    const page = await adminSetup(b.api);
    expect(page.status, page.html).toBe(200);
    const upload = b.log.findIndex((r) => r.startsWith("PUT ") && r.endsWith("/workers/scripts/prototype-auth"));
    const signing = b.log.findIndex((r, i) => i > upload && r.startsWith("PUT ") && r.endsWith(`/objects/${encodeURIComponent(SIGNING_RECORD_KEY)}`));
    const record = b.log.findIndex((r) => r.startsWith("PUT ") && r.endsWith("/objects/framework%2Faccount.json"));
    expect(b.log.indexOf("take")).toBeGreaterThanOrEqual(0);
    expect(b.log.indexOf("take")).toBeLessThan(upload);
    expect(upload).toBeGreaterThan(0);
    expect(signing).toBeGreaterThan(upload);
    expect(b.log.slice(upload, signing)).toContain("renew");
    expect(b.log.slice(signing, record)).toContain("renew");
    expect(b.log.at(-1)).toBe("release");
  });
});
