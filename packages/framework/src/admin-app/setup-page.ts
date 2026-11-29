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
 * in `finally`, and a request that dies holds it until its expiry.
 */
import { runAccountSetup } from "../provision/cloudflare/account-setup-run.js";
import { lockHeldText, SetupLockHeld } from "../provision/cloudflare/setup-lock.js";
import type { AdminPage, GrantContext } from "./app.js";
import { esc } from "./html.js";

export interface SetupPageOptions {
  /** The auth app's Worker module, compiled into the admin app (bundle.ts). */
  readonly authAppSource: () => string;
  /** This framework's version, recorded in the setup record. */
  readonly frameworkVersion: string;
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
      ({ lines } = await runAccountSetup(ctx.api, ctx.accountId, { authAppSource: options.authAppSource, frameworkVersion: options.frameworkVersion, now: ctx.now, lock: { owner: crypto.randomUUID(), holder: ADMIN_LOCK_HOLDER } }));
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
