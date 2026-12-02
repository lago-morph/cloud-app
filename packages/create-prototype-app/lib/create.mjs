// Core of `npm create @lago-morph/prototype-app`: copy the template app into a new folder, give it
// its own name, pin the framework at the published version, and add the Claude Code skill; then
// the git repository and its first commit, around the framework's local setup (plan-setup-wizard §3.1).
// Node built-ins only: the package has no runtime dependencies.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

export const FRAMEWORK_PACKAGE = "@lago-morph/prototype-framework";

/** Where the skill goes in a new app: a project skill Claude Code loads from the app's folder. */
export const SKILL_TARGET = join(".claude", "skills", "prototype-framework");

/** App names: lowercase letters and digits, at most 20 characters (PAR-290). */
export const APP_NAME = /^[a-z0-9]{1,20}$/;

/**
 * The app-name rule with its reason (PAR-290, DEC-0331; PL-35 (a), DEC-0894), as the starter
 * states it when it refuses a name.
 */
export const APP_NAME_RULE =
  "use 1 to 20 lowercase letters and digits, no dashes: cloud resources are named <app>-<stage> and stage names may contain dashes, so a dash in an app name could give two apps the same resource names";

/**
 * Never copied: dependencies, build output, local state, dev-only secrets and test output
 * (the template's own .gitignore), and the skill's repository-only scripts.
 */
export const SKIP = new Set([
  "node_modules",
  "dist",
  ".framework",
  ".wrangler",
  ".logs",
  ".dev.vars",
  "test-results",
  "playwright-report",
  "blob-report",
]);

/** The skill's parts a new app gets: everything but the repository's scaffolder and its tests. */
export const SKILL_SKIP = new Set([...SKIP, "scripts", ".keep", ".claude-plugin"]);

/** Copy `from` into `to`, leaving out any path with a part in `skip`. */
export function copyTree(from, to, skip) {
  cpSync(from, to, {
    recursive: true,
    force: true,
    filter: (src) => !relative(from, src).split(sep).some((part) => skip.has(part)),
  });
}

/** The user's Claude Code settings: with `force`, merged with the template's, never replaced (DEC-0810). */
export const SETTINGS_FILE = join(".claude", "settings.json");

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * `mine` with `theirs` merged in (DEC-0810): every key of `mine` keeps its value and its place;
 * a key only `theirs` has is added; where both hold an object they merge the same way, and where
 * both hold a list the result is `mine`'s items then each of `theirs`' not already there. Throws
 * naming the key when `theirs` holds an object or a list and `mine` holds something else there.
 */
export function mergeSettings(mine, theirs, path = "") {
  const out = { ...mine };
  for (const [key, value] of Object.entries(theirs)) {
    const at = path === "" ? key : `${path}.${key}`;
    if (!(key in mine)) out[key] = value;
    else if (Array.isArray(value)) {
      if (!Array.isArray(mine[key])) throw new Error(`${at} is not a list`);
      const seen = new Set(mine[key].map((x) => JSON.stringify(x)));
      out[key] = [...mine[key], ...value.filter((x) => !seen.has(JSON.stringify(x)) && seen.add(JSON.stringify(x)))];
    } else if (isObject(value)) {
      if (!isObject(mine[key])) throw new Error(`${at} is not an object`);
      out[key] = mergeSettings(mine[key], value, at);
    }
  }
  return out;
}

/**
 * The existing `.claude/settings.json` in `dir` merged with the template's (DEC-0810), or
 * undefined when `dir` has none. Throws, before anything is written, when the file is not a JSON
 * object or a template setting cannot be merged into it.
 */
function mergedSettingsFor(dir, templateDir) {
  const file = join(dir, SETTINGS_FILE);
  if (!existsSync(file)) return undefined;
  const stop = (why) => new Error(`${file} ${why}; nothing was changed. Fix or move the file, then run again.`);
  let mine;
  try {
    mine = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    mine = undefined;
  }
  if (!isObject(mine)) throw stop("is not a valid JSON object, so the template's settings cannot be merged into it");
  const template = join(templateDir, SETTINGS_FILE);
  if (!existsSync(template)) return undefined;
  try {
    return mergeSettings(mine, JSON.parse(readFileSync(template, "utf8")));
  } catch (error) {
    throw stop(`cannot take the template's settings: ${error.message}`);
  }
}

