import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { main, scaffold, TYPE_MODULE_WARNING } from "./scaffold.mjs";

const PKG = "@lago-morph/prototype-framework";
let root: string;
let template: string;
let tarball: string;
let installs: string[];
const install = (dir: string): void => {
  installs.push(dir);
};

function listTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p)] = readFileSync(p, "utf8");
    }
  };
  walk(dir);
  return out;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "scaffold-unit-"));
  template = join(root, "template");
  mkdirSync(join(template, "src"), { recursive: true });
  mkdirSync(join(template, "node_modules", "x"), { recursive: true });
  mkdirSync(join(template, ".framework"), { recursive: true });
  writeFileSync(join(template, "src", "app.ts"), "export {};\n");
  writeFileSync(join(template, "node_modules", "x", "index.js"), "");
  writeFileSync(join(template, ".framework", "state"), "");
  writeFileSync(join(template, ".gitignore"), ".dev.vars\n");
  writeFileSync(
    join(template, "package.json"),
    JSON.stringify({ name: "template", dependencies: { [PKG]: "0.1.0", hono: "4.13.13" } }, null, 2) + "\n",
  );
  tarball = join(root, "lago-morph-prototype-framework-0.1.0.tgz");
  writeFileSync(tarball, "fake tarball");
  installs = [];
});

