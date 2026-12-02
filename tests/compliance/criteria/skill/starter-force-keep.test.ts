/**
 * SKILL-AC-009 (docs/components/skill.md §4, SKILL-REQ-005, DEC-0818; Where: Local): "With
 * `--force`, the starter leaves every file already in the directory
 * byte for byte as it was and add only the template files it lacks; an existing `package.json`
 * keeps every key and value and gains the template's `dependencies`, `devDependencies` and
 * `scripts` entries it lacks; an existing skill copy in `.claude/skills/prototype-framework/` is
 * kept whole, and the output names `npm run upgrade` to refresh it; the output lists every file
 * skipped because it existed; an existing `package.json` that is not a JSON object stops it with
 * exit 1, naming the file, and nothing in the directory is changed; a template dependency whose
 * name the user's `package.json` already lists in `dependencies`, `devDependencies`,
 * `peerDependencies` or `optionalDependencies` is not added, the user's entry is kept, and the
 * output names it; an existing `package.json` without `"type": "module"` is not given it, and the
 * output warns that the app is ES modules, gives the exact line `"type": "module"`, says the build
 * may fail without it and that adding it changes how existing `.js` files load (CommonJS) (DEC-0820)."
 *
 * Runs the starter's real bin from the repository (`--no-install --force`, with and without
 * `--no-skill`) on a directory that already holds the user's files. Written from the criterion.
 * The repository scaffolder shares the code (`writeTemplate`); its `--force` is unit-tested in
 * `skill/scripts/scaffold.unit.test.ts`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { tag } from "../../harness/index.js";
import { isLocal, REPO_ROOT } from "../core/support/repo.js";

const BIN = join(REPO_ROOT, "packages", "create-prototype-app", "bin", "create-prototype-app.js");
const TEMPLATE = join(REPO_ROOT, "apps", "template");
const TIMEOUT = 2 * 60_000;

/** The user's own files, each at a path the template also has, plus one it does not. */
const USER_FILES: Record<string, string> = {
  "README.md": "# My app\n",
  "index.html": "<title>mine</title>\n",
  "src/app.ts": "// my app\n",
  "tests/app.test.ts": "// my test\n",
  "config/local.json": '{ "mine": true }\n',
  "migrations/checksums.json": "{}\n",
  "tsconfig.json": "{ }\n",
  "playwright.config.ts": "// my config\n",
  "notes.txt": "keep\n",
};

interface Pkg {
  name?: string;
  type?: string;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  [key: string]: unknown;
}

/** Every file under `dir`, `/`-separated, sorted. */
function files(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const rel = prefix === "" ? name : `${prefix}/${name}`;
    if (lstatSync(join(dir, name)).isDirectory()) out.push(...files(join(dir, name), rel));
    else out.push(rel);
  }
  return out.sort();
}

/**
 * The template's files a new app gets: its committed content, without the local state a run of
 * `dev`, `verify` or a build leaves in `apps/template` (git-ignored there, and never copied by the
 * starter: `SKIP` in create-prototype-app's `lib/create.mjs`). Root cause 2026-12-02-starter-force-keep-template-local-state.
 */
const LOCAL_STATE = new Set(["node_modules", "dist", ".framework", ".wrangler", ".logs", ".dev.vars", "test-results", "playwright-report", "blob-report"]);
const templateFiles = (): string[] => files(TEMPLATE).filter((rel) => !rel.split("/").some((part) => LOCAL_STATE.has(part)));

/** The paths the output lists under its "Kept … existing file(s)" line. */
function listedSkipped(stdout: string): string[] {
  const lines = stdout.split("\n");
  const at = lines.findIndex((l) => /^Kept \d+ existing file/.test(l));
  if (at < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith("  ")) break;
    out.push(line.trim());
  }
  return out;
}

function run(dir: string, extra: string[] = ["--no-skill"]): { status: number | null; stdout: string; out: string } {
  const r = spawnSync(process.execPath, [BIN, dir, "--no-install", ...extra, "--force"], { cwd: join(dir, ".."), encoding: "utf8", timeout: TIMEOUT - 10_000 });
  return { status: r.status, stdout: r.stdout, out: `exit ${String(r.status)}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}` };
}

