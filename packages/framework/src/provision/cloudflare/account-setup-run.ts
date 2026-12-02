/**
 * The account setup (v0.2.0 plan §5.2 page 1; D7, D10; DEC-0719), shared by the admin app's Account
 * setup page and, since DEC-0798, `cloudflare-setup` with the user's one token. With an API that
 * may do it, in order:
 * 1. **read only:** the account's `workers.dev` subdomain and Secrets Store, both made before it
 *    (by `cloudflare-setup`'s first part; none: it stops, writing nothing), and the state of every
 *    shared resource; a foreign bucket stops the run before any write;
 * 2. the auth app and its D1 database (`auth-app-deploy.ts`), bound to the sign-in client's ID and
 *    secret in Secrets Store (missing: nothing is written);
 * 3. v0.1.x's shared resources without anything email-related, through the framework's account
 *    steps (`accountSteps`: log, state and backup buckets, the backup lifecycle, the subdomain);
 * 4. the signing credential in Secrets Store by F's `createAccountSigningCredential(…,
 *    { secretsStore: true })` (DEC-0729): created when absent, and moved there when it is still
 *    held in the record (0.1.x, or an earlier Secrets Store fallback; D7);
 * 5. the setup record (`framework/account.json` in `sst-state`) at `ACCOUNT_SETUP_VERSION`, with the
 *    framework version and the completed steps; its other fields are kept, `emailDomain` is never
 *    invented, and a record a newer release wrote is left as it is.
 * Each step is idempotent, so it can be run again. No secret value is returned. The lines are plain
 * text; the admin app escapes them.
 *
 * With `lock` (the admin app's page, DEC-0819), the account's setup lock (`setup-lock.ts`) is taken
 * after the read-only part and before the first write; held by another run, it throws
 * `SetupLockHeld` having written nothing. Under the lock it inspects again what the read-only part
 * found missing or still to move (another run may have made it meanwhile; what was there stays
 * there, DEC-0918), renews the lock after the auth app and after creating shared resources, and
 * frees it in `finally` (a Worker gets no stop signal: a run that dies holds it until its expiry,
 * `lock.ttlSeconds`). `cloudflare-setup` passes none: it holds the lock already.
 *
 * Requests (DEC-0918; the page runs in a Worker, which may make 50 subrequests per request): a read
 * is sent once and answered again from memory until a write to the same service or the lock is
 * taken (`rememberedReads`); the setup record is not read when this run made its bucket. With
 * `cap`, the run sends at most `cap.requests` requests, the last one kept for freeing the lock;
 * reaching it throws `CloudflareRequestsStopped` saying how to finish (each step is idempotent).
 */
import { ACCOUNT_SETTINGS_KEY } from "./account-settings.js";
import { accountSteps, accountSubdomain, type AccountStepId } from "./account.js";
import { CloudflareRequestsStopped, describeFailure, succeeded, type ApiReply, type CloudflareApi } from "./api.js";
import { deployAuthApp, requireSignInClient } from "./auth-app-deploy.js";
import { STATE_BUCKET } from "./names.js";
import { ACCOUNT_SETUP_VERSION } from "./permissions.js";
import { createAccountSigningCredential, readSigningPlacement } from "./r2-token.js";
import { acquireSetupLock, LOCK_TTL_SECONDS, SetupLockHeld, type LockOptions, type SetupLock } from "./setup-lock.js";

/** What must have run first: `cloudflare-setup`, which makes the subdomain, the OAuth clients and Secrets Store. */
export const SETUP_FIRST = "run npm run cloudflare-setup first";

export interface AccountSetupOptions {
  /** The auth app's Worker module. */
  readonly authAppSource: () => string | Promise<string>;
  /** This framework's version, recorded in the setup record. */
  readonly frameworkVersion: string;
  /** Milliseconds since the epoch. */
  readonly now: () => number;
  /** This run's owner ID and holder name: take the account's setup lock around the writes (DEC-0819). */
  readonly lock?: LockOptions;
  /** At most this many requests (DEC-0918); `again` says how to run it again, as the stop's message ends. */
  readonly cap?: { readonly requests: number; readonly again: string };
}

/**
 * The API with each read remembered for one run (DEC-0918): a GET is sent once and answered from
 * memory until a write to the same service (`/accounts/<id>/<service>`, e.g. `r2`, `secrets_store`)
 * or `forget()`. A 5xx answer is not kept.
 */
