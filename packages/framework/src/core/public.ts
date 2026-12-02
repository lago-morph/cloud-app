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
import type { SecretsService } from "../secrets/public.js";
import type { LogService } from "../log/public.js";
import type { CurrentUser } from "../auth/public.js";

export { ERROR_CATALOGUE, FrameworkError } from "./errors.js";
export type { ErrorCatalogueEntry, ErrorCode, ErrorResponseBody } from "./errors.js";

/**
 * Which app and stage this code is running as. Never derived from request data.
 * Deliberately omits the target and the test-stage flag (CORE-REQ-003).
 */
export interface DeploymentIdentity {
  readonly app: string;
  readonly stage: string;
}

/** Named context shape: the capabilities available to server-side app code. */
export interface Services<C extends ConfigDeclaration = ConfigDeclaration, S extends string = string> {
  readonly sql: PortableDb;
  readonly kv: KvService;
  readonly files: FilesService;
  readonly config: ConfigService<C>;
  readonly secrets: SecretsService<S>;
  readonly log: LogService;
}

/** Named context shape: everything an HTTP handler sees as `c.var`. */
export interface RequestVars<C extends ConfigDeclaration = ConfigDeclaration, S extends string = string>
  extends Services<C, S> {
  readonly user: CurrentUser;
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
  /** Logical names of secrets the app reads. */
  readonly secrets: readonly S[];
  /** App tables. Framework tables are added by the framework. */
  readonly tables: TableDefinitions;
  /** Registers app API routes. All routes are mounted under `/api`. */
  readonly routes: (api: Hono<AppEnv<C, S>>) => void;
  /**
   * Scheduled jobs by name (lowerCamelCase, at most PAR-520 characters), each with its cron and its
   * handler (CORE-REQ-008). Every deployed stage runs each job on its cron unless the stage's values
   * file replaces the cron or turns the job off (`framework.schedules`). Locally, jobs run only when
   * triggered (`run-schedule <name>`, `TestApp.runSchedule`). Optional; default none.
   */
  readonly schedules?: Readonly<Record<string, ScheduleDefinition<C, S>>>;
}

/**
 * One scheduled job. `cron` is five fields separated by single spaces, in UTC: minute 0-59, hour
 * 0-23, day of month 1-31, month 1-12 or JAN-DEC, day of week 1-7 or SUN-SAT with 1 = Sunday
 * (core.md §2 "Scheduled jobs"); the build rejects anything else.
 */
export interface ScheduleDefinition<C extends ConfigDeclaration = ConfigDeclaration, S extends string = string> {
  readonly cron: string;
  /** The job. A throw or rejection is logged as an `error` entry naming the job and the run ID. */
  readonly run: (job: ScheduleContext<C, S>) => Promise<void> | void;
}

/**
 * What a scheduled job's handler gets: the same services as a request handler, without a user
 * (no one is signed in), plus the job's name, the run ID (written with every log entry of the run,
 * as a request's ID is) and the time the run was scheduled for.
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

export function defineApp<C extends ConfigDeclaration, S extends string>(
  definition: AppDefinition<C, S>,
): DefinedApp<C, S> {
  return { definition };
}

export type { MiddlewareHandler };