if (isLocal()) {
  describe("SKILL: the starter's --force keeps every existing file", () => {
    const roots: string[] = [];
    afterAll(() => {
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    });

    function target(extra: Record<string, string> = {}): string {
      const root = mkdtempSync(join(tmpdir(), "skill-ac-009-"));
      roots.push(root);
      const dir = join(root, "myapp");
      for (const [rel, content] of Object.entries({ ...USER_FILES, ...extra })) {
        mkdirSync(join(dir, rel, ".."), { recursive: true });
        writeFileSync(join(dir, rel), content);
      }
      return dir;
    }

    it(
      tag("SKILL-AC-009", "starter --force leaves every existing file byte for byte as it was, adds only the template files it lacks, and lists the files it skipped"),
      () => {
        const dir = target();
        const r = run(dir);
        expect(r.status, r.out).toBe(0);
        for (const [rel, content] of Object.entries(USER_FILES)) expect(readFileSync(join(dir, rel), "utf8"), rel).toBe(content);
        const have = files(dir);
        for (const rel of templateFiles()) expect(have, rel).toContain(rel);
        expect(readFileSync(join(dir, "src", "server", "routes", "notes.ts"), "utf8")).toBe(readFileSync(join(TEMPLATE, "src", "server", "routes", "notes.ts"), "utf8"));
        // Every skipped file is listed, and no file that was added.
        const listed = listedSkipped(r.stdout);
        expect(listed.sort(), r.out).toEqual(Object.keys(USER_FILES).filter((rel) => existsSync(join(TEMPLATE, rel))).sort());
        // The heading counts exactly the files listed under it.
        expect(r.stdout, r.out).toContain(`\nKept ${listed.length} existing file(s) as they were, without the template's version:\n`);
      },
      TIMEOUT,
    );

    it(
      tag("SKILL-AC-009", "starter --force keeps every key and value of an existing package.json and adds the template's missing dependencies, devDependencies and scripts"),
      () => {
        const template = JSON.parse(readFileSync(join(TEMPLATE, "package.json"), "utf8")) as Pkg;
        const mine = { name: "my-own", version: "2.0.0", author: "me", scripts: { dev: "my dev", lint: "eslint ." }, dependencies: { hono: "4.0.0", lodash: "4.17.21" }, devDependencies: { typescript: "5.0.0" } };
        const dir = target({ "package.json": JSON.stringify(mine, null, 2) });
        const r = run(dir);
        expect(r.status, r.out).toBe(0);
        const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Pkg;
        expect(pkg.name).toBe("my-own");
        expect(pkg.version).toBe("2.0.0");
        expect(pkg.author).toBe("me");
        expect(pkg.scripts).toEqual({ ...template.scripts, dev: "my dev", lint: "eslint ." });
        expect(pkg.dependencies).toEqual({ ...template.dependencies, hono: "4.0.0", lodash: "4.17.21" });
        expect(pkg.devDependencies).toEqual({ ...template.devDependencies, typescript: "5.0.0" });
        expect(r.stdout, r.out).toContain("\nMerged the template's entries into your package.json (your values kept).\n");
        expect(listedSkipped(r.stdout)).not.toContain("package.json");
      },
      TIMEOUT,
    );

    it(
      tag("SKILL-AC-009", "starter --force adds no template dependency the user's package.json already lists in any dependency section, keeps the user's entry and names it in the output"),
      () => {
        const template = JSON.parse(readFileSync(join(TEMPLATE, "package.json"), "utf8")) as Pkg;
        const framework = "@lago-morph/prototype-framework";
        const mine = {
          name: "my-own",
          devDependencies: { [framework]: "^0.1.0" },
          peerDependencies: { hono: ">=4" },
          optionalDependencies: { vitest: "4.0.0" },
          dependencies: { typescript: "5.0.0" },
        };
        const dir = target({ "package.json": JSON.stringify(mine, null, 2) });
        const r = run(dir);
        expect(r.status, r.out).toBe(0);
        const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Pkg;
        const listed = new Set([framework, "hono", "vitest", "typescript"]);
        const sections = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;
        // Each name appears in exactly one section: the user's, with the user's version.
        for (const name of listed) {
          const where = sections.filter((s) => (pkg[s] as Record<string, string> | undefined)?.[name] !== undefined);
          expect(where, name).toHaveLength(1);
        }
        expect(pkg.devDependencies[framework]).toBe("^0.1.0");
        expect(pkg.peerDependencies).toEqual(mine.peerDependencies);
        expect(pkg.optionalDependencies).toEqual(mine.optionalDependencies);
        expect(pkg.dependencies).toEqual({ typescript: "5.0.0", ...Object.fromEntries(Object.entries(template.dependencies).filter(([k]) => !listed.has(k))) });
        expect(pkg.devDependencies).toEqual({ [framework]: "^0.1.0", ...Object.fromEntries(Object.entries(template.devDependencies).filter(([k]) => !listed.has(k))) });
        const kept = [...listed].filter((n) => n in template.dependencies || n in template.devDependencies).sort();
        expect(r.stdout, r.out).toContain(`\nKept ${kept.length} dependency(ies) your package.json already lists, without the template's entry:\n${kept.map((n) => `  ${n}\n`).join("")}`);
      },
      TIMEOUT,
    );

    it(
      tag("SKILL-AC-009", "starter --force does not add \"type\": \"module\" to an existing package.json without it, and warns with the exact line, the build risk and the CommonJS effect"),
      () => {
        const dir = target({ "package.json": JSON.stringify({ name: "my-own" }) });
        const r = run(dir);
        expect(r.status, r.out).toBe(0);
        const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Pkg;
        expect("type" in pkg).toBe(false);
        expect(r.out).toContain("this app is ES modules");
        expect(r.out).toContain('\n  "type": "module"\n');
        expect(r.out).toContain("the build may fail");
        expect(r.out).toMatch(/existing \.js files load.*CommonJS/);
        const ok = target({ "package.json": JSON.stringify({ name: "my-own", type: "module" }) });
        const r2 = run(ok);
        expect(r2.status, r2.out).toBe(0);
        expect(r2.out).not.toContain("this app is ES modules");
      },
      TIMEOUT,
    );

    it(
      tag("SKILL-AC-009", "starter --force keeps an existing skill copy whole and names npm run upgrade to refresh it"),
      () => {
        const skill = ".claude/skills/prototype-framework";
        const dir = target({ [`${skill}/SKILL.md`]: "my skill\n", [`${skill}/VERSION`]: "0.0.1\n" });
        const r = run(dir, []);
        expect(r.status, r.out).toBe(0);
        expect(readdirSync(join(dir, skill)).sort()).toEqual(["SKILL.md", "VERSION"]);
        expect(readFileSync(join(dir, skill, "SKILL.md"), "utf8")).toBe("my skill\n");
        expect(readFileSync(join(dir, skill, "VERSION"), "utf8")).toBe("0.0.1\n");
        expect(r.stdout).toContain("npm run upgrade");
        expect(listedSkipped(r.stdout)).toContain(`${skill}/`);
      },
      TIMEOUT,
    );

    it(
      tag("SKILL-AC-009", "starter --force with a package.json that is not a JSON object exits 1 naming the file and changes nothing"),
      () => {
        const root = mkdtempSync(join(tmpdir(), "skill-ac-009-bad-"));
        roots.push(root);
        const dir = join(root, "myapp");
        mkdirSync(join(dir, ".claude"), { recursive: true });
        const bad = '{ "name": "mine", }';
        writeFileSync(join(dir, "package.json"), bad);
        writeFileSync(join(dir, ".gitignore"), "mine/\n");
        writeFileSync(join(dir, ".claude", "settings.json"), "{}");
        const r = run(dir);
        expect(r.status, r.out).toBe(1);
        expect(r.out).toContain(join(dir, "package.json"));
        expect(r.out).toMatch(/not a valid JSON object/);
        expect(r.out).toMatch(/nothing was changed/);
        expect(files(dir)).toEqual([".claude/settings.json", ".gitignore", "package.json"]);
        expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(bad);
        expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe("mine/\n");
        expect(readFileSync(join(dir, ".claude", "settings.json"), "utf8")).toBe("{}");
      },
      TIMEOUT,
    );
  });
}
