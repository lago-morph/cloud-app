/**
 * The stage runtime shared by every target runtime (local `dev` and Cloudflare; the AWS Lambda on branch `aws`, DEC-0508)
 * and `createTestApp` (core.md §2 "Runtime assembly", "Services per request"; local.md §2: the
 * local target uses the Cloudflare adapters wherever possible). It wires every component's
 * runtime parts into CORE's assembler: LOG's request writer, HTTP's error/not-found handlers
 * and routes, AUTH's current-user middleware, forgery check and routes, and a
 * `createServices` that builds SQL, KV, FILES, CFG and SEC per request over the target's
 * bindings. What differs per target (bindings, sink, ticket issuer, extra routes, mock,
 * provider) is passed in. Workers-compatible: no Node APIs. Target-neutral: it imports no
 * target's adapters, so it lives here rather than under `targets/cloudflare/`
 * (DEC-0473; `targets/cloudflare/stage.ts` re-exports it).
 */
import type { Hono } from "hono";
import { assembleApp, SYSTEM_CLOCK, type RuntimeContext, type RuntimeEnv } from "../core/assemble.js";
import type { DefinedApp } from "../core/public.js";
import type { ConfigDeclaration } from "../config/public.js";
import type { ResolvedConfig } from "../config/resolve.js";
import { createConfigService } from "../config/service.js";
import { createHttpParts, type HealthCheck } from "../http/runtime.js";
import { createAuthParts } from "../auth/runtime.js";
import type { AuthMock } from "../auth/mock.js";
import type { CookieSettings } from "../auth/cookies.js";
import type { LoginProvider } from "../auth/login-provider.js";
import { createKv } from "../kv/service.js";
import { createFilesService, type FilesStore, type TicketIssuer } from "../files/service.js";
import { createFrameworkSecrets, createSecretsService, type SecretReader } from "../secrets/service.js";
import { declaredSecretNames, type FrameworkSecretName } from "../secrets/names.js";
import { requestLogFactory } from "../log/request.js";
import type { LogSink } from "../log/writer.js";
import type { LogService } from "../log/public.js";
import { adapterOf } from "../sql/handle.js";
import type { PortableDb } from "../sql/types.js";
import { frameworkTables } from "../mig/framework.js";
import { appIdentity, type Deployment } from "../core/identity.js";
import { normalizeCron, stageCrons, type DeclaredSchedules } from "../core/schedules.js";
import type { ClockService, ScheduleContext, Services } from "../core/public.js";
import { createLogWriter } from "../log/writer.js";
import { logFailure } from "../log/failures.js";
import { errorCode } from "../core/error-handler.js";
import type { AuthMode } from "../core/public.js";

type Env = RuntimeEnv["Bindings"];

