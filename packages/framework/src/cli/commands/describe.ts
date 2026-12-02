/**
 * `describe --target <t> --stage <s> [--json]` (PL-31, pair P-16; cli.md `describe`;
 * DEC-0966…DEC-0969): what a stage offers to someone outside it, for testers, reviewers and API
 * consumers who do not read the source: its public origin and custom domains, the paths the
 * framework reserves and its own routes there, the app's routes and methods, the client-page
 * fallback, the headers on its responses, its sign-in mode, its scheduled jobs and the names and
 * states of its secrets.
 *
 * It is built from the app's code (loaded and checked as the build does, routes read by
 * `appRoutes`), the stage's committed values file, and this checkout's records (the running `dev`
 * server's origin, the last deploy's public origin). It sends no request: on a cloud it never asks
 * the platform, so the secrets' states there are `not-checked` (`secrets list` asks). It never reads
 * a secret value: locally it reads which `.dev.vars` locations hold a value, as `secrets list` does.
 *
 * `--json` prints one object on standard output (`stage-description.schema.json`: the command
 * outcome's fields, CLI-REQ-009, plus `description`) and the human text on standard error.
 * Exit 0 described; 1 the app or the values file fails the build's checks; 2 a usage mistake.
 */
import type { ConfigDeclaration } from "../../config/public.js";
import { readStageConfig, resolveStageConfig, type FileReader } from "../../config/files.js";
import type { StageDomains } from "../../config/schema.js";
import { checkStageName, createDeployment, STAGE_NAME_RULE, type Deployment, type Target } from "../../core/identity.js";
import type { AppDefinition, AuthMode } from "../../core/public.js";
import type { Hono } from "hono";
import { inspectRoutes } from "hono/dev";
import type { ResolvedConfig } from "../../config/resolve.js";
import { defineApp } from "../../core/public.js";
import { API_PREFIX, authModeOf, checkAppRoutes, reservedPrefixes } from "../../core/routes.js";
import { createAuthMock, createCloudflareWorker } from "../../targets/cloudflare/public.js";
import { createLocalWorker } from "../../targets/local/public.js";
import { withAssembledRouter } from "../../targets/stage.js";
import { checkSchedules, normalizeCron, SCHEDULE_OFF } from "../../core/schedules.js";
import { ADJUSTABLE_HEADERS, checkHeadersOption, DEFAULT_CSP_ENFORCED, defaultSecurityHeaders, storageOrigin } from "../../http/headers.js";
import { DEV_GENERATED_SECRETS } from "../../secrets/local-names.js";
import { localSetNames } from "../../secrets/list-command.js";
import { checkSecretDeclarations, cloudGeneratedFrameworkSecrets, declaredSecretNames, generatedSecrets } from "../../secrets/names.js";
import { appRoutes, type AppRoute } from "../../build/inspect.js";
import { parseOptions, TARGETS, UsageError } from "../args.js";
import { describeFailure } from "../failure.js";
import { EXIT, type CliIo, type Command } from "../io.js";
import { OUTCOME_SCHEMA_ID, report, type OutcomeDetails } from "../outcome.js";
import type { ProcessEnvironment } from "./smoke-cloud.js";


const LOCAL_STAGE = "local";
/** Shown in the default policy of a cloud stage when the account ID is not known here. */
export const STORAGE_PLACEHOLDER = "https://<account-id>.r2.cloudflarestorage.com";

export type DescribedApp = AppDefinition<ConfigDeclaration, string>;

export interface FrameworkRoute {
  readonly method: string;
  readonly path: string;
}

export interface NamedValue {
  readonly name: string;
  readonly value: string;
}

/** The stage's contract (`description` in `stage-description.schema.json`). */
export interface StageDescription {
  readonly app: string;
  readonly target: Target;
  readonly stage: string;
  readonly stageKind: "local" | "test" | "production";
  readonly publicOrigin?: string;
  readonly originSource?: "dev-server" | "deploy-record" | "values-file";
  readonly domains?: StageDomains;
  readonly auth: AuthMode;
  readonly reservedPaths: readonly string[];
  readonly frameworkRoutes: readonly FrameworkRoute[];
  readonly routes: readonly AppRoute[];
  readonly fallback: { readonly mode: "navigations" | "off"; readonly include: readonly string[]; readonly exclude: readonly string[] };
  readonly headers: {
    readonly csp: "report-only" | "enforced";
    readonly defaults: readonly NamedValue[];
    readonly app: readonly { readonly pattern: string; readonly set: readonly NamedValue[]; readonly removed: readonly string[] }[];
  };
  readonly schedules: readonly { readonly name: string; readonly cron: string; readonly state: "on" | "off" | "on-demand" }[];
  readonly secrets: readonly { readonly name: string; readonly kind: "app" | "generated" | "framework"; readonly state: "set" | "missing" | "not-checked" }[];
  readonly notes: readonly string[];
}

