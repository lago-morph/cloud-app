/**
 * `build --target <t> --stage <s>` as a library (cli.md §2; core.md §2 "Deployment identity";
 * config.md §2 "Delivery"; CORE-REQ-002, CORE-REQ-003, CORE-REQ-006, PROV-REQ-005). The CLI
 * (B-17) calls `buildApp`. Steps:
 * 1. load the app definition from `src/app.ts`;
 * 2. check the declared secret names (SEC), the scheduled jobs (CORE-REQ-010), where the app's routes
 *    live (no route inside a reserved prefix, no page route under `/api`, DEC-0831), the `headers`
 *    option (HTTP-REQ-009), and fix the deployment identity
 *    (CORE name rules, test-stage flag from the stage name);
 * 3. resolve the stage's committed values file (CFG) and write it as the generated
 *    configuration module (DEC-0063);
 * 4. generate the target entry point: it imports the app module, the configuration module and
 *    `<package>/targets/<target>`; only a test-stage Cloudflare entry imports the
 *    authentication mock and the mail capture with its test-mail route (production bundles
 *    contain none);
 * 5. bundle the entry for Workers (esbuild) and inspect it: no Node.js module other than
 *    `node:crypto` and `node:async_hooks`, and no provider SDK by module path or marker string
 *    (CF-REQ-003, DEC-0554, `inspect.ts`);
 * 6. locally, write the `wrangler.jsonc` `dev` runs (local D1 `DB`, local R2 `FILES`); on a cloud, return the
 *    stage's distinct crons (`crons`, after `framework.schedules`) for its Cron Triggers (DEC-0887).
 * Everything goes under `<app>/.framework/<target>/`, which is replaced on every build except `stages/`, the deploy records (DEC-0529).
 * Node only.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { createDeployment, type Deployment, type Target } from "../core/identity.js";
import { nodeFileReader, resolveStageConfig } from "../config/files.js";
import { generateConfigModule } from "../config/embed.js";
import type { ResolvedConfig } from "../config/resolve.js";
import { checkSecretDeclarations, declaredSecretNames, generatedSecrets, type GeneratedSecretSpec } from "../secrets/names.js";
import { authModeOf, checkAppRoutes } from "../core/routes.js";
import type { AuthMode } from "../core/public.js";
import { BINDINGS } from "../targets/cloudflare/bindings.js";
import { APP_ENTRY, BUILD_DIR, loadAppModule } from "./load.js";
import { bundleWorker } from "./bundle.js";
import { ALLOWED_NODE_MODULES, disallowedNodeModules, providerSdksIn } from "./inspect.js";
import { FrameworkError } from "../core/errors.js";
import { checkSchedules, distinctCrons, stageCrons } from "../core/schedules.js";
import type { HeadersOption } from "../core/public.js";
import { checkHeadersOption, headersFile } from "../http/headers.js";

/** The framework's package name, as generated entry points import it. */
export const PACKAGE_NAME = "@lago-morph/prototype-framework";

/** Workers compatibility date written for local `dev` (the Wrangler pin's runtime supports it). */
export const COMPATIBILITY_DATE = "2026-10-01";

/**
 * Workers compatibility flags of every Worker the framework builds (local `dev` and cloud
 * stages): `nodejs_compat`, set explicitly although Node APIs are on at this date, for the
 * password provider's `node:crypto` and `node:async_hooks` (CF-REQ-003, DEC-0516, RESULT.md S1).
 */
export const COMPATIBILITY_FLAGS: readonly string[] = Object.freeze(["nodejs_compat"]);

export interface BuildOptions {
  /** The app directory (holding `src/app.ts`, `config/`). */
  readonly appDir: string;
  readonly target: Target;
  readonly stage: string;
  /**
   * Module the entry imports the target runtime from; default `<package>/targets/<target>`.
   * The framework's own tests point it at the runtime's sources.
   */
  readonly runtimeImport?: string;
}