export function rememberedReads(api: CloudflareApi): { readonly api: CloudflareApi; forget(): void } {
  const kept = new Map<string, ApiReply>();
  const service = (path: string) => (path.split("?")[0] ?? "").split("/").slice(0, 4).join("/");
  return {
    api: async (method, path, body) => {
      if (method !== "GET") {
        for (const p of [...kept.keys()]) if (service(p) === service(path)) kept.delete(p);
        return api(method, path, body);
      }
      const hit = kept.get(path);
      if (hit !== undefined) return hit;
      const reply = await api(method, path, body);
      if (reply.status < 500) kept.set(path, reply);
      return reply;
    },
    forget: () => kept.clear(),
  };
}

/** The API sending at most `max` requests; the last one only after `lastOne()` (for freeing the lock). */
function capped(api: CloudflareApi, max: number, again: string): { readonly api: CloudflareApi; lastOne(): void } {
  let sent = 0;
  let spare = 1;
  return {
    api: async (method, path, body) => {
      if (sent >= max - spare) throw new CloudflareRequestsStopped(`this run stopped before Cloudflare's limit of 50 requests for one Worker request (after ${String(sent)} of its own); what it did is kept: ${again} to finish`);
      sent += 1;
      return api(method, path, body);
    },
    lastOne: () => {
      spare = 0;
    },
  };
}

export interface AccountSetupResult {
  /** What was done, one plain-text line each; never a secret. */
  readonly lines: readonly string[];
  /** The auth app's origin. */
  readonly authOrigin: string;
}

/** The account's Secrets Store, read only: `cloudflare-setup` made it; none means it did not run. */
async function existingStore(api: CloudflareApi, accountId: string): Promise<string> {
  const r = await api("GET", `/accounts/${accountId}/secrets_store/stores?per_page=50`);
  const list = (r.body as { result?: { id?: unknown }[] } | null)?.result;
  if (!succeeded(r) || !Array.isArray(list)) throw new Error(`listing the account's Secrets Store stores failed: ${describeFailure(r)}`);
  const id = list.find((x) => typeof x.id === "string" && x.id !== "")?.id;
  if (typeof id !== "string") throw new Error(`the account has no Secrets Store yet: ${SETUP_FIRST}`);
  return id;
}

/** The account's workers.dev subdomain, read only; `cloudflare-setup` registered it. */
async function existingSubdomain(api: CloudflareApi, accountId: string): Promise<string> {
  try {
    return await accountSubdomain(api, accountId);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message.includes("has no")) throw new Error(`the account has no workers.dev subdomain yet: ${SETUP_FIRST}`);
    throw e;
  }
}

/**
 * Writes the setup record; leaves it as it is when a newer release recorded a higher version.
 * `emailDomain` is kept when stored and never invented: C's readers refuse an empty one.
 */
async function writeRecord(api: CloudflareApi, accountId: string, completed: readonly AccountStepId[], options: AccountSetupOptions, newBucket: boolean): Promise<{ version: number; written: boolean }> {
  const path = `/accounts/${accountId}/r2/buckets/${STATE_BUCKET}/objects/${encodeURIComponent(ACCOUNT_SETTINGS_KEY)}`;
  // A bucket this run made holds no record yet.
  const got: ApiReply = newBucket ? { status: 404, body: null } : await api("GET", path);
  if (got.status !== 404 && (got.status < 200 || got.status >= 300)) throw new Error(`reading the setup record failed: ${describeFailure(got)}`);
  const stored = got.status === 404 || typeof got.body !== "object" || got.body === null || Array.isArray(got.body) ? {} : (got.body as Record<string, unknown>);
  if (typeof stored.setupVersion === "number" && stored.setupVersion > ACCOUNT_SETUP_VERSION) return { version: stored.setupVersion, written: false };
  const record = { ...stored, setupVersion: ACCOUNT_SETUP_VERSION, frameworkVersion: options.frameworkVersion, appliedAt: new Date(options.now()).toISOString(), completedSteps: [...completed] };
  const put = await api("PUT", path, record);
  if (put.status < 200 || put.status >= 300 || (put.body as { success?: unknown } | null)?.success === false) throw new Error(`writing the setup record failed: ${describeFailure(put)}`);
  return { version: ACCOUNT_SETUP_VERSION, written: true };
}

