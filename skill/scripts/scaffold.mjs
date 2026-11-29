// Scaffolder core (SKILL-REQ-005, E2E-001). `scaffold` (the CLI next to this file) packs the
// framework and calls this; tests call it with a fixture template and a fake install step.
// It writes the template the way the starter does (`writeTemplate`, DEC-0810, DEC-0818), so its
// `--force` keeps every existing file and merges package.json, the settings and the ignore list.
// This script is repository-only (never copied into an app), so it may import from the repository.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { FRAMEWORK_PACKAGE, TYPE_MODULE_WARNING, writeTemplate } from "../../packages/create-prototype-app/lib/create.mjs";

export { FRAMEWORK_PACKAGE, TYPE_MODULE_WARNING };

/**
 * Copy the template into `target`, point the framework dependency at the `npm pack` tarball
 * (copied into `<target>/vendor/`), then run `install(target)`.
 * Refuses, before writing anything, when `target` exists and is not empty, unless `force`. With
 * `force`, every file already there is kept (the tarball too) and only missing files are added;
 * an existing package.json, `.claude/settings.json` and `.gitignore` are merged, the user's values
 * winning (DEC-0818), and a template dependency the user already lists is not added (DEC-0820).
 * Returns the files skipped because they existed, the merged ones, the kept dependencies, and
 * whether a merged package.json lacks the template's "type": "module" (not added, DEC-0820).
 *
 * @param {{ target: string, templateDir: string, tarball: string, version: string,
 *           install: (dir: string) => void | Promise<void>, force?: boolean }} options
 * @returns {Promise<{ skipped: string[], merged: string[], keptDependencies: string[], typeModuleMissing: boolean }>}
 */
export async function scaffold({ target, templateDir, tarball, version, install, force = false }) {
  const pinned = JSON.parse(readFileSync(join(templateDir, "package.json"), "utf8")).dependencies?.[FRAMEWORK_PACKAGE];
  if (pinned !== version) {
    throw new Error(
      `framework tarball version ${version} does not match the template's exact pin ${pinned} of ${FRAMEWORK_PACKAGE}`,
    );
  }
  if (!force && existsSync(target) && readdirSync(target).length > 0) {
    throw new Error(
      `target directory ${target} is not empty; nothing was changed. Choose an empty directory, or pass --force to add the template's missing files (existing files are kept).`,
    );
  }

  const tgz = basename(tarball);
  const { skipped, merged, keptDependencies, typeModuleMissing } = writeTemplate({ dir: target, templateDir, frameworkSpec: `file:vendor/${tgz}` });
  const vendored = join("vendor", tgz);
  if (existsSync(join(target, vendored))) skipped.push(vendored.split("\\").join("/"));
  else {
    mkdirSync(join(target, "vendor"), { recursive: true });
    cpSync(tarball, join(target, vendored));
  }

  await install(target);
  return { skipped: skipped.sort(), merged, keptDependencies, typeModuleMissing };
}
