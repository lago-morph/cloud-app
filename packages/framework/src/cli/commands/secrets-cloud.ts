/**
 * The cloud store of `secrets set <name> --target <cloud> --stage <s>` and `secrets list` (SEC-REQ-003, SEC-REQ-007,
 * SEC-REQ-004; D-05). `secrets.ts` (B-17) parses the arguments, checks the name and reads the
 * value from standard input; this module checks the stage and the process first, then writes
 * the value with the target's `setSecret` (Cloudflare: the Worker secret `SECRET_<NAME>`, which
 * needs the stage's Worker, so a stage's first deploy comes first: PROV §2 "First Cloudflare
 * deploy"). Nothing here prints or returns the value (CLI-REQ-004).
 */
import { secretLocation } from "../../config/secret-locations.js";
import type { Target } from "../../core/identity.js";
import type { TargetOperations } from "../../provision/core/operations.js";
import { checkedStage, refuseUnreachableCloud, type ProcessEnvironment } from "./smoke-cloud.js";
import type { CliIo } from "../io.js";

export interface CloudSecretsDeps {
  readonly env: ProcessEnvironment;
  appName(appDir: string): Promise<string>;
  operations(input: { readonly appDir: string; readonly target: Target }): TargetOperations;
}

/** What `secrets.ts` calls for a cloud target. */
export interface CloudSecrets {
  /**
   * Before standard input is read: throws a usage error for an invalid stage name; prints the
   * process problems and returns 1 when the cloud cannot be reached; otherwise undefined.
   */
  refuse(target: Target, stage: string, io: Pick<CliIo, "stderr" | "report">, command?: string): number | undefined;
  /** Writes the value; resolves to where it went, for the owner (never the value). */
  set(appDir: string, target: Target, stage: string, name: string, value: string): Promise<string>;
  /** `secrets list`: the logical names of the stage's secrets, or null when the stage has no runtime yet (never a value). */
  list(appDir: string, target: Target, stage: string): Promise<ReadonlySet<string> | null>;
}

function refuse(env: ProcessEnvironment, stage: string, io: Pick<CliIo, "stderr" | "report">, command = "secrets set"): number | undefined {
  checkedStage(stage);
  return refuseUnreachableCloud(command, env, io);
}

async function listWith(deps: Omit<CloudSecretsDeps, "env">, appDir: string, target: Target, stage: string): Promise<ReadonlySet<string> | null> {
  const app = await deps.appName(appDir);
  return deps.operations({ appDir, target }).listSetSecrets({ app, stage });
}

async function setWith(deps: Omit<CloudSecretsDeps, "env">, appDir: string, target: Target, stage: string, name: string, value: string): Promise<string> {
  const app = await deps.appName(appDir);
  await deps.operations({ appDir, target }).setSecret({ app, stage }, name, value);
  return `${secretLocation(target, name)} (a Worker secret of stage ${stage})`;
}

export function cloudSecrets(deps: CloudSecretsDeps): CloudSecrets {
  return {
    refuse: (_target, stage, io, command) => refuse(deps.env, stage, io, command),
    set: (...args) => setWith(deps, ...args),
    list: (...args) => listWith(deps, ...args),
  };
}

async function realDeps(env: ProcessEnvironment): Promise<Omit<CloudSecretsDeps, "env">> {
  const [{ loadApp }, { targetOperations }] = await Promise.all([import("../../build/load.js"), import("./operations.js")]);
  return { appName: async (appDir) => (await loadApp(appDir)).definition.name, operations: targetOperations({ env, requireCredentials: true }) };
}

/**
 * The real cloud store: the app loader and the target's operations from the process
 * environment, loaded only when a cloud secret is set or listed (a local command loads none of it).
 */
export function cloudSecretsBinding(env: ProcessEnvironment = process.env): CloudSecrets {
  return {
    refuse: (_target, stage, io, command) => refuse(env, stage, io, command),
    async set(...args) {
      return setWith(await realDeps(env), ...args);
    },
    async list(...args) {
      return listWith(await realDeps(env), ...args);
    },
  };
}
