/**
 * Runs an app's own readiness check (`doctor:app`) or setup steps (`setup:app`) (P-22 r6,
 * DEC-0960): the script's command line from `package.json`, through the shell, in the app's
 * folder, with the app's `node_modules/.bin` and each parent's first on PATH, as npm runs a
 * script. npm itself is not used, because it may write a debug log on failure and the readiness
 * check writes nothing. Standard input is closed. With a time limit (PAR-556 for the check), the
 * command and its children are stopped when it runs past it.
 */
import { spawn } from "node:child_process";
import { delimiter, dirname, join, resolve } from "node:path";
import type { AppCheckRun } from "./doctor.js";

type Environment = Readonly<Record<string, string | undefined>>;

/** PATH with `<dir>/node_modules/.bin` and every parent's in front, nearest first. */
export function binPath(appDir: string, env: Environment): string {
  const bins: string[] = [];
  for (let at = resolve(appDir); ; at = dirname(at)) {
    bins.push(join(at, "node_modules", ".bin"));
    if (dirname(at) === at) break;
  }
  const rest = env.PATH ?? env.Path ?? "";
  return [...bins, ...(rest === "" ? [] : [rest])].join(delimiter);
}

export interface AppScriptOptions {
  /** Stop the command after this long (default: no limit). */
  readonly timeoutMs?: number;
  /** Show its output as it runs instead of capturing it. */
  readonly inherit?: boolean;
  readonly env?: Environment;
}

/** Runs `command` in `appDir`; resolves with its exit status and (unless inherited) its output. */
export function runAppScript(appDir: string, command: string, options: AppScriptOptions = {}): Promise<AppCheckRun> {
  const env = options.env ?? process.env;
  return new Promise((done, fail) => {
    const child = spawn(command, {
      cwd: appDir,
      shell: true,
      env: { ...env, PATH: binPath(appDir, env) },
      stdio: ["ignore", options.inherit === true ? "inherit" : "pipe", options.inherit === true ? "inherit" : "pipe"],
      detached: process.platform !== "win32",
    });
    let output = "";
    child.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString()));
    let timedOut = false;
    const timer =
      options.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            try {
              if (process.platform !== "win32" && child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
              else child.kill("SIGKILL");
            } catch {
              // already gone
            }
          }, options.timeoutMs);
    child.on("error", (error) => {
      if (timer !== undefined) clearTimeout(timer);
      fail(error);
    });
    child.on("close", (code) => {
      if (timer !== undefined) clearTimeout(timer);
      done({ code: timedOut ? null : code, output, timedOut });
    });
  });
}