/**
 * `mine` (an ignore list) with each line of `theirs` that is not a blank, a comment or already in
 * `mine` appended once (DEC-0810). `mine` itself is kept as it is.
 */
export function mergeIgnore(mine, theirs) {
  const have = new Set(mine.split(/\r?\n/).map((l) => l.trim()));
  const add = theirs.split(/\r?\n/).filter((l) => l.trim() !== "" && !l.startsWith("#") && !have.has(l.trim()));
  if (add.length === 0) return mine;
  const sep = mine === "" || mine.endsWith("\n") ? "" : "\n";
  return `${mine}${sep}\n# Added by @lago-morph/create-prototype-app (the template's ignore list)\n${add.join("\n")}\n`;
}

/**
 * Copy each file of `from` that `to` does not have yet into `to` (DEC-0818), leaving out any path
 * with a part in `skip`; `rename` maps a top-level name in `from` to the name it gets in `to`.
 * A path that already exists in `to` in any form is never written: a file, or a template folder
 * whose place holds something other than a folder, is reported, unless `quiet` names it.
 * Returns the reported paths (`/`-separated, relative to `to`), sorted.
 */
export function copyMissing(from, to, skip, { rename = {}, quiet = new Set() } = {}) {
  const skipped = [];
  const walk = (rel) => {
    for (const entry of readdirSync(join(from, rel), { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const src = rel === "" ? entry.name : `${rel}/${entry.name}`;
      const dest = rel === "" ? (rename[entry.name] ?? entry.name) : src;
      const at = join(to, dest);
      let have;
      try {
        have = lstatSync(at);
      } catch {
        have = undefined;
      }
      if (entry.isDirectory()) {
        if (have === undefined) mkdirSync(at, { recursive: true });
        else if (!have.isDirectory()) {
          if (!quiet.has(dest)) skipped.push(dest);
          continue;
        }
        walk(src);
      } else if (have === undefined) cpSync(join(from, src), at);
      else if (!quiet.has(dest)) skipped.push(dest);
    }
  };
  mkdirSync(to, { recursive: true });
  walk("");
  return skipped.sort();
}

/** The package.json sections `--force` merges from the template into the user's (DEC-0818). */
export const PACKAGE_SECTIONS = ["dependencies", "devDependencies", "scripts"];

/** The package.json sections that list a dependency by name (DEC-0820). */
export const DEPENDENCY_SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

/** Every dependency name `pkg` lists in a DEPENDENCY_SECTIONS section that is an object. */
function listedNames(pkg) {
  return new Set(DEPENDENCY_SECTIONS.flatMap((key) => (isObject(pkg[key]) ? Object.keys(pkg[key]) : [])));
}

/**
 * The template dependencies (in `theirs`' `dependencies` and `devDependencies`) whose name `mine`
 * already lists in any of DEPENDENCY_SECTIONS, sorted (DEC-0820). `--force` adds none of them, so
 * `mine`'s entry and version stay the only ones.
 */
export function keptDependencies(mine, theirs) {
  const have = listedNames(mine);
  const wanted = ["dependencies", "devDependencies"].flatMap((key) => (isObject(theirs[key]) ? Object.keys(theirs[key]) : []));
  return [...new Set(wanted.filter((name) => have.has(name)))].sort();
}

/**
 * `mine` (a package.json) with the template's `theirs` merged in (DEC-0818): in each of
 * PACKAGE_SECTIONS, an entry only `theirs` has is added after `mine`'s; `mine`'s entries keep
 * their values and order; a section only `theirs` has is added whole; every other key of `mine`
 * is kept, and no other key of `theirs` is taken. A template dependency whose name `mine` lists in
 * any of DEPENDENCY_SECTIONS is not added, so no package is listed twice (DEC-0820). Throws naming
 * the section when `mine` holds something other than an object there.
 */
export function mergePackage(mine, theirs) {
  const out = { ...mine };
  const listed = listedNames(mine);
  for (const key of PACKAGE_SECTIONS) {
    if (!isObject(theirs[key])) continue;
    if (key in mine && !isObject(mine[key])) throw new Error(`${key} is not an object`);
    const own = isObject(mine[key]) ? mine[key] : {};
    const skip = (name) => Object.hasOwn(own, name) || (key !== "scripts" && listed.has(name));
    const extra = Object.fromEntries(Object.entries(theirs[key]).filter(([name]) => !skip(name)));
    if (!(key in mine) && Object.keys(extra).length === 0) continue;
    out[key] = { ...own, ...extra };
  }
  return out;
}

/**
 * The warning `--force` prints when the merged package.json lacks the template's `"type": "module"`
 * (DEC-0820). The field is never added: it would change how the user's existing .js files load.
 */
export const TYPE_MODULE_WARNING = [
  `Warning: this app is ES modules, but your package.json has no "type": "module", so the build may fail. Add this line to your package.json:`,
  `  "type": "module"`,
  `Adding it changes how your project's existing .js files load: Node then loads them as ES modules, not CommonJS (rename a CommonJS file to .cjs to keep it working).`,
].join("\n");

/**
 * What `--force` reports (DEC-0818, DEC-0820), the same for the starter and the repository
 * scaffolder: the merged files, each kept dependency and each skipped file (lines for standard
 * output), and the missing `"type": "module"` warning (lines for standard error).
 *
 * @param {{ merged: string[], keptDependencies: string[], skipped: string[], typeModuleMissing: boolean }} result
 * @returns {{ out: string[], err: string[] }}
 */
export function forceReport({ merged, keptDependencies, skipped, typeModuleMissing }) {
  const out = [];
  if (merged.length > 0) out.push(`Merged the template's entries into your ${merged.join(", ")} (your values kept).`);
  if (keptDependencies.length > 0) {
    out.push(`Kept ${keptDependencies.length} dependency(ies) your package.json already lists, without the template's entry:`);
    for (const name of keptDependencies) out.push(`  ${name}`);
  }
  if (skipped.length > 0) {
    out.push(`Kept ${skipped.length} existing file(s) as they were, without the template's version:`);
    for (const rel of skipped) out.push(`  ${rel}`);
  }
  return { out, err: typeModuleMissing ? [TYPE_MODULE_WARNING] : [] };
}

/**
 * The existing package.json in `dir` merged with `template` (DEC-0818), or undefined when `dir`
 * has none in any form. Throws, before anything is written, when the file is not a JSON object
 * (a broken symlink included) or a section cannot be merged.
 */
function mergedPackageFor(dir, template) {
  const file = join(dir, "package.json");
  // lstat, not existsSync: a symlink that points nowhere is there too, and must stop the run.
  try {
    lstatSync(file);
  } catch {
    return undefined;
  }
  const stop = (why) => new Error(`${file} ${why}; nothing was changed. Fix or move the file, then run again.`);
  let mine;
  try {
    mine = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    mine = undefined;
  }
  if (!isObject(mine)) throw stop("is not a valid JSON object, so the template's dependencies and scripts cannot be merged into it");
  try {
    return mergePackage(mine, template);
  } catch (error) {
    throw stop(`cannot take the template's dependencies and scripts: ${error.message}`);
  }
}

/**
 * Write the template into `dir` (DEC-0810, DEC-0818), for `create` and the repository scaffolder.
 * Every file `dir` already has is kept; only the template files it lacks are added. An existing
 * package.json, `.claude/settings.json` and `.gitignore` are merged with the template's instead
 * (all three read and checked before anything is written). A new package.json gets `name` (when
 * given) and the framework at `frameworkSpec`; a merged one gets the framework only if it lacks it.
 *
 * `keptDependencies` names the template dependencies not added because the user's package.json
 * already lists them (DEC-0820); empty for a new package.json. `typeModuleMissing` is true when a
 * merged package.json lacks the template's `"type": "module"`, which is not added (DEC-0820).
 *
 * @returns {{ pkg: object, skipped: string[], merged: string[], keptDependencies: string[],
 *            typeModuleMissing: boolean, added: (rel: string) => boolean }}
 */
export function writeTemplate({ dir, templateDir, frameworkSpec, name }) {
  const template = JSON.parse(readFileSync(join(templateDir, "package.json"), "utf8"));
  if (template.dependencies?.[FRAMEWORK_PACKAGE] === undefined) {
    throw new Error(`the template's package.json does not depend on ${FRAMEWORK_PACKAGE}`);
  }
  template.dependencies[FRAMEWORK_PACKAGE] = frameworkSpec;
  const pkgFile = join(dir, "package.json");
  const mergedPkg = mergedPackageFor(dir, template);
  const keptDeps = mergedPkg === undefined ? [] : keptDependencies(JSON.parse(readFileSync(pkgFile, "utf8")), template);
  const typeModuleMissing = mergedPkg !== undefined && template.type === "module" && mergedPkg.type !== "module";
  const settings = mergedSettingsFor(dir, templateDir);
  const ignoreFile = join(dir, ".gitignore");
  const ignore = existsSync(ignoreFile) ? readFileSync(ignoreFile, "utf8") : undefined;
  const merged = [
    ...(settings !== undefined ? [SETTINGS_FILE.split(sep).join("/")] : []),
    ...(ignore !== undefined ? [".gitignore"] : []),
    ...(mergedPkg !== undefined ? ["package.json"] : []),
  ];
  const existed = (rel) => existsSync(join(dir, rel));
  const before = new Map(["src/app.ts", "index.html"].map((rel) => [rel, existed(rel)]));

  // npm never packs a file named .gitignore, so the published template carries it as `gitignore`.
  const rename = existsSync(join(templateDir, "gitignore")) ? { gitignore: ".gitignore" } : {};
  const skipped = copyMissing(templateDir, dir, SKIP, { rename, quiet: new Set(merged) });

  if (ignore !== undefined) {
    const theirs = join(templateDir, existsSync(join(templateDir, ".gitignore")) ? ".gitignore" : "gitignore");
    if (existsSync(theirs)) writeFileSync(ignoreFile, mergeIgnore(ignore, readFileSync(theirs, "utf8")));
  }
  if (settings !== undefined) writeFileSync(join(dir, SETTINGS_FILE), JSON.stringify(settings, null, 2) + "\n");

  let pkg = mergedPkg;
  if (pkg === undefined) {
    pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
    if (name !== undefined) pkg.name = name;
    pkg.dependencies[FRAMEWORK_PACKAGE] = frameworkSpec;
  }
  writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n");

  const added = (rel) => before.get(rel) === false && existsSync(join(dir, rel)) && lstatSync(join(dir, rel)).isFile();
  return { pkg, skipped, merged, keptDependencies: keptDeps, typeModuleMissing, added };
}

/** The skill's version marker: one line, the version the skill was released at (DEC-0592). */
export const SKILL_VERSION_FILE = "VERSION";

/** The command that starts a new app, as the skill and the package READMEs show it (PL-37). */
export const CREATE_COMMAND = "npm create @lago-morph/prototype-app";

/** The repository copy's release-candidate note after a create line, and its own paragraph form. */
const RC_NOTE = " (`@next` for a release candidate)";
const RC_PARAGRAPH = /^If you are evaluating a development release \(release candidate\), use `@next` instead of `@latest`[^\n]*\n\n?/gm;

/** A release's exact version: X.Y.Z or a release candidate's X.Y.Z-rcNN (DEC-0792). */
const RELEASE_VERSION = /^\d+\.\d+\.\d+(-rc(0[1-9]|[1-9]\d))?$/;

/**
 * `text` (a repository copy of the skill or a README) with every `@latest` create line naming
 * `version` instead, and the notes that say to use `@next` for a release candidate dropped
 * (PL-37, DEC-0896): a bundled copy shows one create line, the release's own, so a reader of a
 * release candidate's copy gets that candidate. Other text naming `@next` (the release-candidate
 * sections) stays. Throws on a version that is not exact, and when the result would still name
 * `@latest` (repository text worded another way, which the substitution would miss).
 */
export function pinCreateLines(text, version) {
  if (typeof version !== "string" || !RELEASE_VERSION.test(version)) {
    throw new Error(`the create line needs an exact version (X.Y.Z or X.Y.Z-rcNN), not ${JSON.stringify(version)}`);
  }
  const out = text.replace(RC_PARAGRAPH, "").split(RC_NOTE).join("").split(`${CREATE_COMMAND}@latest`).join(`${CREATE_COMMAND}@${version}`);
  const left = out.split("\n").find((line) => line.includes("`@latest`") || line.includes(`${CREATE_COMMAND}@latest`) || line.includes(RC_NOTE.trim()));
  if (left !== undefined) {
    throw new Error(`a line would still name @latest after the create line names ${version}; word it as the other create lines are: ${left}`);
  }
  return out;
}

/** Every Markdown file under `dir`, recursively. */
function markdownFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? markdownFiles(join(dir, e.name)) : e.name.endsWith(".md") ? [join(dir, e.name)] : [],
  );
}

