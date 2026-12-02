/**
 * `doctor`: the read-only readiness check (PL-38; pairs P-22 r1, r6, P-13 r2, P-20 r2, P-05 r2;
 * DEC-0958, DEC-0960). It tells whether this checkout can support development and, for each
 * miss, which request fixes it. It changes nothing: it reads files and the environment, loads the
 * app's definition in memory (`loadAppInMemory`), and runs the app's own read-only check if it
 * declares one; it never writes, installs, deploys or creates anything, and never prints a
 * secret's value, a token or the proxy's address (CLI-REQ-004).
 *
 * Checks, in this order: Node (in PAR-111's range; a build without TypeScript type stripping is a
 * note), dependencies (every package of `package.json` installed), local secrets (`.dev.vars` holds
 * a value for every declared secret; generated ones are only a note, `dev` makes them), the e2e-ui
 * browser (the pinned Chromium's files, or the `APP_E2E_BROWSER` override, DEC-0872), cloud
 * credentials (where each setting comes from, DEC-0795), the proxy (DEC-0902), and the app's own
 * check (its `doctor:app` script, PAR-556's time limit; DEC-0960).
 *
 * Each finding is `ok`, `missing` (blocks work; its fix line names the request), `unchecked`
 * (could not be checked yet, with the reason) or `note`. Exit status 0 whatever it finds (the
 * report is the result, as with `version-check`); 2 on a usage mistake.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { declaredProxyOptions } from "../proxy.js";
import { dependenciesInstalled } from "../../provision/core/local-setup.js";
import { describeSource, readCloudflareSettings, SETTING_NAMES, type SettingName } from "../../provision/cloudflare/token-sources.js";
import { localSetNames } from "../../secrets/list-command.js";
import { DEV_GENERATED_SECRETS } from "../../secrets/local-names.js";
import { listLocalSecrets } from "../../secrets/local.js";
import { declaredSecretNames, generatedSecrets } from "../../secrets/names.js";
import type { SecretDeclaration } from "../../secrets/public.js";
import { BROWSER_OVERRIDE_VARIABLE, browserChoice, describeBrowser } from "../../testing/e2e-config.js";
import { parseOptions } from "../args.js";
import { EXIT, type Command } from "../io.js";
import { readDevVars } from "../../secrets/dev-vars.js";
import { redactSecrets, secretValuesOf } from "./relay-redact.js";
import { NODE_RANGE, nodeInRange, nodeRangeFinding } from "./versions.js";

type Environment = Readonly<Record<string, string | undefined>>;

/** The app's own read-only check (P-22 r6, DEC-0960): an npm script of the app. */
export const APP_CHECK_SCRIPT = "doctor:app";
/** The app's own setup steps (P-22 r6, DEC-0960), run by `setup` only. */
export const APP_SETUP_SCRIPT = "setup:app";
/** PAR-556: how long the app's own check may run before it counts as missing. */
export const APP_CHECK_TIMEOUT_MS = 60_000;
/** The lines of a failing app check's output that the report shows (its last ones). */
const APP_CHECK_LINES = 10;
/** The characters of each relayed line the report keeps. */
const APP_CHECK_LINE_LENGTH = 200;

/**
 * Every secret value `doctor` knows (DEC-0964): the environment's secret-named variables and proxy
 * userinfo, the Cloudflare settings from either source, and every value in `.dev.vars`.
 */
function knownSecretValues(appDir: string, deps: DoctorDeps): string[] {
  const settings = readCloudflareSettings(deps.env, deps.home === undefined ? {} : { home: deps.home });
  let devVars: string[] = [];
  try {
    devVars = Object.values(readDevVars(readFileSync(join(appDir, ".dev.vars"), "utf8")));
  } catch {
    devVars = [];
  }
  return [...secretValuesOf(deps.env), ...Object.values(settings.values), ...devVars];
}

export type ReadinessCheck = "node" | "dependencies" | "local secrets" | "e2e-ui browser" | "cloud credentials" | "proxy" | "app checks";
export type ReadinessStatus = "ok" | "missing" | "unchecked" | "note";

export interface ReadinessFinding {
  readonly check: ReadinessCheck;
  readonly status: ReadinessStatus;
  /** What was found; names, paths and sources only, never a value. */
  readonly detail: string;
  /** The request that fixes it (for `missing`, and for a `note` with something to do). */
  readonly fix?: string;
}

/** Where the pinned Chromium of the app's `@playwright/test` stands (file check only, `readiness-browser.ts`). */
export type PinnedBrowser = { readonly kind: "no-playwright" } | { readonly kind: "unknown"; readonly reason: string } | { readonly kind: "found"; readonly installed: boolean; readonly version?: string };

