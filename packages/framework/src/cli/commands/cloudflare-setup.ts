/**
 * `cloudflare-setup` (CLI-REQ-001; plan-setup-wizard §4.3; DEC-0584): the re-runnable Cloudflare
 * setup (`runCloudflareSetup`). It takes no options: since DEC-0799 there is no `--switch-account`
 * (the account is the user's `CLOUDFLARE_ACCOUNT_ID`, which setup never writes). It has no
 * `--target`: it reads the credential itself (DEC-0795) after running the local setup, so it is
 * bound with `lazy`, not `cloud`. The template's npm script `cloudflare-setup` runs it.
 */
import { createCloudflareApi } from "../../provision/cloudflare/api.js";
import { runCloudflareSetup, type CloudflareSetupDeps } from "../../provision/cloudflare/cloudflare-setup.js";
import { UsageError } from "../args.js";
import type { Command } from "../io.js";
import { cloudProcessProblems, type ProcessEnvironment } from "./smoke-cloud.js";

/** PAR-360: how long the network check waits for each host. */
export const NETWORK_CHECK_TIMEOUT_MS = 10_000;

export type CloudflareSetupCommandDeps = Omit<CloudflareSetupDeps, "projectDir">;

export function cloudflareSetupCommand(deps: CloudflareSetupCommandDeps): Command {
  return async (args, io) => {
    // The arguments are never echoed: one may be a pasted token.
    if (args.length > 0) throw new UsageError("cloudflare-setup takes no arguments (--switch-account is gone: set CLOUDFLARE_ACCOUNT_ID to the account to use)");
    // The process check (D-05) stops the run only before its first request, so the local setup and the no-credential instructions still run.
    const problems = cloudProcessProblems(deps.env);
    const unreachable = problems.length === 0 ? {} : { unreachable: problems.join("; ") };
    return runCloudflareSetup({ ...deps, ...unreachable, projectDir: io.cwd }, io);
  };
}

/** Any HTTPS answer means the host is reachable; a request that gets none rejects. */
export function reachWith(doFetch: typeof fetch = fetch, timeoutMs = NETWORK_CHECK_TIMEOUT_MS): (url: string) => Promise<void> {
  return async (url) => {
    await doFetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  };
}

/** How long Ctrl-C waits for the setup lock to be freed before the process exits anyway (DEC-0811). */
export const INTERRUPT_RELEASE_TIMEOUT_MS = 5_000;

/** The signals' listener surface of `process` that `processInterrupts` uses. */
export interface SignalSource {
  once(signal: "SIGINT" | "SIGTERM", listener: (signal: NodeJS.Signals) => void): unknown;
  removeListener(signal: "SIGINT" | "SIGTERM", listener: (signal: NodeJS.Signals) => void): unknown;
  exit(code: number): void;
}

/**
 * The CLI's `onInterrupt` (DEC-0811): while the setup lock is held, SIGINT (Ctrl-C) or SIGTERM
 * frees it, waiting at most `timeoutMs`, then exits 130 or 143. The returned function removes the
 * listeners, so a signal after the lock is freed acts as usual.
 */
export function processInterrupts(proc: SignalSource = process, timeoutMs = INTERRUPT_RELEASE_TIMEOUT_MS): NonNullable<CloudflareSetupDeps["onInterrupt"]> {
  return (release) => {
    const onSignal = (signal: NodeJS.Signals) => {
      off();
      const cutOff = new Promise<void>((resolve) => setTimeout(resolve, timeoutMs).unref());
      void Promise.race([release().catch(() => undefined), cutOff]).then(() => proc.exit(signal === "SIGTERM" ? 143 : 130));
    };
    const off = () => {
      proc.removeListener("SIGINT", onSignal);
      proc.removeListener("SIGTERM", onSignal);
    };
    proc.once("SIGINT", onSignal);
    proc.once("SIGTERM", onSignal);
    return off;
  };
}

/** `cloudflare-setup` bound to the real Cloudflare API and network, and to the process's signals. */
export function cloudflareSetupBinding(env: ProcessEnvironment = process.env): Command {
  return cloudflareSetupCommand({ env, apiFor: (token) => createCloudflareApi({ token }), reach: reachWith(), onInterrupt: processInterrupts() });
}
