/**
 * The account's setup lock (DEC-0811, DEC-0819): one run at a time writes the account setup, of
 * all three paths that write it: `cloudflare-setup`, `setup-account --target cloudflare`
 * (`target.ts`) and the admin app's Account setup page (`account-setup-run.ts`, in the Worker, over
 * the same HTTP API with the page's grant). Without it, two runs on a new or outdated account delete
 * each other's OAuth clients, leave the signing record naming a token the other run deleted, race
 * on the setup record, and can make two Secrets Stores.
 *
 * The lock is one row in the D1 database `LOCK_DATABASE`, table `setup_lock` (`id` always 1). A D1
 * `/query` request runs as one transaction, so each operation below is one atomic compare-and-set,
 * timed by D1's own clock (`unixepoch()`), never by the callers' clocks:
 * - **take**: insert the row, or take it over when its `expires_at` has passed or it is already
 *   this owner's; then read it back. The run holds the lock when the row names its owner ID.
 * - **renew**: move `expires_at` on, only while the row still names this owner; no row means the
 *   lock expired and another run took it (`SetupLockLost`).
 * - **release**: delete the row, only when it names this owner.
 * A run that crashed or was killed holds the lock until its expiry (`LOCK_TTL_SECONDS` after its
 * last renewal); after that the next run takes it over. Taking is idempotent for one owner, so an
 * unclear answer (a 5xx, no answer) is simply retried.
 *
 * Not an R2 object with a conditional write: the R2 object endpoints of `api.cloudflare.com` ignore
 * conditional headers (a GET with a non-matching `If-Match` answers 200, read-only live check
 * 2026-11-29), and the API seam sends none. Bucket or object creation alone cannot take over a
 * stale lock without a race. No Node module is used, so the admin app's Worker runs it too (DEC-0819).
 */
import type { CloudflareApi } from "./api.js";
import { d1Client, D1RequestError, type D1Row } from "./d1/client.js";

/** The D1 database that holds the lock (an account resource, never a stage's: stage databases end in `-db-<n>`). */
export const LOCK_DATABASE = "prototype-setup-lock";

/** How long a taken or renewed lock lasts: a crashed run blocks the account's setup for at most this long. */
export const LOCK_TTL_SECONDS = 600;

/** D1's answer to a create whose name is taken. */
const NAME_TAKEN = 7502;

const SCHEMA = "CREATE TABLE IF NOT EXISTS setup_lock (id INTEGER PRIMARY KEY CHECK (id = 1), owner TEXT NOT NULL, holder TEXT NOT NULL, acquired_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)";
const TAKE =
  "INSERT INTO setup_lock (id, owner, holder, acquired_at, expires_at) VALUES (1, ?1, ?2, unixepoch(), unixepoch() + ?3) " +
  "ON CONFLICT (id) DO UPDATE SET owner = excluded.owner, holder = excluded.holder, acquired_at = excluded.acquired_at, expires_at = excluded.expires_at " +
  "WHERE setup_lock.expires_at <= unixepoch() OR setup_lock.owner = excluded.owner";
const READ = "SELECT owner, holder, unixepoch() - acquired_at AS age, expires_at - unixepoch() AS remaining FROM setup_lock WHERE id = 1";
const RENEW = "UPDATE setup_lock SET expires_at = unixepoch() + ?2 WHERE id = 1 AND owner = ?1 RETURNING owner";
const RELEASE = "DELETE FROM setup_lock WHERE id = 1 AND owner = ?1";

/** Another run's lock, as the waiting run is told about it. */
export interface LockHolder {
  /** Where that run said it runs (a host name). */
  readonly holder: string;
  /** Seconds since it took the lock. */
  readonly ageSeconds: number;
  /** Seconds until it expires unless renewed. */
  readonly remainingSeconds: number;
}

export interface SetupLock {
  readonly owner: string;
  /** Extends the lock; throws `SetupLockLost` when another run took it over after it expired. */
  renew(): Promise<void>;
  /** Frees the lock when it is still this run's; never throws for a lock another run took over. */
  release(): Promise<void>;
}

export type LockAttempt = { readonly lock: SetupLock } | { readonly held: LockHolder };

export class SetupLockLost extends Error {
  constructor() {
    super(`this run's setup lock expired and another setup run took it over; that run finishes the setup (or run npm run cloudflare-setup again once it has)`);
    this.name = "SetupLockLost";
  }
}

