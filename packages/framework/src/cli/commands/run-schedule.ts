/**
 * `run-schedule <name>` (cli.md §2, CLI-REQ-001, CORE-REQ-010, DEC-0889): runs one of the app's
 * scheduled jobs once in the app's running `dev` server, without waiting for its cron (locally
 * no job runs on a cron). It posts to the local runtime's trigger
 * (`POST /api/__framework/schedules/<name>`, `targets/local/schedule-trigger.ts`) at the origin
 * `dev` recorded in `.framework/local/dev-server.json`, so the job runs in workerd with the local
 * bundle, the persisted local data and `.dev.vars`, exactly as `dev` serves requests. Local only:
 * a deployed stage runs its jobs on their cron.
 * Exit 0: the run succeeded. Exit 1: no `dev` server, the server unreachable, or the job failed
 * (its `error` entry is in `.logs/`). Exit 2: no name, an extra argument, or a name the app does
 * not declare.
 */
import { UsageError } from "../args.js";
import { describeFailure } from "../failure.js";
import { EXIT, type Command } from "../io.js";
import type { DevServerRecord } from "./smoke.js";

/** The trigger path and header, as `targets/local/schedule-trigger.ts` defines them. */
export const TRIGGER_PATH = "/api/__framework/schedules/";
export const TRIGGER_HEADER = "X-Framework-Run-Schedule";
/** How the trigger's 404 for an undeclared job begins (`UnknownScheduleError`), as opposed to a server without the trigger. */
const UNKNOWN_JOB = "the app declares no scheduled job";

export interface RunScheduleDeps {
  /** The running `dev` server of the app, if one is recorded and its process is alive. */
  devServer(appDir: string): DevServerRecord | undefined;
  fetch(url: string, init: RequestInit): Promise<Response>;
}

interface TriggerBody {
  readonly schedule?: unknown;
  readonly runId?: unknown;
  readonly outcome?: unknown;
  readonly code?: unknown;
  readonly error?: { readonly code?: unknown; readonly message?: unknown };
}

async function bodyOf(response: Response): Promise<TriggerBody> {
  try {
    const value: unknown = await response.json();
    return typeof value === "object" && value !== null ? (value as TriggerBody) : {};
  } catch {
    return {};
  }
}

export function runScheduleCommand(deps: RunScheduleDeps): Command {
  return async (args, io) => {
    const [name, ...rest] = args;
    if (name === undefined || name.startsWith("--")) throw new UsageError("name the job to run: run-schedule <name>");
    if (rest.length > 0) throw new UsageError("takes exactly one argument, the job's name");
    const server = deps.devServer(io.cwd);
    if (server === undefined) {
      io.stderr("run-schedule: no dev server is running for this app; start `dev` in another terminal, then run run-schedule again (jobs run in the dev server)\n");
      return EXIT.failed;
    }
    let response: Response;
    try {
      response = await deps.fetch(`${server.origin}${TRIGGER_PATH}${encodeURIComponent(name)}`, {
        method: "POST",
        headers: { origin: server.origin, [TRIGGER_HEADER]: "1" },
      });
    } catch (error) {
      io.stderr(`run-schedule: the dev server at ${server.origin} could not be reached: ${describeFailure(error)}\n`);
      return EXIT.failed;
    }
    const body = await bodyOf(response);
    const runId = typeof body.runId === "string" ? body.runId : "(unknown)";
    if (response.status === 200 && body.outcome === "succeeded") {
      io.stdout(`run-schedule: job ${name} succeeded (run ${runId}); its log entries in .logs/ carry the request ID ${runId}\n`);
      return EXIT.ok;
    }
    if (body.outcome === "failed") {
      io.stderr(`run-schedule: job ${name} failed with ${typeof body.code === "string" ? body.code : "an error"} (run ${runId}); the error entry with request ID ${runId} in .logs/ has the details\n`);
      return EXIT.failed;
    }
    const message = typeof body.error?.message === "string" ? body.error.message : `the dev server answered ${String(response.status)}`;
    if (response.status === 404 && message.includes(UNKNOWN_JOB)) throw new UsageError(message);
    io.stderr(`run-schedule: ${message}${response.status === 404 ? " (restart dev after upgrading the framework: the running server has no schedule trigger)" : ""}\n`);
    return EXIT.failed;
  };
}

/** `run-schedule` bound to the recorded dev server and the global `fetch`. */
export async function runScheduleBinding(): Promise<Command> {
  const { readDevServer } = await import("./smoke.js");
  return runScheduleCommand({ devServer: readDevServer, fetch: (url, init) => fetch(url, init) });
}
