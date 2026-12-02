/**
 * Framework failures are logged (LOG-REQ-005, HTTP-REQ-007). `logFailure` is the one way the
 * framework records an uncaught error (`CORE.INTERNAL`) or a `*.UNAVAILABLE` failure: adapters
 * call it when they raise `*.UNAVAILABLE` (so a failure the app catches is still logged), and
 * the HTTP error handler calls it for every response with status 500 or above. Each error
 * object is logged once per scope (the request's log writer, DEC-0850), so a failure reported by
 * both leaves exactly one `error` entry, and one error object thrown by several requests (a
 * module-level `AppError`) leaves one entry per request.
 */
import { asError, failureLabel } from "../core/error-handler.js";
import type { LogService } from "./public.js";
import { requestOf, scheduleOf } from "./writer.js";

/** For each logged error object, the scopes (request log writers) it was logged in. */
const logged = new WeakMap<object, WeakSet<object>>();

/** True once `error` has been written by `logFailure` (in `scope` when given, else in any scope). */
export function wasLogged(error: unknown, scope?: object): boolean {
  if (typeof error !== "object" || error === null) return false;
  const scopes = logged.get(error);
  return scopes !== undefined && (scope === undefined || scopes.has(scope));
}

/**
 * Writes one `error` entry for `thrown`, with component = its code's owning component
 * (`CORE.INTERNAL` for anything that is not a `FrameworkError`; `HTTP` and `AppError <status>`
 * for an app error, DEC-0847), and message
 * `<METHOD> <path> failed with <code>` (method and path only for a request's writer; a scheduled
 * run's writer gives `schedule <name> failed with <code>`, CORE-REQ-010), then the
 * error's name, message and stack. Never throws. `scope` (default `log`) is what "once" is per:
 * the request's log writer, so a wrapper writer passes the request's writer as its scope.
 */
export function logFailure(log: LogService, thrown: unknown, scope: object = log): void {
  try {
    if (wasLogged(thrown, scope)) return;
    const { what, component } = failureLabel(thrown);
    const error = asError(thrown);
    const request = requestOf(log);
    const heading = `${error.name}: ${error.message}`;
    // V8 writes the name current at construction into the stack; FrameworkError sets it later.
    const stack = error.stack === undefined ? heading : error.stack.startsWith(heading) ? error.stack : `${heading}\n${error.stack}`;
    const schedule = scheduleOf(log);
    const where = request !== undefined ? `${request.method} ${request.path} ` : schedule !== undefined ? `schedule ${schedule} ` : "";
    if (typeof thrown === "object" && thrown !== null) {
      const scopes = logged.get(thrown) ?? new WeakSet<object>();
      scopes.add(scope);
      logged.set(thrown, scopes);
    }
    log.write(component, "error", `${where}failed with ${what}\n${stack}`);
  } catch {
    // LOG-REQ-001: logging never fails the caller.
  }
}