export interface BuildResult {
  readonly deployment: Deployment;
  readonly resolved: ResolvedConfig;
  /** `<app>/.framework/<target>/`. */
  readonly outDir: string;
  readonly entry: string;
  readonly configModule: string;
  /** The Worker bundle. */
  readonly bundle: string;
  /** Local target only: the Wrangler configuration for `dev`. */
  readonly wranglerConfig?: string;
  /**
   * The distinct cron expressions of the app's scheduled jobs on this stage, after the values file's
   * `framework.schedules` (CORE-REQ-010); deploy creates one Cron Trigger each. Empty locally (local
   * jobs run only when triggered) and for an app without jobs.
   */
  readonly crons: readonly string[];
  /** Every module bundled. */
  readonly modules: readonly string[];
  /** The app's sign-in mode (AUTH-REQ-011): deploy registers a sign-in return URL only for `"cloudflare"` (DEC-0937). */
  readonly authMode: AuthMode;
  /** The app's declared generated secrets, which `deploy` and `dev` generate when absent (SEC-REQ-006). */
  readonly generatedSecrets: readonly GeneratedSecretSpec[];
  /** The app's validated `headers` option, for the assets' `_headers` file (`writeHeadersFile`). */
  readonly headers?: HeadersOption;
}

/** Cloudflare's header rules file in an assets directory. */
export const HEADERS_FILE = "_headers";

/**
 * Writes Cloudflare's `_headers` into the built client's directory (HTTP-REQ-009, DEC-0928): the
 * default security headers and the app's `headers` option, so static files and the shell carry them
 * without running the Worker. A `_headers` the app shipped (from `public/`) is refused: the option
 * is the one place headers are set, so Worker responses and files agree.
 */
export function writeHeadersFile(assetsDirectory: string, option: HeadersOption | undefined, storage?: string): void {
  const file = join(assetsDirectory, HEADERS_FILE);
  if (existsSync(file)) {
    throw new FrameworkError(
      "CORE.MISCONFIGURED",
      `the built client contains its own ${HEADERS_FILE} file (${file}, usually from public/); remove it and set headers with defineApp's headers option (HTTP-REQ-009)`,
    );
  }
  mkdirSync(assetsDirectory, { recursive: true });
  writeFileSync(file, headersFile(option, undefined, storage));
}