/**
 * Copy the skill in `from` to `to` (SKILL_SKIP left out) and give the copy its version marker:
 * from the plugin manifest of the repository's skill/ (or `version`, which replaces it), or the
 * marker an earlier copy carries. A copy of the repository's skill names its version in every
 * create line (`pinCreateLines`, PL-37); a copy of a copy is left as it is.
 * Returns the version, or undefined when `from` has neither.
 */
export function copySkill(from, to, version) {
  copyTree(from, to, SKILL_SKIP);
  const manifest = join(from, ".claude-plugin", "plugin.json");
  if (existsSync(manifest)) {
    const release = version ?? JSON.parse(readFileSync(manifest, "utf8")).version;
    for (const file of markdownFiles(to)) {
      const text = readFileSync(file, "utf8");
      const pinned = pinCreateLines(text, release);
      if (pinned !== text) writeFileSync(file, pinned);
    }
    writeFileSync(join(to, SKILL_VERSION_FILE), `${release}\n`);
    return release;
  }
  const marker = join(to, SKILL_VERSION_FILE);
  if (version !== undefined) writeFileSync(marker, `${version}\n`);
  return existsSync(marker) ? readFileSync(marker, "utf8").trim() : undefined;
}

/** Where `pinReadme` keeps the repository's README while a package is packed. */
export const README_BACKUP = ".README.repo.md";