/** Runs the account setup on `accountId` with `given`; throws, naming the cause, when a step fails. */
export async function runAccountSetup(given: CloudflareApi, accountId: string, options: AccountSetupOptions): Promise<AccountSetupResult> {
  const a = accountId;
  const source = await options.authAppSource();
  const limit = options.cap === undefined ? undefined : capped(given, options.cap.requests, options.cap.again);
  const sending = limit?.api ?? given;
  const reads = rememberedReads(sending);
  const api = reads.api;
  // Read only, first: what cloudflare-setup made, and every shared resource's state. A foreign
  // bucket stops the run before anything is written.
  const steps = accountSteps();
  interface Read {
    readonly subdomain: string;
    readonly storeId: string;
    readonly states: ReadonlyMap<AccountStepId, "owned" | "absent">;
    readonly placement: Awaited<ReturnType<typeof readSigningPlacement>>;
  }
  /** Inspects `which` steps in order into `states`; a foreign resource stops the run. */
  async function inspect(states: Map<AccountStepId, "owned" | "absent">, which: (id: AccountStepId) => boolean): Promise<void> {
    for (const step of steps) {
      if (!which(step.id)) continue;
      const state = await step.inspect(api, a, states);
      if (state === "foreign") throw new Error(`${step.resource} belongs to another account (or cannot be read with this sign-in); nothing was changed`);
      states.set(step.id, state);
    }
  }
  async function readOnly(): Promise<Read> {
    const subdomain = await existingSubdomain(api, a);
    const storeId = await existingStore(api, a);
    // Before the lock, so a run without the bootstrap's sign-in client writes nothing at all.
    await requireSignInClient(api, a, storeId);
    const states = new Map<AccountStepId, "owned" | "absent">();
    await inspect(states, () => true);
    const placement = states.get("signing-record") === "owned" ? await readSigningPlacement(api, a) : undefined;
    return { subdomain, storeId, states, placement };
  }
  /**
   * Under the lock: inspects again only what `first` found missing, and where the signing
   * credential is when it was still to move; another run may have done it meanwhile. What was
   * there stays there: no path deletes a shared resource (DEC-0918).
   */
  async function recheck(first: Read): Promise<Read> {
    const states = new Map(first.states);
    await inspect(states, (id) => first.states.get(id) !== "owned");
    const settled = first.states.get("signing-record") === "owned" && first.placement?.kind !== "worker-secrets";
    const placement = states.get("signing-record") !== "owned" ? undefined : settled ? first.placement : await readSigningPlacement(api, a);
    return { ...first, states, placement };
  }
  const first = await readOnly();
  if (options.lock === undefined) return writeAll(first, undefined);
  const attempt = await acquireSetupLock(sending, a, options.lock);
  if ("held" in attempt) throw new SetupLockHeld(attempt.held);
  const lock = attempt.lock;
  const release = () => {
    limit?.lastOne();
    return lock.release();
  };
  let result: AccountSetupResult;
  try {
    // Another run may have changed the account while this one waited for the lock: no read from before it is reused.
    reads.forget();
    result = await writeAll(await recheck(first), lock);
  } catch (error) {
    await release().catch(() => undefined);
    throw error;
  }
  const freed = await release().then(
    () => true,
    () => false,
  );
  const ttl = options.lock.ttlSeconds ?? LOCK_TTL_SECONDS;
  return freed ? result : { ...result, lines: [...result.lines, `Could not free the setup lock; it frees itself within ${String(Math.ceil(ttl / 60))} minutes.`] };

  async function writeAll(read: Read, held: SetupLock | undefined): Promise<AccountSetupResult> {
    const { subdomain, storeId, states, placement } = read;
    const auth = await deployAuthApp(api, a, { source, storeId, subdomain });
    await held?.renew();
    const lines: string[] = [`The auth app is deployed at ${auth.origin}${auth.databaseCreated ? ", with its new D1 database" : ""}.`];
    const completed: AccountStepId[] = [];
    let created = false;
    for (const step of steps) {
      // The signing credential also moves into Secrets Store when it is still held in the record (0.1.x, or an earlier fallback; D7).
      const move = step.id === "signing-record" && placement?.kind === "worker-secrets";
      if (states.get(step.id) === "absent" || move) {
        if (step.id === "signing-record") {
          const out = await createAccountSigningCredential(api, a, { secretsStore: true });
          lines.push(`${move ? "Moved" : "Created"} the ${step.resource}${out.where === "record" ? " (Secrets Store was unavailable, so its record holds it; run account setup again later)" : (move ? " into Secrets Store" : " in Secrets Store")}.`);
          if (out.replaced.length > 0) lines.push("It replaced an older one: redeploy each deployed stage so its file uploads and downloads use the new key.");
        } else {
          await step.create(api, a, {}, (m) => lines.push(m));
          lines.push(`Created the ${step.resource}.`);
        }
        created = true;
      } else {
        lines.push(`The ${step.resource} was already there.`);
      }
      completed.push(step.id);
    }
    // Renewed once after the shared resources, not after each: each takes a few requests (DEC-0918).
    if (created) await held?.renew();
    const record = await writeRecord(api, a, completed, options, states.get("state-bucket") === "absent");
    lines.push(record.written ? `Recorded account setup version ${String(record.version)}.` : `Kept the setup record: a newer framework recorded the newer setup version ${String(record.version)}.`);
    return { lines, authOrigin: auth.origin };
  }
}
