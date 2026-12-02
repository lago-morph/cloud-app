/**
 * CORE public names (contract: docs/contracts/ts/core.d.ts, errors.d.ts).
 * App-facing names only. Framework-internal parts: `identity.ts` (deployment identity),
 * `assemble.ts` (runtime app assembler), `error-handler.ts`, `deferred.ts`.
 */
import type { Hono, MiddlewareHandler } from "hono";
import type { PortableDb, TableDefinitions } from "../sql/public.js";
import type { KvService } from "../kv/public.js";
import type { FilesService } from "../files/public.js";
import type { ConfigDeclaration, ConfigService } from "../config/public.js";
import type { SecretDeclaration, SecretsService } from "../secrets/public.js";
import type { LogService } from "../log/public.js";
import type { CurrentUser, SessionService } from "../auth/public.js";

export { AppError, ERROR_CATALOGUE, FrameworkError } from "./errors.js";
export type { ErrorCatalogueEntry, ErrorCode, ErrorResponseBody } from "./errors.js";

/**
 * Which app and stage this code is running as, and where people reach it. Never derived from
 * request data. Deliberately omits the target and the test-stage flag (CORE-REQ-003).
 */
export interface DeploymentIdentity {
  readonly app: string;
  readonly stage: string;
  /**
   * The stage's public origin (`https://<host>`, locally `http://localhost:<port>` of `dev`): the
   * origin the framework's forgery check compares `Origin` with, from deployment settings, never
   * from the request (CORE-REQ-003, DEC-0830).
   */
  readonly publicOrigin: string;
}

/**
 * Which paths outside `/api` that no route claims get the client page (DEC-0831). A pattern is an
 * exact path (`/help`) or a prefix ending in `/*` (`/docs/*` matches `/docs/` and everything below it).
 */
export interface FallbackOptions {
  /** These paths get the client page on `GET` and `HEAD`, even with a file extension or without `Accept: text/html`. */
  readonly include?: readonly string[];
  /** These paths never get the client page (404 instead). Wins over `include`. */
  readonly exclude?: readonly string[];
}

/**
 * The app's clock (`c.var.clock`, CORE-REQ-008): the time the framework's own checks (sessions,
 * sign-in) use too. Real time on every deployed stage; tests move it (`TestApp.clock`, and the
 * local server's test controls).
 */
export interface ClockService {
  /** The current time, in ms since the epoch. */
  now(): number;
}

/**
 * Headers on the app's responses by path (HTTP-REQ-009, DEC-0927): each key is a path pattern (an
 * exact path such as `/help`, or a prefix ending in `/*`; `/*` is every path), each value sets
 * headers on matching responses (route responses, errors, the client page and static files), `null`
 * removing a framework default. Matching patterns apply in the order written; a later one wins. A
 * header a route sets itself always wins. Only security headers may be set; others are refused at
 * build with `CORE.MISCONFIGURED`.
 */
export type HeadersOption = Readonly<Record<string, Readonly<Record<string, string | null>>>>;

/** Named context shape: the capabilities available to server-side app code. */
export interface Services<C extends ConfigDeclaration = ConfigDeclaration, S extends string = string> {
  readonly sql: PortableDb;
  readonly kv: KvService;
  readonly files: FilesService;
  readonly config: ConfigService<C>;
  readonly secrets: SecretsService<S>;
  readonly log: LogService;
  readonly clock: ClockService;
}

/**
 * How people sign in to the app (AUTH-REQ-011, DEC-0934):
 * - `"cloudflare"` (the default): members of the owner's Cloudflare account, through the account's auth app;
 * - `"app"`: the app checks its own credentials and calls `c.var.session.signIn`; the framework keeps the session;
 * - `"none"`: no sign-in at all: no `/api/auth/*` routes, no mock, `c.var.user` always anonymous.
 */
export type AuthMode = "cloudflare" | "app" | "none";

/** Named context shape: everything an HTTP handler sees as `c.var`. */
export interface RequestVars<C extends ConfigDeclaration = ConfigDeclaration, S extends string = string>
  extends Services<C, S> {
  readonly user: CurrentUser;
  /** Starts and ends the framework's session after the app checked credentials; only with `auth: "app"` (AUTH-REQ-012). */
  readonly session: SessionService;
  readonly deployment: DeploymentIdentity;
  /** Also returned in error responses and written with log entries. */
  readonly requestId: string;
}

/** Hono environment type for app routes. `Bindings` is empty so platform bindings are not visible. */
export interface AppEnv<C extends ConfigDeclaration = ConfigDeclaration, S extends string = string> {
  Bindings: Record<never, never>;
  Variables: RequestVars<C, S>;
}

export interface AppDefinition<C extends ConfigDeclaration, S extends string> {
  /** Lowercase letters and digits only, no hyphens, at most PAR-290 characters. */
  readonly name: string;
  /** Non-secret configuration keys the app reads. */
  readonly config: C;
  /** Secrets the app reads: logical names, or `{ name, generate: { bytes } }` for one the framework generates (SEC-REQ-006). */
  readonly secrets: readonly SecretDeclaration<S>[];
  /** App tables. Framework tables are added by the framework. */
  readonly tables: TableDefinitions;
  /** Registers app API routes. All routes are mounted under `/api`. */
  readonly routes: (api: Hono<AppEnv<C, S>>) => void;
  /**
   * Registers app routes outside `/api` (pages, redirects, fixed URLs) at the paths given, with the
   * same middleware as API routes. A path under `/api` is refused at build (DEC-0831).
   */
  readonly pages?: (app: Hono<AppEnv<C, S>>) => void;
  /**
   * Which requests to unclaimed paths outside `/api` get the client page. Default: `GET`/`HEAD`
   * with `Accept: text/html` whose last path segment has no file extension; every other unclaimed
   * path is 404. `false`: none get it (DEC-0831).
   */
  readonly fallback?: FallbackOptions | false;
  /**
   * How people sign in (AUTH-REQ-011). Default `"cloudflare"`. `"app"`: the app verifies credentials
   * and calls `c.var.session.signIn`. `"none"`: nothing auth-related is registered, and
   * `/api/auth/*` is free for the app's own routes.
   */
  readonly auth?: AuthMode;
  /**
   * Adjusts the framework's default security headers, or adds others, by path (HTTP-REQ-009,
   * DEC-0927). Validated at build: unknown or forbidden headers (such as `Set-Cookie`) are refused.
   */
  readonly headers?: HeadersOption;
}

/** The value an app's entry module exports. Target entry points are generated from it. */
export interface DefinedApp<C extends ConfigDeclaration, S extends string> {
  readonly definition: AppDefinition<C, S>;
}

export function defineApp<C extends ConfigDeclaration, S extends string>(
  definition: AppDefinition<C, S>,
): DefinedApp<C, S> {
  return { definition };
}

export type { MiddlewareHandler };