/**
 * `prepack`: the package README in `dir` names `version` in its create lines (PL-37). The
 * repository's text is kept in README_BACKUP (once: a second run keeps the first backup) for
 * `restoreReadme`. Nothing happens when `dir` has no README.md.
 */
export function pinReadme(dir, version) {
  const file = join(dir, "README.md");
  const backup = join(dir, README_BACKUP);
  if (!existsSync(backup)) {
    if (!existsSync(file)) return;
    cpSync(file, backup);
  }
  let pinned;
  try {
    pinned = pinCreateLines(readFileSync(backup, "utf8"), version);
  } catch (error) {
    // A failed prepack leaves the repository's README as it was, with no backup (evaluation N-6).
    restoreReadme(dir);
    throw error;
  }
  writeFileSync(file, pinned);
}

/** `postpack`: put the repository's README back (no-op when `pinReadme` did not run). */
export function restoreReadme(dir) {
  const backup = join(dir, README_BACKUP);
  if (existsSync(backup)) renameSync(backup, join(dir, "README.md"));
}

/** The app name derived from a folder name: lowercase letters and digits only, cut to 20. */
export function appNameFrom(dir) {
  return basename(resolve(dir)).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
}

/** An npm package name derived from a folder name (lowercase, URL-safe characters). */
export function packageNameFrom(dir) {
  const name = basename(resolve(dir))
    .toLowerCase()
    .replace(/[^a-z0-9._~-]+/g, "-")
    .replace(/^[._-]+/, "");
  return name === "" ? "app" : name.slice(0, 214);
}

