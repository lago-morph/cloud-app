import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { scaffold } from "./scaffold.mjs";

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
