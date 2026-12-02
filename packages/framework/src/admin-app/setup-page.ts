/**
 * Admin page 1, account setup (v0.2.0 plan §5.2 page 1; D7, D10; DEC-0719). Since DEC-0798
 * `cloudflare-setup` runs the same account setup (`account-setup-run.ts`) with the user's token, so
 * this page is optional. With the person's grant (PAR-447 `setup`), in order:
 * the steps that module lists.
 * Each step is idempotent, so the page can be run again. No secret value is shown or logged.
 *
 * The page always writes (it uploads the auth app again and writes the setup record), so it always
 * takes the account's setup lock (DEC-0811, DEC-0819) after the read-only checks, over the same
 * HTTP API with the page's grant (`d1.write`; no D1 binding). Another run holding it: the same
 * message as `cloudflare-setup`'s, nothing written. A Worker gets no stop signal: the lock is freed
 * in `finally`, and a request that dies holds it until its expiry, PAR-538 (3 minutes) after it was
 * taken or last renewed.
 *
 * A Worker request may make 50 subrequests on Workers Free, the OAuth ones included (DEC-0918): the
 * run stays within PAR-536 in the measured account states, and within 50 in every state by stopping
 * itself at PAR-537 API requests (one kept to free the lock), saying to run the page again, rather
 * than being cut off with the lock held.
 */
import { runAccountSetup } from "../provision/cloudflare/account-setup-run.js";
import { lockHeldText, SetupLockHeld } from "../provision/cloudflare/setup-lock.js";
import type { AdminPage, GrantContext } from "./app.js";
import { esc } from "./html.js";
import { SETUP_PAGE_API_REQUEST_CAP, SETUP_PAGE_LOCK_TTL_SECONDS } from "./params.js";

export interface SetupPageOptions {
  /** The auth app's Worker module, compiled into the admin app (bundle.ts). */
  readonly authAppSource: () => string;
  /** This framework's version, recorded in the setup record. */
  readonly frameworkVersion: string;
  /** The most Cloudflare API requests one run sends (default PAR-537; tests set fewer). */
  readonly maxApiRequests?: number;
}

/** Where the page's run says it runs, to a run that finds the lock held. */
export const ADMIN_LOCK_HOLDER = "the admin app";
/** How a person runs the page again, as the lock's message says it. */
const AGAIN = "Account setup on the admin app";

export function createSetupPage(options: SetupPageOptions): AdminPage {
  async function run(ctx: GrantContext): Promise<string> {
    // The same account setup `cloudflare-setup` runs with the user's token (DEC-0798).
    let lines: readonly string[];
    try {
      ({ lines } = await runAccountSetup(ctx.api, ctx.accountId, { authAppSource: options.authAppSource, frameworkVersion: options.frameworkVersion, now: ctx.now, lock: { owner: crypto.randomUUID(), holder: ADMIN_LOCK_HOLDER, ttlSeconds: SETUP_PAGE_LOCK_TTL_SECONDS }, cap: { requests: options.maxApiRequests ?? SETUP_PAGE_API_REQUEST_CAP, again: `run ${AGAIN} again` } }));
    } catch (error) {
      if (!(error instanceof SetupLockHeld)) throw error;
      return lockHeldText(error.held, AGAIN)
        .split("\n")
        .map((l, i) => `<p${i === 0 ? ' class="warn"' : ""}>${esc(l)}</p>`)
        .join("");
    }
    return `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul><p>Next: create the everyday token on <a href="/everyday">Everyday token</a>.</p>`;
  }
  return {
    id: "setup",
    title: "Account setup",
    view: () =>
      [
        "<p>Sets up this Cloudflare account for prototype apps. It is safe to run again:</p>",
        "<ul>",
        "<li>deploys the auth app (<code>prototype-auth</code>), which signs people in to every app, with its D1 database;</li>",
        "<li>creates the shared R2 buckets for logs, deploy state and backups;</li>",
        "<li>creates the R2 signing credential and puts it in Secrets Store;</li>",
        "<li>records the setup version.</li>",
        "</ul>",
        "<p>Cloudflare will ask you to approve the permissions this needs. Keep them all ticked.</p>",
      ].join("\n"),
    run,
  };
}