/** Replace exactly one occurrence of `from` in `file`, or throw naming the file. */
function replaceOnce(file, from, to) {
  const text = readFileSync(file, "utf8");
  const at = text.indexOf(from);
  if (at < 0 || text.indexOf(from, at + 1) >= 0) {
    throw new Error(`expected exactly one ${JSON.stringify(from)} in ${file}; the template has changed`);
  }
  writeFileSync(file, text.slice(0, at) + to + text.slice(at + from.length));
}

/**
 * Create a new app in `target`.
 * Refuses, before writing anything, when `target` exists and is not empty (unless `force`), or
 * when the app name is not valid. With `force`, every file already there is kept and only the
 * template files it lacks are added (DEC-0818); an existing package.json, `.claude/settings.json`
 * and `.gitignore` are merged with the template's (DEC-0810, DEC-0818), and one that cannot be
 * merged stops the run, also before anything is written. An existing skill copy is kept whole.
 *
 * @param {{ target: string, templateDir: string, skillDir?: string | null, frameworkSpec: string,
 *           appName?: string, force?: boolean }} options
 * @returns {{ target: string, appName: string, packageName: string | undefined, skill: boolean,
 *            skillKept: boolean, skipped: string[], merged: string[], keptDependencies: string[],
 *            typeModuleMissing: boolean }}
 */