describe("scaffold", () => {
  it("copies the template into a new directory, leaving out build and dependency output", async () => {
    const target = join(root, "app");
    await scaffold({ target, templateDir: template, tarball, version: "0.1.0", install });
    const tree = listTree(target);
    expect(tree["src/app.ts"]).toBe("export {};\n");
    expect(Object.keys(tree).some((p) => p.startsWith("node_modules"))).toBe(false);
    expect(Object.keys(tree).some((p) => p.startsWith(".framework"))).toBe(false);
  });

  it("installs the framework from the npm pack tarball at the exact version", async () => {
    const target = join(root, "app");
    await scaffold({ target, templateDir: template, tarball, version: "0.1.0", install });
    const pkg = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
    expect(pkg.dependencies[PKG]).toBe("file:vendor/lago-morph-prototype-framework-0.1.0.tgz");
    expect(pkg.dependencies.hono).toBe("4.13.13");
    expect(readFileSync(join(target, "vendor", "lago-morph-prototype-framework-0.1.0.tgz"), "utf8")).toBe(
      "fake tarball",
    );
    expect(installs).toEqual([target]);
  });

  it("refuses a tarball whose version differs from the template's exact pin", async () => {
    const target = join(root, "app");
    await expect(scaffold({ target, templateDir: template, tarball, version: "0.2.0", install })).rejects.toThrow(
      /0\.2\.0.*0\.1\.0/,
    );
    expect(existsSync(target)).toBe(false);
    expect(installs).toEqual([]);
  });

  it("[SKILL-AC-005] scaffolding into a directory with existing files stops without changing them", async () => {
    const target = join(root, "app");
    mkdirSync(join(target, "src"), { recursive: true });
    writeFileSync(join(target, "src", "app.ts"), "mine\n");
    writeFileSync(join(target, "notes.txt"), "keep\n");
    const before = listTree(target);
    await expect(scaffold({ target, templateDir: template, tarball, version: "0.1.0", install })).rejects.toThrow(
      /not empty/,
    );
    expect(listTree(target)).toEqual(before);
    expect(installs).toEqual([]);
  });

  // DEC-0818: --force keeps every existing file and adds only the missing ones (it used to overwrite).
  it("with force, keeps every existing file, adds the missing ones and returns the ones it skipped", async () => {
    const target = join(root, "app");
    mkdirSync(join(target, "src"), { recursive: true });
    writeFileSync(join(target, "src", "app.ts"), "mine\n");
    writeFileSync(join(template, "README.md"), "template readme\n");
    const result = await scaffold({ target, templateDir: template, tarball, version: "0.1.0", install, force: true });
    expect(readFileSync(join(target, "src", "app.ts"), "utf8")).toBe("mine\n");
    expect(readFileSync(join(target, "README.md"), "utf8")).toBe("template readme\n");
    expect(result.skipped).toEqual(["src/app.ts"]);
    expect(installs).toEqual([target]);
  });

  it("with force, merges an existing package.json: the template's dependencies added, the user's values and keys kept", async () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "mine", scripts: { dev: "my dev" }, dependencies: { hono: "4.0.0", lodash: "4.17.21" } }));
    const result = await scaffold({ target, templateDir: template, tarball, version: "0.1.0", install, force: true });
    const pkg = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
    expect(pkg).toEqual({
      name: "mine",
      scripts: { dev: "my dev" },
      dependencies: { hono: "4.0.0", lodash: "4.17.21", [PKG]: "file:vendor/lago-morph-prototype-framework-0.1.0.tgz" },
    });
    expect(result.merged).toEqual(["package.json"]);
  });

  // DEC-0820: a framework the user already lists in another dependency section is not added again.
  it("with force, does not add the framework to dependencies when the user lists it under devDependencies, and returns its name", async () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "mine", devDependencies: { [PKG]: "0.0.9" } }));
    const result = await scaffold({ target, templateDir: template, tarball, version: "0.1.0", install, force: true });
    const pkg = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
    expect(pkg.devDependencies).toEqual({ [PKG]: "0.0.9" });
    expect(pkg.dependencies === undefined || !(PKG in pkg.dependencies)).toBe(true);
    expect(result.keptDependencies).toEqual([PKG]);
  });

  // DEC-0820: "type": "module" is never added; the result says it is missing so the CLI warns.
  it("with force, leaves a package.json without \"type\": \"module\" without it and returns typeModuleMissing", async () => {
    writeFileSync(join(template, "package.json"), JSON.stringify({ name: "template", type: "module", dependencies: { [PKG]: "0.1.0" } }));
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "mine" }));
    const result = await scaffold({ target, templateDir: template, tarball, version: "0.1.0", install, force: true });
    expect("type" in JSON.parse(readFileSync(join(target, "package.json"), "utf8"))).toBe(false);
    expect(result.typeModuleMissing).toBe(true);
  });

  it("with force, merges an existing .gitignore and .claude/settings.json instead of replacing them", async () => {
    mkdirSync(join(template, ".claude"), { recursive: true });
    writeFileSync(join(template, ".claude", "settings.json"), JSON.stringify({ permissions: { deny: ["Read(.dev.vars)"] } }));
    const target = join(root, "app");
    mkdirSync(join(target, ".claude"), { recursive: true });
    writeFileSync(join(target, ".gitignore"), "mine/\n");
    writeFileSync(join(target, ".claude", "settings.json"), JSON.stringify({ model: "opus", permissions: { deny: ["Read(x)"] } }));
    await scaffold({ target, templateDir: template, tarball, version: "0.1.0", install, force: true });
    expect(readFileSync(join(target, ".gitignore"), "utf8").split("\n")).toEqual(expect.arrayContaining(["mine/", ".dev.vars"]));
    expect(readFileSync(join(target, ".gitignore"), "utf8").startsWith("mine/\n")).toBe(true);
    expect(JSON.parse(readFileSync(join(target, ".claude", "settings.json"), "utf8"))).toEqual({ model: "opus", permissions: { deny: ["Read(x)", "Read(.dev.vars)"] } });
  });

  it("with force, stops before changing anything or installing when the existing package.json is not valid JSON", async () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), "{");
    await expect(scaffold({ target, templateDir: template, tarball, version: "0.1.0", install, force: true })).rejects.toThrow(/package\.json is not a valid JSON object.*nothing was changed/s);
    expect(listTree(target)).toEqual({ "package.json": "{" });
    expect(installs).toEqual([]);
  });

  it("with force, keeps an existing vendor/ tarball of the same name and lists it as skipped", async () => {
    const target = join(root, "app");
    mkdirSync(join(target, "vendor"), { recursive: true });
    writeFileSync(join(target, "vendor", "lago-morph-prototype-framework-0.1.0.tgz"), "my older build");
    const result = await scaffold({ target, templateDir: template, tarball, version: "0.1.0", install, force: true });
    expect(readFileSync(join(target, "vendor", "lago-morph-prototype-framework-0.1.0.tgz"), "utf8")).toBe("my older build");
    expect(result.skipped).toContain("vendor/lago-morph-prototype-framework-0.1.0.tgz");
  });

  it("copies the template's .gitignore, so a scaffolded app never commits local state or dev secrets", async () => {
    const target = join(root, "app");
    await scaffold({ target, templateDir: template, tarball, version: "0.1.0", install });
    expect(readFileSync(join(target, ".gitignore"), "utf8")).toBe(".dev.vars\n");
    const real = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "..", "..", "apps", "template", ".gitignore"),
      "utf8",
    )
      .split("\n")
      .map((line) => line.trim().replace(/\/$/, ""));
    for (const entry of [".dev.vars", ".framework", ".wrangler", ".logs", "node_modules"]) {
      expect(real).toContain(entry);
    }
  });
});

