/**
 * The local commands bound to the framework's real components. Each binding imports its
 * components when the command runs, so one command never loads another's tooling (the build
 * does not load ESLint, `secrets set` does not load the migration checker).
 */
import { join } from "node:path";
import type { ProcessEnvironment } from "./commands/smoke-cloud.js";
import type { Command } from "./io.js";

const lazy =
  (load: () => Promise<Command>): Command =>
  async (args, io) =>
    (await load())(args, io);

export const buildBinding: Command = lazy(async () => {
  const [{ buildCommand }, { buildApp }] = await Promise.all([import("./commands/build.js"), import("../build/build.js")]);
  return buildCommand({ buildApp });
});

export const generateMigrationBinding: Command = lazy(async () => {
  const [{ generateMigrationCommand }, { loadApp }, { generateAppMigrations }] = await Promise.all([
    import("./commands/generate-migration.js"),
    import("../build/load.js"),
    import("../mig/generate.js"),
  ]);
  return generateMigrationCommand({
    loadTables: async (appDir) => (await loadApp(appDir)).definition.tables,
    generate: async (appDir, tables, name) => {
      const result = await generateAppMigrations(appDir, tables, name);
      return result.status === "created" ? { status: "created", files: result.files.map((f) => join(appDir, "migrations", f)) } : result;
    },
  });
});

export const resetLocalBinding: Command = lazy(async () => (await import("./commands/reset-local.js")).resetLocalCommand());

/**
 * A command loaded when it runs whose Cloudflare form (`--target cloudflare`) is built with the
 * environment merged with the secrets file, after the sources' notices and the old file's git
 * warnings are printed (DEC-0795; DEC-0572). Every command that reaches Cloudflare is bound through it.
 */
export const cloud =
  (name: string, load: (env: ProcessEnvironment) => Promise<Command>): Command =>
  async (args, io) =>
    (await import("./cloudflare-settings.js")).withCloudflareSettings(name, load, process.env)(args, io);

export const secretsBinding: Command = cloud("secrets", async (env) => {
  const [{ secretsCommand }, { loadApp }, { setLocalSecret, listLocalSecrets }, { cloudSecretsBinding }, { authModeOf }] = await Promise.all([
    import("./commands/secrets.js"),
    import("../build/load.js"),
    import("../secrets/local.js"),
    import("./commands/secrets-cloud.js"),
    import("../core/routes.js"),
  ]);
  // One load per app directory: `secrets list` reads both the declarations and the sign-in mode.
  const loaded = new Map<string, ReturnType<typeof loadApp>>();
  const load = (appDir: string): ReturnType<typeof loadApp> => {
    const known = loaded.get(appDir);
    if (known !== undefined) return known;
    const loading = loadApp(appDir);
    loaded.set(appDir, loading);
    return loading;
  };
  return secretsCommand({
    loadDeclaredSecrets: async (appDir) => (await load(appDir)).definition.secrets,
    loadAuthMode: async (appDir) => authModeOf((await load(appDir)).definition),
    setLocalSecret,
    listLocalSecrets,
    cloud: cloudSecretsBinding(env),
  });
});

export const verifyBinding: Command = lazy(async () => {
  const [{ verifyCommand }, check, { typeCheckApp }, { installedZodVersion, ZOD_VERSION }, { runAppTests }, git] = await Promise.all([
    import("./commands/verify.js"),
    import("../check/public.js"),
    import("./verify/type-check.js"),
    import("./verify/zod-version.js"),
    import("./verify/tests.js"),
    import("../provision/cloudflare/git-safety.js"),
  ]);
  return verifyCommand({
    typeCheck: typeCheckApp,
    portabilityRules: check.runPortabilityRules,
    migrationChecker: check.runMigrationChecker,
    zodVersion: async (appDir) => ({ expected: ZOD_VERSION, installed: installedZodVersion(appDir) }),
    runTests: runAppTests,
    gitSafetyWarnings: (appDir) => git.commandGitSafetyWarnings(git.inspectGitSafety(appDir)),
  });
});

/** `test` (CLI-REQ-008, DEC-0862): a subset run with `verify`'s test runner; loads neither ESLint nor tsc. */
export const testBinding: Command = lazy(async () => {
  const [{ testCommand }, { runAppTests }, { statSync }] = await Promise.all([import("./commands/test.js"), import("./verify/tests.js"), import("node:fs")]);
  return testCommand({
    runTests: runAppTests,
    pathKind: (path) => {
      const stat = statSync(path, { throwIfNoEntry: false });
      return stat === undefined ? undefined : stat.isDirectory() ? "directory" : "file";
    },
  });
});

export const devBinding: Command = lazy(async () => (await import("./commands/dev.js")).devBinding());

/** `run-schedule <name>` (DEC-0889): one run of a scheduled job in the running `dev` server. */
export const runScheduleBinding: Command = lazy(async () => (await import("./commands/run-schedule.js")).runScheduleBinding());

/** `version-check` and `upgrade` (plan-setup-wizard §4.8a; DEC-0594, DEC-0595). */
export const versionCheckBinding: Command = lazy(async () => (await import("./commands/version-check.js")).versionCheckBinding());
export const upgradeBinding: Command = lazy(async () => (await import("./commands/upgrade.js")).upgradeBinding());

/** `doctor` (PL-38; DEC-0958): the read-only readiness check, with the real reads (`readiness-wiring.ts`). */
export const doctorBinding: Command = lazy(async () => (await import("./commands/readiness-wiring.js")).doctorBinding());
/** `setup [--install-browser]` (PL-39; DEC-0959): the explicit setup, built on `runLocalSetup`. */
export const setupBinding: Command = lazy(async () => (await import("./commands/readiness-wiring.js")).setupBinding());

/** `cloudflare-setup` (plan-setup-wizard §4.3; DEC-0584): it has no `--target` and reads the credential itself (DEC-0795), after the local setup. */
export const cloudflareSetupBinding: Command = lazy(async () => (await import("./commands/cloudflare-setup.js")).cloudflareSetupBinding());
