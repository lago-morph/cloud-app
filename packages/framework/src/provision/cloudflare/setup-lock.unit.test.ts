/**
 * The account's setup lock (DEC-0811) on the fake Cloudflare, whose D1 `/query` runs on real SQLite
 * in one transaction per request, as D1 does: one holder at a time, a second taker told who holds
 * it, a lock past its expiry taken over, renew and release only by the owner, a lost create race on
 * the lock database, an unclear create answer, and an unclear answer retried. No network.
 */
import { describe, expect, it } from "vitest";
import { ACCOUNT, FakeCloud } from "./fake-cloud.test-support.js";
import { acquireSetupLock, LOCK_DATABASE, LOCK_TTL_SECONDS, lockHeldText, readSetupLock, SetupLockLost, type SetupLock } from "./setup-lock.js";

const take = (cloud: FakeCloud, owner: string, ttlSeconds?: number) => acquireSetupLock(cloud.api, ACCOUNT, { owner, holder: `host-of-${owner}`, ...(ttlSeconds === undefined ? {} : { ttlSeconds }) });
const lockOf = (r: Awaited<ReturnType<typeof take>>): SetupLock => {
  if (!("lock" in r)) throw new Error("not taken");
  return r.lock;
};
/** Moves the lock row's expiry into the past, as if its run had stopped renewing it long ago. */
const expire = (cloud: FakeCloud) => cloud.d1Sql.get(cloud.d1Databases.find((d) => d.name === LOCK_DATABASE)!.uuid)!.exec("UPDATE setup_lock SET expires_at = unixepoch() - 1, acquired_at = unixepoch() - 700");

