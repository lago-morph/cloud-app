/**
 * The cloud path of the CLI's process (D-05): every command that talks to a cloud from Node
 * (`deploy`, `remove`, `setup-account`, `secrets set` and `smoke` on a cloud target) needs its
 * `fetch` to reach the cloud. Behind an HTTPS proxy, the package binary installs the declared proxy
 * as the global dispatcher before any command runs (`installDeclaredProxy` in `../proxy.ts`,
 * DEC-0902, amending DEC-0349's mechanism), so nobody sets `NODE_USE_ENV_PROXY=1`. The check here
 * is the fallback (P-18 r2): when a proxy is declared but requests would still bypass it (the
 * dispatcher `fetch` uses is not a proxy agent and the process was not started with
 * `NODE_USE_ENV_PROXY=1`, DEC-0085), the command stops before any request is sent and says so.
 * On a machine without a proxy nothing is required.
 *
 * `smoke --target <cloud>` is C-04's command; its stage form reads the base URL that `deploy`
 * records (`recordDeployOutput`, DEC-0272). This module only adds the process check in front.
 */
import { getGlobalDispatcher, type Dispatcher } from "undici";
import { checkStageName, type Target } from "../../core/identity.js";
import { parseTargetStage, TARGETS, UsageError } from "../args.js";
import { describeFailure } from "../failure.js";
import { EXIT, type CliIo, type Command } from "../io.js";
import { report } from "../outcome.js";
import { declaredProxyOptions, routesThroughProxy } from "../proxy.js";

export type ProcessEnvironment = Readonly<Record<string, string | undefined>>;

/**
 * What stops this process from reaching a cloud with `fetch` through a declared proxy; empty when
 * nothing does. `dispatcher` is the one Node's `fetch` uses (the global dispatcher by default).
 */
export function cloudProcessProblems(env: ProcessEnvironment, dispatcher: Dispatcher = getGlobalDispatcher()): string[] {
  if (declaredProxyOptions(env) === undefined || env.NODE_USE_ENV_PROXY === "1" || routesThroughProxy(dispatcher)) return [];
  return [
    "HTTPS_PROXY is set, but requests from this process would bypass the proxy (the framework's proxy dispatcher is not installed): run the command through the framework's CLI (its npm script, or npm exec --no -- prototype-framework <command>), or start the process with NODE_USE_ENV_PROXY=1",
  ];
}

/** The value of `--target` in `args`, if given. */
export function targetArgument(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--target") return args[i + 1];
    if (arg.startsWith("--target=")) return arg.slice("--target=".length);
  }
  return undefined;
}

/** `command` (`smoke`, or `probe` named by `name`), checking the process environment first when it targets a cloud. */
export function withCloudProcessCheck(command: Command, env: ProcessEnvironment = process.env, name = "smoke"): Command {
  return async (args, io) => {
    const target = targetArgument(args);
    if (target !== undefined && target !== "local" && (TARGETS as readonly string[]).includes(target)) {
      const problems = cloudProcessProblems(env);
      if (problems.length > 0) {
        io.stderr(`${name}: ${problems.join("; ")}\n`);
        report(io, { reason: "proxy-bypass", message: problems.join("; ") });
        return EXIT.failed;
      }
    }
    return command(args, io);
  };
}

/** Parses `--target <cloud> --stage <s>`; `local` is refused (shared by deploy, remove, secrets). */
export function parseCloudTargetStage(command: string, args: readonly string[]): { readonly target: Target; readonly stage: string } {
  const parsed = parseTargetStage(args);
  if (parsed.target === "local") throw new UsageError(`${command} works on cloud targets; locally the app runs with dev (npm run dev)`);
  return parsed;
}

/** Prints the process problems of a cloud command and returns 1, or returns undefined when there are none. */
export function refuseUnreachableCloud(command: string, env: ProcessEnvironment, io: Pick<CliIo, "stderr" | "report">): number | undefined {
  const problems = cloudProcessProblems(env);
  if (problems.length === 0) return undefined;
  io.stderr(`${command} failed: ${problems.join("; ")}\n`);
  report(io, { reason: "proxy-bypass", message: problems.join("; ") });
  return EXIT.failed;
}


/** A stage name checked against PAR-291, as a usage error (the name is the owner's own input). */
export function checkedStage(stage: string): string {
  try {
    checkStageName(stage);
  } catch (error) {
    throw new UsageError(describeFailure(error));
  }
  return stage;
}
