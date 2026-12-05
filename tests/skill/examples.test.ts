/**
 * SKILL-AC-004: "CI type-checks and runs every example and the template." (docs/components/skill.md
 * §4, SKILL-REQ-004; Where: Local.) The examples' code is type-checked and tested where it lives,
 * by each app's `verify` (skill.md §2 "Implementation"), so this runs both apps' `verify` and
 * requires exit 0. The file-only checks (byte-for-byte copies, no `apps/demo/`, sources inside
 * what `verify` covers, root `verify` wiring) are in `example-copies.test.ts`. This file is the
 * only place CI and release run the apps' `verify` (DEC-0641): ci.yml selects it with SKILL and
 * no longer runs them itself. Root `npm run verify`, a developer command, runs them directly.
 *
 * Each `verify` runs in a scratch copy of the app (`scratchAppCopy`), not in `apps/<app>`: it writes
 * `.framework/`, `.wrangler/`, `.logs/`, `.dev.vars`, `test-results/` and a Vite cache there, while
 * other files in the same parallel run copy or read those folders (ca-cvw.46 evaluation N-1; root
 * cause ai/review/rc02-feedback/04-rc03/diagnoses/cli-ac-001-bundleworker.md, addendum for this file).
 *
 * The snapshot of `apps/reference` leaves out the local state `dev` persists (`LOCAL_STATE_DIRS`:
 * `.wrangler/`, `.logs/`, `.mail/`) and its Vite cache (`devPaths().viteCache`, `.framework/vite/`, which
 * Vite's dependency optimizer writes after `dev` starts and again when a request finds a dependency
 * it had not bundled). In a local compliance run the harness serves the reference app
 * with `dev` in `apps/reference` for the whole run (docs/components/compliance.md "Driver"), so that
 * state changes while this test runs; no copy helper takes it over and `verify` does not write it
 * there. An in-place `verify` still shows: it writes `.framework/test-logs/` and `node_modules/.vite/` (root cause ai/implementation/root-causes/2026-12-04-ca-cvw.50-reference-dev-state-in-snapshot.md).
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCAL_STATE_DIRS } from "../../packages/framework/src/cli/commands/reset-local.js";
import { devPaths } from "../../packages/framework/src/cli/dev/plan.js";
import { tag } from "../support/tags.js";
import { REPO_ROOT, scratchAppCopy } from "./support.js";

const APPS = ["apps/template", "apps/reference"] as const;
const VERIFY_TIMEOUT = 15 * 60_000;
/**
 * App-relative folders the snapshot leaves out (`/`-separated): for `apps/reference`, the local state of the
 * harness's own `dev`, which serves the run from there (see the file comment). `apps/template` has no
 * in-place `dev` in a run, so its snapshot keeps every path.
 */
const NOT_SNAPSHOT: Readonly<Record<(typeof APPS)[number], ReadonlySet<string>>> = {
  "apps/template": new Set(),
  "apps/reference": new Set([...LOCAL_STATE_DIRS, relative("app", devPaths("app").viteCache).split(sep).join("/")]),
};

/**
 * Every path under `dir`, node_modules included (an in-place run writes a Vite cache there), with its
 * inode, size and modification time. Other test files copy or read these folders while this one
 * runs, so `verify` must not write in them
 * (ca-cvw.46 evaluation N-1; same class as ai/review/rc02-feedback/04-rc03/diagnoses/cli-ac-001-bundleworker.md).
 */
function tree(dir: string, skip: ReadonlySet<string>, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const rel = prefix === "" ? name : `${prefix}/${name}`;
    if (skip.has(rel)) continue;
    const stat = lstatSync(join(dir, name));
    if (stat.isDirectory()) out.push(`${rel}/`, ...tree(join(dir, name), skip, rel));
    else out.push(`${rel} ino=${String(stat.ino)} size=${String(stat.size)} mtime=${String(stat.mtimeMs)}`);
  }
  return out;
}

describe("SKILL: the apps the examples are copied from pass verify", () => {
  for (const app of APPS) {
    it(
      tag("SKILL-AC-004", `${app}'s verify (type-check, rules, migrations, tests per dialect) passes, covering the examples copied from it and${app === "apps/template" ? " the template itself" : " the reference app"}`),
      () => {
        const inRepo = join(REPO_ROOT, app);
        const before = tree(inRepo, NOT_SNAPSHOT[app]);
        const copy = scratchAppCopy(inRepo, `skill-ac-004-${app.split("/")[1] ?? "app"}`);
        try {
          const r = spawnSync("npm", ["run", "verify"], { cwd: copy.appDir, encoding: "utf8", timeout: VERIFY_TIMEOUT - 60_000 });
          const out = `${r.stdout}\n${r.stderr}`;
          expect(r.status, `exit ${String(r.status)}\n${out.slice(-4000)}`).toBe(0);
          expect(existsSync(join(copy.appDir, ".framework")), "verify ran in the copy (it wrote its .framework/ there)").toBe(true);
        } finally {
          rmSync(copy.scratch, { recursive: true, force: true });
        }
        const after = new Set(tree(inRepo, NOT_SNAPSHOT[app]));
        const was = new Set(before);
        const changed = [...before.filter((p) => !after.has(p)).map((p) => `- ${p}`), ...[...after].filter((p) => !was.has(p)).map((p) => `+ ${p}`)];
        expect(changed, `${app} was written while verify ran (verify runs in a copy, so another file in the same run wrote it if this test did not)`).toEqual([]);
      },
      VERIFY_TIMEOUT,
    );
  }
});
