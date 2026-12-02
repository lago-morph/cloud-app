// Unit tests for the create starter (`npm create @lago-morph/prototype-app`). No network, no install.
// The offline end-to-end run (pack, create, `npm ci --offline`, build, verify) is create.offline.test.ts.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appNameFrom, copySkill, copyTree, create, firstCommit, FRAMEWORK_PACKAGE, initRepo, keptDependencies, localSetupLines, mergePackage, mergeSettings, nextStep, packageNameFrom, pinCreateLines, pinReadme, README_BACKUP, restoreReadme, SKILL_TARGET, SKIP } from "../lib/create.mjs";
import { bundle } from "../scripts/bundle.mjs";

const PKG_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(PKG_DIR, "..", "..");
const TEMPLATE = join(REPO, "apps", "template");
const SKILL = join(REPO, "skill");
const BIN = join(PKG_DIR, "bin", "create-prototype-app.js");
const SELF = JSON.parse(readFileSync(join(PKG_DIR, "package.json"), "utf8")) as { name: string; version: string; dependencies?: object; bin: Record<string, string> };

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "create-unit-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function files(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p).split("\\").join("/"));
    }
  };
  walk(dir);
  return out.sort();
}

describe("package conventions", () => {
  it("is the @scope/create-<name> package that `npm create @lago-morph/prototype-app` runs, with one bin", () => {
    expect(SELF.name).toBe("@lago-morph/create-prototype-app");
    expect(Object.keys(SELF.bin)).toEqual(["create-prototype-app"]);
  });

  it("has no runtime dependencies", () => {
    expect(SELF.dependencies).toBeUndefined();
  });

  it("is released in lockstep with the framework and the template's pin", () => {
    const fw = JSON.parse(readFileSync(join(REPO, "packages", "framework", "package.json"), "utf8")) as { version: string };
    const tpl = JSON.parse(readFileSync(join(TEMPLATE, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(SELF.version).toBe(fw.version);
    expect(tpl.dependencies[FRAMEWORK_PACKAGE]).toBe(fw.version);
  });

  // Without it, npm 10.9.4 (Node 22.22.0) crashes the new app's `npm install` with "Cannot read
  // properties of null (reading 'edgesOut')" once a newer @vitest/browser-playwright is published
  // (DEC-0803; root cause ai/implementation/root-causes/2026-11-27-starter-npm-install-edgesout.md).
  it("the template pins @vitest/browser-playwright at its vitest version", () => {
    const tpl = JSON.parse(readFileSync(join(TEMPLATE, "package.json"), "utf8")) as { devDependencies: Record<string, string> };
    expect(tpl.devDependencies["vitest"]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(tpl.devDependencies["@vitest/browser-playwright"]).toBe(tpl.devDependencies["vitest"]);
  });

  // A project that depends on the framework without the template's pin installs too (DEC-0803).
  it("the framework depends on @vitest/browser-playwright at its vitest version, and the template pins the same", () => {
    const fw = JSON.parse(readFileSync(join(REPO, "packages", "framework", "package.json"), "utf8")) as { dependencies: Record<string, string> };
    const tpl = JSON.parse(readFileSync(join(TEMPLATE, "package.json"), "utf8")) as { devDependencies: Record<string, string> };
    expect(fw.dependencies["vitest"]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(fw.dependencies["@vitest/browser-playwright"]).toBe(fw.dependencies["vitest"]);
    expect(tpl.devDependencies["@vitest/browser-playwright"]).toBe(fw.dependencies["@vitest/browser-playwright"]);
  });
});

describe("names", () => {
  it("derives a valid app name (lowercase letters and digits, at most 20) from the folder", () => {
    expect(appNameFrom("/x/My-App_2")).toBe("myapp2");
    expect(appNameFrom("/x/a-really-long-folder-name-here")).toBe("areallylongfoldernam");
    expect(packageNameFrom("/x/My App")).toBe("my-app");
    expect(packageNameFrom("/x/.hidden")).toBe("hidden");
  });

  it("refuses an invalid app name before writing anything", () => {
    const target = join(root, "---");
    expect(() => create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0" })).toThrow(/app name "" is not valid/);
    expect(() => create({ target: join(root, "ok"), templateDir: TEMPLATE, frameworkSpec: "0.1.0", appName: "Bad-Name" })).toThrow(/not valid/);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(join(root, "ok"))).toBe(false);
  });

  // PL-35 (a), Q3-10 (a), DEC-0894: the refusal states the rule's reason, not only the rule.
  it("refuses a dashed name and says why: cloud resources are named <app>-<stage> and stage names may contain dashes", () => {
    let message = "";
    try {
      create({ target: join(root, "ok"), templateDir: TEMPLATE, frameworkSpec: "0.1.0", appName: "my-notes" });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('app name "my-notes" is not valid');
    expect(message).toContain("no dashes");
    expect(message).toContain("<app>-<stage>");
    expect(message).toContain("stage names may contain dashes");
    expect(message).toContain("same resource names");
    expect(message).toContain("--name <name>");
    expect(existsSync(join(root, "ok"))).toBe(false);
  });
});

describe("create", () => {
  it("copies the template without build, dependency or local-state output", () => {
    mkdirSync(join(root, "tpl"));
    // A template holding leftovers from a local run: they must not be copied.
    const tpl = join(root, "tpl");
    for (const f of files(TEMPLATE)) {
      mkdirSync(dirname(join(tpl, f)), { recursive: true });
      writeFileSync(join(tpl, f), readFileSync(join(TEMPLATE, f)));
    }
    for (const junk of ["node_modules/x/index.js", ".framework/local/a.js", ".dev.vars", ".logs/a.log", ".wrangler/s", "dist/a.js"]) {
      mkdirSync(dirname(join(tpl, junk)), { recursive: true });
      writeFileSync(join(tpl, junk), "x");
    }
    const target = join(root, "app");
    create({ target, templateDir: tpl, frameworkSpec: "0.1.0" });
    const got = files(target);
    expect(got).toContain("src/app.ts");
    expect(got).toContain(".gitignore");
    expect(got.filter((f) => /^(node_modules|\.framework|\.logs|\.wrangler|dist)\/|^\.dev\.vars$/.test(f))).toEqual([]);
  });

  it("names the app and rewrites the framework dependency to the given spec", () => {
    const target = join(root, "notes-app");
    const r = create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0" });
    expect(r).toMatchObject({ appName: "notesapp", packageName: "notes-app", skill: false });
    const pkg = JSON.parse(readFileSync(join(target, "package.json"), "utf8")) as { name: string; dependencies: Record<string, string>; scripts: object };
    expect(pkg.name).toBe("notes-app");
    expect(pkg.dependencies[FRAMEWORK_PACKAGE]).toBe("0.1.0");
    expect(pkg.dependencies.hono).toBeDefined();
    expect(readFileSync(join(target, "src", "app.ts"), "utf8")).toContain('name: "notesapp",');
    expect(readFileSync(join(target, "src", "app.ts"), "utf8")).not.toContain('name: "template"');
    expect(readFileSync(join(target, "index.html"), "utf8")).toContain("<title>notesapp</title>");
    expect(existsSync(join(target, SKILL_TARGET))).toBe(false);
  });

  it("accepts a file: tarball spec and an explicit name", () => {
    const target = join(root, "x");
    create({ target, templateDir: TEMPLATE, frameworkSpec: "file:/tmp/fw.tgz", appName: "board" });
    const pkg = JSON.parse(readFileSync(join(target, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies[FRAMEWORK_PACKAGE]).toBe("file:/tmp/fw.tgz");
    expect(readFileSync(join(target, "src", "app.ts"), "utf8")).toContain('name: "board",');
  });

  // Q3-17 (a), DEC-0895: one name in every place the starter writes one.
  it("--name sets package.json's name too, as well as src/app.ts and the page title", () => {
    const target = join(root, "notes-folder");
    const r = create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", appName: "board" });
    expect(r).toMatchObject({ appName: "board", packageName: "board" });
    expect((JSON.parse(readFileSync(join(target, "package.json"), "utf8")) as { name: string }).name).toBe("board");
    expect(readFileSync(join(target, "src", "app.ts"), "utf8")).toContain('name: "board",');
    expect(readFileSync(join(target, "index.html"), "utf8")).toContain("<title>board</title>");
  });

  it("--name with --force leaves an existing package.json's name as it is (existing files are kept, DEC-0818)", () => {
    const target = join(root, "mine");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "my-own-package", private: true }, null, 2));
    const r = create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", appName: "board", force: true });
    expect(r.packageName).toBe("my-own-package");
    expect((JSON.parse(readFileSync(join(target, "package.json"), "utf8")) as { name: string }).name).toBe("my-own-package");
  });

  it("copies the skill into .claude/skills/prototype-framework without the repository's scripts", () => {
    const target = join(root, "app");
    expect(create({ target, templateDir: TEMPLATE, skillDir: SKILL, frameworkSpec: "0.1.0" }).skill).toBe(true);
    const got = files(join(target, SKILL_TARGET));
    expect(got).toContain("SKILL.md");
    expect(got).toContain("reference/local-development.md");
    expect(got).toContain("templates/FRAMEWORK-ISSUE.md");
    expect(got.filter((f) => f.startsWith("scripts/") || f.startsWith(".claude-plugin/"))).toEqual([]);
    // The repository's SKILL.md with its create line naming the skill's release (PL-37, DEC-0896).
    const plugin = JSON.parse(readFileSync(join(SKILL, ".claude-plugin", "plugin.json"), "utf8")) as { version: string };
    // A literal expected line, not pinCreateLines' own output (evaluation N-4).
    const repoLine = "`npm create @lago-morph/prototype-app@latest <dir>` (`@next` for a release candidate)";
    const copyLine = `\`npm create @lago-morph/prototype-app@${plugin.version} <dir>\``;
    const repoSkill = readFileSync(join(SKILL, "SKILL.md"), "utf8");
    expect(repoSkill).toContain(repoLine);
    const copied = readFileSync(join(target, SKILL_TARGET, "SKILL.md"), "utf8");
    expect(copied).toContain(copyLine);
    expect(copied).toBe(repoSkill.replace(repoLine, copyLine));
    // The template's committed Claude Code settings come along, with the rule that keeps the agent out of .env.cloudflare (DEC-0599).
    const settings = JSON.parse(readFileSync(join(target, ".claude", "settings.json"), "utf8")) as { permissions: { deny: string[] } };
    expect(settings.permissions.deny).toContain("Read(.env.cloudflare)");
  });

  it("gives every skill copy a VERSION marker from the plugin manifest, and keeps it when copying a copy", () => {
    const plugin = JSON.parse(readFileSync(join(SKILL, ".claude-plugin", "plugin.json"), "utf8")) as { version: string };
    expect(copySkill(SKILL, join(root, "a"))).toBe(plugin.version);
    expect(readFileSync(join(root, "a", "VERSION"), "utf8")).toBe(`${plugin.version}\n`);
    expect(copySkill(join(root, "a"), join(root, "b"))).toBe(plugin.version);
    expect(readFileSync(join(root, "b", "VERSION"), "utf8")).toBe(`${plugin.version}\n`);
  });

  it("lists .env.cloudflare in the new app's .gitignore", () => {
    const target = join(root, "app");
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0" });
    expect(readFileSync(join(target, ".gitignore"), "utf8").split("\n")).toContain(".env.cloudflare");
  });

  it("refuses a non-empty folder without changing it, and overwrites with force", () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "mine.txt"), "keep");
    expect(() => create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0" })).toThrow(/is not empty; nothing was changed/);
    expect(files(target)).toEqual(["mine.txt"]);
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    expect(files(target)).toContain("src/app.ts");
    expect(readFileSync(join(target, "mine.txt"), "utf8")).toBe("keep");
  });
});

// ca-cvw.2 (DEC-0810): with --force, the user's .claude/settings.json and .gitignore are merged with
// the template's, never replaced.
describe("--force keeps the user's own settings and ignore list", () => {
  const TEMPLATE_SETTINGS = JSON.parse(readFileSync(join(TEMPLATE, ".claude", "settings.json"), "utf8")) as { $schema: string; permissions: { deny: string[] } };
  const settingsOf = (dir: string): Record<string, unknown> => JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8")) as Record<string, unknown>;
  const withSettings = (text: string): string => {
    const target = join(root, "app");
    mkdirSync(join(target, ".claude"), { recursive: true });
    writeFileSync(join(target, ".claude", "settings.json"), text);
    return target;
  };

  it("merges the template's settings into an existing .claude/settings.json: every user key kept, permission lists united without duplicates", () => {
    const mine = {
      model: "opus",
      env: { FOO: "1" },
      permissions: {
        allow: ["Bash(npm run *)"],
        deny: ["Read(./secret.txt)", "Read(.env.cloudflare)"],
        ask: ["Bash(git push *)"],
        defaultMode: "acceptEdits",
      },
      hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo hi" }] }] },
    };
    const target = withSettings(JSON.stringify(mine, null, 2));
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    const merged = settingsOf(target) as typeof mine & { $schema?: string };
    expect(merged.model).toBe("opus");
    expect(merged.env).toEqual({ FOO: "1" });
    expect(merged.hooks).toEqual(mine.hooks);
    expect(merged.permissions.allow).toEqual(["Bash(npm run *)"]);
    expect(merged.permissions.ask).toEqual(["Bash(git push *)"]);
    expect(merged.permissions.defaultMode).toBe("acceptEdits");
    // The user's rules first, in their order, then every template rule not already there.
    expect(merged.permissions.deny.slice(0, 2)).toEqual(["Read(./secret.txt)", "Read(.env.cloudflare)"]);
    for (const rule of TEMPLATE_SETTINGS.permissions.deny) expect(merged.permissions.deny).toContain(rule);
    expect(new Set(merged.permissions.deny).size).toBe(merged.permissions.deny.length);
    expect(merged.permissions.deny).toHaveLength(1 + TEMPLATE_SETTINGS.permissions.deny.length);
    // A template key the user lacks is added.
    expect(merged.$schema).toBe(TEMPLATE_SETTINGS.$schema);
  });

  it("keeps the user's value where both set the same scalar key", () => {
    const target = withSettings(JSON.stringify({ $schema: "https://example.invalid/mine.json" }));
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    const merged = settingsOf(target) as { $schema: string; permissions: { deny: string[] } };
    expect(merged.$schema).toBe("https://example.invalid/mine.json");
    expect(merged.permissions.deny).toEqual(TEMPLATE_SETTINGS.permissions.deny);
  });

  it("adds the template's permissions to settings that have none, and is unchanged by a second --force run", () => {
    const target = withSettings(JSON.stringify({ model: "sonnet" }));
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    const once = readFileSync(join(target, ".claude", "settings.json"), "utf8");
    expect(JSON.parse(once)).toEqual({ model: "sonnet", ...TEMPLATE_SETTINGS });
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    expect(readFileSync(join(target, ".claude", "settings.json"), "utf8")).toBe(once);
  });

  it.each([
    ["not JSON", "{ model: opus,"],
    ["empty", ""],
    ["a JSON array", "[]"],
    ["JSON null", "null"],
  ])("stops before changing anything when the existing .claude/settings.json is %s", (_what, text) => {
    const target = withSettings(text);
    writeFileSync(join(target, "mine.txt"), "keep");
    expect(() => create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true })).toThrow(
      /\.claude[\\/]settings\.json is not a valid JSON object.*nothing was changed/s,
    );
    expect(files(target)).toEqual([".claude/settings.json", "mine.txt"]);
    expect(readFileSync(join(target, ".claude", "settings.json"), "utf8")).toBe(text);
  });

  it("stops before changing anything when a template setting would change type (for example permissions.deny not a list)", () => {
    const text = JSON.stringify({ permissions: { deny: "Read(x)" } });
    const target = withSettings(text);
    expect(() => create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true })).toThrow(/permissions\.deny.*nothing was changed/s);
    expect(files(target)).toEqual([".claude/settings.json"]);
    expect(readFileSync(join(target, ".claude", "settings.json"), "utf8")).toBe(text);
  });

  it("keeps every line of an existing .gitignore and adds the template's missing lines once", () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, ".gitignore"), "# mine\n.env\nnode_modules/\n*.log");
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    const lines = readFileSync(join(target, ".gitignore"), "utf8").split("\n");
    expect(lines.slice(0, 4)).toEqual(["# mine", ".env", "node_modules/", "*.log"]);
    for (const l of readFileSync(join(TEMPLATE, ".gitignore"), "utf8").split("\n").filter((x) => x.trim() !== "" && !x.startsWith("#"))) {
      expect(lines.filter((x) => x === l), l).toHaveLength(1);
    }
    expect(lines).toContain(".env.cloudflare");
    expect(lines).toContain(".dev.vars");
    const once = lines.join("\n");
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    expect(readFileSync(join(target, ".gitignore"), "utf8")).toBe(once);
  });

  it("keeps the user's keys in their order, template-only keys after them", () => {
    const target = withSettings(JSON.stringify({ permissions: { ask: ["Bash(rm *)"] }, model: "opus" }));
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    const merged = settingsOf(target) as { permissions: Record<string, unknown> };
    expect(Object.keys(merged)).toEqual(["permissions", "model", "$schema"]);
    expect(Object.keys(merged.permissions)).toEqual(["ask", "deny"]);
  });

  it.each([
    ["null", { permissions: null }, /permissions is not an object/],
    ["a list", { permissions: [] }, /permissions is not an object/],
    ["a string", { permissions: "none" }, /permissions is not an object/],
    ["null list", { permissions: { deny: null } }, /permissions\.deny is not a list/],
    ["an object list", { permissions: { deny: {} } }, /permissions\.deny is not a list/],
  ])("stops before changing anything when the user's setting is %s where the template has an object or a list", (_what, mine, why) => {
    const text = JSON.stringify(mine);
    const target = withSettings(text);
    expect(() => create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true })).toThrow(why);
    expect(files(target)).toEqual([".claude/settings.json"]);
    expect(readFileSync(join(target, ".claude", "settings.json"), "utf8")).toBe(text);
  });

  it("never touches an existing .claude/settings.local.json", () => {
    const target = withSettings("{}");
    const local = '{ "permissions": { "allow": ["Bash(*)"] } }\n';
    writeFileSync(join(target, ".claude", "settings.local.json"), local);
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    expect(readFileSync(join(target, ".claude", "settings.local.json"), "utf8")).toBe(local);
  });

  it("leaves an existing .gitignore that already has every template line byte for byte as it was", () => {
    const target = join(root, "app");
    mkdirSync(target);
    const mine = ["*.tmp", ...readFileSync(join(TEMPLATE, ".gitignore"), "utf8").split("\n").filter((x) => x.trim() !== "" && !x.startsWith("#")).reverse(), "*.tmp"].join("\r\n");
    writeFileSync(join(target, ".gitignore"), mine);
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    expect(readFileSync(join(target, ".gitignore"), "utf8")).toBe(mine);
  });
  it("merges the .gitignore the same way from the published bundle (template file named gitignore)", () => {
    const { template } = bundle(join(root, "b"));
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, ".gitignore"), "mine/\n");
    create({ target, templateDir: template, frameworkSpec: "0.1.0", force: true });
    const lines = readFileSync(join(target, ".gitignore"), "utf8").split("\n");
    expect(lines[0]).toBe("mine/");
    expect(lines).toContain(".env.cloudflare");
    expect(existsSync(join(target, "gitignore"))).toBe(false);
  });
});