const route = (method: string, path: string): FrameworkRoute => ({ method, path });

/**
 * The framework's own routes on a stage (DEC-0967), read from the stage runtime itself: the router
 * that `createLocalWorker` or `createCloudflareWorker` (with the mock on a test stage, as the test
 * stage's generated entry passes it) assembles for an app with this sign-in mode and no routes of
 * its own, read with Hono's route inspection, middleware and the router's own `/api` catch-alls
 * (which answer `HTTP.NOT_FOUND`) left out. Building the router needs no binding and serves nothing.
 */
export function frameworkRoutes(mode: AuthMode, deployment: Deployment): FrameworkRoute[] {
  const probe = defineApp({ name: deployment.app, config: {}, secrets: [], tables: {}, auth: mode, routes: () => undefined });
  const resolved: ResolvedConfig = { deployment, values: {}, secrets: [] };
  const { router } = withAssembledRouter(() =>
    deployment.target === "local" ? createLocalWorker(probe, resolved) : createCloudflareWorker(probe, resolved, deployment.isTestStage ? { mock: createAuthMock } : {}),
  );
  const routes: FrameworkRoute[] = [];
  const seen = new Set<string>();
  for (const r of inspectRoutes(router as unknown as Hono)) {
    if (r.isMiddleware || (r.method === "ALL" && (r.path === API_PREFIX || r.path === `${API_PREFIX}/*`))) continue;
    const key = `${r.method} ${r.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    routes.push(route(r.method, r.path));
  }
  return routes;
}

const CANONICAL = new Map(ADJUSTABLE_HEADERS.map((name) => [name.toLowerCase(), name]));
const written = (lower: string): string => CANONICAL.get(lower) ?? lower;

export interface DescriptionInput {
  readonly definition: DescribedApp;
  readonly deployment: Deployment;
  /** The stage's values file's `framework` section (custom domains, schedule overrides). */
  readonly framework: { readonly domains?: StageDomains | undefined; readonly schedules?: Readonly<Record<string, string>> | undefined };
  /** The recorded origin: the running `dev` server's locally, the last deploy's on a cloud. */
  readonly origin?: { readonly value: string; readonly source: "dev-server" | "deploy-record" };
  /** Locally: the secrets (logical names) that hold a value. */
  readonly secretsSet?: ReadonlySet<string>;
  /** A cloud stage's storage origin (its account's R2 host), when the account ID is known. */
  readonly storage?: string;
}

/** The description of one stage (DEC-0966). Pure: every input is already read. */
export function stageDescription(input: DescriptionInput): StageDescription {
  const { definition, deployment } = input;
  const local = deployment.target === "local";
  const { stage, target } = deployment;
  const notes: string[] = [];
  const auth = authModeOf(definition);

  // Public origin.
  const domains = input.framework.domains;
  let publicOrigin: string | undefined;
  let originSource: StageDescription["originSource"];
  if (input.origin !== undefined) {
    publicOrigin = input.origin.value;
    originSource = input.origin.source;
    const declared = domains === undefined ? undefined : `https://${domains.canonical}`;
    if (declared !== undefined && declared !== publicOrigin) {
      notes.push(`the values file makes ${declared} the public origin, but the last deploy from this checkout recorded ${publicOrigin}: deploy the stage to apply its domains`);
    }
  } else if (local) {
    notes.push("public origin unknown: no dev server is running for this app; start it with npm run dev and run describe again");
  } else if (domains !== undefined) {
    publicOrigin = `https://${domains.canonical}`;
    originSource = "values-file";
    notes.push(`public origin from the values file's canonical domain: there is no recorded deploy of stage ${stage} from this checkout`);
  } else {
    notes.push(`public origin unknown: there is no recorded deploy of stage ${stage} from this checkout; deploy it with npm run deploy -- --target ${target} --stage ${stage}`);
  }
  if (domains !== undefined) {
    notes.push("the stage's workers.dev address and its other domains also reach the Worker, but sign-in and unsafe requests from them are refused: use the public origin");
  }

  // Headers.
  let storage = input.storage;
  if (!local && storage === undefined) {
    storage = STORAGE_PLACEHOLDER;
    notes.push("the default policy names the account's storage origin; set CLOUDFLARE_ACCOUNT_ID (or the secrets file) to see it");
  }
  const defaults = Object.entries(defaultSecurityHeaders(DEFAULT_CSP_ENFORCED, local ? undefined : storage)).map(([name, value]) => ({ name: written(name), value }));
  const app = Object.entries(definition.headers ?? {}).map(([pattern, entries]) => ({
    pattern,
    set: Object.entries(entries)
      .filter((e): e is [string, string] => e[1] !== null)
      .map(([name, value]) => ({ name: written(name.toLowerCase()), value })),
    removed: Object.entries(entries)
      .filter(([, value]) => value === null)
      .map(([name]) => written(name.toLowerCase())),
  }));

  // Schedules.
  const overrides = input.framework.schedules ?? {};
  const schedules = Object.entries(definition.schedules ?? {}).map(([name, job]) => {
    const declared = normalizeCron(job.cron);
    if (local) return { name, cron: declared, state: "on-demand" as const };
    const override = Object.hasOwn(overrides, name) ? overrides[name] : undefined;
    if (override === SCHEDULE_OFF) return { name, cron: declared, state: "off" as const };
    return { name, cron: override === undefined ? declared : normalizeCron(override), state: "on" as const };
  });

  // Secrets: names, kinds and states, never values.
  const generated = new Set(generatedSecrets(definition.secrets).map((g) => g.name));
  const state = (name: string): "set" | "missing" | "not-checked" => (local ? (input.secretsSet?.has(name) === true ? "set" : "missing") : "not-checked");
  const secrets = [
    ...declaredSecretNames(definition.secrets).map((name) => ({ name, kind: generated.has(name) ? ("generated" as const) : ("app" as const), state: state(name) })),
    // The framework secrets `dev` (locally) or `deploy` (on a cloud, DEC-0937) generates for this app.
    ...(local ? DEV_GENERATED_SECRETS : cloudGeneratedFrameworkSecrets(auth)).map((name) => ({ name, kind: "framework" as const, state: state(name) })),
  ];
  if (!local) notes.push(`secrets are not checked on a cloud stage (describe sends no request); see their states with npm run secrets -- list --target ${target} --stage ${stage}`);

  const fallback = definition.fallback;
  return {
    app: definition.name,
    target,
    stage,
    stageKind: local ? "local" : deployment.isTestStage ? "test" : "production",
    ...(publicOrigin === undefined || originSource === undefined ? {} : { publicOrigin, originSource }),
    ...(domains === undefined ? {} : { domains: { hostnames: [...domains.hostnames], canonical: domains.canonical } }),
    auth,
    reservedPaths: reservedPrefixes(auth).map((prefix) => `${prefix}/*`),
    frameworkRoutes: frameworkRoutes(auth, deployment),
    routes: appRoutes(definition),
    fallback: fallback === false ? { mode: "off", include: [], exclude: [] } : { mode: "navigations", include: [...(fallback?.include ?? [])], exclude: [...(fallback?.exclude ?? [])] },
    headers: { csp: DEFAULT_CSP_ENFORCED ? "enforced" : "report-only", defaults, app },
    schedules,
    secrets,
    notes,
  };
}

