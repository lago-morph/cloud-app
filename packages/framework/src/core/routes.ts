/**
 * Where app routes may live (HTTP-REQ-001, core.md §2 "Runtime assembly", DEC-0831): API routes
 * under `/api` (`routes`), page routes anywhere else (`pages`). The framework reserves
 * `/api/auth/*` and `/api/__framework/*`; an app route inside a reserved prefix, or a page route
 * under `/api`, is refused with `CORE.MISCONFIGURED` by the build and by the first request.
 * Workers-compatible: no Node APIs.
 */
import { Hono } from "hono";
import { FrameworkError } from "./errors.js";
import type { FallbackOptions } from "./public.js";

/** The parts of an app definition the check reads (registration callbacks are called on throwaway routers). */
export interface RouteDeclarations {
  readonly routes: (api: never) => void;
  readonly pages?: ((app: never) => void) | undefined;
  readonly fallback?: FallbackOptions | false | undefined;
}

/** The prefix of every API route. */
export const API_PREFIX = "/api";

/** Path prefixes the framework keeps for its own routes; an app route inside one is refused. */
export const RESERVED_PREFIXES: readonly string[] = Object.freeze(["/api/auth", "/api/__framework"]);

/** True for `/api` and every path below it. */
export function isApiPath(path: string): boolean {
  return path === API_PREFIX || path.startsWith(`${API_PREFIX}/`);
}

/** The literal part of a route pattern: its segments before the first parameter, wildcard or regexp. */
function literalSegments(path: string): string[] {
  const out: string[] = [];
  for (const segment of path.split("/").filter((s) => s !== "")) {
    if (/[:*{}()?]/.test(segment)) break;
    out.push(segment);
  }
  return out;
}

/** True when the route pattern can only match paths inside `prefix` (`/api/auth` covers `/api/auth` and below). */
function insidePrefix(path: string, prefix: string): boolean {
  const literal = literalSegments(path);
  const wanted = prefix.split("/").filter((s) => s !== "");
  return literal.length >= wanted.length && wanted.every((s, i) => literal[i] === s);
}

/** The reserved prefix an API route pattern (as mounted, with `/api`) falls in, if any. */
export function reservedPrefixOf(path: string): string | undefined {
  return RESERVED_PREFIXES.find((prefix) => insidePrefix(path, prefix));
}

function routePatterns(register: (app: Hono) => void, base: string): { method: string; path: string }[] {
  const app = new Hono();
  register(app);
  return app.routes.map((r) => ({ method: r.method, path: base === "" ? r.path : `${base}${r.path === "/" ? "" : r.path}` }));
}

function misconfigured(message: string): never {
  throw new FrameworkError("CORE.MISCONFIGURED", message);
}

const PATTERN = /^\/[^\s?#*]*(\/\*)?$/;

function checkFallbackPatterns(fallback: FallbackOptions | false | undefined): void {
  if (fallback === undefined || fallback === false) return;
  if (typeof fallback !== "object" || fallback === null) misconfigured("the app definition's fallback must be false or an object with include and exclude lists");
  for (const key of ["include", "exclude"] as const) {
    const list = fallback[key];
    if (list === undefined) continue;
    if (!Array.isArray(list)) misconfigured(`the app definition's fallback.${key} must be a list of paths`);
    for (const pattern of list as unknown[]) {
      if (typeof pattern !== "string" || !PATTERN.test(pattern)) {
        misconfigured(`fallback.${key} entry ${JSON.stringify(pattern)} is not a path: use an exact path such as /help or a prefix such as /docs/*`);
      }
      if (isApiPath(pattern) || pattern === `${API_PREFIX}/*`) misconfigured(`fallback.${key} entry ${JSON.stringify(pattern)} is under /api, which never gets the client page`);
    }
  }
}

/**
 * Refuses (`CORE.MISCONFIGURED`) an app whose routes break where routes may live: an API route
 * inside a reserved prefix (`/api/auth/*`, `/api/__framework/*`), a page route under `/api`, or a
 * malformed `fallback` option. Middleware registered with `use` counts like a route.
 */
export function checkAppRoutes(definition: RouteDeclarations): void {
  for (const route of routePatterns(definition.routes as unknown as (app: Hono) => void, API_PREFIX)) {
    const reserved = reservedPrefixOf(route.path);
    if (reserved !== undefined) {
      misconfigured(`the app route ${route.method} ${route.path} is inside ${reserved}/, which the framework reserves for its own routes; choose another path`);
    }
  }
  if (definition.pages !== undefined) {
    for (const route of routePatterns(definition.pages as unknown as (app: Hono) => void, "")) {
      if (insidePrefix(route.path, API_PREFIX)) {
        misconfigured(`the page route ${route.method} ${route.path} is under /api; register it in routes (paths there are relative to /api) or choose a path outside /api`);
      }
    }
  }
  checkFallbackPatterns(definition.fallback);
}