/** What one target supplies to run a stage. */
export interface StageOptions {
  /** The embedded resolved configuration (its `deployment` is the embedded identity). */
  readonly resolved: ResolvedConfig;
  /** Where log entries go on this target. */
  readonly sink: LogSink;
  /**
   * A sink built per request (it needs that request's bindings and `waitUntil`, as the
   * Cloudflare R2 log writer does); when given, it is used instead of `sink`.
   */
  readonly requestSink?: (c: RuntimeContext) => LogSink;
  /**
   * The sink of one scheduled run, given the platform's bindings and `waitUntil` (CORE-REQ-010);
   * when absent, `sink` is used.
   */
  readonly scheduleSink?: (env: Env, waitUntil: (pending: Promise<unknown>) => void) => LogSink;
  /** The deployment's public origin, from deployment-time settings (never request headers). */
  readonly publicOrigin: (c: RuntimeContext) => string;
  /**
   * The SQL handles for one request: the app's (`sql`, given the request's log for
   * `SQL.UNAVAILABLE` entries) and KV's own handle on the same database (no log: KV logs its
   * own `KV.UNAVAILABLE`), DEC-0149.
   */
  readonly sql: (env: Env, log: LogService) => { readonly sql: PortableDb; readonly kv: PortableDb };
  /** The object store FILES uses (the R2 binding, or a stand-in). */
  readonly store: (env: Env) => FilesStore;
  /** The target's ticket issuer, given the framework-internal secrets of this request. */
  readonly tickets: (env: Env, frameworkSecret: (name: FrameworkSecretName) => Promise<string>) => TicketIssuer;
  /** Reader of the app's secrets. */
  readonly readSecret: (env: Env) => SecretReader;
  /** Reader of the framework-internal secrets. */
  readonly readFrameworkSecret: (env: Env) => SecretReader;
  /** Every secret value this request may hold, for redaction (HTTP). */
  readonly secretValues: (c: RuntimeContext) => Iterable<string>;
  /**
   * Framework-internal secrets the health check requires on this target. They are also readable
   * by framework code, which is how a target adds its own (locally `LOCAL_FRAMEWORK_SECRETS`).
   */
  readonly requiredFrameworkSecrets: readonly FrameworkSecretName[];
  /** AUTH's cookie settings; default the cloud ones (the local runtime passes `LOCAL_COOKIES`). */
  readonly cookies?: CookieSettings;
  /** The authentication mock: only locally and on test stages. */
  readonly mock?: AuthMock;
  /**
   * The stage's clock (CORE-REQ-008): `c.var.clock` and AUTH's time; `sleep` is AUTH's retry wait
   * (`createTestApp` moves the clock instead of waiting). Default real time and a real wait. The
   * local runtime and `createTestApp` pass a movable clock (DEC-0878).
   */
  readonly clock?: { readonly now: () => number; readonly sleep?: (ms: number) => Promise<void> };
  /** The stage's real login provider (the auth-app provider, built per request), or the stub in tests. */
  readonly provider?: LoginProvider | ((c: RuntimeContext) => LoginProvider);
  /** Path prefixes where every POST needs the public origin, session or not (locally the test controls, DEC-0883). */
  readonly originRequiredPrefixes?: readonly string[];
  /** Further framework routes under `/api` (the local file-transfer route). */
  readonly routes?: (api: Hono<RuntimeEnv>) => void;
  /**
   * The client page (`index.html`) for an unclaimed path the app's fallback chose (DEC-0831): the
   * assets binding on Cloudflare, a marker `dev`'s client server replaces locally, a stand-in in
   * `createTestApp`. Undefined result: the request gets 404.
   */
  readonly clientPage?: (c: RuntimeContext) => Response | undefined | Promise<Response | undefined>;
  /** The storage origin the default security policy allows (HTTP-REQ-009): the account's R2 host on Cloudflare; none locally. */
  readonly storageOrigin?: (c: RuntimeContext) => string | undefined;
}

function frameworkSecretsOf(options: StageOptions) {
  return (env: Env, log?: LogService) =>
    createFrameworkSecrets({ read: options.readFrameworkSecret(env), extra: options.requiredFrameworkSecrets, ...(log === undefined ? {} : { log }) });
}

/** The services of one request or one scheduled run over the target's bindings (core.md §2 "Services per request"). */
function stageServices<C extends ConfigDeclaration, S extends string>(defined: DefinedApp<C, S>, options: StageOptions): (env: Env, log: LogService) => Omit<Services, "log" | "clock"> {
  const declared = declaredSecretNames(defined.definition.secrets);
  const config = createConfigService(options.resolved);
  const frameworkSecrets = frameworkSecretsOf(options);
  return (env, log) => {
    const handles = options.sql(env, log);
    const framework = frameworkSecrets(env, log);
    return {
      sql: handles.sql,
      kv: createKv(handles.kv, { log }),
      files: createFilesService({ store: options.store(env), tickets: options.tickets(env, (name) => framework.get(name)), log }),
      config,
      secrets: createSecretsService({ declared, read: options.readSecret(env), log }),
    };
  };
}

function requestLog(deployment: ResolvedConfig["deployment"], options: StageOptions): (c: RuntimeContext) => LogService {
  const { requestSink } = options;
  if (requestSink === undefined) return requestLogFactory(deployment, options.sink);
  return (c) => requestLogFactory(deployment, requestSink(c))(c);
}