const AUTH_TEXT: Readonly<Record<AuthMode, string>> = {
  cloudflare: "members of the owner's Cloudflare account, through the account's auth app",
  app: "the app checks its own credentials; the framework keeps the session",
  none: "no sign-in; every request is anonymous",
};

const SOURCE_TEXT: Readonly<Record<NonNullable<StageDescription["originSource"]>, string>> = {
  "dev-server": "the running dev server",
  "deploy-record": "the last deploy from this checkout",
  "values-file": "the values file's canonical domain",
};

function table(rows: readonly (readonly string[])[]): string[] {
  const widths: number[] = [];
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, cell.length)));
  return rows.map((row) => `  ${row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i] ?? 0))).join("  ")}`.trimEnd());
}

/** The human form of a description. */
export function describeText(d: StageDescription): string[] {
  const lines = [`describe: app ${d.app}, target ${d.target}, stage ${d.stage} (${d.stageKind} stage); from the app's code, its values file and this checkout's records, no request sent`];
  lines.push(d.publicOrigin === undefined ? "public origin: unknown (see the notes)" : `public origin: ${d.publicOrigin} (from ${SOURCE_TEXT[d.originSource ?? "deploy-record"]})`);
  if (d.domains !== undefined) lines.push(`custom domains: ${d.domains.hostnames.map((h) => (h === d.domains?.canonical ? `${h} (canonical)` : h)).join(", ")}`);
  lines.push(`sign-in: ${d.auth} (${AUTH_TEXT[d.auth]})`);
  lines.push(`reserved paths: ${d.reservedPaths.join(", ")}`);
  const methodWidth = Math.max(5, ...d.frameworkRoutes.map((r) => r.method.length), ...d.routes.map((r) => r.method.length));
  lines.push("framework routes:", ...d.frameworkRoutes.map((r) => `  ${r.method.padEnd(methodWidth)}  ${r.path}`));
  lines.push("app routes (a GET route also answers HEAD):");
  if (d.routes.length === 0) lines.push("  none");
  for (const r of d.routes) lines.push(`  ${r.method.padEnd(methodWidth)}  ${r.path}${r.kind === "page" ? "  (page)" : ""}`);
  if (d.fallback.mode === "off") lines.push("client page: never served for an unclaimed path (fallback: false); every unclaimed path outside /api is 404");
  else {
    const lists = [d.fallback.include.length > 0 ? `also ${d.fallback.include.join(", ")}` : "", d.fallback.exclude.length > 0 ? `never ${d.fallback.exclude.join(", ")}` : ""].filter((s) => s !== "");
    lines.push(`client page: GET and HEAD navigations to unclaimed paths outside /api${lists.length > 0 ? `; ${lists.join("; ")}` : ""}; other unclaimed paths are 404`);
  }
  lines.push(`headers (every response unless the route sets its own; the default policy is ${d.headers.csp}):`);
  for (const h of d.headers.defaults) lines.push(`  ${h.name}: ${h.value}`);
  for (const p of d.headers.app) {
    const parts = [...p.set.map((h) => `${h.name}: ${h.value}`), ...p.removed.map((name) => `${name} removed`)];
    lines.push(`  ${p.pattern}: ${parts.join("; ")}`);
  }
  lines.push("schedules:");
  if (d.schedules.length === 0) lines.push("  none");
  else lines.push(...table(d.schedules.map((s) => [s.name, s.cron, s.state])));
  lines.push("secrets (names and states only; values are never read):");
  if (d.secrets.length === 0) lines.push("  none");
  else lines.push(...table(d.secrets.map((s) => [s.name, s.state, s.kind])));
  for (const note of d.notes) lines.push(`note: ${note}`);
  return lines;
}

