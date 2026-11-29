/**
 * `setup-account` sequence (PROV-REQ-004 and its amendments; DEC-0514): create the account's
 * shared resources that do not exist, record the account setup, and change nothing when all of
 * that is already in place. It stops before changing anything when a shared resource exists but
 * this account does not own it, or when a prerequisite is missing (on Cloudflare, the permission
 * to create the R2 signing credential, DEC-0551); each missing one is named.
 *
 * Since v0.2.0 there is no email domain and no email setup, and `setup-account` takes no
 * `--email-domain` (PROV-REQ-004's v0.2.0 amendment, DEC-0698; DEC-0689). An email domain a 0.1.x
 * setup recorded is left as it is. Account settings are kept by the target with its shared
 * resources, never only on the owner's machine (PROV §2 "State home").
 *
 * Before its first write it takes the target's account setup lock (`lockSetup`, DEC-0819), the
 * lock `cloudflare-setup` and the admin app's Account setup page take too: none when there is
 * nothing to write; held by another run, it says so and stops, writing nothing. Under the lock the
 * account is inspected again (another run may have finished meanwhile); the lock is renewed
 * between creating and recording, and freed at the end, on a failure and on an interrupt
 * (`onInterrupt`, as `cloudflare-setup`'s).
 */
import type { SetupLockGate, SharedResource, TargetOperations } from "./operations.js";
import { EXIT, errorLine, line, messageOf, type ProvisionIo, type ProvisionStatus } from "./output.js";

export interface SetupAccountOptions {
  /** Registers what an interrupt (Ctrl-C, a stop signal) must do while the setup lock is held; returns its removal. */
  onInterrupt?(release: () => Promise<void>): () => void;
}

export interface SetupAccountResult {
  readonly status: ProvisionStatus;
  /** Names of the shared resources (and the setup record) created or written by this run. */
  readonly created: readonly string[];
}

/** The message `setup-account` and `deploy` print for shared resources this account does not own. */
export function foreignResourcesMessage(names: readonly string[]): string {
  return `${names.join(", ")} already exist${names.length === 1 ? "s" : ""} but belong${names.length === 1 ? "s" : ""} to another account (or this account's credentials cannot see ${names.length === 1 ? "it" : "them"}); nothing was changed. Use an account that owns ${names.length === 1 ? "it" : "them"}, or remove ${names.length === 1 ? "it" : "them"} there first.`;
}

export async function runSetupAccount(ops: TargetOperations, io: ProvisionIo, options: SetupAccountOptions = {}): Promise<SetupAccountResult> {
  const failed = (message: string): SetupAccountResult => {
    errorLine(io, `setup-account failed: ${message}`);
    return { status: EXIT.failed, created: [] };
  };
  /** The shared resources and their absent ones; the foreign ones' message instead when there are any. */
  const inspect = async (): Promise<{ resources: readonly SharedResource[]; absent: readonly SharedResource[] } | { foreign: string }> => {
    const resources = await ops.inspectAccount();
    const foreign = resources.filter((r) => r.state === "foreign").map((r) => r.name);
    if (foreign.length > 0) return { foreign: foreignResourcesMessage(foreign) };
    return { resources, absent: resources.filter((r) => r.state === "absent") };
  };
  let gate: SetupLockGate | undefined;
  let unhook: (() => void) | undefined;
  try {
    let found = await inspect();
    if ("foreign" in found) return failed(found.foreign);
    // The prerequisites are checked before anything changes (PROV-AC-004).
    const problems = await ops.setupProblems();
    if (problems.length > 0) return failed(`${problems.join("; ")}; nothing was changed`);

    // One run at a time writes the account setup (DEC-0811, DEC-0819).
    gate = await ops.lockSetup?.(found.absent);
    if (gate !== undefined && "held" in gate) {
      errorLine(io, gate.held);
      return { status: EXIT.failed, created: [] };
    }
    const lock = gate?.lock;
    if (lock !== undefined) {
      unhook = options.onInterrupt?.(async () => {
        await lock.release();
        errorLine(io, "interrupted: the setup lock is freed; run setup-account again to finish the setup");
      });
      found = await inspect();
      if ("foreign" in found) return failed(found.foreign);
    }

    const { resources, absent } = found;
    const present = resources.filter((r) => r.state === "owned").map((r) => r.name);
    if (present.length > 0) line(io, `already present: ${present.join(", ")}`);
    const created: string[] = [];
    if (absent.length > 0) {
      await ops.createSharedResources(absent, (message) => line(io, message));
      created.push(...absent.map((r) => r.name));
      line(io, `created: ${created.join(", ")}`);
      await lock?.renew();
    }

    const recorded = await ops.recordSetup();
    if (recorded.length > 0) {
      created.push(...recorded);
      line(io, `recorded: ${recorded.join(", ")}`);
    }

    if (created.length === 0) line(io, `setup-account (${ops.target}): nothing changed`);
    return { status: EXIT.ok, created };
  } catch (error) {
    return failed(messageOf(error));
  } finally {
    unhook?.();
    if (gate !== undefined && "lock" in gate) {
      await gate.lock.release().catch((error: unknown) => errorLine(io, `could not free the setup lock (${messageOf(error)}); it frees itself when it expires`));
    }
  }
}