// mergeSettings on its own, with a template richer than apps/template's (hooks, env, nested objects,
// lists of objects), since the template today holds only $schema and permissions.deny (DEC-0810).
// DEC-0820 (bead ca-cvw.17): a template dependency the user already lists in any dependency
// section is not added again; the user's entry stays, and the name is reported.
describe("--force never lists a dependency twice", () => {
  const theirs = {
    dependencies: { [FRAMEWORK_PACKAGE]: "0.2.0", hono: "4.13.13" },
    devDependencies: { vitest: "5.0.5", typescript: "6.0.3" },
    scripts: { dev: "vite" },
  };

  it.each(["devDependencies", "peerDependencies", "optionalDependencies"])("skips the framework the user lists under %s: not added to dependencies, the user's entry and version kept", (section) => {
    const mine = { name: "mine", [section]: { [FRAMEWORK_PACKAGE]: "^0.1.0" } };
    const out = mergePackage(mine, theirs) as Record<string, Record<string, string>>;
    expect(out.dependencies).toEqual({ hono: "4.13.13" });
    expect(out[section]).toEqual({ [FRAMEWORK_PACKAGE]: "^0.1.0", ...(section === "devDependencies" ? { vitest: "5.0.5", typescript: "6.0.3" } : {}) });
    expect(keptDependencies(mine, theirs)).toEqual([FRAMEWORK_PACKAGE]);
  });

  it("skips a template devDependency the user lists under dependencies", () => {
    const mine = { dependencies: { vitest: "4.0.0" } };
    const out = mergePackage(mine, theirs) as Record<string, Record<string, string>>;
    expect(out.dependencies).toEqual({ vitest: "4.0.0", [FRAMEWORK_PACKAGE]: "0.2.0", hono: "4.13.13" });
    expect(out.devDependencies).toEqual({ typescript: "6.0.3" });
    expect(keptDependencies(mine, theirs)).toEqual(["vitest"]);
  });

  it("reports every template dependency the user already lists, in the same section or another, sorted", () => {
    const mine = { dependencies: { hono: "4.0.0" }, peerDependencies: { typescript: "5" }, optionalDependencies: { [FRAMEWORK_PACKAGE]: "0.1.0" } };
    expect(keptDependencies(mine, theirs)).toEqual([FRAMEWORK_PACKAGE, "hono", "typescript"].sort());
    const out = mergePackage(mine, theirs) as Record<string, Record<string, string>>;
    expect(out.dependencies).toEqual({ hono: "4.0.0" });
    expect(out.devDependencies).toEqual({ vitest: "5.0.5" });
    expect(out.peerDependencies).toEqual(mine.peerDependencies);
    expect(out.optionalDependencies).toEqual(mine.optionalDependencies);
  });

  it("reports nothing and adds a section whole when the user lists none of the template's dependencies", () => {
    const mine = { dependencies: { lodash: "4" }, peerDependencies: {} };
    expect(keptDependencies(mine, theirs)).toEqual([]);
    expect((mergePackage(mine, theirs) as Record<string, unknown>).devDependencies).toEqual(theirs.devDependencies);
  });

  it("treats a peerDependencies or optionalDependencies that is not an object as listing nothing", () => {
    const mine = { peerDependencies: "react", optionalDependencies: [FRAMEWORK_PACKAGE] };
    expect(keptDependencies(mine, theirs)).toEqual([]);
    const out = mergePackage(mine, theirs) as Record<string, unknown>;
    expect(out.dependencies).toEqual(theirs.dependencies);
    expect(out.peerDependencies).toBe("react");
  });

  // Independent test review (DEC-0820): the decision's "not at all when every entry was skipped",
  // its Object.hasOwn match, and its sorted report, each red against a mutated mergePackage.
  it("adds no section the user lacks when every one of its template entries was skipped", () => {
    const mine = { peerDependencies: { [FRAMEWORK_PACKAGE]: "*", hono: "4" }, dependencies: { vitest: "4", typescript: "5" } };
    const out = mergePackage({ peerDependencies: mine.peerDependencies }, { dependencies: theirs.dependencies }) as Record<string, unknown>;
    expect("dependencies" in out).toBe(false);
    expect("devDependencies" in mergePackage({ dependencies: mine.dependencies }, theirs)).toBe(false);
  });

  it("adds a template dependency named like an Object.prototype key, which the user does not list", () => {
    const out = mergePackage({ dependencies: {} }, { dependencies: { constructor: "1.0.0", toString: "2.0.0" } }) as Record<string, Record<string, string>>;
    expect(out.dependencies).toEqual({ constructor: "1.0.0", toString: "2.0.0" });
  });

  it("reports the kept names sorted, not in the template's order", () => {
    const mine = { peerDependencies: { zod: "3", alpha: "1" } };
    expect(keptDependencies(mine, { dependencies: { zod: "3.0.0" }, devDependencies: { alpha: "1.0.0" } })).toEqual(["alpha", "zod"]);
  });

  it("does not take a script whose name matches a dependency the user lists as a dependency", () => {
    const mine = { devDependencies: { dev: "1.0.0" } };
    expect(keptDependencies(mine, theirs)).toEqual([]);
    expect((mergePackage(mine, theirs) as Record<string, unknown>).scripts).toEqual({ dev: "vite" });
  });

  it("create: the framework the user lists under devDependencies stays there only, and create returns its name", () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "mine", devDependencies: { [FRAMEWORK_PACKAGE]: "0.1.5" } }));
    const result = create({ target, templateDir: TEMPLATE, frameworkSpec: "0.2.0", force: true }) as { keptDependencies: string[] };
    const pkg = JSON.parse(readFileSync(join(target, "package.json"), "utf8")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(FRAMEWORK_PACKAGE in pkg.dependencies).toBe(false);
    expect(pkg.devDependencies[FRAMEWORK_PACKAGE]).toBe("0.1.5");
    expect(result.keptDependencies).toEqual([FRAMEWORK_PACKAGE]);
  });

  it("create: a new folder and a folder without package.json report no kept dependency", () => {
    expect((create({ target: join(root, "fresh"), templateDir: TEMPLATE, frameworkSpec: "0.2.0" }) as { keptDependencies: string[] }).keptDependencies).toEqual([]);
    const target = join(root, "nopkg");
    mkdirSync(target);
    writeFileSync(join(target, "notes.txt"), "x");
    expect((create({ target, templateDir: TEMPLATE, frameworkSpec: "0.2.0", force: true }) as { keptDependencies: string[] }).keptDependencies).toEqual([]);
  });

  it("the starter's output names each kept dependency under one heading", () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "mine", peerDependencies: { [FRAMEWORK_PACKAGE]: "*" }, dependencies: { zod: "3" } }));
    const r = spawnSync(process.execPath, [BIN, "app", "--no-install", "--no-skill", "--force"], { cwd: root, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`\nKept 2 dependency(ies) your package.json already lists, without the template's entry:\n  ${FRAMEWORK_PACKAGE}\n  zod\n`);
  });

  it("the starter prints no kept-dependency heading when none was kept", () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "mine" }));
    const r = spawnSync(process.execPath, [BIN, "app", "--no-install", "--no-skill", "--force"], { cwd: root, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toMatch(/dependency\(ies\)/);
  });
});