describe("acquireSetupLock (DEC-0811)", () => {
  it("a free account: makes the lock database once and takes the lock; a second taker is told who holds it, for how long, and gets no lock", async () => {
    const cloud = new FakeCloud();
    const first = await take(cloud, "run-a");
    expect(lockOf(first).owner).toBe("run-a");
    expect(cloud.d1Databases.map((d) => d.name)).toEqual([LOCK_DATABASE]);
    const second = await take(cloud, "run-b");
    expect(second).toEqual({ held: { holder: "host-of-run-a", ageSeconds: expect.any(Number) as number, remainingSeconds: expect.any(Number) as number } });
    const held = (second as { held: { ageSeconds: number; remainingSeconds: number } }).held;
    expect(held.ageSeconds).toBeLessThanOrEqual(2);
    expect(held.remainingSeconds).toBeGreaterThan(LOCK_TTL_SECONDS - 3);
    expect(held.remainingSeconds).toBeLessThanOrEqual(LOCK_TTL_SECONDS);
    expect(cloud.d1Databases).toHaveLength(1);
    expect((await readSetupLock(cloud.api, ACCOUNT))?.owner).toBe("run-a");
  });

  it("released: the next run takes it; a late release by the earlier owner leaves the new owner's lock", async () => {
    const cloud = new FakeCloud();
    const a = lockOf(await take(cloud, "run-a"));
    await a.release();
    expect(await readSetupLock(cloud.api, ACCOUNT)).toBeUndefined();
    const b = lockOf(await take(cloud, "run-b"));
    await a.release(); // run-a's late second release does not free run-b's lock
    expect((await readSetupLock(cloud.api, ACCOUNT))?.owner).toBe(b.owner);
  });

  it("a crashed run's lock (never released) blocks until its expiry, then the next run takes it over", async () => {
    const cloud = new FakeCloud();
    lockOf(await take(cloud, "crashed"));
    expect("held" in (await take(cloud, "run-b"))).toBe(true);
    expire(cloud);
    expect(lockOf(await take(cloud, "run-b")).owner).toBe("run-b");
    expect((await readSetupLock(cloud.api, ACCOUNT))?.owner).toBe("run-b");
  });

  it("renew extends the owner's lock; once another run took the expired lock over, renew throws SetupLockLost and release leaves the new owner's lock", async () => {
    const cloud = new FakeCloud();
    const a = lockOf(await take(cloud, "run-a", 30));
    // The TTL is the one asked for, counted on D1's clock.
    const taken = (await readSetupLock(cloud.api, ACCOUNT))?.remainingSeconds ?? 0;
    expect(taken).toBeGreaterThan(27);
    expect(taken).toBeLessThanOrEqual(30);
    // Renewing a lock close to its expiry moves the expiry a whole TTL on from now.
    cloud.d1Sql.get(cloud.d1Databases.find((d) => d.name === LOCK_DATABASE)!.uuid)!.exec("UPDATE setup_lock SET expires_at = unixepoch() + 2");
    await a.renew();
    expect((await readSetupLock(cloud.api, ACCOUNT))?.remainingSeconds).toBeGreaterThan(27);
    expire(cloud);
    lockOf(await take(cloud, "run-b"));
    await expect(a.renew()).rejects.toBeInstanceOf(SetupLockLost);
    await a.release();
    expect((await readSetupLock(cloud.api, ACCOUNT))?.owner).toBe("run-b");
  });

  it("taking again with the same owner is idempotent, so an unclear answer (a 502 after the commit) is retried and still holds the lock", async () => {
    const cloud = new FakeCloud();
    lockOf(await take(cloud, "run-a"));
    const uuid = cloud.d1Databases[0]!.uuid;
    const path = `/accounts/${ACCOUNT}/d1/database/${uuid}/query`;
    let first = true;
    const flaky: typeof cloud.api = async (method, p, body) => {
      const reply = await cloud.api(method, p, body);
      if (p === path && first) {
        first = false;
        return { status: 502, body: "Bad Gateway" };
      }
      return reply;
    };
    const again = await acquireSetupLock(flaky, ACCOUNT, { owner: "run-a", holder: "host-of-run-a" });
    expect(lockOf(again).owner).toBe("run-a");
    expect(first).toBe(false);
  });

  it("two runs that both find no lock database: the one whose create loses (code 7502) uses the winner's, and only one of them holds the lock", async () => {
    const cloud = new FakeCloud();
    // Run b's list answers before run a's create; its own create then finds the name taken.
    let listedOnce = false;
    const late: typeof cloud.api = async (method, p, body) => {
      if (method === "GET" && p.includes("/d1/database?") && !listedOnce) {
        listedOnce = true;
        const reply = await cloud.api(method, p, body);
        lockOf(await take(cloud, "run-a"));
        return reply;
      }
      return cloud.api(method, p, body);
    };
    const b = await acquireSetupLock(late, ACCOUNT, { owner: "run-b", holder: "host-of-run-b" });
    expect(b).toEqual({ held: expect.objectContaining({ holder: "host-of-run-a" }) as unknown });
    expect(cloud.d1Databases.map((d) => d.name)).toEqual([LOCK_DATABASE]);
    expect(cloud.requests.filter((r) => r === `POST /accounts/${ACCOUNT}/d1/database`)).toHaveLength(2);
  });

  it("a create of the lock database whose answer is unclear (a 502 after D1 made it) finds the database it made and takes the lock", async () => {
    const cloud = new FakeCloud();
    const unclear: typeof cloud.api = async (method, p, body) => {
      const reply = await cloud.api(method, p, body);
      return method === "POST" && p === `/accounts/${ACCOUNT}/d1/database` ? { status: 502, body: "Bad Gateway" } : reply;
    };
    const a = await acquireSetupLock(unclear, ACCOUNT, { owner: "run-a", holder: "host-of-run-a" });
    expect(lockOf(a).owner).toBe("run-a");
    expect(cloud.d1Databases.map((d) => d.name)).toEqual([LOCK_DATABASE]);
  });

  it("a refused D1 request (no D1 Write) fails naming it", async () => {
    const cloud = new FakeCloud();
    cloud.override.set(`POST /accounts/${ACCOUNT}/d1/database`, { status: 403, body: { success: false, errors: [{ code: 10000, message: "Authentication error" }], result: null } });
    await expect(take(cloud, "run-a")).rejects.toThrow(`creating D1 database ${LOCK_DATABASE} was refused: HTTP 403: Authentication error (code 10000)`);
  });
});

describe("lockHeldText (DEC-0811)", () => {
  it("names where the other run is, how long ago it started, what to do, and when a crashed run's lock frees itself", () => {
    expect(lockHeldText({ holder: "laptop", ageSeconds: 130, remainingSeconds: 470 }, "npm run cloudflare-setup")).toBe(
      [
        "Another cloudflare-setup run is setting up this Cloudflare account (on laptop, started 2 minutes ago), so this run changed nothing.",
        "Wait for it to finish, then run npm run cloudflare-setup again.",
        "If no other run is going on (one crashed or was stopped), its lock frees itself within 8 minutes; then run npm run cloudflare-setup again.",
      ].join("\n"),
    );
    expect(lockHeldText({ holder: "h", ageSeconds: 5, remainingSeconds: 20 }, "x")).toContain("started less than a minute ago");
    expect(lockHeldText({ holder: "h", ageSeconds: 61, remainingSeconds: 20 }, "x")).toContain("started 1 minute ago");
    expect(lockHeldText({ holder: "h", ageSeconds: 61, remainingSeconds: 20 }, "x")).toContain("within 1 minute;");
  });
});
