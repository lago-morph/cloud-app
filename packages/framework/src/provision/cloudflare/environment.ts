/**
 * Cloudflare credentials and the SST tool environment (PROV §2 "Credentials"; DEC-0083,
 * DEC-0088, DEC-0107). Credentials come from the variables the tools normally use and are
 * checked by name only. `CLOUDFLARE_API_TOKEN` holds the real token in the sandbox and on an
 * owner machine alike; the sandbox proxy no longer injects one (DEC-0420). SST additionally needs
 * the account as `CLOUDFLARE_DEFAULT_ACCOUNT_ID` and `NODE_USE_ENV_PROXY=1` (its own Node
 * providers call the API with `fetch`). Wrangler is not used by provisioning.
 *
 * The CLI hands every Cloudflare command the process environment merged with the project's
 * `.env.cloudflare` (`cloudflareEnvironment` in token-sources.ts, the environment winning;
 * DEC-0570), so the functions here see both sources.
 */
import { quietNodeOptions } from "../../cli/child-output.js";

export type Environment = Readonly<Record<string, string | undefined>>;

export const CREDENTIAL_NAMES = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"] as const;

/** Names of the credential variables that are unset, empty or only whitespace. */
export function missingCredentials(env: Environment): string[] {
  return CREDENTIAL_NAMES.filter((name) => (env[name] ?? "").trim() === "");
}

/** The environment SST runs with: the caller's, plus DEC-0107's SST settings. */
export function sstEnvironment(env: Environment): Record<string, string> {
  const kept = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined));
  return {
    ...kept,
    CLOUDFLARE_DEFAULT_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID ?? "",
    NODE_USE_ENV_PROXY: "1",
    // PL-33: without Node's experimental proxy-agent warning (DEC-0954).
    NODE_OPTIONS: quietNodeOptions(env.NODE_OPTIONS),
    SST_TELEMETRY_DISABLED: "1",
    CI: "1",
  };
}