export interface DescribeDeps {
  /** The app's definition from `src/app.ts` (`loadApp`). */
  loadApp(appDir: string): Promise<DescribedApp>;
  /** A reader of the app directory's files (the stage's values file). */
  readFile(appDir: string): FileReader;
  /** The running `dev` server of the app, if recorded and alive. */
  devServer(appDir: string): { readonly origin: string } | undefined;
  /** The stage's public origin from its recorded deploy output. */
  deployedOrigin(appDir: string, target: Target, stage: string): string | undefined;
  /** Locally: the `.dev.vars` locations that hold a value (never the values). */
  localSecrets(appDir: string): Promise<ReadonlySet<string>>;
  /** `CLOUDFLARE_ACCOUNT_ID`, for the storage origin in the default policy. */
  readonly accountId: string | undefined;
}

function parseArgs(args: readonly string[]): { target: Target; stage: string } {
  const options = parseOptions(args, ["target", "stage"]);
  const target = options.get("target");
  if (target === undefined) throw new UsageError("--target is missing");
  if (!(TARGETS as readonly string[]).includes(target)) throw new UsageError(`--target must be one of: ${TARGETS.join(", ")}`);
  const stage = options.get("stage");
  if (target === "local") {
    if (stage !== undefined && stage !== LOCAL_STAGE) throw new UsageError(`with --target local the stage is "${LOCAL_STAGE}"`);
    return { target, stage: LOCAL_STAGE };
  }
  if (stage === undefined) throw new UsageError("--stage is missing");
  try {
    checkStageName(stage);
  } catch {
    throw new UsageError(`the stage name breaks the stage-name rule: ${STAGE_NAME_RULE}`);
  }
  return { target: target as Target, stage };
}