/** Builds the stage's Hono app. Never throws for misconfiguration (checks are deferred to the first request). */
export function assembleStage<C extends ConfigDeclaration, S extends string>(defined: DefinedApp<C, S>, options: StageOptions): Hono<RuntimeEnv> {
  const { resolved } = options;
  const deployment = resolved.deployment;
  const declared = declaredSecretNames(defined.definition.secrets);
  const frameworkSecrets = frameworkSecretsOf(options);
  const services = stageServices(defined, options);

  const healthChecks: HealthCheck[] = [
    // One trivial SQL read (the migration record exists once the framework history is applied).
    async (c) => {
      const db = c.var.sql as unknown as { select(): { from(t: unknown): { limit(n: number): Promise<unknown> } } };
      const dialect = adapterOf(c.var.sql)?.dialect ?? "sqlite";
      await db.select().from(frameworkTables(dialect).migrations).limit(1);
    },
    // Every declared app secret and every required framework secret has a value.
    async (c) => {
      for (const name of declared) await c.var.secrets.get(name as S);
      const framework = frameworkSecrets(c.env, c.var.log);
      for (const name of options.requiredFrameworkSecrets) await framework.get(name);
    },
  ];

  // AUTH-REQ-011 (DEC-0934): the mock only where people sign in at all, a login provider only for
  // Cloudflare sign-in. An unknown mode is installed as "none" here and refused by the assembler's
  // wiring check on the first request, before any of it runs.
  const rawMode = (defined.definition as { readonly auth?: unknown }).auth;
  const mode: AuthMode = rawMode === undefined ? "cloudflare" : rawMode === "cloudflare" || rawMode === "app" || rawMode === "none" ? rawMode : "none";
  const mock = mode === "none" ? undefined : options.mock;
  const provider = mode === "cloudflare" ? options.provider : undefined;

  const http = createHttpParts({
    healthChecks,
    secretValues: options.secretValues,
    ...(defined.definition.fallback === undefined ? {} : { fallback: defined.definition.fallback }),
    ...(defined.definition.headers === undefined ? {} : { headers: defined.definition.headers }),
    ...(options.storageOrigin === undefined ? {} : { storageOrigin: options.storageOrigin }),
    ...(options.clientPage === undefined ? {} : { clientPage: options.clientPage }),
  });
  const auth = createAuthParts({
    deployment,
    mode,
    publicOrigin: options.publicOrigin,
    framework: resolved.email === undefined ? {} : { email: resolved.email },
    secret: (c, name) => frameworkSecrets(c.env, c.var.log).get(name as FrameworkSecretName),
    ...(provider === undefined ? {} : { provider }),
    ...(mock === undefined ? {} : { mock }),
    ...(options.cookies === undefined ? {} : { cookies: options.cookies }),
    ...(options.clock === undefined ? {} : { now: options.clock.now }),
    ...(options.clock?.sleep === undefined ? {} : { sleep: options.clock.sleep }),
    ...(options.originRequiredPrefixes === undefined ? {} : { originRequiredPrefixes: options.originRequiredPrefixes }),
  });

  const app = assembleApp(defined, {
    deployment,
    ...(options.clock === undefined ? {} : { clock: { now: options.clock.now } }),
    createLog: requestLog(deployment, options),
    createServices: (env, _deployment, log) => services(env, log),
    publicOrigin: options.publicOrigin,
    currentUser: auth.currentUser,
    forgeryCheck: auth.forgeryCheck,
    ...http.parts,
    frameworkRoutes: (api) => {
      http.parts.frameworkRoutes?.(api);
      auth.routes(api);
      options.routes?.(api);
    },
  });
  http.attach(app);
  observer?.(app);
  return app;
}

let observer: ((router: Hono<RuntimeEnv>) => void) | undefined;

/**
 * Runs `build` (a stage runtime's factory, such as `createLocalWorker`) and returns what it built
 * with the router `assembleStage` assembled for it, so `describe` reads the framework's routes from
 * the runtime itself (DEC-0967). Synchronous: the factories assemble their router before returning.
 */
export function withAssembledRouter<T>(build: () => T): { readonly result: T; readonly router: Hono<RuntimeEnv> } {
  let router: Hono<RuntimeEnv> | undefined;
  const previous = observer;
  observer = (r) => {
    router = r;
  };
  try {
    const result = build();
    if (router === undefined) throw new Error("the stage runtime assembled no router");
    return { result, router };
  } finally {
    observer = previous;
  }
}

/** The outcome of one scheduled run (the job's own result is not kept). */
export interface ScheduleRun {
  readonly name: string;
  readonly runId: string;
  readonly outcome: "succeeded" | "failed";
  /** For a failed run: the error code logged (`CORE.INTERNAL` for anything not a `FrameworkError`). */
  readonly code?: string;
}

/** Thrown by `StageScheduler.run` for a name the app does not declare; `declared` lists the names it does. */
export class UnknownScheduleError extends Error {
  constructor(
    readonly schedule: string,
    readonly declared: readonly string[],
  ) {
    super(`the app declares no scheduled job ${JSON.stringify(schedule)}; declared: ${declared.length === 0 ? "none" : declared.join(", ")}`);
    this.name = "UnknownScheduleError";
  }
}

export interface ScheduleRunOptions {
  /** When the run was scheduled for; default now. */
  readonly scheduledTime?: Date;
  /** The platform's `waitUntil` (log writes are handed to it on Cloudflare); default: pending log writes are not awaited. */
  readonly waitUntil?: (pending: Promise<unknown>) => void;
}