/** Thrown where a path's flow cannot return early (`runAccountSetup`): another run holds the lock. */
export class SetupLockHeld extends Error {
  constructor(readonly held: LockHolder) {
    super(`another setup run is setting up this Cloudflare account (on ${held.holder}), so this run changed nothing`);
    this.name = "SetupLockHeld";
  }
}

export interface LockOptions {
  /** This run's unique ID. */
  readonly owner: string;
  /** Where this run runs, shown to a run that has to wait (a host name; never a secret). */
  readonly holder: string;
  readonly ttlSeconds?: number;
}

/** How many times an unclear answer is retried. */
const ATTEMPTS = 3;

async function retried<T>(what: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await what();
    } catch (error) {
      if (!(error instanceof D1RequestError) || error.kind !== "ambiguous" || i >= ATTEMPTS) throw error;
    }
  }
}

/** The lock database's UUID, made when absent; a create that loses to another run's finds that run's. */
async function lockDatabase(api: CloudflareApi, accountId: string): Promise<string> {
  const d1 = d1Client(api, accountId);
  const find = async () => (await d1.list(LOCK_DATABASE)).find((d) => d.name === LOCK_DATABASE)?.id;
  const found = await find();
  if (found !== undefined) return found;
  try {
    return await d1.create(LOCK_DATABASE);
  } catch (error) {
    const lostRace = error instanceof D1RequestError && (error.code === NAME_TAKEN || error.kind === "ambiguous");
    const again = lostRace ? await find() : undefined;
    if (again === undefined) throw error;
    return again;
  }
}

const num = (v: unknown): number => (typeof v === "number" ? v : Number(v));

/** Takes the account's setup lock, or says who holds it. */
export async function acquireSetupLock(api: CloudflareApi, accountId: string, options: LockOptions): Promise<LockAttempt> {
  const ttl = options.ttlSeconds ?? LOCK_TTL_SECONDS;
  const uuid = await lockDatabase(api, accountId);
  const d1 = d1Client(api, accountId);
  const rows = await retried(() => d1.batch(uuid, [{ sql: SCHEMA }, { sql: TAKE, params: [options.owner, options.holder, ttl] }, { sql: READ }]));
  const row: D1Row | undefined = rows[2]?.[0];
  if (row === undefined) throw new Error("taking the setup lock: D1 answered no lock row");
  if (row.owner !== options.owner) {
    return { held: { holder: String(row.holder), ageSeconds: Math.max(0, num(row.age)), remainingSeconds: Math.max(0, num(row.remaining)) } };
  }
  return {
    lock: {
      owner: options.owner,
      async renew() {
        const renewed = await retried(() => d1.batch(uuid, [{ sql: RENEW, params: [options.owner, ttl] }]));
        if ((renewed[0] ?? []).length === 0) throw new SetupLockLost();
      },
      async release() {
        await retried(() => d1.batch(uuid, [{ sql: RELEASE, params: [options.owner] }]));
      },
    },
  };
}

/** The lock row as it is now, or undefined when free (tests and diagnostics). */
export async function readSetupLock(api: CloudflareApi, accountId: string): Promise<{ owner: string; holder: string; remainingSeconds: number } | undefined> {
  const d1 = d1Client(api, accountId);
  const uuid = (await d1.list(LOCK_DATABASE)).find((d) => d.name === LOCK_DATABASE)?.id;
  if (uuid === undefined) return undefined;
  const rows = await d1.batch(uuid, [{ sql: SCHEMA }, { sql: READ }]);
  const row = rows[1]?.[0];
  return row === undefined ? undefined : { owner: String(row.owner), holder: String(row.holder), remainingSeconds: num(row.remaining) };
}

/** What a run of any path that finds the lock held says (DEC-0811, DEC-0819); `setupCommand` is how to run that path again. */
export function lockHeldText(held: LockHolder, setupCommand: string): string {
  const minutes = (s: number) => Math.max(1, Math.ceil(s / 60));
  return [
    `Another setup run is setting up this Cloudflare account (on ${held.holder}, started ${held.ageSeconds < 60 ? "less than a minute" : `${String(Math.floor(held.ageSeconds / 60))} minute${held.ageSeconds < 120 ? "" : "s"}`} ago), so this run changed nothing.`,
    `Wait for it to finish, then run ${setupCommand} again.`,
    `If no other run is going on (one crashed or was stopped), its lock frees itself within ${String(minutes(held.remainingSeconds))} minute${minutes(held.remainingSeconds) === 1 ? "" : "s"}; then run ${setupCommand} again.`,
  ].join("\n");
}
