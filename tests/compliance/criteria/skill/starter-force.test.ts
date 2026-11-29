/**
 * SKILL-AC-005, the starter's `--force` part (docs/components/skill.md §4, SKILL-REQ-005,
 * DEC-0810; Where: Local): "With `--force`, the starter keeps every key of an existing
 * `.claude/settings.json` and adds the template's (each permission list united without duplicates,
 * a key only the template has added), keeps every line of an existing `.gitignore` and appends the
 * template's missing lines once; an existing `.claude/settings.json` that is not a JSON object
 * stops it with exit 1, naming the file, and nothing in the directory is changed."
 *
 * Runs the starter's real bin from the repository (`--no-install --no-skill --force`) on a
 * directory that already holds the user's files. Written from the criterion: the user's settings
 * hold keys the template does not have, a permission list the template also has (with one shared
 * rule), and a scalar the template also sets.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { tag } from "../../harness/index.js";
import { isLocal, REPO_ROOT } from "../core/support/repo.js";

const BIN = join(REPO_ROOT, "packages", "create-prototype-app", "bin", "create-prototype-app.js");
const TEMPLATE = join(REPO_ROOT, "apps", "template");
const TIMEOUT = 2 * 60_000;

interface Settings {
  $schema?: string;
  model?: string;
  permissions: { allow?: string[]; deny: string[] };
}

function run(dir: string): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [BIN, dir, "--no-install", "--no-skill", "--force"], { cwd: join(dir, ".."), encoding: "utf8", timeout: TIMEOUT - 10_000 });
  return { status: r.status, out: `exit ${String(r.status)}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}` };
}

if (isLocal()) {
  describe("SKILL: the starter's --force merges the user's settings and ignore list", () => {
    const roots: string[] = [];
    afterAll(() => {
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    });

    function target(files: Record<string, string>): string {
      const root = mkdtempSync(join(tmpdir(), "skill-ac-005-force-"));
      roots.push(root);
      const dir = join(root, "myapp");
      for (const [rel, content] of Object.entries(files)) {
        mkdirSync(join(dir, rel, ".."), { recursive: true });
        writeFileSync(join(dir, rel), content);
      }
      return dir;
    }

    it(
      tag("SKILL-AC-005", "starter --force keeps every key of an existing .claude/settings.json, unites the permission lists without duplicates and adds the template's missing keys"),
      () => {
        const template = JSON.parse(readFileSync(join(TEMPLATE, ".claude", "settings.json"), "utf8")) as Settings;
        const mine = { model: "opus", $schema: "https://example.invalid/mine.json", permissions: { allow: ["Bash(npm test)"], deny: ["Read(./mine.key)", template.permissions.deny[0]] } };
        const dir = target({ ".claude/settings.json": JSON.stringify(mine) });
        const r = run(dir);
        expect(r.status, r.out).toBe(0);
        const merged = JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8")) as Settings;
        expect(merged.model).toBe("opus");
        expect(merged.$schema).toBe("https://example.invalid/mine.json");
        expect(merged.permissions.allow).toEqual(["Bash(npm test)"]);
        expect(merged.permissions.deny).toContain("Read(./mine.key)");
        expect(merged.permissions.deny).toContain("Read(.env.cloudflare)");
        expect([...new Set(merged.permissions.deny)].sort()).toEqual([...new Set(["Read(./mine.key)", ...template.permissions.deny])].sort());
        expect(merged.permissions.deny).toHaveLength(new Set(merged.permissions.deny).size);
      },
      TIMEOUT,
    );

    it(
      tag("SKILL-AC-005", "starter --force adds a key only the template has to an existing .claude/settings.json"),
      () => {
        const template = JSON.parse(readFileSync(join(TEMPLATE, ".claude", "settings.json"), "utf8")) as Settings;
        const dir = target({ ".claude/settings.json": JSON.stringify({ model: "sonnet" }) });
        const r = run(dir);
        expect(r.status, r.out).toBe(0);
        const merged = JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8")) as Settings;
        expect(merged).toEqual({ model: "sonnet", ...template });
      },
      TIMEOUT,
    );

    it(
      tag("SKILL-AC-005", "starter --force keeps every line of an existing .gitignore and appends the template's missing lines once"),
      () => {
        const dir = target({ ".gitignore": "# mine\nsecrets/\nnode_modules/\n" });
        const r = run(dir);
        expect(r.status, r.out).toBe(0);
        const lines = readFileSync(join(dir, ".gitignore"), "utf8").split("\n");
        expect(lines.slice(0, 3)).toEqual(["# mine", "secrets/", "node_modules/"]);
        for (const line of [".env.cloudflare", ".dev.vars", "node_modules/"]) expect(lines.filter((l) => l === line), line).toHaveLength(1);
      },
      TIMEOUT,
    );

    it(
      tag("SKILL-AC-005", "starter --force with a .claude/settings.json that is not a JSON object exits 1 naming the file and changes nothing"),
      () => {
        const bad = '{ "model": "opus", }';
        const dir = target({ ".claude/settings.json": bad, "notes.txt": "keep\n" });
        const r = run(dir);
        expect(r.status, r.out).toBe(1);
        expect(r.out).toContain(join(dir, ".claude", "settings.json"));
        expect(r.out).toMatch(/not a valid JSON object/);
        expect(r.out).toMatch(/nothing was changed/);
        expect(readdirSync(dir).sort()).toEqual([".claude", "notes.txt"]);
        expect(readdirSync(join(dir, ".claude"))).toEqual(["settings.json"]);
        expect(readFileSync(join(dir, ".claude", "settings.json"), "utf8")).toBe(bad);
      },
      TIMEOUT,
    );
  });
}