export interface AppCheckRun {
  readonly code: number | null;
  /** Its standard output and error, together. */
  readonly output: string;
  readonly timedOut: boolean;
}

export interface DoctorDeps {
  readonly env: Environment;
  /** The home directory the secrets file's default path is under (default: the user's). */
  readonly home?: string;
  nodeVersion(): string;
  /** Whether this Node strips TypeScript types itself (`process.features.typescript`). */
  nodeTypeScript(): boolean;
  /** The app's declared secrets, loaded without writing anything (default: `loadAppInMemory`). */
  declaredSecrets(appDir: string): Promise<readonly SecretDeclaration[]>;
  pinnedBrowser(appDir: string): PinnedBrowser;
  /** Whether `path` is a file this user may execute. */
  isExecutable(path: string): boolean;
  /** Runs the app's check `command` in `appDir` (PAR-556's limit), its output captured. */
  runAppCheck(appDir: string, command: string): Promise<AppCheckRun>;
}

/** The request that runs the framework's setup (DEC-0959): it writes only inside the app. */
export const SETUP_REQUEST = "`npm run setup`";
/** The request that installs the pinned browser, outside the app (DEC-0959). */
export const BROWSER_INSTALL_REQUEST = "`npm run setup -- --install-browser`";

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

/** The app's package.json, or undefined when there is none or it cannot be parsed. */
export function readPackageJson(appDir: string): PackageJson | undefined {
  try {
    return JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as PackageJson;
  } catch {
    return undefined;
  }
}

function nodeFindings(deps: DoctorDeps): ReadinessFinding[] {
  const v = deps.nodeVersion().replace(/^v/, "");
  const out: ReadinessFinding[] = nodeInRange(v)
    ? [{ check: "node", status: "ok", detail: `Node ${v}, in the supported range ${NODE_RANGE}` }]
    : [{ check: "node", status: "missing", detail: nodeRangeFinding(v) ?? `Node ${v} is outside ${NODE_RANGE}`, fix: "outside the app: the user installs a Node in the range (setup never changes Node)" }];
  if (!deps.nodeTypeScript()) {
    out.push({
      check: "node",
      status: "note",
      detail:
        "this Node build cannot run TypeScript files itself (process.features.typescript is false, as in some Linux distributions' packages; official Node 22 builds from 22.18.0 can). The framework's commands do not need it, but a tool that runs a .ts file with plain `node` fails here.",
    });
  }
  return out;
}

function missingPackages(appDir: string, pkg: PackageJson): string[] {
  const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
  return names.filter((name) => !dependenciesInstalled(appDir, { dependencies: { [name]: "*" } }));
}

function list(names: readonly string[], max = 5): string {
  return names.length <= max ? names.join(", ") : `${names.slice(0, max).join(", ")} and ${String(names.length - max)} more`;
}

async function secretFindings(appDir: string, deps: DoctorDeps): Promise<ReadinessFinding[]> {
  let declared: readonly SecretDeclaration[];
  try {
    declared = await deps.declaredSecrets(appDir);
  } catch (error) {
    return [{ check: "local secrets", status: "unchecked", detail: `the app's declared secrets could not be read: ${message(error)}` }];
  }
  const set = localSetNames(declared, await listLocalSecrets(appDir));
  const generated = new Set([...DEV_GENERATED_SECRETS, ...generatedSecrets(declared).map((g) => g.name)]);
  const plain = declaredSecretNames(declared).filter((n) => !generated.has(n) && !set.has(n));
  const toGenerate = [...declaredSecretNames(declared), ...DEV_GENERATED_SECRETS].filter((n, i, all) => all.indexOf(n) === i && generated.has(n) && !set.has(n));
  const out: ReadinessFinding[] = [];
  if (plain.length > 0) {
    out.push({
      check: "local secrets",
      status: "missing",
      detail: `no local value in .dev.vars for ${list(plain, 20)}`,
      fix: `${SETUP_REQUEST} sets a random local value for each; for a real key of an outside service, the user runs ${plain.map((n) => `\`npm run secrets -- set ${n} --target local --stage local\``).join(", ")} (value on standard input)`,
    });
  }
  if (toGenerate.length > 0) {
    out.push({ check: "local secrets", status: "note", detail: `no local value yet for the generated ${list(toGenerate, 20)}: dev generates them on its next start (or ${SETUP_REQUEST} now)` });
  }
  if (out.length === 0) out.push({ check: "local secrets", status: "ok", detail: "every declared and framework secret has a local value in .dev.vars (values are never shown)" });
  return out;
}

function browserFindingOf(appDir: string, deps: DoctorDeps): ReadinessFinding {
  const choice = browserChoice(deps.env);
  if (choice.kind === "executable") {
    return deps.isExecutable(choice.executablePath)
      ? { check: "e2e-ui browser", status: "ok", detail: `${describeBrowser(choice).replace(/^e2e-ui browser: /, "")}; e2e-ui runs report it` }
      : {
          check: "e2e-ui browser",
          status: "missing",
          detail: `${BROWSER_OVERRIDE_VARIABLE} names ${choice.executablePath}, which is not an executable file`,
          fix: `set ${BROWSER_OVERRIDE_VARIABLE} to a Chromium-based browser's executable that exists, or unset it to use the pinned Chromium`,
        };
  }
  if (choice.kind === "channel") {
    return { check: "e2e-ui browser", status: "note", detail: `${describeBrowser(choice).replace(/^e2e-ui browser: /, "")}: this check does not launch it; the e2e-ui run's browser check does` };
  }
  const pinned = deps.pinnedBrowser(appDir);
  switch (pinned.kind) {
    case "no-playwright":
      return { check: "e2e-ui browser", status: "note", detail: "the app has no @playwright/test installed, so it has no e2e-ui tests to run" };
    case "unknown":
      return { check: "e2e-ui browser", status: "unchecked", detail: `the pinned Chromium could not be located: ${pinned.reason}` };
    case "found": {
      const which = `the pinned Chromium${pinned.version === undefined ? "" : ` ${pinned.version}`} of @playwright/test`;
      return pinned.installed
        ? { check: "e2e-ui browser", status: "ok", detail: `${which} is installed (its full and headless builds; the e2e-ui run's browser check launches it)` }
        : {
            check: "e2e-ui browser",
            status: "missing",
            detail: `${which} is not installed; only e2e-ui tests need it (verify's e2e-api tests do not)`,
            fix: `outside the app, only with the user's yes: ${BROWSER_INSTALL_REQUEST} (it downloads Chromium into this machine's browser cache); or set ${BROWSER_OVERRIDE_VARIABLE} to a Chromium-based browser already on this machine`,
          };
    }
  }
}