async function describe(deps: DescribeDeps, appDir: string, target: Target, stage: string): Promise<StageDescription> {
  const definition = await deps.loadApp(appDir);
  // The build's checks (`buildApp` steps 1-3), so a description never shows an app the build refuses.
  checkSecretDeclarations(definition.secrets);
  checkSchedules(definition.schedules);
  checkAppRoutes(definition);
  checkHeadersOption(definition.headers);
  const deployment = createDeployment({ app: definition.name, stage, target });
  const read = deps.readFile(appDir);
  const resolved = resolveStageConfig(deployment, { config: definition.config, secrets: declaredSecretNames(definition.secrets), schedules: Object.keys(definition.schedules ?? {}) }, read);
  const { config } = readStageConfig(deployment, read);
  const local = target === "local";
  const recorded = local ? deps.devServer(appDir)?.origin : deps.deployedOrigin(appDir, target, stage);
  const storage = local ? undefined : storageOrigin(deps.accountId);
  return stageDescription({
    definition,
    deployment,
    framework: { domains: config.framework.domains, schedules: resolved.schedules },
    ...(recorded === undefined ? {} : { origin: { value: recorded, source: local ? ("dev-server" as const) : ("deploy-record" as const) } }),
    ...(local ? { secretsSet: localSetNames(definition.secrets, await deps.localSecrets(appDir)) } : {}),
    ...(storage === undefined ? {} : { storage }),
  });
}

export function describeCommand(deps: DescribeDeps): Command {
  return async (args, io) => {
    // Through the package binary, `--json` is `runCommand`'s (WP-17's `jsonMode`, DEC-0950): it strips
    // the flag, sends human text to stderr and prints the one object from what `report` collects, on
    // every exit path (an invalid proxy and an interrupt included). Called directly with `--json`
    // (no `report`), the command prints the same object itself.
    const json = args.includes("--json") && io.report === undefined;
    const out: Pick<CliIo, "stdout" | "stderr"> = json ? { stdout: (t) => io.stderr(t), stderr: (t) => io.stderr(t) } : io;
    const emit = (exitCode: number, details: OutcomeDetails): number => {
      report(io, details);
      if (json) {
        const status = exitCode === EXIT.ok ? "ok" : exitCode === EXIT.usage ? "usage-error" : "failed";
        io.stdout(`${JSON.stringify({ schema: OUTCOME_SCHEMA_ID, command: "describe", status, exitCode, ...details })}\n`);
      }
      return exitCode;
    };

    let target: Target;
    let stage: string;
    try {
      ({ target, stage } = parseArgs(args.filter((a) => a !== "--json")));
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      out.stderr(`describe: ${error.message}\n`);
      return emit(EXIT.usage, { reason: "usage", message: `describe: ${error.message}` });
    }

    let description: StageDescription;
    try {
      description = await describe(deps, io.cwd, target, stage);
    } catch (error) {
      const message = `describe failed: ${describeFailure(error)}`;
      out.stderr(`${message}\n`);
      return emit(EXIT.failed, { target, stage, reason: "build-failed", message: message.split("\n")[0] ?? message });
    }
    out.stdout(`${describeText(description).join("\n")}\n`);
    return emit(EXIT.ok, { target, stage, description });
  };
}

/** `describe` bound to the real app loader, values files, records and `.dev.vars`; `env` is the command's (merged with the secrets file on Cloudflare). */
export async function describeBinding(env: ProcessEnvironment): Promise<Command> {
  const [{ loadApp }, { nodeFileReader }, { readDevServer, readDeployedOrigin }, { listLocalSecrets }] = await Promise.all([
    import("../../build/load.js"),
    import("../../config/files.js"),
    import("./smoke.js"),
    import("../../secrets/local.js"),
  ]);
  return describeCommand({
    loadApp: async (appDir) => (await loadApp(appDir)).definition,
    readFile: nodeFileReader,
    devServer: readDevServer,
    deployedOrigin: readDeployedOrigin,
    localSecrets: listLocalSecrets,
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
  });
}
