import type { AuthMode } from "@lago-morph/prototype-framework";

/**
 * The reference app's sign-in mode (AUTH-REQ-011). The committed app signs in with Cloudflare (the
 * default). E2E-077 and E2E-078 run copies of the app with this file replaced by `"none"` or
 * `"app"` (ROUTES.md "App-verified sign-in"), so one app serves every mode.
 */
export const AUTH_MODE: AuthMode = "cloudflare";
