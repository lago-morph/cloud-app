/**
 * The real dependencies of `doctor` and `setup` (PL-38, PL-39; DEC-0958, DEC-0959): what each reads
 * or runs on this machine. Loaded only when one of the two commands runs.
 */
import { accessSync, constants, statSync } from "node:fs";
import { loadAppInMemory } from "../../build/load.js";
import { runLocalSetup } from "../../provision/core/local-setup.js";
import type { Command } from "../io.js";
import { runAppScript } from "./app-scripts.js";
import { APP_CHECK_TIMEOUT_MS, browserFinding, doctorCommand, readiness, type DoctorDeps } from "./doctor.js";
import { pinnedChromium } from "./readiness-browser.js";
import { installPinnedBrowser, setupCommand } from "./setup.js";

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The readiness check's reads, on this process's environment and Node. */
export function doctorDeps(env: Readonly<Record<string, string | undefined>> = process.env): DoctorDeps {
  return {
    env,
    nodeVersion: () => process.versions.node,
    nodeTypeScript: () => Boolean((process.features as { typescript?: unknown }).typescript),
    declaredSecrets: async (appDir) => (await loadAppInMemory(appDir)).definition.secrets,
    pinnedBrowser: pinnedChromium,
    isExecutable,
    runAppCheck: (appDir, command) => runAppScript(appDir, command, { timeoutMs: APP_CHECK_TIMEOUT_MS, env }),
  };
}

export function doctorBinding(): Command {
  return doctorCommand(doctorDeps());
}

export function setupBinding(): Command {
  const deps = doctorDeps();
  return setupCommand({
    env: deps.env,
    localSetup: (appDir) => runLocalSetup(appDir),
    runAppSetup: async (appDir, command) => (await runAppScript(appDir, command, { inherit: true, env: deps.env })).code,
    browser: (appDir) => browserFinding(appDir, deps),
    installBrowser: installPinnedBrowser,
    readiness: (appDir) => readiness(appDir, deps),
  });
}