// DEC-0820 (bead ca-cvw.17 part 1): a merged package.json without "type": "module" is not given
// the field; the starter warns instead, with the exact line to add.
describe("--force warns when the merged package.json is not ES modules", () => {
  const WARNING = [
    `Warning: this app is ES modules, but your package.json has no "type": "module", so the build may fail. Add this line to your package.json:`,
    `  "type": "module"`,
    `Adding it changes how your project's existing .js files load: Node then loads them as ES modules, not CommonJS (rename a CommonJS file to .cjs to keep it working).`,
  ].join("\n");
  const runBin = (pkg: object) => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), JSON.stringify(pkg));
    const r = spawnSync(process.execPath, [BIN, "app", "--no-install", "--no-skill", "--force"], { cwd: root, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
    return { r, pkg: JSON.parse(readFileSync(join(target, "package.json"), "utf8")) as Record<string, unknown> };
  };

  it.each([
    ["no type", {}],
    ['"type": "commonjs"', { type: "commonjs" }],
  ])("with %s: the field is left as it was and the starter prints the warning", (_label, extra) => {
    const { r, pkg } = runBin({ name: "mine", ...extra });
    expect(r.status, r.stderr).toBe(0);
    expect(pkg.type).toBe((extra as { type?: string }).type);
    expect("type" in pkg).toBe("type" in extra);
    expect(r.stderr).toContain(WARNING + "\n");
  });

  it('with "type": "module": no warning', () => {
    const { r, pkg } = runBin({ name: "mine", type: "module" });
    expect(r.status, r.stderr).toBe(0);
    expect(pkg.type).toBe("module");
    expect(r.stdout + r.stderr).not.toContain('no "type": "module"');
  });

  it("create returns typeModuleMissing only for a merged package.json without it", () => {
    const fresh = create({ target: join(root, "fresh"), templateDir: TEMPLATE, frameworkSpec: "0.2.0" }) as { typeModuleMissing: boolean };
    expect(fresh.typeModuleMissing).toBe(false);
    const dir = (pkg: object, at: string): string => {
      const target = join(root, at);
      mkdirSync(target);
      writeFileSync(join(target, "package.json"), JSON.stringify(pkg));
      return target;
    };
    expect((create({ target: dir({}, "a"), templateDir: TEMPLATE, frameworkSpec: "0.2.0", force: true }) as { typeModuleMissing: boolean }).typeModuleMissing).toBe(true);
    expect((create({ target: dir({ type: "module" }, "b"), templateDir: TEMPLATE, frameworkSpec: "0.2.0", force: true }) as { typeModuleMissing: boolean }).typeModuleMissing).toBe(false);
    const c = join(root, "c");
    mkdirSync(c);
    writeFileSync(join(c, "notes.txt"), "x");
    expect((create({ target: c, templateDir: TEMPLATE, frameworkSpec: "0.2.0", force: true }) as { typeModuleMissing: boolean }).typeModuleMissing).toBe(false);
  });

  it("a new app gets no warning", () => {
    const r = spawnSync(process.execPath, [BIN, "fresh", "--no-install", "--no-skill"], { cwd: root, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
    expect(r.status).toBe(0);
    expect(r.stdout + r.stderr).not.toContain('no "type": "module"');
  });
});

describe("mergeSettings", () => {
  const hook = (command: string) => ({ matcher: "Bash", hooks: [{ type: "command", command }] });

  it("unites hook lists by whole entry: an entry the user already has is not added again, a different one is appended", () => {
    const mine = { hooks: { PreToolUse: [hook("mine.sh"), hook("shared.sh")] } };
    const theirs = { hooks: { PreToolUse: [hook("shared.sh"), hook("template.sh")], Stop: [hook("stop.sh")] } };
    expect(mergeSettings(mine, theirs)).toEqual({
      hooks: { PreToolUse: [hook("mine.sh"), hook("shared.sh"), hook("template.sh")], Stop: [hook("stop.sh")] },
    });
  });

  it("merges nested objects such as env key by key, the user's value winning", () => {
    expect(mergeSettings({ env: { A: "mine", B: "mine" } }, { env: { A: "theirs", C: "theirs" } })).toEqual({ env: { A: "mine", B: "mine", C: "theirs" } });
  });

  it("keeps a user's null or other scalar where the template has a scalar, and adds a template null the user lacks", () => {
    expect(mergeSettings({ model: null, cleanupPeriodDays: "30" }, { model: "opus", cleanupPeriodDays: 30, x: null })).toEqual({ model: null, cleanupPeriodDays: "30", x: null });
  });

  it("does not drop duplicates the user already has in a list", () => {
    expect(mergeSettings({ l: ["a", "a"] }, { l: ["a", "b", "b"] })).toEqual({ l: ["a", "a", "b"] });
  });

  it("does not change its inputs", () => {
    const mine = { p: { deny: ["a"] } };
    const theirs = { p: { deny: ["b"] }, q: { r: 1 } };
    const before = JSON.stringify([mine, theirs]);
    mergeSettings(mine, theirs);
    expect(JSON.stringify([mine, theirs])).toBe(before);
  });
});

describe("bundle (prepack)", () => {
  it("bundles the template with .gitignore stored as gitignore, and the skill without scripts", () => {
    const { template, skill } = bundle(root);
    const t = files(template);
    expect(t).toContain("gitignore");
    expect(t).not.toContain(".gitignore");
    expect(t).toContain("src/app.ts");
    expect(files(skill).some((f) => f.startsWith("scripts/"))).toBe(false);
    // create() from the bundle restores .gitignore.
    const target = join(root, "fromBundle");
    create({ target, templateDir: template, skillDir: skill, frameworkSpec: "0.1.0" });
    expect(readFileSync(join(target, ".gitignore"), "utf8")).toBe(readFileSync(join(TEMPLATE, ".gitignore"), "utf8"));
  });
});

/** A git identity for the first commit, as a configured machine has; CI runners have none. */
const GIT_ENV = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };
const git = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });

