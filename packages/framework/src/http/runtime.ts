/**
 * HTTP's runtime parts for `assembleApp` (core.md §2 "Runtime assembly"): the error handler,
 * the not-found handler and the framework routes HTTP owns. Framework-internal; target
 * runtimes (B-16) call `createHttpParts`, pass `parts` to the assembler, then `attach` the
 * assembled app.
 */
import type { Context, Hono, MiddlewareHandler } from "hono";
import type { RouterRoute } from "hono/types";
import type { RuntimeContext, RuntimeEnv, RuntimeParts } from "../core/assemble.js";
import type { FallbackOptions, HeadersOption } from "../core/public.js";
import { createErrorHandler, createNotFoundHandler, type SecretValues } from "./errors.js";
import { servesClientPage } from "./fallback.js";
import { applySecurityHeaders, headersForPath } from "./headers.js";

/**
 * One deploy health check (framework.openapi.yaml `/api/__framework/health`): throws a
 * `FrameworkError` when it fails. The target runtime supplies them: one trivial SQL read, and
 * that every declared and every required framework secret has a value.
 */
export type HealthCheck = (c: RuntimeContext) => void | Promise<void>;

export interface HttpOptions {
  /** Run in order by the health route; the first failure is the response. */
  readonly healthChecks?: readonly HealthCheck[];
  /** The secret values this request may hold (SEC, wired by the target runtime); redacted from responses and log entries. */
  readonly secretValues?: SecretValues;
  /** The app's `fallback` option: which unclaimed paths outside `/api` get the client page (DEC-0831). */
  readonly fallback?: FallbackOptions | false;
  /**
   * The target's client page for a request the fallback chose; undefined when the target has none
   * (the request then gets 404). Without it, every unclaimed path is 404.
   */
  readonly clientPage?: (c: RuntimeContext) => Response | undefined | Promise<Response | undefined>;
  /** The app's `headers` option (HTTP-REQ-009, DEC-0927). */
  readonly headers?: HeadersOption;
  /** The stage's storage origin for the default policy (Cloudflare: the account's R2 host); none locally. */
  readonly storageOrigin?: (c: RuntimeContext) => string | undefined;
}

export interface HttpParts {
  readonly parts: Pick<RuntimeParts, "errorHandler" | "notFound" | "frameworkRoutes" | "responseHeaders">;
  /** Gives the not-found handler the assembled app's routes, for `HTTP.METHOD_NOT_ALLOWED`. */
  attach(app: Hono<RuntimeEnv>): void;
}

/** HTTP-REQ-005: `Cache-Control: no-store` on every API response that sets no caching itself. */
export const noStore: MiddlewareHandler = async (c, next) => {
  await next();
  if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-store");
};

/**
 * HTTP-REQ-009: the security headers (defaults and the app's `headers` option for the path) on every
 * Worker response that does not carry them yet: routes, pages, errors, 404 and the client page. A
 * header the route set wins. A response with immutable headers is copied first. Patterns match the
 * raw URL pathname, as Cloudflare's `_headers` does, not Hono's decoded routing path (WP-14
 * evaluation B-3). `storage` names the stage's storage origin for the default policy (N-1).
 */
export function securityHeaders(option?: HeadersOption, storage?: (c: Context) => string | undefined): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (c.res.status === 101) return;
    const headers = headersForPath(new URL(c.req.url).pathname, option, undefined, storage?.(c));
    try {
      applySecurityHeaders(c.res.headers, headers);
    } catch {
      const copy = new Response(c.res.body, c.res);
      applySecurityHeaders(copy.headers, headers);
      c.res = undefined;
      c.res = copy;
    }
  };
}

export function createHttpParts(options: HttpOptions = {}): HttpParts {
  let attached: Hono<RuntimeEnv> | undefined;
  const routes = (): readonly RouterRoute[] => attached?.routes ?? [];
  return {
    parts: {
      errorHandler: createErrorHandler(options.secretValues ? { secretValues: options.secretValues } : {}),
      notFound: createNotFoundHandler(routes, (c) => {
        const { clientPage } = options;
        if (clientPage === undefined) return undefined;
        const request = { method: c.req.method, path: c.req.path, accept: c.req.header("accept") };
        return servesClientPage(request, options.fallback) ? clientPage(c as RuntimeContext) : undefined;
      }),
      responseHeaders: securityHeaders(options.headers, options.storageOrigin as ((c: Context) => string | undefined) | undefined),
      frameworkRoutes: (api) => {
        // Registered under /api before app routes, so it wraps every API route.
        api.use("*", noStore);
        api.get("/__framework/health", async (c) => {
          for (const check of options.healthChecks ?? []) await check(c);
          return c.body(null, 204);
        });
      },
    },
    attach: (app) => {
      attached = app;
    },
  };
}