export function create({ target, templateDir, skillDir = null, frameworkSpec, appName, force = false }) {
  const dir = resolve(target);
  const name = appName ?? appNameFrom(dir);
  if (!APP_NAME.test(name)) {
    throw new Error(
      `app name ${JSON.stringify(name)} is not valid: ${APP_NAME_RULE} (pass --name <name>)`,
    );
  }
  if (typeof frameworkSpec !== "string" || frameworkSpec === "") {
    throw new Error("no framework version given");
  }
  if (!force && existsSync(dir) && readdirSync(dir).length > 0) {
    throw new Error(
      `target directory ${dir} is not empty; nothing was changed. Choose an empty directory, or pass --force to add the template's missing files (existing files are kept).`,
    );
  }

  // With force, every file the folder has is kept and only missing template files are added;
  // package.json, the settings and the ignore list are merged, all checked first (DEC-0810, DEC-0818).
  // `--name` names the package too (Q3-17 (a), DEC-0895); without it the package is named after the folder.
  const { pkg, skipped, merged, keptDependencies: kept, typeModuleMissing, added } = writeTemplate({ dir, templateDir, frameworkSpec, name: appName ?? packageNameFrom(dir) });

  if (added("src/app.ts")) replaceOnce(join(dir, "src", "app.ts"), 'name: "template",', `name: "${name}",`);
  if (added("index.html")) replaceOnce(join(dir, "index.html"), "<title>template</title>", `<title>${name}</title>`);

  // An existing skill copy is kept whole: a partial refresh would mix two versions; `npm run
  // upgrade` replaces it with the installed framework's (DEC-0818).
  const skillAt = join(dir, SKILL_TARGET);
  const wanted = skillDir !== null && existsSync(join(skillDir, "SKILL.md"));
  const skillKept = wanted && existsSync(skillAt) && (!lstatSync(skillAt).isDirectory() || readdirSync(skillAt).length > 0);
  const skill = wanted && !skillKept;
  if (skill) copySkill(skillDir, skillAt);
  if (skillKept) skipped.push(`${SKILL_TARGET.split(sep).join("/")}/`);

  return { target: dir, appName: name, packageName: pkg.name, skill, skillKept, skipped: skipped.sort(), merged, keptDependencies: kept, typeModuleMissing };
}