describe("git (never fails the starter)", () => {
  it("initializes a repository and makes the first commit of everything not ignored", () => {
    const target = join(root, "app");
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0" });
    writeFileSync(join(target, ".dev.vars"), "SECRET_API_KEY=local\n");
    expect(initRepo(target)).toEqual({ status: "initialized" });
    const saved = { ...process.env };
    Object.assign(process.env, GIT_ENV);
    try {
      expect(firstCommit(target, "First")).toEqual({ ok: true });
    } finally {
      for (const k of Object.keys(GIT_ENV)) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
    const tracked = git(target, "ls-files").stdout.split("\n");
    expect(tracked).toContain("src/app.ts");
    expect(tracked).toContain(".gitignore");
    expect(tracked).not.toContain(".dev.vars");
  });

  it("warns when git is missing, and when the commit fails", () => {
    const target = join(root, "app");
    mkdirSync(target);
    const missing = initRepo(target, { git: join(root, "no-such-git") });
    expect(missing.status).toBe("warned");
    expect(missing.message).toMatch(/^WARNING: git was not found/);
    const failed = firstCommit(target, "First", { git: join(root, "no-such-git") });
    expect(failed.ok).toBe(false);
    expect(failed.message).toMatch(/^WARNING: the first commit failed\. Commit yourself: git add -A && git commit/);
  });

  it("a local setup that throws is a warning: the starter carries on to the first commit and the next step", async () => {
    const r = await localSetupLines(root, { load: () => Promise.resolve({ runLocalSetup: () => Promise.reject(new Error("esbuild crashed")) }) });
    expect(r.warnings).toEqual([expect.stringMatching(/^WARNING: the local setup failed \(esbuild crashed\)\. .*npm run secrets -- set <name> --target local --stage local/)]);
    expect(r.notes).toEqual([]);
    const missing = await localSetupLines(root, { load: () => Promise.resolve(undefined) });
    expect(missing.warnings[0]).toMatch(/^WARNING: the installed framework has no local setup/);
    const ok = await localSetupLines(root, {
      load: () => Promise.resolve({ runLocalSetup: () => Promise.resolve([{ step: "local-secrets", result: "applied", message: "set apiKey" }, { step: "gitignore", result: "warned", message: "WARNING: x" }, { step: "dependencies", result: "already" }]) }),
    });
    expect(ok).toEqual({ notes: ["set apiKey"], warnings: ["WARNING: x"] });
  });

  it("leaves a folder inside an existing repository to that repository", () => {
    expect(git(root, "init", "-q").status).toBe(0);
    const target = join(root, "sub");
    mkdirSync(target);
    expect(initRepo(target).status).toBe("inside-repo");
    expect(existsSync(join(target, ".git"))).toBe(false);
  });
});

describe("command line", () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [BIN, ...args], { cwd: root, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });

  it("creates an app with the skill and a first commit, and ends with the next step", () => {
    const r = run("demo", "--no-install", "--framework", "0.1.0");
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Created demo in");
    expect(r.stdout).toContain("Made the first git commit.");
    expect(r.stdout).not.toContain("/plugin");
    expect(r.stdout.trimEnd().split("\n").at(-1)).toBe("cd demo, then `npm install` and `npm run dev`, or open this folder in Claude Code and say what to build.");
    expect(existsSync(join(root, "demo", SKILL_TARGET, "SKILL.md"))).toBe(true);
    expect(git(join(root, "demo"), "ls-files", SKILL_TARGET).stdout).toContain("SKILL.md");
  });

  it("defaults the framework spec to its own version, and without the skill names the plugin", () => {
    const r = run("demo", "--no-install", "--no-skill");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("/plugin marketplace add lago-morph/cloud-app");
    expect(r.stdout).toContain("/plugin install prototype-framework@lago-morph");
    // Project scope, not the default user scope (DEC-0807).
    expect(r.stdout).toContain("Install for all collaborators on this repository (project scope)");
    expect(r.stdout).toContain("claude plugin install prototype-framework@lago-morph --scope project");
    const pkg = JSON.parse(readFileSync(join(root, "demo", "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies[FRAMEWORK_PACKAGE]).toBe(SELF.version);
    expect(existsSync(join(root, "demo", ".claude", "skills"))).toBe(false);
    // The template's settings (the .env.cloudflare deny rule, DEC-0599) come with or without the skill.
    expect(existsSync(join(root, "demo", ".claude", "settings.json"))).toBe(true);
  });

  it("prints exactly plan §3.1's closing line, with the folder as typed", () => {
    expect(nextStep("my-app")).toBe("cd my-app, then `npm run dev`, or open this folder in Claude Code and say what to build.");
    expect(nextStep(".")).toBe("Run `npm run dev`, or open this folder in Claude Code and say what to build.");
  });

  it("--name names the app in package.json, src/app.ts and index.html", () => {
    const r = run("notes-folder", "--no-install", "--name", "mynotes", "--framework", "0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Created mynotes in");
    const app = join(root, "notes-folder");
    expect((JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as { name: string }).name).toBe("mynotes");
    expect(readFileSync(join(app, "src", "app.ts"), "utf8")).toContain('name: "mynotes",');
    expect(readFileSync(join(app, "index.html"), "utf8")).toContain("<title>mynotes</title>");
  });

  it("refuses --name with a dash with exit 1, stating the rule and its reason, and creates nothing", () => {
    const r = run("notes", "--no-install", "--name", "my-notes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('app name "my-notes" is not valid');
    expect(r.stderr).toContain("no dashes");
    expect(r.stderr).toContain("<app>-<stage>");
    expect(existsSync(join(root, "notes"))).toBe(false);
  });

  it("exits 2 with usage on bad arguments, and 1 on a non-empty folder", () => {
    expect(run().status).toBe(2);
    expect(run("a", "b").status).toBe(2);
    expect(run("a", "--bogus").status).toBe(2);
    expect(run("a", "--name").status).toBe(2);
    mkdirSync(join(root, "full"));
    writeFileSync(join(root, "full", "f"), "");
    const r = run("full", "--no-install");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/not empty; nothing was changed/);
  });
});

describe("release candidates (DEC-0792, docs/RELEASING.md)", () => {
  it("a starter packed at X.Y.Z-rcNN creates apps that pin exactly X.Y.Z-rcNN, the framework release it was published with", () => {
    // Characterisation: a repository copy whose starter and template pin are at a release candidate,
    // as docs/RELEASING.md step 1 sets them. A range such as ^0.2.0 would not select 0.2.0-rc01, so
    // the pin must be the exact pre-release version.
    const RC = "0.2.0-rc01";
    const repo = join(root, "repo");
    const pkgDir = join(repo, "packages", "create-prototype-app");
    for (const part of ["bin", "lib", "scripts"]) copyTree(join(PKG_DIR, part), join(pkgDir, part), SKIP);
    writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ ...SELF, version: RC }, null, 2));
    copyTree(TEMPLATE, join(repo, "apps", "template"), SKIP);
    const tplFile = join(repo, "apps", "template", "package.json");
    const tpl = JSON.parse(readFileSync(tplFile, "utf8")) as { dependencies: Record<string, string> };
    tpl.dependencies[FRAMEWORK_PACKAGE] = RC;
    writeFileSync(tplFile, JSON.stringify(tpl, null, 2));
    copyTree(SKILL, join(repo, "skill"), SKIP);

    // prepack, as `npm publish` runs it: it refuses a template pin that differs from the package's version.
    const packed = spawnSync(process.execPath, [join(pkgDir, "scripts", "bundle.mjs")], { encoding: "utf8" });
    expect(packed.status, packed.stderr).toBe(0);
    expect((JSON.parse(readFileSync(join(pkgDir, "template", "package.json"), "utf8")) as { dependencies: Record<string, string> }).dependencies[FRAMEWORK_PACKAGE]).toBe(RC);

    const r = spawnSync(process.execPath, [join(pkgDir, "bin", "create-prototype-app.js"), "rcapp", "--no-install", "--no-skill"], { cwd: root, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
    expect(r.status, r.stderr).toBe(0);
    const pkg = JSON.parse(readFileSync(join(root, "rcapp", "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies[FRAMEWORK_PACKAGE]).toBe(RC);
  });
});

// ca-cbp.9 (DEC-0818): with --force, every file already in the folder is kept untouched; only the
// template files it lacks are added. package.json is merged (the template's dependencies,
// devDependencies and scripts added where the user lacks them; the user's values and other keys
// kept); the skill copy is kept whole when it exists; the files skipped are returned.
describe("--force keeps every existing file and adds only the missing ones", () => {
  const TEMPLATE_PKG = JSON.parse(readFileSync(join(TEMPLATE, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  const USER_FILES: Record<string, string> = {
    "README.md": "# my readme\n",
    "index.html": "<title>mine</title>\n",
    "src/app.ts": "// my app\n",
    "src/server/routes/hello.ts": "// my route\n",
    "tests/app.test.ts": "// my test\n",
    "config/local.json": '{ "mine": true }\n',
    "migrations/checksums.json": "{}\n",
    "tsconfig.json": "{ }\n",
    "playwright.config.ts": "// my config\n",
    "notes.txt": "keep\n",
  };
  const withFiles = (extra: Record<string, string> = {}): string => {
    const target = join(root, "app");
    for (const [rel, content] of Object.entries({ ...USER_FILES, ...extra })) {
      mkdirSync(dirname(join(target, rel)), { recursive: true });
      writeFileSync(join(target, rel), content);
    }
    return target;
  };
  const pkgOf = (dir: string): Record<string, unknown> => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;

  it("leaves every existing file byte for byte as it was, including README, index.html, src, tests, config, migrations, tsconfig and playwright config", () => {
    const target = withFiles();
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    for (const [rel, content] of Object.entries(USER_FILES)) expect(readFileSync(join(target, rel), "utf8"), rel).toBe(content);
  });

  it("adds every template file the folder lacks, and names the app in the new files only", () => {
    const target = withFiles();
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", appName: "myapp", force: true });
    const have = files(target);
    for (const rel of files(TEMPLATE)) expect(have, rel).toContain(rel);
    // A template file the user lacked is the template's.
    expect(readFileSync(join(target, "src", "server", "routes", "notes.ts"), "utf8")).toBe(readFileSync(join(TEMPLATE, "src", "server", "routes", "notes.ts"), "utf8"));
  });

  it("names the app in a new src/app.ts and index.html when the folder has neither", () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "notes.txt"), "keep\n");
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", appName: "myapp", force: true });
    expect(readFileSync(join(target, "src", "app.ts"), "utf8")).toContain('name: "myapp",');
    expect(readFileSync(join(target, "index.html"), "utf8")).toContain("<title>myapp</title>");
  });

  it("returns the files it skipped because they already existed, sorted, and not the merged ones", () => {
    const target = withFiles({ ".gitignore": "mine/\n", ".claude/settings.json": "{}", "package.json": "{}" });
    const result = create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true }) as { skipped: string[]; merged: string[] };
    const expected = Object.keys(USER_FILES).filter((rel) => existsSync(join(TEMPLATE, rel))).sort();
    expect(result.skipped).toEqual(expected);
    expect(result.merged).toEqual([".claude/settings.json", ".gitignore", "package.json"]);
  });

  it("skips nothing in an empty or new folder", () => {
    const result = create({ target: join(root, "new"), templateDir: TEMPLATE, frameworkSpec: "0.1.0" }) as { skipped: string[]; merged: string[] };
    expect(result.skipped).toEqual([]);
    expect(result.merged).toEqual([]);
  });

  it("merges package.json: the template's dependencies, devDependencies and scripts added where missing, the user's values and other keys kept", () => {
    const mine = {
      name: "my-own-name",
      version: "3.1.4",
      description: "mine",
      scripts: { dev: "my dev", lint: "eslint ." },
      dependencies: { hono: "4.0.0", lodash: "4.17.21" },
      devDependencies: { typescript: "5.0.0" },
      workspaces: ["x"],
    };
    const target = withFiles({ "package.json": JSON.stringify(mine, null, 2) });
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    const pkg = pkgOf(target) as typeof mine & Record<string, unknown>;
    expect(pkg.name).toBe("my-own-name");
    expect(pkg.version).toBe("3.1.4");
    expect(pkg.description).toBe("mine");
    expect(pkg.workspaces).toEqual(["x"]);
    expect(pkg.scripts).toEqual({ ...TEMPLATE_PKG.scripts, dev: "my dev", lint: "eslint ." });
    expect(Object.keys(pkg.scripts).slice(0, 2)).toEqual(["dev", "lint"]);
    expect(pkg.dependencies).toEqual({ ...TEMPLATE_PKG.dependencies, [FRAMEWORK_PACKAGE]: "0.1.0", hono: "4.0.0", lodash: "4.17.21" });
    expect(pkg.devDependencies).toEqual({ ...TEMPLATE_PKG.devDependencies, typescript: "5.0.0" });
    // Only those three sections come from the template.
    expect(pkg.type).toBeUndefined();
    expect(pkg.private).toBeUndefined();
  });

  it("keeps the user's own framework version in package.json", () => {
    const target = withFiles({ "package.json": JSON.stringify({ dependencies: { [FRAMEWORK_PACKAGE]: "0.0.9" } }) });
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    expect((pkgOf(target).dependencies as Record<string, string>)[FRAMEWORK_PACKAGE]).toBe("0.0.9");
  });

  it("adds the three sections whole to a package.json that has none", () => {
    const target = withFiles({ "package.json": JSON.stringify({ name: "x" }) });
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    const pkg = pkgOf(target);
    expect(pkg).toEqual({ name: "x", scripts: TEMPLATE_PKG.scripts, dependencies: { ...TEMPLATE_PKG.dependencies, [FRAMEWORK_PACKAGE]: "0.1.0" }, devDependencies: TEMPLATE_PKG.devDependencies });
  });

  it.each([
    ["not JSON", "{ name: x,"],
    ["empty", ""],
    ["a JSON array", "[]"],
    ["JSON null", "null"],
  ])("stops before changing anything when the existing package.json is %s", (_what, text) => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), text);
    writeFileSync(join(target, "mine.txt"), "keep");
    expect(() => create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true })).toThrow(/package\.json is not a valid JSON object.*nothing was changed/s);
    expect(files(target)).toEqual(["mine.txt", "package.json"]);
    expect(readFileSync(join(target, "package.json"), "utf8")).toBe(text);
  });

  it.each([
    ["dependencies", { dependencies: ["hono"] }],
    ["devDependencies", { devDependencies: "none" }],
    ["scripts", { scripts: null }],
  ])("stops before changing anything when package.json's %s is not an object", (key, mine) => {
    const target = join(root, "app");
    mkdirSync(target);
    const text = JSON.stringify(mine);
    writeFileSync(join(target, "package.json"), text);
    expect(() => create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true })).toThrow(new RegExp(`package\\.json.*${key} is not an object.*nothing was changed`, "s"));
    expect(files(target)).toEqual(["package.json"]);
    expect(readFileSync(join(target, "package.json"), "utf8")).toBe(text);
  });

  it("stops on a bad package.json before merging the settings or the ignore list", () => {
    const target = join(root, "app");
    mkdirSync(join(target, ".claude"), { recursive: true });
    writeFileSync(join(target, "package.json"), "{");
    writeFileSync(join(target, ".claude", "settings.json"), "{}");
    writeFileSync(join(target, ".gitignore"), "mine/\n");
    expect(() => create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true })).toThrow(/package\.json/);
    expect(readFileSync(join(target, ".claude", "settings.json"), "utf8")).toBe("{}");
    expect(readFileSync(join(target, ".gitignore"), "utf8")).toBe("mine/\n");
    expect(files(target)).toEqual([".claude/settings.json", ".gitignore", "package.json"]);
  });

  it("keeps an existing skill copy whole (no file changed or added) and says so", () => {
    const target = withFiles({ [`${SKILL_TARGET}/SKILL.md`]: "my skill\n", [`${SKILL_TARGET}/VERSION`]: "0.0.1\n" });
    const result = create({ target, templateDir: TEMPLATE, skillDir: SKILL, frameworkSpec: "0.1.0", force: true }) as { skill: boolean; skillKept: boolean; skipped: string[] };
    expect(readFileSync(join(target, SKILL_TARGET, "SKILL.md"), "utf8")).toBe("my skill\n");
    expect(readdirSync(join(target, SKILL_TARGET)).sort()).toEqual(["SKILL.md", "VERSION"]);
    expect(result.skill).toBe(false);
    expect(result.skillKept).toBe(true);
    expect(result.skipped).toContain(SKILL_TARGET.split("\\").join("/") + "/");
  });

  it("adds the skill copy when the folder has none", () => {
    const target = withFiles();
    const result = create({ target, templateDir: TEMPLATE, skillDir: SKILL, frameworkSpec: "0.1.0", force: true }) as { skill: boolean; skillKept: boolean };
    expect(existsSync(join(target, SKILL_TARGET, "SKILL.md"))).toBe(true);
    expect(result.skill).toBe(true);
    expect(result.skillKept).toBe(false);
  });

  it("keeps a user's file where the template has a folder, and a user's folder where the template has a file", () => {
    const target = join(root, "app");
    mkdirSync(join(target, "README.md"), { recursive: true });
    writeFileSync(join(target, "README.md", "inside.txt"), "x");
    writeFileSync(join(target, "tests"), "a file\n");
    const result = create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true }) as { skipped: string[] };
    expect(readFileSync(join(target, "README.md", "inside.txt"), "utf8")).toBe("x");
    expect(readFileSync(join(target, "tests"), "utf8")).toBe("a file\n");
    expect(result.skipped).toEqual(expect.arrayContaining(["README.md", "tests"]));
  });

  it("changes nothing on a second --force run over the app it made", () => {
    const target = withFiles({ "package.json": JSON.stringify({ name: "mine", dependencies: { lodash: "4.17.21" } }) });
    create({ target, templateDir: TEMPLATE, skillDir: SKILL, frameworkSpec: "0.1.0", force: true });
    const before = Object.fromEntries(files(target).map((rel) => [rel, readFileSync(join(target, rel), "utf8")]));
    const result = create({ target, templateDir: TEMPLATE, skillDir: SKILL, frameworkSpec: "0.2.0", force: true }) as { skipped: string[] };
    expect(Object.fromEntries(files(target).map((rel) => [rel, readFileSync(join(target, rel), "utf8")]))).toEqual(before);
    expect(result.skipped.length).toBeGreaterThan(Object.keys(USER_FILES).length);
  });

  it("keeps existing files when creating from the published bundle too", () => {
    const { template, skill } = bundle(join(root, "b"));
    const target = withFiles();
    create({ target, templateDir: template, skillDir: skill, frameworkSpec: "0.1.0", force: true });
    for (const [rel, content] of Object.entries(USER_FILES)) expect(readFileSync(join(target, rel), "utf8"), rel).toBe(content);
    expect(existsSync(join(target, ".gitignore"))).toBe(true);
    expect(existsSync(join(target, "gitignore"))).toBe(false);
  });

  // Review of PR #192: symlinks, other package.json sections, a partly filled folder.
  it("keeps a symlink where the template has a file or a folder: not replaced, not followed, listed as skipped", () => {
    const target = join(root, "app");
    const outside = join(root, "outside");
    mkdirSync(target);
    mkdirSync(outside);
    writeFileSync(join(outside, "README"), "outside readme\n");
    writeFileSync(join(outside, "app.ts"), "// outside\n");
    symlinkSync(join(outside, "README"), join(target, "README.md"));
    symlinkSync(outside, join(target, "src"));
    symlinkSync(join(root, "nowhere"), join(target, "tsconfig.json"));
    const result = create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true }) as { skipped: string[] };
    for (const rel of ["README.md", "src", "tsconfig.json"]) expect(lstatSync(join(target, rel)).isSymbolicLink(), rel).toBe(true);
    expect(readlinkSync(join(target, "src"))).toBe(outside);
    expect(readdirSync(outside).sort()).toEqual(["README", "app.ts"]);
    expect(readFileSync(join(outside, "README"), "utf8")).toBe("outside readme\n");
    expect(readFileSync(join(outside, "app.ts"), "utf8")).toBe("// outside\n");
    expect(existsSync(join(root, "nowhere"))).toBe(false);
    expect(result.skipped).toEqual(expect.arrayContaining(["README.md", "src", "tsconfig.json"]));
  });

  it("stops before changing anything when package.json is a symlink that points nowhere", () => {
    const target = join(root, "app");
    mkdirSync(target);
    symlinkSync(join(root, "nowhere.json"), join(target, "package.json"));
    writeFileSync(join(target, "mine.txt"), "keep");
    expect(() => create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true })).toThrow(/package\.json is not a valid JSON object.*nothing was changed/s);
    expect(readdirSync(target).sort()).toEqual(["mine.txt", "package.json"]);
    expect(lstatSync(join(target, "package.json")).isSymbolicLink()).toBe(true);
  });

  it("fills a partly present folder file by file: the user's files in src/ kept, the template's other src/ files added", () => {
    const target = withFiles();
    const result = create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true }) as { skipped: string[] };
    const templateSrc = files(join(TEMPLATE, "src")).map((rel) => `src/${rel}`);
    const mine = Object.keys(USER_FILES).filter((rel) => rel.startsWith("src/"));
    for (const rel of templateSrc.filter((r) => !mine.includes(r))) expect(readFileSync(join(target, rel), "utf8"), rel).toBe(readFileSync(join(TEMPLATE, rel), "utf8"));
    for (const rel of mine) expect(readFileSync(join(target, rel), "utf8"), rel).toBe(USER_FILES[rel]);
    expect(result.skipped.filter((rel) => rel.startsWith("src/"))).toEqual(mine.filter((rel) => templateSrc.includes(rel)).sort());
  });

  it("keeps peerDependencies, optionalDependencies and overrides as the user has them and never takes the template's", () => {
    const mine = { peerDependencies: { react: "18" }, overrides: { hono: "4.0.0" }, dependencies: { [FRAMEWORK_PACKAGE]: "0.0.9" } };
    const theirs = { peerDependencies: { vue: "3" }, optionalDependencies: { fsevents: "2" }, overrides: { zod: "4.0.0", hono: "9.9.9" }, dependencies: { [FRAMEWORK_PACKAGE]: "0.1.0" } };
    expect(mergePackage(mine, theirs)).toEqual(mine);
    const target = withFiles({ "package.json": JSON.stringify({ name: "x", ...mine }) });
    create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", force: true });
    const pkg = pkgOf(target);
    expect(pkg.peerDependencies).toEqual(mine.peerDependencies);
    expect(pkg.overrides).toEqual(mine.overrides);
    expect("optionalDependencies" in pkg).toBe(false);
  });
});

