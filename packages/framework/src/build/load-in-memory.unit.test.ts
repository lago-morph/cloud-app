/**
 * `loadAppInMemory` (PL-38, DEC-0958): the app's definition, loaded the way `loadApp` loads it but
 * without writing anything (the readiness check `doctor` must change nothing). The fixture apps
 * export a plain definition object, import a module of their own extension-less, a package from
 * their `node_modules` and a Node built-in, so every kind of import is resolved.
 *
 * Edge cases: no `src/app.ts` (CORE.MISCONFIGURED, nothing created); an app exporting no
 * definition; a named `app` export; an app without `.framework/` (it must not appear); a package
 * that is not installed (the error names it, nothing created).
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { FrameworkError } from "../core/errors.js";
import { loadAppInMemory } from "./load.js";

const REPO_NODE_MODULES = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "node_modules");

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function app(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "wp18-load-"));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  symlinkSync(REPO_NODE_MODULES, join(dir, "node_modules"), "dir");
  return dir;
}

/** Every path under `dir` (not following `node_modules`) with its size and modification time. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const name of readdirSync(at)) {
      const p = join(at, name);
      if (name === "node_modules") {
        out[p] = "link";
        continue;
      }
      const s = statSync(p);
      out[p] = `${String(s.size)}:${String(s.mtimeMs)}`;
      if (s.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out;
}

const DEFINITION = `
import { z } from "zod";
import { join } from "node:path";
import { secretNames } from "./server/names";
const schema = z.string();
export const app = { definition: { name: schema.parse("inmemory"), secrets: secretNames, joined: join("a", "b") } };
`;

describe("loadAppInMemory", () => {
  it("loads the definition exported as `app` or as the default export, resolving the app's own modules, packages and built-ins", async () => {
    const named = app({ "src/app.ts": DEFINITION, "src/server/names.ts": 'export const secretNames: string[] = ["apiKey", { name: "signingKey", generate: { bytes: 32 } }] as never;\n' });
    const loaded = await loadAppInMemory(named);
    expect(loaded.definition.name).toBe("inmemory");
    expect(loaded.definition.secrets).toEqual(["apiKey", { name: "signingKey", generate: { bytes: 32 } }]);
    const byDefault = app({ "src/app.ts": 'export default { definition: { name: "bydefault", secrets: [] } };\n' });
    expect((await loadAppInMemory(byDefault)).definition.name).toBe("bydefault");
  });

  it("writes nothing: no .framework folder appears and no file in the app changes", async () => {
    const dir = app({ "src/app.ts": DEFINITION, "src/server/names.ts": "export const secretNames: string[] = [];\n" });
    const before = snapshot(dir);
    await loadAppInMemory(dir);
    expect(snapshot(dir)).toEqual(before);
  });

  it("fails with CORE.MISCONFIGURED when src/app.ts is missing or exports no definition, writing nothing", async () => {
    const empty = app({});
    const before = snapshot(empty);
    await expect(loadAppInMemory(empty)).rejects.toThrow(/src\/app\.ts/);
    expect(snapshot(empty)).toEqual(before);
    const none = app({ "src/app.ts": "export const nothing = 1;\n" });
    await expect(loadAppInMemory(none)).rejects.toThrow(FrameworkError);
  });

  it("fails naming a package that is not installed, writing nothing", async () => {
    const dir = app({ "src/app.ts": 'import { x } from "no-such-package-wp18";\nexport const app = { definition: { name: x } };\n' });
    const before = snapshot(dir);
    await expect(loadAppInMemory(dir)).rejects.toThrow(/no-such-package-wp18/);
    expect(snapshot(dir)).toEqual(before);
  });
});