/** Runs git in `dir`; `{ error }` when git is missing or cannot start. */
function runGit(git, dir, args) {
  const r = spawnSync(git, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (r.error !== undefined) return { error: r.error };
  return { status: r.status, stderr: (r.stderr ?? "").trim().split("\n")[0] ?? "" };
}

/**
 * `git init` in `dir` (DEC-0596). Never throws: git missing or failing is a warning. A folder that
 * is already inside a git work tree (a repository checkout) is left to that repository.
 *
 * @returns {{ status: "initialized" | "inside-repo" | "warned", message?: string }}
 */
export function initRepo(dir, { git = "git" } = {}) {
  const inside = runGit(git, dir, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.error !== undefined) {
    return { status: "warned", message: "WARNING: git was not found, so this folder is not a git repository. Install git, then run `git init` here." };
  }
  if (inside.status === 0) return { status: "inside-repo", message: "This folder is inside an existing git repository: no new repository, and nothing committed." };
  const r = runGit(git, dir, ["init", "-q"]);
  if (r.error !== undefined || r.status !== 0) {
    return { status: "warned", message: `WARNING: git init failed${r.stderr ? ` (${r.stderr})` : ""}, so this folder is not a git repository. Run \`git init\` here.` };
  }
  return { status: "initialized" };
}

/**
 * The first commit of everything not ignored (DEC-0596). Never throws: a failure (for example
 * no `user.name` / `user.email`) is a warning naming the commands to run.
 *
 * @returns {{ ok: boolean, message?: string }}
 */
export function firstCommit(dir, message, { git = "git" } = {}) {
  const add = runGit(git, dir, ["add", "-A"]);
  const commit = add.error === undefined && add.status === 0 ? runGit(git, dir, ["commit", "-q", "-m", message]) : add;
  if (commit.error !== undefined || commit.status !== 0) {
    const why = commit.error === undefined && commit.stderr ? ` (${commit.stderr})` : "";
    return { ok: false, message: `WARNING: the first commit failed${why}. Commit yourself: git add -A && git commit -m "First commit"` };
  }
  return { ok: true };
}

/**
 * The framework's local setup (`runLocalSetup`, DEC-0591), loaded from the app's installed
 * framework, so the starter and `cloudflare-setup` run the same steps. Undefined when the
 * installed framework does not have it.
 */
export async function loadLocalSetup(appDir) {
  try {
    const entry = createRequire(join(appDir, "package.json")).resolve(`${FRAMEWORK_PACKAGE}/provision`);
    const mod = await import(pathToFileURL(entry).href);
    return typeof mod.runLocalSetup === "function" ? { runLocalSetup: mod.runLocalSetup, describeLocalSetup: mod.describeLocalSetup } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Runs the local setup in `appDir` and returns what to print. Never throws: a framework without
 * it, or a run that throws, is a warning naming how to set the secrets by hand. The app stays
 * usable either way (`dev` generates the framework's own keys), so the starter carries on to the
 * first commit and exits 0 (DEC-0596).
 *
 * @returns {Promise<{ notes: string[], warnings: string[] }>}
 */
export async function localSetupLines(appDir, { load = loadLocalSetup } = {}) {
  const byHand = "set the app's secrets with `npm run secrets -- set <name> --target local --stage local`.";
  let setup;
  try {
    setup = await load(appDir);
  } catch {
    setup = undefined;
  }
  if (setup === undefined) return { notes: [], warnings: [`WARNING: the installed framework has no local setup; ${byHand}`] };
  try {
    const outcomes = await setup.runLocalSetup(appDir);
    const said = outcomes.filter((o) => o.message !== undefined);
    return { notes: said.filter((o) => o.result !== "warned").map((o) => o.message), warnings: said.filter((o) => o.result === "warned").map((o) => o.message) };
  } catch (error) {
    return { notes: [], warnings: [`WARNING: the local setup failed (${error instanceof Error ? error.message : String(error)}). Run \`npm run dev\` once, then ${byHand}`] };
  }
}

/** The closing line (plan §3.1): what to do next, with the folder as the owner would type it. */
export function nextStep(rel, { installed = true } = {}) {
  const run = installed ? "`npm run dev`" : "`npm install` and `npm run dev`";
  return rel === "." ? `Run ${run}, or open this folder in Claude Code and say what to build.` : `cd ${rel}, then ${run}, or open this folder in Claude Code and say what to build.`;
}
