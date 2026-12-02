/**
 * Local target runtime (`./targets/local` subpath; importable by generated entry points only,
 * CORE-REQ-005): the Worker that `dev` runs under Wrangler. It uses the Cloudflare adapters
 * (local D1 and R2 bindings, `SECRET_<NAME>` from `.dev.vars`) with the local-only parts of
 * local.md §2: the authentication mock (the only login locally), same-origin file transfers
 * through `/api/__framework/files/*` signed with `frameworkLocalTicketKey`, and log entries as
 * marked Worker output lines that `dev` captures into `.logs/` (DEC-0066). It also holds the
 * test controls (`/api/__framework/test/*`: a movable `c.var.clock`, reset and seed; CORE-REQ-009,
 * DEC-0879), which no cloud runtime registers. Workers-compatible.
 */
import type { RuntimeContext } from "../../core/assemble.js";
import type { DefinedApp } from "../../core/public.js";
import type { ConfigDeclaration } from "../../config/public.js";
import type { ResolvedConfig } from "../../config/resolve.js";
import { createAuthMock } from "../../auth/mock.js";
import { workerOutputSink } from "../../log/local.js";
import { createFrameworkSecrets, envSecretReader } from "../../secrets/service.js";
import { FRAMEWORK_SECRETS } from "../../secrets/names.js";
import { LOCAL_FRAMEWORK_SECRETS, LOCAL_TICKET_KEY } from "../../secrets/local-names.js";
import { LOCAL_COOKIES } from "../../auth/local-cookies.js";
import { createLocalTicketIssuer } from "../../files/local/tickets.js";
import { registerLocalTransferRoute } from "../../files/local/route.js";
import { BINDINGS, workerPublicOrigin, workerSecretValues, workerSql, workerStore, type WorkerHandler } from "../cloudflare/bindings.js";
import { assembleStage, createStageScheduler, scheduledHandler, type StageOptions } from "../stage.js";
import { createMovableClock } from "./clock.js";
import { registerTestControls, TEST_CONTROLS_PREFIX } from "./test-controls.js";
import { LOCAL_CLIENT_PAGE_HEADER, onPublicOrigin } from "./client-page.js";
import { registerScheduleTrigger } from "./schedule-trigger.js";

export type { WorkerHandler } from "../cloudflare/bindings.js";

export function createLocalWorker<C extends ConfigDeclaration, S extends string>(app: DefinedApp<C, S>, resolved: ResolvedConfig): WorkerHandler {
  const target = "local";
  const ticketKey = (c: RuntimeContext) => createFrameworkSecrets({ read: envSecretReader(c.env, target), log: c.var.log, extra: LOCAL_FRAMEWORK_SECRETS }).get(LOCAL_TICKET_KEY);
  // One clock per Worker isolate: it lasts until `dev` restarts or rebuilds (DEC-0879).
  const clock = createMovableClock();
  const stageOptions: StageOptions = {
    resolved,
    clock: { now: () => clock.now() },
    originRequiredPrefixes: [TEST_CONTROLS_PREFIX],
    sink: workerOutputSink(),
    publicOrigin: (c) => workerPublicOrigin(c.env),
    sql: workerSql,
    store: workerStore,
    tickets: (_env, frameworkSecret) => createLocalTicketIssuer({ key: () => frameworkSecret(LOCAL_TICKET_KEY) }),
    readSecret: (env) => envSecretReader(env, target),
    readFrameworkSecret: (env) => envSecretReader(env, target),
    secretValues: (c) => workerSecretValues(c.env),
    requiredFrameworkSecrets: [FRAMEWORK_SECRETS.sessionKey, ...LOCAL_FRAMEWORK_SECRETS],
    cookies: LOCAL_COOKIES,
    // Mock login only (plan-v0.2.0 §4.3).
    mock: createAuthMock(),
    routes: (api) => {
      registerLocalTransferRoute(api, { key: ticketKey });
      registerTestControls(api, { clock, tables: app.definition.tables });
      // Jobs never run on a cron locally; `run-schedule <name>` triggers one (DEC-0889).
      registerScheduleTrigger(api, () => scheduler);
    },
    clientPage: () => new Response(null, { status: 200, headers: { [LOCAL_CLIENT_PAGE_HEADER]: "1" } }),
  };
  const hono = assembleStage(app, stageOptions);
  const scheduler = createStageScheduler(app, stageOptions);
  return {
    fetch: (request, env, ctx) => {
      const origin = env[BINDINGS.publicOrigin];
      return hono.fetch(onPublicOrigin(request, typeof origin === "string" ? origin : undefined), env, ctx as never);
    },
    scheduled: scheduledHandler(scheduler),
  };
}