// PL-37, SK-04, DEC-0896: a bundled skill and the packed READMEs name the release's own exact
// version in the create line, so a reader of a release candidate's copy gets that candidate. The
// repository copy keeps both forms (`@latest`, and `@next` for a release candidate).
describe("the create line names the release (PL-37)", () => {
  const CREATE = "npm create @lago-morph/prototype-app";
  const RC = "0.2.0-rc03";

  it("pinCreateLines: every @latest create line names the version; the release-candidate note and paragraph go; other @next text stays", () => {
    const repo = [
      "A new app: `npm create @lago-morph/prototype-app@latest <dir>` (`@next` for a release candidate), or the scaffolder.",
      "",
      "```sh",
      "npm create @lago-morph/prototype-app@latest my-app",
      "```",
      "",
      "If you are evaluating a development release (release candidate), use `@next` instead of `@latest`: see below.",
      "",
      "Next paragraph.",
      "- **New app:** `npm create @lago-morph/prototype-app@next my-app`. The app pins that candidate's exact version.",
      "",
    ].join("\n");
    expect(pinCreateLines(repo, RC)).toBe(
      [
        `A new app: \`${CREATE}@${RC} <dir>\`, or the scaffolder.`,
        "",
        "```sh",
        `${CREATE}@${RC} my-app`,
        "```",
        "",
        "Next paragraph.",
        "- **New app:** `npm create @lago-morph/prototype-app@next my-app`. The app pins that candidate's exact version.",
        "",
      ].join("\n"),
    );
    expect(pinCreateLines("no create line here\n", RC)).toBe("no create line here\n");
  });

  it("pinCreateLines refuses a version that is not exact, and text it would leave naming @latest", () => {
    expect(() => pinCreateLines("x", "latest")).toThrow(/exact version/);
    expect(() => pinCreateLines("x", "^0.2.0")).toThrow(/exact version/);
    // DEC-0792: rc01 to rc99 only (evaluation N-1).
    expect(() => pinCreateLines("x", "0.2.0-rc00")).toThrow(/exact version/);
    expect(() => pinCreateLines("x", "0.2.0-rc100")).toThrow(/exact version/);
    expect(pinCreateLines("x", "0.2.0-rc99")).toBe("x");
    expect(() => pinCreateLines("Use `@next` instead of `@latest` here.\n", RC)).toThrow(/@latest/);
  });

  it("copySkill from the repository's skill names the plugin version in SKILL.md, local-development.md and owner-tasks.md, and leaves no @latest anywhere", () => {
    const plugin = JSON.parse(readFileSync(join(SKILL, ".claude-plugin", "plugin.json"), "utf8")) as { version: string };
    const out = join(root, "skill");
    copySkill(SKILL, out);
    const read = (f: string): string => readFileSync(join(out, f), "utf8");
    expect(read("SKILL.md")).toContain(`\`${CREATE}@${plugin.version} <dir>\``);
    expect(read("reference/local-development.md")).toContain(`${CREATE}@${plugin.version} my-app`);
    expect(read("reference/owner-tasks.md")).toContain(`${CREATE}@${plugin.version} my-app`);
    for (const f of files(out).filter((x) => x.endsWith(".md"))) {
      expect(read(f), f).not.toContain(`${CREATE}@latest`);
      expect(read(f), f).not.toContain("(`@next` for a release candidate)");
      expect(read(f), f).not.toContain("instead of `@latest`");
    }
    // The release-candidate section keeps its `@next` line.
    expect(read("reference/local-development.md")).toContain(`${CREATE}@next my-app`);
    // Every other file is copied byte for byte.
    const changed = files(out).filter((f) => f !== "VERSION" && read(f) !== readFileSync(join(SKILL, f), "utf8"));
    expect(changed.sort()).toEqual(["SKILL.md", "reference/local-development.md", "reference/owner-tasks.md"]);
    // The repository's copy keeps both forms.
    expect(readFileSync(join(SKILL, "SKILL.md"), "utf8")).toContain(`${CREATE}@latest <dir>\` (\`@next\` for a release candidate)`);
  });

  it("a release candidate's skill copy names that candidate; a copy of a copy stays as it is", () => {
    const skill = join(root, "src-skill");
    copyTree(SKILL, skill, new Set());
    const manifest = join(skill, ".claude-plugin", "plugin.json");
    writeFileSync(manifest, JSON.stringify({ ...(JSON.parse(readFileSync(manifest, "utf8")) as object), version: RC }));
    expect(copySkill(skill, join(root, "a"))).toBe(RC);
    expect(readFileSync(join(root, "a", "SKILL.md"), "utf8")).toContain(`\`${CREATE}@${RC} <dir>\``);
    expect(copySkill(join(root, "a"), join(root, "b"))).toBe(RC);
    expect(readFileSync(join(root, "b", "SKILL.md"), "utf8")).toBe(readFileSync(join(root, "a", "SKILL.md"), "utf8"));
  });

  /** A repository copy at version RC with the three packages' bundle scripts and READMEs. */
  function rcRepo(): string {
    const repo = join(root, "repo");
    for (const pkg of ["create-prototype-app", "framework", "prototype-framework-skill"]) {
      const from = join(REPO, "packages", pkg);
      const to = join(repo, "packages", pkg);
      for (const part of ["bin", "lib", "scripts"]) if (existsSync(join(from, part))) copyTree(join(from, part), join(to, part), SKIP);
      writeFileSync(join(to, "README.md"), readFileSync(join(from, "README.md")));
      const pkgJson = JSON.parse(readFileSync(join(from, "package.json"), "utf8")) as object;
      writeFileSync(join(to, "package.json"), JSON.stringify({ ...pkgJson, version: RC }, null, 2));
    }
    copyTree(TEMPLATE, join(repo, "apps", "template"), SKIP);
    const tplFile = join(repo, "apps", "template", "package.json");
    const tpl = JSON.parse(readFileSync(tplFile, "utf8")) as { dependencies: Record<string, string> };
    tpl.dependencies[FRAMEWORK_PACKAGE] = RC;
    writeFileSync(tplFile, JSON.stringify(tpl, null, 2));
    copyTree(SKILL, join(repo, "skill"), SKIP);
    const manifest = join(repo, "skill", ".claude-plugin", "plugin.json");
    writeFileSync(manifest, JSON.stringify({ ...(JSON.parse(readFileSync(manifest, "utf8")) as object), version: RC }));
    return repo;
  }

  it.each([
    ["create-prototype-app", "scripts/bundle.mjs"],
    ["framework", "scripts/bundle-skill.mjs"],
  ])("prepack of %s names the release candidate in its bundled skill and its README; postpack restores the README", (pkg, script) => {
    const repo = rcRepo();
    const pkgDir = join(repo, "packages", pkg);
    const before = readdirSync(pkgDir).sort();
    const readme = readFileSync(join(pkgDir, "README.md"), "utf8");
    expect(readme).toContain(`${CREATE}@latest my-app`);
    const packed = spawnSync(process.execPath, [join(pkgDir, script)], { encoding: "utf8" });
    expect(packed.status, packed.stderr).toBe(0);
    const bundled = readFileSync(join(pkgDir, "README.md"), "utf8");
    expect(bundled).toContain(`${CREATE}@${RC} my-app`);
    expect(bundled).not.toContain(`${CREATE}@latest`);
    expect(bundled).not.toContain("instead of `@latest`");
    expect(readFileSync(join(pkgDir, "skill", "SKILL.md"), "utf8")).toContain(`\`${CREATE}@${RC} <dir>\``);
    expect(readFileSync(join(pkgDir, "skill", "reference", "local-development.md"), "utf8")).toContain(`${CREATE}@${RC} my-app`);
    // A second prepack (a re-run after a failed pack) keeps the repository's README to restore.
    expect(spawnSync(process.execPath, [join(pkgDir, script)], { encoding: "utf8" }).status).toBe(0);
    const cleaned = spawnSync(process.execPath, [join(pkgDir, script), "--clean"], { encoding: "utf8" });
    expect(cleaned.status, cleaned.stderr).toBe(0);
    expect(readFileSync(join(pkgDir, "README.md"), "utf8")).toBe(readme);
    expect(readdirSync(pkgDir).sort()).toEqual(before);
  });

  // Evaluation N-6: a prepack that fails leaves the repository's README as it was, with no backup.
  it.each([
    ["create-prototype-app", "scripts/bundle.mjs"],
    ["framework", "scripts/bundle-skill.mjs"],
  ])("a failed prepack of %s leaves its README as the repository has it", (pkg, script) => {
    const repo = rcRepo();
    const pkgDir = join(repo, "packages", pkg);
    const stale = `${readFileSync(join(pkgDir, "README.md"), "utf8")}\nUse \`@next\` instead of \`@latest\` here.\n`;
    writeFileSync(join(pkgDir, "README.md"), stale);
    const packed = spawnSync(process.execPath, [join(pkgDir, script)], { encoding: "utf8" });
    expect(packed.status).not.toBe(0);
    expect(packed.stderr).toMatch(/@latest/);
    expect(readFileSync(join(pkgDir, "README.md"), "utf8")).toBe(stale);
    expect(existsSync(join(pkgDir, README_BACKUP))).toBe(false);
  });

  it("restoreReadme puts back a README a failed pack left pinned (prepack ran, postpack did not)", () => {
    const dir = join(root, "pkg");
    mkdirSync(dir);
    const text = `# x\n\n\`\`\`sh\n${CREATE}@latest my-app\n\`\`\`\n`;
    writeFileSync(join(dir, "README.md"), text);
    pinReadme(dir, RC);
    expect(readFileSync(join(dir, "README.md"), "utf8")).toContain(`${CREATE}@${RC} my-app`);
    restoreReadme(dir);
    expect(readFileSync(join(dir, "README.md"), "utf8")).toBe(text);
    expect(existsSync(join(dir, README_BACKUP))).toBe(false);
  });

  it("prepack of the skill package names the release candidate in its bundled skill", () => {
    const repo = rcRepo();
    const pkgDir = join(repo, "packages", "prototype-framework-skill");
    const packed = spawnSync(process.execPath, [join(pkgDir, "scripts", "bundle.mjs")], { encoding: "utf8" });
    expect(packed.status, packed.stderr).toBe(0);
    expect(readFileSync(join(pkgDir, "skill", "SKILL.md"), "utf8")).toContain(`\`${CREATE}@${RC} <dir>\``);
  });

  it("an app made from the release candidate's starter carries the candidate's create line in its skill copy", () => {
    const repo = rcRepo();
    const pkgDir = join(repo, "packages", "create-prototype-app");
    expect(spawnSync(process.execPath, [join(pkgDir, "scripts", "bundle.mjs")], { encoding: "utf8" }).status).toBe(0);
    const r = spawnSync(process.execPath, [join(pkgDir, "bin", "create-prototype-app.js"), "rcapp", "--no-install"], { cwd: root, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(root, "rcapp", SKILL_TARGET, "SKILL.md"), "utf8")).toContain(`\`${CREATE}@${RC} <dir>\``);
  });
});

