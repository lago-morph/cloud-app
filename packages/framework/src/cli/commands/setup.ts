/**
 * `setup [--install-browser]`: the one explicit, repeatable setup of a checkout (PL-39; pairs
 * P-22 r2, r3, r6, P-05; DEC-0959, DEC-0960). It runs only when asked, and writes only inside the
 * app:
 * 1. the local setup (`runLocalSetup`): dependencies (`npm install` when a package is missing), a
 *    random local value in `.dev.vars` for every declared and framework secret that has none, and
 *    the old settings file's git-ignore line;
 * 2. the app's own setup steps, its `setup:app` script, when it has one (DEC-0960);
 * 3. outside the app, each only with its own flag: the pinned Chromium for e2e-ui
 *    (`--install-browser`: `npm exec --no -- playwright install chromium`, which writes to the
 *    machine's browser cache). Without the flag, a missing browser is listed with its request and
 *    nothing is installed; with an `APP_E2E_BROWSER` override, nothing is ever installed;
 * 4. the readiness report (`doctor`'s), so the user sees what is still missing.
 * Every step does only what is missing, so running it again is safe. Exit status 1 when npm
 * install, the local secrets, the app's setup or the browser install failed (the other steps still
 * run); a git warning never fails it (CLI-REQ-006); 2 on a usage mistake. No output shows a value.
 */
import { spawn } from "node:child_process";
import type { LocalSetupOutcome } from "../../provision/core/local-setup.js";
import { BROWSER_OVERRIDE_VARIABLE, browserChoice } from "../../testing/e2e-config.js";
import { UsageError } from "../args.js";
import { EXIT, type Command } from "../io.js";
import { APP_SETUP_SCRIPT, BROWSER_INSTALL_REQUEST, readinessReport, readPackageJson, type ReadinessFinding } from "./doctor.js";

type Environment = Readonly<Record<string, string | undefined>>;

/** The only option: the browser install, outside the app (DEC-0959). */
export const INSTALL_BROWSER_FLAG = "--install-browser";
/** What `--install-browser` runs, in the app's folder (the same command e2e-ui's failure names, DEC-0873). */
export const BROWSER_INSTALL_COMMAND = "npm exec --no -- playwright install chromium";

export interface SetupDeps {
  readonly env: Environment;
  /** The framework's local setup (default: `runLocalSetup`). */
  localSetup(appDir: string): Promise<readonly LocalSetupOutcome[]>;
  /** Runs the app's `setup:app` command, its output shown; resolves to its exit status. */
  runAppSetup(appDir: string, command: string): Promise<number | null>;
  /** The e2e-ui browser's readiness finding (default: `doctor`'s). */
  browser(appDir: string): ReadinessFinding;
  /** Installs the pinned Chromium (default: `BROWSER_INSTALL_COMMAND`, output shown). */
  installBrowser(appDir: string): Promise<void>;
  /** The readiness findings for the closing report (default: `doctor`'s). */
  readiness(appDir: string): Promise<readonly ReadinessFinding[]>;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function parseSetupArgs(args: readonly string[]): { installBrowser: boolean } {
  let installBrowser = false;
  for (const arg of args) {
    if (arg !== INSTALL_BROWSER_FLAG) throw new UsageError(`unknown option or argument; accepted: ${INSTALL_BROWSER_FLAG}`);
    if (installBrowser) throw new UsageError(`${INSTALL_BROWSER_FLAG} is given more than once`);
    installBrowser = true;
  }
  return { installBrowser };
}

/** The default browser install: `npm exec --no -- playwright install chromium` in `appDir`, output shown. */
export function installPinnedBrowser(appDir: string): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn("npm", ["exec", "--no", "--", "playwright", "install", "chromium"], { cwd: appDir, stdio: "inherit", shell: process.platform === "win32" });
    child.on("error", fail);
    child.on("exit", (code) => (code === 0 ? done() : fail(new Error(`${BROWSER_INSTALL_COMMAND} exited with status ${code ?? "unknown"}`))));
  });
}

export function setupCommand(deps: SetupDeps): Command {
  return async (args, io) => {
    const { installBrowser } = parseSetupArgs(args);
    const say = (line: string): void => io.stdout(`${line}\n`);
    let failed = false;
    say("setup: this checkout's setup (it writes only inside the app, apart from npm's own cache and logs; anything else outside it needs its own flag)");

    for (const outcome of await deps.localSetup(io.cwd)) {
      say(`setup (${outcome.step}): ${outcome.result === "already" ? "already done" : (outcome.message ?? "done")}`);
      if (outcome.result === "warned" && outcome.step !== "gitignore") failed = true;
    }

    const appSetup = (readPackageJson(io.cwd)?.scripts?.[APP_SETUP_SCRIPT] ?? "").trim();
    if (appSetup === "") say(`setup (app): the app declares no setup steps (an app adds its own as a \`${APP_SETUP_SCRIPT}\` script)`);
    else {
      say(`setup (app): running ${APP_SETUP_SCRIPT}: ${appSetup}`);
      const code = await deps.runAppSetup(io.cwd, appSetup).catch((error: unknown) => (say(`setup (app): ${message(error)}`), null));
      if (code === 0) say(`setup (app): ran ${APP_SETUP_SCRIPT}`);
      else {
        failed = true;
        say(`setup (app): ${APP_SETUP_SCRIPT} failed (exit ${code === null ? "unknown" : String(code)})`);
      }
    }

    const where = "setup (browser, outside the app)";
    const pinned = browserChoice(deps.env).kind === "pinned";
    const browser = deps.browser(io.cwd);
    if (!pinned) {
      if (installBrowser) say(`${where}: nothing to install: ${BROWSER_OVERRIDE_VARIABLE} is set, so e2e-ui uses that browser (${browser.detail})`);
    } else if (browser.status === "missing") {
      if (installBrowser) {
        say(`${where}: installing the pinned Chromium into this machine's browser cache: ${BROWSER_INSTALL_COMMAND}`);
        try {
          await deps.installBrowser(io.cwd);
          say(`${where}: installed the pinned Chromium`);
        } catch (error) {
          failed = true;
          say(`${where}: the install failed: ${message(error)}`);
        }
      } else {
        say(
          `${where}: not done. ${browser.detail}. Installing it changes this machine's browser cache, so it needs the user's yes and its own flag: ${BROWSER_INSTALL_REQUEST}. Or set ${BROWSER_OVERRIDE_VARIABLE} to a Chromium-based browser already on this machine.`,
        );
      }
    } else if (installBrowser) {
      say(`${where}: nothing to install: ${browser.detail}`);
    }

    io.stdout(`setup: readiness now:\n${readinessReport(await deps.readiness(io.cwd))}`);
    return failed ? EXIT.failed : EXIT.ok;
  };
}
