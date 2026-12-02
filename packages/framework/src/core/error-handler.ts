/**
 * Core error handling (CORE-REQ-004, core.md §2 "Errors"): the default for the HTTP
 * error-handler slot of `assembleApp`.
 */
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { LogService } from "../log/public.js";
import { AppError, ERROR_CATALOGUE, FrameworkError, type ErrorCode, type ErrorResponseBody } from "./errors.js";

/** A thrown value that is not an `Error`, wrapped so it can be handled and logged like one. */
export class ThrownValue extends Error {
  constructor(readonly value: unknown) {
    super(String(value));
    this.name = "ThrownValue";
  }
}

/** Any thrown value as an `Error` (non-`Error` values become `ThrownValue`). */
export function asError(thrown: unknown): Error {
  return thrown instanceof Error ? thrown : new ThrownValue(thrown);
}

/** The code a thrown value surfaces as: its own for `FrameworkError`, else `CORE.INTERNAL`. */
export function errorCode(thrown: unknown): ErrorCode {
  return thrown instanceof FrameworkError ? thrown.code : "CORE.INTERNAL";
}

/** The catalogue status for `code`; browser-only codes (status null) never reach HTTP and map to 500. */
export function errorStatus(code: ErrorCode): ContentfulStatusCode {
  return (ERROR_CATALOGUE[code].status ?? 500) as ContentfulStatusCode;
}

/**
 * What a failure is called in its log entry and which component writes it: the code and its
 * owning component, or `AppError <status>` written by `HTTP` for an app error (DEC-0847).
 */
export function failureLabel(thrown: unknown): { readonly what: string; readonly component: string } {
  if (thrown instanceof AppError) return { what: `AppError ${String(thrown.status)}`, component: "HTTP" };
  const code = errorCode(thrown);
  return { what: code, component: code.slice(0, code.indexOf(".")) };
}

/** An `AppError`'s response body: its own body, with `requestId` added when it has none (DEC-0846). */
export function appErrorBody(error: AppError, requestId: string): Readonly<Record<string, unknown>> {
  return Object.hasOwn(error.body, "requestId") ? error.body : { ...error.body, requestId };
}

/** One `error` entry for a failed request: method, path (no query), code, and the error's name, message and stack. */
export function errorLogMessage(c: Context, code: ErrorCode | string, thrown: unknown): string {
  const error = asError(thrown);
  const heading = `${error.name}: ${error.message}`;
  // V8 writes the name current at construction into the stack, so subclasses that set `name`
  // afterwards (FrameworkError) start with "Error:"; put the real heading first then.
  const stack = error.stack === undefined ? heading : error.stack.startsWith(heading) ? error.stack : `${heading}\n${error.stack}`;
  return `${c.req.method} ${c.req.path} failed with ${code}\n${stack}`;
}

/**
 * Default HTTP error handler. A `FrameworkError` becomes an `ErrorResponse` with its catalogue
 * status; an `AppError` answers with its own status and body (`requestId` added if absent,
 * `no-store`); anything else becomes 500 CORE.INTERNAL with the catalogue meaning as its message,
 * the original error going only to the log. Every response with status 500 or above leaves
 * exactly one `error` entry, with component set to the code's owning component (LOG-REQ-005), or
 * `HTTP` for an app error. The path is logged without the query string (HTTP-REQ-007). B-03 may
 * supply a fuller handler in its slot.
 */
export function coreErrorHandler(thrown: unknown, c: Context): Response {
  const requestId = (c.get("requestId") as string | undefined) ?? "";
  const status = thrown instanceof AppError ? (thrown.status as ContentfulStatusCode) : errorStatus(errorCode(thrown));
  if (status >= 500) {
    const log = c.get("log") as LogService | undefined;
    const { what, component } = failureLabel(thrown);
    log?.write(component, "error", errorLogMessage(c, what, thrown));
  }
  if (thrown instanceof AppError) {
    c.header("Cache-Control", "no-store");
    return c.json(appErrorBody(thrown, requestId), status);
  }
  const code = errorCode(thrown);
  const message = thrown instanceof FrameworkError && thrown.message !== "" ? thrown.message : ERROR_CATALOGUE[code].meaning;
  const body: ErrorResponseBody = { error: { code, message, requestId } };
  return c.json(body, status);
}