// WP-10 evaluator's tests (test-case author, from PL-35 (a), PL-37, Q3-17 (a), DEC-0792 and
// RELEASING.md "Release candidates"; not from the implementation). Edge cases listed first:
// - boundaries: a version outside DEC-0792's shape (rc1, rc.1, rc100, beta01, RC01, a v prefix, a
//   dist-tag, empty) is refused; rc01, rc99 and a final X.Y.Z are taken (promotion to final changes
//   only the versions, so the final's bundled copy must name X.Y.Z by itself);
// - text: a repository line that still says `@latest` in a form the substitution misses stops the
//   pack with nothing pinned (RELEASING.md step 4: "stops the pack");
// - `--name` with `--force` in a folder with no package.json: the new package.json carries the name;
// - the repository's READMEs keep both forms (`@latest`, and `@next` for a candidate);
// - not applicable: order and time, access, concurrency (local file copies, one process).
describe("WP-10 evaluator: create line, versions and --name edge cases", () => {
  const CREATE = "npm create @lago-morph/prototype-app";

  it("pinCreateLines takes only a DEC-0792 release version: X.Y.Z or X.Y.Z-rcNN", () => {
    for (const v of ["0.2.0-rc1", "0.2.0-rc.1", "0.2.0-rc100", "0.2.0-beta01", "0.2.0-RC01", "v0.2.0", "next", "latest", ""]) {
      expect(() => pinCreateLines(`${CREATE}@latest my-app\n`, v), v).toThrow(/exact version/);
    }
    for (const v of ["0.2.0", "0.2.0-rc01", "0.2.0-rc99", "1.10.3"]) {
      expect(pinCreateLines(`${CREATE}@latest my-app\n`, v), v).toBe(`${CREATE}@${v} my-app\n`);
    }
  });

  it("a final release's bundled skill names X.Y.Z, with no @latest and no release-candidate note", () => {
    const skill = join(root, "src-skill");
    copyTree(SKILL, skill, new Set());
    const manifest = join(skill, ".claude-plugin", "plugin.json");
    writeFileSync(manifest, JSON.stringify({ ...(JSON.parse(readFileSync(manifest, "utf8")) as object), version: "0.2.0" }));
    expect(copySkill(skill, join(root, "out"))).toBe("0.2.0");
    const md = readFileSync(join(root, "out", "SKILL.md"), "utf8");
    expect(md).toContain(`\`${CREATE}@0.2.0 <dir>\``);
    expect(md).not.toContain(`${CREATE}@latest`);
    expect(md).not.toContain("for a release candidate)");
    expect(readFileSync(join(root, "out", "reference", "local-development.md"), "utf8")).toContain(`${CREATE}@0.2.0 my-app`);
    expect(readFileSync(join(root, "out", "VERSION"), "utf8")).toBe("0.2.0\n");
  });

  it("--name with --force in a folder that has files but no package.json names the new package.json", () => {
    const target = join(root, "my-folder");
    mkdirSync(target);
    writeFileSync(join(target, "notes.txt"), "mine\n");
    const r = create({ target, templateDir: TEMPLATE, frameworkSpec: "0.1.0", appName: "board", force: true });
    expect(r.packageName).toBe("board");
    expect((JSON.parse(readFileSync(join(target, "package.json"), "utf8")) as { name: string }).name).toBe("board");
    expect(readFileSync(join(target, "notes.txt"), "utf8")).toBe("mine\n");
  });

  it("a repository line still naming `@latest` in another form stops the starter's prepack, with the README not pinned", () => {
    const repo = join(root, "repo");
    const from = join(REPO, "packages", "create-prototype-app");
    const pkgDir = join(repo, "packages", "create-prototype-app");
    for (const part of ["bin", "lib", "scripts"]) copyTree(join(from, part), join(pkgDir, part), SKIP);
    writeFileSync(join(pkgDir, "README.md"), readFileSync(join(from, "README.md")));
    writeFileSync(join(pkgDir, "package.json"), readFileSync(join(from, "package.json")));
    copyTree(TEMPLATE, join(repo, "apps", "template"), SKIP);
    copyTree(SKILL, join(repo, "skill"), SKIP);
    const stale = "To start, use the `@latest` tag of the starter.";
    const ref = join(repo, "skill", "reference", "local-development.md");
    writeFileSync(ref, `${readFileSync(ref, "utf8")}\n${stale}\n`);
    const readme = readFileSync(join(pkgDir, "README.md"), "utf8");
    const r = spawnSync(process.execPath, [join(pkgDir, "scripts", "bundle.mjs")], { encoding: "utf8" });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("would still name @latest");
    expect(r.stderr).toContain(stale);
    expect(readFileSync(join(pkgDir, "README.md"), "utf8")).toBe(readme);
    expect(existsSync(join(pkgDir, ".README.repo.md"))).toBe(false);
  });

  it("the repository's READMEs keep both forms: `@latest`, and `@next` for a release candidate", () => {
    for (const pkg of ["create-prototype-app", "framework"]) {
      const readme = readFileSync(join(REPO, "packages", pkg, "README.md"), "utf8");
      expect(readme, pkg).toContain(`${CREATE}@latest my-app`);
      expect(readme, pkg).toContain(`${CREATE}@next my-app`);
    }
  });
});
