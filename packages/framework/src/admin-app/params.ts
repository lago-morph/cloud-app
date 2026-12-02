/**
 * The admin app's parameters (PAR-445, PAR-446; v0.2.0 plan §3 "Its own session is short", §5.2).
 * Each is a PAR in the register (integrated by I2).
 */

/** PAR-445: how long an admin-app session lasts after sign-in, in ms (plan §3: short). Never renewed. */
export const ADMIN_SESSION_MS = 900_000;

/** PAR-446: how long a started grant (sign-in or a page's action, up to `/callback`) stays valid, in ms. */
export const ADMIN_GRANT_MS = 600_000;

/** The session cookie and the grant cookie (one grant at a time per browser). */
export const SESSION_COOKIE = "__Host-admin-session";
export const GRANT_COOKIE = "__Host-admin-grant";

/**
 * PAR-536: the most subrequests one Account setup request may make in the measured account states, as the
 * unit tests count them against the fake Cloudflare (OAuth and every Cloudflare API call; DEC-0918).
 * Below the Workers Free limit of 50 per request, with headroom for paged lists and retries.
 */
export const SETUP_PAGE_SUBREQUEST_BUDGET = 42;

/**
 * PAR-537: the most Cloudflare API requests the Account setup page's run sends, its lock's included.
 * 50 less the OAuth requests around the page (at most five before it, two revocations after), so a
 * run that would go further stops itself, still able to free the lock (the last one is kept for
 * that) and to revoke the tokens, instead of being cut off by the runtime (DEC-0918).
 */
export const SETUP_PAGE_API_REQUEST_CAP = 43;

/**
 * PAR-538: how long the Account setup page's setup lock lasts after it is taken or renewed, in
 * seconds: a request the runtime ends (no signal reaches a Worker) holds the account's setup at
 * most this long, instead of the 10 minutes of the CLI paths (DEC-0918).
 */
export const SETUP_PAGE_LOCK_TTL_SECONDS = 180;
