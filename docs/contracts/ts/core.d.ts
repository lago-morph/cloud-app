/**
 * App contract (CORE). Services and context shapes passed to app code, the app
 * definition, and deployment identity. Behavior: docs/components/core.md.
 */
import type { Hono, MiddlewareHandler } from "hono";
import type { PortableDb, TableDefinitions } from "./sql";
import type { KvService } from "./kv";
import type { FilesService } from "./files";
import type { ConfigDeclaration, ConfigService } from "./config";
import type { SecretDeclaration, SecretsService } from "./secrets";
import type { LogService } from "./log";
import type { CurrentUser, SessionService } from "./auth";

/**
 * Which app and stage this code is running as, and where people reach it. Never derived
 * from request data. Deliberately omits the target and the test-stage flag: app code must
 * not be able to behave differently per cloud or under test (CORE-REQ-003).
 */
export interface DeploymentIdentity {
  readonly app: string;
  readonly stage: string;
  /**
   * The stage's public origin (`https://<host>`; locally `http://localhost:<port>` of `dev`):
   * the origin the framework's request forgery check compares `Origin` with, from deployment
   * settings, never from the request (CORE-REQ-003, DEC-0830).
   */
  readonly publicOrigin: string;
}

/**
 * Which paths outside `/api` that no route claims get the client page (HTTP-REQ-001,
 * DEC-0831). A pattern is an exact path (`/help`) or a prefix ending in `/*` (`/docs/*`
 * matches `/docs/` and everything below it).
 */
export interface FallbackOptions {
  /** These paths get the client page on `GET` and `HEAD`, even with a file extension or without `Accept: text/html`. */
  readonly include?: readonly string[];
  /** These paths never get the client page (404 instead). Wins over `include`. */
  readonly exclude?: readonly string[];
}

/**
 * The app's clock (`c.var.clock`; docs/components/core.md CORE-REQ-008). The framework's own
 * time checks (session and sign-in times, the role refresh) read the same clock. On every
 * deployed stage it is real time. In tests it moves: in-process with `TestApp.clock`, and on the
 * local `dev` server through the test controls (testing.d.ts `localTestControls`). Read time the
 * tests must control here; `Date` and the SQL `now()` helper stay real time (fake timers aside).
 */
export interface ClockService {
  /** The current time, in ms since the epoch. */
  now(): number;
}

/**
 * Headers on the app's responses by path (HTTP-REQ-009, DEC-0927). Each key is a path
 * pattern (an exact path such as `/help`, or a prefix ending in `/*`; `/*` is every path);
 * each value sets headers on matching responses (route responses, errors, the client page and
 * static files), `null` removing a framework default. Matching patterns apply in the order
 * written; a later one wins. A header a route sets itself always wins. Only the security
 * headers listed in http.md §2 "Security headers" may be set; others are refused at build
 * with `CORE.MISCONFIGURED`.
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
 * How people sign in to the app (docs/components/auth.md AUTH-REQ-011, DEC-0934):
 * - `"cloudflare"` (the default): members of the owner's cloud account, through the account's auth app;
 * - `"app"`: the app checks its own credentials and calls `c.var.session.signIn`; the framework
 *   issues and keeps the session, the levels, the forgery check and `no-store` (AUTH-REQ-012, AUTH-REQ-013);
 * - `"none"`: no sign-in: no `/api/auth/*` routes (the prefix is free for the app), no mock, no
 *   auth-app binding or return URL, and `c.var.user` is always anonymous.
 */
export type AuthMode = "cloudflare" | "app" | "none";

/** Named context shape: everything an HTTP handler sees as `c.var`. */
export interface RequestVars<C extends ConfigDeclaration = ConfigDeclaration, S extends string = string>
  extends Services<C, S> {
  readonly user: CurrentUser;
  /** Starts and ends the framework's session after the app checked credentials; only with `auth: "app"` (see auth.d.ts). */
  readonly session: SessionService;
  readonly deployment: DeploymentIdentity;
  /** Also returned in error responses and written with log entries. */
  readonly requestId: string;
}

/**
 * Hono environment type for app routes. `Bindings` is empty so platform bindings are
 * not visible through `c.env`; the portability rules also forbid `c.env`,
 * `c.executionCtx`, and replacing the framework's error and not-found handlers.
 */
export interface AppEnv<C extends ConfigDeclaration = ConfigDeclaration, S extends string = string> {
  Bindings: Record<never, never>;
  Variables: RequestVars<C, S>;
}