function importPath(fromDir: string, file: string): string {
  const rel = relative(fromDir, file).split(sep).join("/");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

/** The generated entry point's source. */
export function entrySource(options: {
  readonly deployment: Deployment;
  readonly appImport: string;
  readonly exportName: "default" | "app";
  readonly configImport: string;
  readonly runtimeImport: string;
  /** The app's sign-in mode; under `"none"` a test stage's entry imports no mock (DEC-0934). Default `"cloudflare"`. */
  readonly authMode?: AuthMode;
}): string {
  const appBinding = options.exportName === "default" ? "app" : "{ app }";
  const lines = [
    "// Generated by the framework build. Do not edit.",
    `import ${appBinding} from ${JSON.stringify(options.appImport)};`,
    `import config from ${JSON.stringify(options.configImport)};`,
  ];
  if (options.deployment.target === "local") {
    lines.push(`import { createLocalWorker } from ${JSON.stringify(options.runtimeImport)};`, "export default createLocalWorker(app, config);");
  } else if (options.deployment.isTestStage && options.authMode !== "none") {
    lines.push(
      `import { createAuthMock, createCloudflareWorker } from ${JSON.stringify(options.runtimeImport)};`,
      "export default createCloudflareWorker(app, config, { mock: createAuthMock });",
    );
  } else {
    lines.push(`import { createCloudflareWorker } from ${JSON.stringify(options.runtimeImport)};`, "export default createCloudflareWorker(app, config);");
  }
  return `${lines.join("\n")}\n`;
}

/** The `wrangler.jsonc` for local `dev`: the bundle plus local D1 and R2 bindings. */
export function localWranglerConfig(deployment: Deployment): string {
  const name = `${deployment.app}-local`;
  return `${JSON.stringify(
    {
      name,
      main: "worker.js",
      compatibility_date: COMPATIBILITY_DATE,
      compatibility_flags: [...COMPATIBILITY_FLAGS],
      d1_databases: [{ binding: BINDINGS.database, database_name: name, database_id: "00000000-0000-0000-0000-000000000000" }],
      r2_buckets: [{ binding: BINDINGS.files, bucket_name: name }],
    },
    null,
    2,
  )}\n`;
}

/**
 * The per-stage deploy records `deploy` writes beside the build output (`.framework/<target>/stages/<stage>.json`,
 * cli.md §2, DEC-0272). They outlive any build: `smoke` and `check-login` read a stage's record
 * after other stages of the same app were built or deployed.
 */
const STAGE_RECORDS_DIR = "stages"; // as `deployRecordPath` (cli/commands/smoke.ts)

/** Removes the previous build output in `outDir`, keeping the stages' deploy records. */
function clearBuildOutput(outDir: string): void {
  if (!existsSync(outDir)) return;
  for (const name of readdirSync(outDir)) {
    if (name !== STAGE_RECORDS_DIR) rmSync(join(outDir, name), { recursive: true, force: true });
  }
}

export async function buildApp(options: BuildOptions): Promise<BuildResult> {
  const appDir = resolve(options.appDir);
  const { defined, exportName } = await loadAppModule(appDir);
  const definition = defined.definition;
  checkSecretDeclarations(definition.secrets);
  checkSchedules(definition.schedules);
  checkAppRoutes(definition);
  const authMode = authModeOf(definition);
  checkHeadersOption(definition.headers);
  const deployment = createDeployment({ app: definition.name, stage: options.stage, target: options.target });
  const resolved = resolveStageConfig(deployment, { config: definition.config, secrets: declaredSecretNames(definition.secrets), schedules: Object.keys(definition.schedules ?? {}) }, nodeFileReader(appDir));

  const outDir = join(appDir, BUILD_DIR, options.target);
  clearBuildOutput(outDir);
  mkdirSync(outDir, { recursive: true });
  const configModule = join(outDir, "config.mjs");
  writeFileSync(configModule, generateConfigModule(resolved));
  const entry = join(outDir, "entry.mjs");
  writeFileSync(
    entry,
    entrySource({
      deployment,
      appImport: importPath(outDir, join(appDir, APP_ENTRY)),
      exportName,
      configImport: "./config.mjs",
      runtimeImport: options.runtimeImport ?? `${PACKAGE_NAME}/targets/${options.target}`,
      authMode,
    }),
  );
  const bundle = join(outDir, "worker.js");
  const { modules } = await bundleWorker(entry, bundle);
  const disallowed = disallowedNodeModules(readFileSync(bundle, "utf8"));
  if (disallowed.length > 0) {
    throw new FrameworkError(
      "CORE.MISCONFIGURED",
      `the Worker bundle references Node.js modules a Worker may not use: ${disallowed.join(", ")}; only ${ALLOWED_NODE_MODULES.join(" and ")} are allowed (CF-REQ-003)`,
    );
  }
  const sdks = providerSdksIn(readFileSync(bundle, "utf8"), modules);
  if (sdks.length > 0) {
    throw new FrameworkError(
      "CORE.MISCONFIGURED",
      `the Worker bundle contains a provider SDK: ${sdks.join(", ")}; app code uses the framework's APIs, and a package that brings in a provider SDK cannot be used (CF-REQ-003, DEC-0554)`,
    );
  }
  let wranglerConfig: string | undefined;
  if (options.target === "local") {
    wranglerConfig = join(outDir, "wrangler.jsonc");
    writeFileSync(wranglerConfig, localWranglerConfig(deployment));
  }
  const crons = options.target === "local" ? [] : distinctCrons(stageCrons(definition.schedules, resolved.schedules));
  return {
    deployment,
    resolved,
    outDir,
    entry,
    configModule,
    bundle,
    crons,
    modules,
    authMode,
    generatedSecrets: generatedSecrets(definition.secrets),
    ...(wranglerConfig === undefined ? {} : { wranglerConfig }),
    ...(definition.headers === undefined ? {} : { headers: definition.headers }),
  };
}