/** The e2e-ui browser's finding alone (`setup` uses it to decide on the browser install). */
export function browserFinding(appDir: string, deps: DoctorDeps): ReadinessFinding {
  return browserFindingOf(appDir, deps);
}

function cloudFinding(appDir: string, deps: DoctorDeps): ReadinessFinding[] {
  const settings = readCloudflareSettings(deps.env, { ...(deps.home === undefined ? {} : { home: deps.home }), projectDir: appDir });
  const missing = SETTING_NAMES.filter((n: SettingName) => settings.sources[n] === undefined);
  const where = SETTING_NAMES.filter((n) => settings.sources[n] !== undefined).map((n) => `${n} from ${describeSource(settings, n)}`);
  const out: ReadinessFinding[] =
    missing.length === 0
      ? [{ check: "cloud credentials", status: "ok", detail: `${where.join("; ")} (values are never shown)` }]
      : [
          {
            check: "cloud credentials",
            status: "note",
            detail: `${missing.join(" and ")} not set (looked in the environment and ${settings.filePath})${where.length > 0 ? `; ${where.join("; ")}` : ""}. Only cloud commands (deploy, smoke on a stage, …) need them; local work does not`,
            fix: "the owner's Cloudflare setup, `npm run cloudflare-setup` (owner-tasks.md §2); not part of setup",
          },
        ];
  for (const notice of settings.notices) out.push({ check: "cloud credentials", status: "note", detail: notice });
  return out;
}

function proxyFinding(env: Environment): ReadinessFinding {
  const blank = (v: string | undefined): boolean => (v ?? "").trim() === "";
  if (declaredProxyOptions(env) !== undefined) {
    const name = blank(env.HTTPS_PROXY) ? "https_proxy" : "HTTPS_PROXY";
    return { check: "proxy", status: "ok", detail: `an HTTPS proxy is declared (${name}; its address is not shown), used automatically by every command and its Node child processes; the NO_PROXY hosts and localhost go direct` };
  }
  const http = ["HTTP_PROXY", "http_proxy"].find((n) => !blank(env[n]));
  if (http !== undefined) {
    return { check: "proxy", status: "note", detail: `only an HTTP proxy is declared (${http}); HTTPS requests go direct`, fix: "if this machine reaches the internet only through a proxy, the user sets HTTPS_PROXY" };
  }
  return { check: "proxy", status: "ok", detail: "no HTTPS proxy is declared: commands connect directly" };
}