// ca-cvw.19 (DEC-0818, DEC-0820; SKILL-AC-009's output, as the starter's tests check it): what
// `skill/scripts/scaffold --force` prints. `main` is the command's whole run (arguments, pack,
// scaffold, output) with the npm pack and npm install steps replaced by fakes.
describe("scaffold command: what --force prints", () => {
  type Run = { code: number; out: string[]; err: string[] };
  const cli = async (...args: string[]): Promise<Run> => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(args, {
      templateDir: template,
      pack: () => ({ tarball, version: "0.1.0" }),
      install,
      log: (s: string) => out.push(...s.split("\n")),
      warn: (s: string) => err.push(...s.split("\n")),
    });
    return { code, out, err };
  };

  it("prints the merged files, each kept dependency under one heading, each skipped file, then the scaffolded line", async () => {
    const target = join(root, "app");
    mkdirSync(join(target, "src"), { recursive: true });
    writeFileSync(join(target, "src", "app.ts"), "// mine\n");
    writeFileSync(join(target, ".gitignore"), "mine/\n");
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "mine", type: "module", devDependencies: { hono: "4.0.0", [PKG]: "0.0.9" } }));
    const r = await cli(target, "--force");
    expect(r.code).toBe(0);
    expect(r.out).toEqual([
      "Merged the template's entries into your .gitignore, package.json (your values kept).",
      "Kept 2 dependency(ies) your package.json already lists, without the template's entry:",
      `  ${PKG}`,
      "  hono",
      "Kept 1 existing file(s) as they were, without the template's version:",
      "  src/app.ts",
      `Scaffolded ${target}. Next: cd there, then npm run dev / npm run verify.`,
    ]);
    expect(r.err).toEqual([]);
    expect(installs).toEqual([target]);
  });

  it("lists an existing vendor/ tarball among the skipped files", async () => {
    const target = join(root, "app");
    mkdirSync(join(target, "vendor"), { recursive: true });
    writeFileSync(join(target, "vendor", "lago-morph-prototype-framework-0.1.0.tgz"), "mine");
    const r = await cli(target, "--force");
    expect(r.out).toContain("Kept 1 existing file(s) as they were, without the template's version:");
    expect(r.out).toContain("  vendor/lago-morph-prototype-framework-0.1.0.tgz");
  });

  it('warns on standard error, with the exact line to add, when the merged package.json has no "type": "module"', async () => {
    // The real template is ES modules; the fixture template becomes so too for this case.
    writeFileSync(join(template, "package.json"), JSON.stringify({ name: "template", type: "module", dependencies: { [PKG]: "0.1.0", hono: "4.13.13" } }, null, 2) + "\n");
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "mine" }));
    const r = await cli(target, "--force");
    expect(r.code).toBe(0);
    expect(r.err).toEqual(TYPE_MODULE_WARNING.split("\n"));
    expect(r.err).toContain('  "type": "module"');
    expect(r.err.join("\n")).toMatch(/the build may fail/);
    expect(r.err.join("\n")).toMatch(/CommonJS/);
    expect(r.out.join("\n")).not.toContain('"type": "module"');
  });

  it('prints no warning when the merged package.json has "type": "module", and no kept-dependency heading when none was kept', async () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "mine", type: "module" }));
    const r = await cli(target, "--force");
    expect(r.err).toEqual([]);
    expect(r.out).toEqual(["Merged the template's entries into your package.json (your values kept).", `Scaffolded ${target}. Next: cd there, then npm run dev / npm run verify.`]);
  });

  it("prints only the scaffolded line for a new directory, with or without --force", async () => {
    for (const [name, force] of [["a", false], ["b", true]] as const) {
      const target = join(root, name);
      const r = await cli(target, ...(force ? ["--force"] : []));
      expect(r).toEqual({ code: 0, out: [`Scaffolded ${target}. Next: cd there, then npm run dev / npm run verify.`], err: [] });
    }
  });

  it("refuses a non-empty directory without --force: exit 1, the reason on standard error, nothing printed or installed", async () => {
    const target = join(root, "app");
    mkdirSync(target);
    writeFileSync(join(target, "README.md"), "mine\n");
    const r = await cli(target);
    expect(r.code).toBe(1);
    expect(r.out).toEqual([]);
    expect(r.err.join("\n")).toMatch(/^scaffold: target directory .* is not empty; nothing was changed/);
    expect(installs).toEqual([]);
  });

  it("exits 2 with the usage on bad arguments", async () => {
    for (const args of [[], ["a", "b"], ["a", "--bogus"]]) {
      const r = await cli(...args);
      expect(r.code, args.join(" ")).toBe(2);
      expect(r.err).toEqual(["usage: scaffold <new-app-dir> [--force]"]);
    }
  });
});

// WP-10 evaluator (ca-cvw.19): the real executable routes `main`'s output to the process's
// standard output and error (the tests above use captured fakes).
describe("WP-10 evaluator: skill/scripts/scaffold as a process", () => {
  it("bad arguments: exit 2, the usage on standard error, nothing on standard output", async () => {
    const { spawnSync } = await import("node:child_process");
    const bin = join(dirname(fileURLToPath(import.meta.url)), "scaffold");
    for (const args of [[], ["a", "--bogus"]]) {
      const r = spawnSync(process.execPath, [bin, ...args], { cwd: root, encoding: "utf8" });
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.stderr).toBe("usage: scaffold <new-app-dir> [--force]\n");
      expect(r.stdout).toBe("");
    }
  });
});