/** A stage's scheduled jobs (CORE-REQ-010): what the Worker's `scheduled` export, the dev trigger and `TestApp.runSchedule` run. */
export interface StageScheduler {
  /** Every job the app declares, in declared order. */
  readonly names: readonly string[];
  /** The jobs that run on this stage's crons (after `framework.schedules`), in declared order. */
  readonly jobs: readonly { readonly name: string; readonly cron: string }[];
  /**
   * Runs job `name` now, whatever its cron and even when it is off on this stage. Never rejects for
   * a failing job (the failure is logged); rejects with `UnknownScheduleError` for an undeclared name.
   */
  run(name: string, env: Env, options?: ScheduleRunOptions): Promise<ScheduleRun>;
  /** Runs, one after the other, every job whose cron on this stage is `cron` (the platform's scheduled event). Never rejects. */
  runCron(cron: string, env: Env, options?: ScheduleRunOptions): Promise<readonly ScheduleRun[]>;
}

/**
 * The Worker's `scheduled` export (DEC-0888): runs the jobs of the cron that fired, at the time the
 * platform scheduled. Resolves once they finished; a failing job is logged and never rejects the
 * event, so the platform has nothing to retry.
 */
export function scheduledHandler(scheduler: StageScheduler) {
  return async (event: { readonly cron: string; readonly scheduledTime: number }, env: Env, ctx: { waitUntil(pending: Promise<unknown>): void }): Promise<void> => {
    await scheduler.runCron(event.cron, env, { scheduledTime: new Date(event.scheduledTime), waitUntil: (pending) => ctx.waitUntil(pending) });
  };
}

type RunnableSchedules =DeclaredSchedules & Readonly<Record<string, { readonly run: (job: ScheduleContext) => Promise<void> | void }>>;

/** Builds the stage's scheduler over the same options as `assembleStage` (the same services, sinks and secrets). */
export function createStageScheduler<C extends ConfigDeclaration, S extends string>(defined: DefinedApp<C, S>, options: StageOptions): StageScheduler {
  const deployment: Deployment = options.resolved.deployment;
  const schedules = (defined.definition.schedules ?? {}) as unknown as RunnableSchedules;
  const names = Object.keys(schedules);
  const jobs = stageCrons(schedules, options.resolved.schedules);
  const services = stageServices(defined, options);
  // The stage's clock, as `c.var.clock` in a request (WP-08): real time on deployed stages, the movable clock locally and in tests.
  const clock: ClockService = options.clock === undefined ? SYSTEM_CLOCK : { now: options.clock.now };
  const ignore = (pending: Promise<unknown>): void => void pending.catch(() => undefined);
  const sinkFor = (env: Env, waitUntil: (pending: Promise<unknown>) => void): LogSink =>
    options.scheduleSink === undefined ? options.sink : options.scheduleSink(env, waitUntil);

  const run = async (name: string, env: Env, runOptions: ScheduleRunOptions = {}): Promise<ScheduleRun> => {
    const job = Object.hasOwn(schedules, name) ? schedules[name] : undefined;
    if (job === undefined) throw new UnknownScheduleError(name, names);
    const runId = crypto.randomUUID();
    const log = createLogWriter({ deployment, requestId: runId, schedule: name }, sinkFor(env, runOptions.waitUntil ?? ignore));
    try {
      if (deployment.app !== defined.definition.name) {
        throw new Error(`the deployment was built for app ${JSON.stringify(deployment.app)}, but the app definition is named ${JSON.stringify(defined.definition.name)}`);
      }
      const context: ScheduleContext = {
        ...services(env, log),
        clock,
        log,
        // The public origin comes from deployment-time settings in the bindings, never from a request (every target reads only `c.env`).
        deployment: appIdentity(deployment, () => options.publicOrigin({ env } as unknown as RuntimeContext)),
        name,
        runId,
        scheduledTime: runOptions.scheduledTime ?? new Date(clock.now()),
      };
      await job.run(context);
    } catch (thrown) {
      logFailure(log, thrown);
      return { name, runId, outcome: "failed", code: errorCode(thrown) };
    }
    return { name, runId, outcome: "succeeded" };
  };

  return {
    names,
    jobs,
    run,
    async runCron(cron, env, runOptions = {}) {
      const due = jobs.filter((j) => j.cron === normalizeCron(cron));
      if (due.length === 0) {
        createLogWriter({ deployment }, sinkFor(env, runOptions.waitUntil ?? ignore)).write(
          "CORE",
          "error",
          `a scheduled event for cron ${JSON.stringify(cron)} matched no job on stage ${deployment.stage}`,
        );
        return [];
      }
      const runs: ScheduleRun[] = [];
      for (const j of due) runs.push(await run(j.name, env, runOptions));
      return runs;
    },
  };
}
