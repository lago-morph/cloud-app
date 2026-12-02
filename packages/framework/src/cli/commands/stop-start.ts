/**
 * `stop --target <t> --stage <s>` and `start --target <t> --stage <s>` (CLI-REQ-001; DEC-0544).
 *
 * `stop` turns the stage's app off without deleting its code, data, secrets or bindings, and
 * records in the stage's record (the target's state home) that it is stopped, so that `deploy`
 * leaves it stopped unless `--start` is given. `start` clears the record and turns the app on.
 * Both work on test and production stages alike, refuse target `local` and an invalid stage name
 * (exit 2), and make the same HTTPS proxy check as the other cloud commands. Exit 1 on any failure
 * (CLI-REQ-003).
 */
import type { Target } from "../../core/identity.js";
import { redact } from "../../http/errors.js";
import type { TargetOperations } from "../../provision/core/operations.js";
import { messageOf } from "../../provision/core/output.js";
import { runStart, runStop } from "../../provision/core/stop-start.js";
import { UsageError } from "../args.js";
import { EXIT, type Command } from "../io.js";
import { checkedStage, parseCloudTargetStage, refuseUnreachableCloud, type ProcessEnvironment } from "./smoke-cloud.js";

export interface StopStartDeps {
  readonly env: ProcessEnvironment;
  /** The app's name (`defineApp`). */
  appName(appDir: string): Promise<string>;
  operations(input: { readonly appDir: string; readonly target: Target }): TargetOperations;
  /**
   * The app's scheduled jobs that run on the stage (its crons after `framework.schedules`). `stop`
   * turns off only the stage's address, so it names them in a warning (DEC-0888). Absent: no warning.
   * If it fails, `stop` warns that it could not list them and still exits by the stop's result.
   */
  stageJobs?(appDir: string, target: Target, stage: string): Promise<readonly { readonly name: string; readonly cron: string }[]>;
}

/** The warning `stop` prints when the stage's scheduled jobs keep running (DEC-0888); empty for none. */
export function runningJobsWarning(stage: string, jobs: readonly { readonly name: string; readonly cron: string }[]): string {
  if (jobs.length === 0) return "";
  const list = jobs.map((j) => `${j.name} (${j.cron})`).join(", ");
  return `stop: warning: the scheduled jobs of stage ${stage} keep running, because stop turns off only its address: ${list}. To stop them, set each to "off" under framework.schedules in the stage's values file and deploy.\n`;
}

/** Names of environment settings whose values are credentials, never printed. */
const CREDENTIAL_NAME = /TOKEN|SECRET|PASSWORD|PASSWD|KEY|CREDENTIAL|AUTH/i;

/**
 * The warning `stop` prints after a successful stop: the jobs that keep running or, when they
 * cannot be listed, why not, with every credential value of the environment redacted. Listing
 * them never changes the exit status (ca-cvw.45).
 */
async function stageJobsWarning(env: ProcessEnvironment, list: () => Promise<readonly { readonly name: string; readonly cron: string }[]>, stage: string): Promise<string> {
  try {
    return runningJobsWarning(stage, await list());
  } catch (error) {
    const credentials = Object.entries(env).flatMap(([name, value]) => (CREDENTIAL_NAME.test(name) && value !== undefined ? [value] : []));
    return `stop: warning: could not list the stage's scheduled jobs: ${redact(messageOf(error), credentials)}\n`;
  }
}

function stageCommand(name: "stop" | "start", deps: StopStartDeps): Command {
  return async (args, io) => {
    let parsed: { target: Target; stage: string };
    try {
      parsed = parseCloudTargetStage(name, args);
    } catch (error) {
      if (error instanceof UsageError && /cloud targets/.test(error.message)) throw new UsageError(`${name} works on cloud targets; locally, stop dev with Ctrl-C`);
      throw error;
    }
    const stage = checkedStage(parsed.stage);
    const refused = refuseUnreachableCloud(name, deps.env, io);
    if (refused !== undefined) return refused;
    const app = await deps.appName(io.cwd);
    const ops = deps.operations({ appDir: io.cwd, target: parsed.target });
    const status = name === "stop" ? await runStop(ops, { app, stage }, io) : await runStart(ops, { app, stage }, io);
    const stageJobs = deps.stageJobs;
    if (name === "stop" && status === EXIT.ok && stageJobs !== undefined) {
      io.stderr(await stageJobsWarning(deps.env, () => stageJobs(io.cwd, parsed.target, stage), stage));
    }
    return status === EXIT.ok ? EXIT.ok : EXIT.failed;
  };
}

export const stopCommand = (deps: StopStartDeps): Command => stageCommand("stop", deps);
export const startCommand = (deps: StopStartDeps): Command => stageCommand("start", deps);

async function bindings(env: ProcessEnvironment): Promise<StopStartDeps> {
  const [{ loadApp }, { targetOperations }, { createDeployment }, { nodeFileReader, resolveStageConfig }, { stageCrons }, { declaredSecretNames }] = await Promise.all([
    import("../../build/load.js"),
    import("./operations.js"),
    import("../../core/identity.js"),
    import("../../config/files.js"),
    import("../../core/schedules.js"),
    import("../../secrets/names.js"),
  ]);
  return {
    env,
    appName: async (appDir) => (await loadApp(appDir)).definition.name,
    operations: targetOperations({ env, requireCredentials: true }),
    stageJobs: async (appDir, target, stage) => {
      const definition = (await loadApp(appDir)).definition;
      if (definition.schedules === undefined) return [];
      const deployment = createDeployment({ app: definition.name, stage, target });
      const schedules = Object.keys(definition.schedules);
      const resolved = resolveStageConfig(deployment, { config: definition.config, secrets: declaredSecretNames(definition.secrets), schedules }, nodeFileReader(appDir));
      return stageCrons(definition.schedules, resolved.schedules);
    },
  };
}

/** `stop` bound to the app loader and the target's operations. */
export async function stopBinding(env: ProcessEnvironment = process.env): Promise<Command> {
  return stopCommand(await bindings(env));
}

/** `start` bound to the app loader and the target's operations. */
export async function startBinding(env: ProcessEnvironment = process.env): Promise<Command> {
  return startCommand(await bindings(env));
}