async function appCheckFinding(appDir: string, pkg: PackageJson, deps: DoctorDeps): Promise<ReadinessFinding> {
  const command = pkg.scripts?.[APP_CHECK_SCRIPT];
  if (command === undefined || command.trim() === "") {
    return { check: "app checks", status: "note", detail: `the app declares none (an app adds its own read-only checks as a \`${APP_CHECK_SCRIPT}\` script)` };
  }
  let run: AppCheckRun;
  try {
    run = await deps.runAppCheck(appDir, command);
  } catch (error) {
    run = { code: null, output: message(error), timedOut: false };
  }
  if (run.code === 0 && !run.timedOut) return { check: "app checks", status: "ok", detail: `\`${APP_CHECK_SCRIPT}\` passed` };
  const known = knownSecretValues(appDir, deps);
  // Masked on the whole text first (a multi-line secret), then line by line after the cut (DEC-0966).
  const lines = redactSecrets(run.output, known)
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .slice(-APP_CHECK_LINES)
    .map((l) => redactSecrets(l, known))
    .map((l) => (l.length > APP_CHECK_LINE_LENGTH ? `${l.slice(0, APP_CHECK_LINE_LENGTH)}…` : l));
  const why = run.timedOut ? `did not finish within ${String(APP_CHECK_TIMEOUT_MS / 1000)} s (PAR-556)` : `failed (exit ${run.code === null ? "unknown" : String(run.code)})`;
  const hasSetup = (pkg.scripts?.[APP_SETUP_SCRIPT] ?? "").trim() !== "";
  return {
    check: "app checks",
    status: "missing",
    detail: [`\`${APP_CHECK_SCRIPT}\` ${why}${lines.length > 0 ? "; its last output:" : ""}`, ...lines.map((l) => `| ${l}`)].join("\n"),
    fix: hasSetup ? `${SETUP_REQUEST} (it runs the app's \`${APP_SETUP_SCRIPT}\`), or what the check's output says` : "what the check's output says",
  };
}

/** Every check's findings for the app in `appDir`, in the report's order. Changes nothing. */
export async function readiness(appDir: string, deps: DoctorDeps): Promise<ReadinessFinding[]> {
  const out: ReadinessFinding[] = [...nodeFindings(deps)];
  const pkg = existsSync(join(appDir, "package.json")) ? readPackageJson(appDir) : undefined;
  let installed = false;
  if (pkg === undefined) {
    out.push({ check: "dependencies", status: "missing", detail: `no package.json in ${appDir} (or it is not valid JSON): run doctor in the app's folder`, fix: "run it again in the app's folder" });
  } else {
    const missing = missingPackages(appDir, pkg);
    installed = missing.length === 0;
    out.push(
      installed
        ? { check: "dependencies", status: "ok", detail: "every package of package.json is installed" }
        : { check: "dependencies", status: "missing", detail: `not installed: ${list(missing)}`, fix: `${SETUP_REQUEST} (it runs npm install; writes only inside the app)` },
    );
  }
  const waiting = "not checked until the dependencies are installed";
  out.push(...(installed ? await secretFindings(appDir, deps) : [{ check: "local secrets" as const, status: "unchecked" as const, detail: waiting }]));
  out.push(browserFindingOf(appDir, deps));
  out.push(...cloudFinding(appDir, deps));
  out.push(proxyFinding(deps.env));
  out.push(installed && pkg !== undefined ? await appCheckFinding(appDir, pkg, deps) : { check: "app checks", status: "unchecked", detail: waiting });
  return out;
}

/** True when nothing is missing or unchecked. */
export function isReady(findings: readonly ReadinessFinding[]): boolean {
  return findings.every((f) => f.status === "ok" || f.status === "note");
}

/** The report: one line per finding (status, check, detail), a fix line under it, and the verdict. */
export function readinessReport(findings: readonly ReadinessFinding[]): string {
  const indent = " ".repeat(2 + 10 + 19);
  const lines = findings.flatMap((f) => {
    const [first = "", ...rest] = f.detail.split("\n");
    return [`  ${f.status.padEnd(10)}${f.check.padEnd(19)}${first}`, ...rest.map((l) => `${indent}${l}`), ...(f.fix === undefined ? [] : [`${indent}fix: ${f.fix}`])];
  });
  const missing = findings.filter((f) => f.status === "missing").length;
  const unchecked = findings.filter((f) => f.status === "unchecked").length;
  const verdict = isReady(findings)
    ? "Ready: nothing is missing."
    : `Not ready: ${String(missing)} missing, ${String(unchecked)} not checked. Ask the user before running any fix: ${SETUP_REQUEST} writes only inside the app; installing the browser or changing Node changes this machine and needs its own yes.`;
  return `${lines.join("\n")}\n${verdict}\n`;
}

export function doctorCommand(deps: DoctorDeps): Command {
  return async (args, io) => {
    parseOptions(args, []);
    const findings = await readiness(io.cwd, deps);
    io.stdout(`doctor: is this checkout ready for work? (read-only: it changes nothing and never shows a secret's value)\n${readinessReport(findings)}`);
    return EXIT.ok;
  };
}