export interface AppDefinition<C extends ConfigDeclaration, S extends string> {
  /**
   * Lowercase letters and digits only, no hyphens (PAR-290), so `<app>-<stage>-…` names
   * cannot collide between apps; at most PAR-290 characters. The build rejects any other
   * name. Used in resource and log names.
   */
  readonly name: string;
  /** Non-secret configuration keys the app reads (see config.d.ts). */
  readonly config: C;
  /**
   * Secrets the app reads: logical names, or `{ name, generate: { bytes } }` for a secret the
   * framework generates (see secrets.d.ts).
   */
  readonly secrets: readonly SecretDeclaration<S>[];
  /** App tables (see sql.d.ts). Framework tables are added by the framework. */
  readonly tables: TableDefinitions;
  /**
   * Registers app API routes. All routes are mounted under `/api`; a route inside the
   * framework's reserved prefixes `/api/auth/*` (unless `auth` is `"none"`) and
   * `/api/__framework/*` is refused at build.
   */
  readonly routes: (api: Hono<AppEnv<C, S>>) => void;
  /**
   * Registers app routes outside `/api` (pages, redirects, fixed URLs) at the paths given,
   * behind the same middleware as API routes. A path under `/api` is refused at build. A
   * static file of the built client with the same path is served instead (DEC-0831).
   */
  readonly pages?: (app: Hono<AppEnv<C, S>>) => void;
  /**
   * Which requests to unclaimed paths outside `/api` get the client page. Default: `GET` and
   * `HEAD` with `Accept: text/html` whose last path segment has no file extension; every
   * other unclaimed path is 404. `false`: none get it (DEC-0831).
   */
  readonly fallback?: FallbackOptions | false;
  /** How people sign in; default `"cloudflare"`. Any other value is refused at build (AUTH-REQ-011). */
  readonly auth?: AuthMode;
  /**
   * Adjusts the framework's default security headers, or adds others, by path (HTTP-REQ-009,
   * DEC-0927). Validated at build: unknown or forbidden headers (such as `Set-Cookie`) are
   * refused with `CORE.MISCONFIGURED`.
   */
  readonly headers?: HeadersOption;
  /**
   * Scheduled jobs by name (lowerCamelCase, at most PAR-520 characters), each with its cron and
   * its handler (CORE-REQ-010). Every deployed stage runs each job on its cron unless the stage's
   * values file replaces the cron or turns the job off (`framework.schedules`, see
   * stage-config.schema.json). Locally, jobs run only when triggered (`run-schedule <name>`,
   * `TestApp.runSchedule`). Optional; default none.
   */
  readonly schedules?: Readonly<Record<string, ScheduleDefinition<C, S>>>;
}

/**
 * One scheduled job. `cron` is five fields separated by single spaces, in UTC: minute 0-59,
 * hour 0-23, day of month 1-31, month 1-12 or JAN-DEC, day of week 1-7 or SUN-SAT with
 * 1 = Sunday (core.md §2 "Scheduled jobs"); the build rejects anything else.
 */
export interface ScheduleDefinition<C extends ConfigDeclaration = ConfigDeclaration, S extends string = string> {
  readonly cron: string;
  /** The job. A throw or rejection is logged as an `error` entry naming the job and the run ID. */
  readonly run: (job: ScheduleContext<C, S>) => Promise<void> | void;
}

/**
 * What a scheduled job's handler gets: the same services as a request handler, without a user
 * (no one is signed in), plus the job's name, the run ID (written with every log entry of the
 * run, as a request's ID is) and the time the run was scheduled for.
 */
export interface ScheduleContext<C extends ConfigDeclaration = ConfigDeclaration, S extends string = string> extends Services<C, S> {
  readonly deployment: DeploymentIdentity;
  /** The job's name, as declared. */
  readonly name: string;
  /** Unique per run; log entries of the run carry it as their `requestId`. */
  readonly runId: string;
  /** When the platform scheduled this run (a triggered run: when it was triggered). */
  readonly scheduledTime: Date;
}

/** The value an app's entry module exports. Target entry points are generated from it. */
export interface DefinedApp<C extends ConfigDeclaration, S extends string> {
  readonly definition: AppDefinition<C, S>;
}

export declare function defineApp<C extends ConfigDeclaration, S extends string>(
  definition: AppDefinition<C, S>,
): DefinedApp<C, S>;

export type { MiddlewareHandler };
