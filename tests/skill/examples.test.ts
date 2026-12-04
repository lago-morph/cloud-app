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
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tag } from "../support/tags.js";
import { REPO_ROOT, scratchAppCopy } from "./support.js";

const APPS = ["apps/template", "apps/reference"] as const;
const VERIFY_TIMEOUT = 15 * 60_000;

/**
 * Every path under `dir`, node_modules included (an in-place run writes a Vite cache there), with its
 * inode, size and modification time. Other test files copy or read these folders while this one
 * runs, so `verify` must not write in them
 * (ca-cvw.46 evaluation N-1; same class as ai/review/rc02-feedback/04-rc03/diagnoses/cli-ac-001-bundleworker.md).
 */
function tree(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const rel = prefix === "" ? name : `${prefix}/${name}`;
    const stat = lstatSync(join(dir, name));
    if (stat.isDirectory()) out.push(`${rel}/`, ...tree(join(dir, name), rel));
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
        const before = tree(inRepo);
        const copy = scratchAppCopy(inRepo, `skill-ac-004-${app.split("/")[1] ?? "app"}`);
        try {
          const r = spawnSync("npm", ["run", "verify"], { cwd: copy.appDir, encoding: "utf8", timeout: VERIFY_TIMEOUT - 60_000 });
          const out = `${r.stdout}\n${r.stderr}`;
          expect(r.status, `exit ${String(r.status)}\n${out.slice(-4000)}`).toBe(0);
          expect(existsSync(join(copy.appDir, ".framework")), "verify ran in the copy (it wrote its .framework/ there)").toBe(true);
        } finally {
          rmSync(copy.scratch, { recursive: true, force: true });
        }
        const after = new Set(tree(inRepo));
        const was = new Set(before);
        const changed = [...before.filter((p) => !after.has(p)).map((p) => `- ${p}`), ...[...after].filter((p) => !was.has(p)).map((p) => `+ ${p}`)];
        expect(changed, `${app} was written while verify ran (verify runs in a copy, so another file in the same run wrote it if this test did not)`).toEqual([]);
      },
      VERIFY_TIMEOUT,
    );
  }
});
