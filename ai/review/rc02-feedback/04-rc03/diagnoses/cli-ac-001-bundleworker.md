# CLI-AC-001 `npm dev`: "./bundle.js does not provide an export named bundleWorker", because SKILL-AC-005's scaffold test rebuilds `packages/framework/dist` (npm pack, prepack, tsc) while other compliance files run the CLI from that same dist (PR #234, CI run 46884680485 attempt 1)

Diagnosis for 0.2.0-rc03. Form: `skill/templates/ROOT-CAUSE.md`, full lane, sections as `.claude/skills/testing-standards/resources/failure-diagnosis.md` names them. Diagnosis only: no product or test code is changed here.

## Full lane

- **Status:** reviewed — accepted

### Symptom

CI run 46884680485 (PR #234, branch `rc03/wp-17`, head `68abecfc`), attempt 1, job `compliance` 143472731123, step `npm run compliance -- --target local --only "$IDS"`:

```
 FAIL  tests/compliance/criteria/cli/commands.test.ts > CLI: commands from the template app > [CLI-AC-001] every local command of the table runs successfully via npx <package> <command> and via its npm script
AssertionError: commands that did not succeed: expected [ Array(1) ] to deeply equal []
+   "npm dev: status -2
+ dev exited with status 1 before serving:
+ dev failed: The requested module './bundle.js' does not provide an export named 'bundleWorker'
 ❯ tests/compliance/criteria/cli/commands.test.ts:160:55
 Test Files  1 failed | 71 passed | 61 skipped (133)
      Tests  1 failed | 463 passed | 416 skipped (880)
```

Every other command, including `npx dev` a few minutes earlier in the same `beforeAll`, succeeded. Attempt 2 of the same run (same commit, job 143496351474) passed. The two earlier failed runs on this branch (46866067227, 46867005790) failed on other, deterministic assertions (`skill/reference/deploying.md:35`; the `cloudflare-setup` secrets-file path), not this one.

### Evidence

**E1. Who imports `bundleWorker`, and from where the CLI loads it.** `packages/framework/src/build/build.ts:33` has `import { bundleWorker } from "./bundle.js"`; `bundle.ts:40` exports it. `dev` loads it lazily: `cli/wiring.ts:93` imports `commands/dev.js`, whose runtime (`cli/dev/runtime.ts:15`) imports `build/build.js`. The template app's `dev` script is `prototype-framework dev` (`apps/template/package.json:10`); in this monorepo the binary resolves through the workspace link to `packages/framework`, which runs the compiled `packages/framework/dist/**` (package `exports`/`bin`). So the failing read is `packages/framework/dist/build/bundle.js`.

**E2. The message is exactly what an empty `bundle.js` produces.** Minimal reproduction (a scratch directory, no repository files changed): `build.mjs` = `import { bundleWorker } from "./bundle.js"`, `bundle.js` empty, `node build.mjs` →

```
SyntaxError: The requested module './bundle.js' does not provide an export named 'bundleWorker'
```

With `bundle.js` cut at 200 bytes instead (mid-statement), Node reports `SyntaxError: Invalid or unexpected token`, a different message. So the CLI read a `bundle.js` that was empty (or, less likely, cut at a statement boundary before the export); the source on that commit does export it (E1), and attempt 2 on the same commit loaded it.

**E3. One compliance file rewrites `packages/framework/dist` while the run is going.** `tests/compliance/criteria/skill/scaffold.test.ts` (SKILL-AC-005) runs the real `skill/scripts/scaffold` twice; its `packFramework()` (`skill/scripts/scaffold.mjs:19-28`) runs `npm pack` in `packages/framework` without `--ignore-scripts`, so `prepack` (`npm run build && node scripts/bundle-skill.mjs`) runs `tsc -p tsconfig.build.json`, which re-emits every file of `dist/` in place (no `incremental`, no temp dir: `packages/framework/tsconfig.build.json`). `runtime.ts:284-287` already records that "the scaffolder's `npm pack` → prepack" rebuilds this dist during a run (it stops Vite from watching it). No other file in the vitest selection writes this dist: the harness builds it once before vitest (`tests/compliance/harness/driver.ts:440`); `starter-offline.test.ts` and the e2e `packs.ts` use `npm pack --ignore-scripts`; `create.offline.test.ts:70` builds an app, not the framework.

**E4. Files run in parallel.** `vitest.integration.config.ts` uses `pool: "forks"` with Vitest's default file parallelism; the run's `vitest.json` (artifact `compliance-output-1`, id 15607009445) shows many files overlapping in time.

**E5. A rebuild leaves `bundle.js` empty for a moment, every time.** Experiment on the ai-sandbox host, branch head `68abecfc`, after `npm ci` and `npm run build -w packages/framework`: one Node process reads `dist/build/bundle.js` in a tight loop while `npm pack` runs 3 times in `packages/framework` (`/tmp` scripts, nothing committed). Result: `{"reads":6144800,"empty":15,"partial":0}`, with empty reads at 14:01:22, 14:01:39 and 14:01:57, one burst per rebuild. (`tsc` writes with `writeFileSync`: truncate, then write.) A coarser loop of 384 fresh `node -e "await import('dist/build/build.js')"` processes during 5 packs hit no empty read, so the window is short and a collision is rare, as the one-in-many-runs failure shows.

**E6. The timing fits.** From the failed attempt's `vitest.json`:

| file | start | end |
|---|---|---|
| `skill/scaffold.test.ts` (two `npm pack` + prepack builds) | 12:58:07.9 | 12:58:41.1 (tests 16.6 s + 16.5 s) |
| `cli/commands.test.ts` (whole file, 403.5 s; its `beforeAll` runs every command in sequence) | ≈12:53:11 | 12:59:54.4 |

`npm dev` is the 17th of the 20 local commands in that `beforeAll` (`LOCAL_COMMANDS` × `FORMS`, npx first). After it come only `npm smoke`, `npm probe`, `npm version-check` and the 18 dispatched cloud commands, which together take on the order of 1–2 minutes; that puts `npm dev` at about 12:58–12:59, inside or right beside the scaffold window. The log gives no per-command timestamp, so this link rests on the estimate plus E7.

**E7. The same failure, with exact timing, on an older branch.** A scan of the failed jobs of every failed CI attempt in the last 300 CI runs (2026-10-31 to 2026-12-02: 71 failed jobs on all branches, `main` included; each log grepped for `does not provide an export named`), besides this run, found one hit: run 42437101662 (branch `v0.2.0/rc01-mock-oauth2-fix`, 2026-11-08, job 128598226609):

```
 ❯ tests/skill/example-pages.test.ts (2 tests | 1 failed) 408ms        [02:14:26.38]
 ✓ tests/compliance/criteria/skill/scaffold.test.ts (2 tests) 17918ms   [02:14:27.51]
AssertionError: secrets set failed:
secrets failed: The requested module '../../secrets/set-command.js' does not provide an export named 'SecretsSetUsageError'
```

A different module of the same `dist/`, a different test that runs the CLI from it, and the failure at 02:14:26, inside the scaffold file's window (02:14:09.6–02:14:27.5). No hit on `main` or any other rc03 branch otherwise.

### Causal chain

1. **Trigger: `scaffold.test.ts` runs `npm pack` with scripts in `packages/framework`, so `tsc` re-emits `dist/` in place** (E3). Evidence: `scaffold.mjs:19-28`, `package.json` `prepack`, `tsconfig.build.json`.
2. **Each re-emit leaves each file empty for a short window** (E5). Evidence: 15 empty reads of `bundle.js` across 3 rebuilds, one burst per rebuild.
3. **Other files of the same vitest run start the CLI from that dist at the same time** (E1, E4). Evidence: the workspace link, the lazy `dev` → `build.js` → `bundle.js` import chain, `pool: "forks"` file parallelism.
4. **The `npm dev` start read `bundle.js` inside a window and Node refused the named import with exactly the observed message** (E2, E6). Evidence: the minimal reproduction gives the identical text for an empty file; the scaffold window overlaps the estimated time of `npm dev`; nothing else in the run writes that dist. This link is shown by the reproduction and timing, not by a captured empty read on the runner; E7 shows the same race with an exact time match.
5. **`dev` exited 1 before serving, `runDev` returned status −2, and the CLI-AC-001 assertion failed** (Symptom; `commands.test.ts:84-97,160`).

### Alternatives ruled out

- **WP-17's changes.** WP-17 (`875c700f..68abecfc`) touches no file in the chain: not `build/build.ts`, `build/bundle.ts`, `skill/scripts/scaffold*`, `packages/framework/package.json` scripts, `tsconfig.build.json`, nor the vitest config. Its `runtime.ts` change only builds wrangler's environment (`wranglerEnvironment`), after the imports; its `processes.ts` change only also collects stdout. The same commit passed on attempt 2, and the same failure class occurred on 2026-11-08 (E7), before rc03.
- **A stale or wrong `dist/` from an earlier step (cache, previous build).** The harness rebuilds `dist/` before vitest (`driver.ts:440`) and `npx dev` from the same dist succeeded earlier in the same `beforeAll`; a stale dist would also fail on attempt 2 and on every run.
- **A real missing export.** `bundle.ts:40` exports `bundleWorker` on `68abecfc`, and every other run builds and imports it.
- **Two builds writing different content.** Both writers compile the same source on the same checkout; the failing read was empty (E2), not old content.
- **Machine load alone.** Load does not empty a file; the message requires an empty (or export-less) `bundle.js` at read time (E2). Load only widens the window.
- **Vite reload from the dist rewrite.** `runtime.ts:284-287` already excludes `packages/framework` from Vite's watcher, and the failure is in Node's module linker before `dev` serves, not a page reload.

### Proposed fix

Owner: whoever owns the compliance suite's SKILL-AC-005 test. The cause is a test writing a shared build output that parallel test files read, so the fix belongs in the test setup, not in `dev` or `build`:

- **Preferred:** make `scaffold.test.ts` stop rewriting the shared `packages/framework/dist` during the run, for example by giving the scaffolder a pack it builds elsewhere (run `skill/scripts/scaffold` against a copy of `packages/framework` in a temp directory, or have the test inject the pack step the scaffolder's `main(args, { pack })` already accepts in-process, packing with `--ignore-scripts` from the dist the harness built). Either way the test still covers SKILL-AC-005's refusal and its exit status; if the real `prepack` must stay covered, cover it in a run that nothing else shares.
- **Alternative:** run `scaffold.test.ts` alone (a separate, sequential vitest invocation or project after the parallel files), so no other file reads `dist/` while it rebuilds.
- Not proposed: retrying `dev`, or widening a timeout; they hide the race. Making `tsc`'s emit atomic (build to a temp dir and rename) is a larger product-build change and still leaves readers seeing mixed old/new files.

The same race can hit any compliance file that runs the CLI (E7: `example-pages.test.ts`, `secrets`), so the fix must remove the writer, not guard one reader.

### Verification plan

- **Reproduction test that fails before the fix:** a test (integration layer, local) that starts `skill/scaffold.test.ts`'s scaffold step as the test does, while a reader loops over `packages/framework/dist/build/bundle.js` (as in E5), and asserts no empty read; it fails today (E5: 15 empty reads in 3 packs) and passes once the scaffold test no longer rebuilds the shared dist.
- **After the fix:** SKILL-AC-005 (`scaffold.test.ts`) still passes with its assertions unchanged; CLI-AC-001 (`commands.test.ts`) and SKILL-AC-004 (`example-pages.test.ts`) pass in a full `npm run compliance -- --target local` run; `npm run verify`.
- **Watch:** the CI scan in E7 (grep failed compliance logs for `does not provide an export named`) stays empty over the next rc03 runs.

### Review

Reviewer: root-cause reviewer subagent (did not diagnose this failure or write the code), 2026-12-02.

**Verdict: accepted.**

What I checked myself:

- **Symptom:** `gh run view 46884680485 --attempt 1 --job 143472731123 --log`. The message is at log line 1308. `scaffold.test.ts` finished at 12:58:41.10 (33 137 ms; its two tests took 16.6 s and 16.5 s). `commands.test.ts` finished at 12:59:54.47 (403 455 ms). Attempt 2 succeeded in all jobs.
- **E2:** I reproduced it in a scratch directory, with `build.mjs` importing `{ bundleWorker }` from an empty `bundle.js`. Node gives exactly `SyntaxError: The requested module './bundle.js' does not provide an export named 'bundleWorker'`.
- **E3 (the writer):**
  - `skill/scripts/scaffold.mjs:19-28` runs `npm pack` without `--ignore-scripts`. `prepack` = `npm run build && node scripts/bundle-skill.mjs`, and `build` = `tsc -p tsconfig.build.json` with `outDir: dist` and no temporary directory.
  - No other writer of `packages/framework/dist` exists during the vitest run. The other `npm pack` callers use `--ignore-scripts` or pack other packages. The framework's type checks force `noEmit` (`test/fixtures/support/typecheck.ts:11`). The harness builds `dist` once before any runner (`driver.ts:440`). The runner selections run one after another (`driver.ts:489-503`, `await` in a `for` loop), so no Playwright run overlaps the vitest run.
- **E5 (the window):** I repeated it on this host. A tight reader on `dist/build/bundle.js` ran while `npm pack` ran 3 times in `packages/framework`: `{"reads":17784801,"empty":8,"partial":0}`. The empty reads came at 14:09:58, 14:10:24 and 14:10:42 UTC, one burst during each of the three packs (08:09:42, 08:10:04, 08:10:27 local, UTC−6). No read was partial and non-empty. So every pack's rebuild empties the file for a moment, as the record says.
- **E7:** run 42437101662 at head `f996f70c`. There `skill/scripts/scaffold` also runs `npm pack` without `--ignore-scripts`, and `prepack` is the same. `example-pages.test.ts` failed (`SecretsSetUsageError`, the same message shape). That file took 408 ms and ended at 02:14:26.38. `scaffold.test.ts` (17 918 ms) ended at 02:14:27.51, so its window began at about 02:14:09.6. The failure lies inside that window. Supported.

**The timing link (E6).** The record is right that no per-command timestamp exists; I found none in the log either. The link does not rest on the estimate alone, though, because the explanation is the only one that fits. The message needs a `bundle.js` that is empty, or has no export, at the moment it is read (E2). The only thing that empties it during the run is a pack rebuild (E3 and E5, checked above). So the read must have fallen inside a scaffold rebuild. The estimate (`npm dev` at about 12:58–12:59) agrees with that, and E7 shows the same race with an exact time match. I accept the link on this basis.

Alternatives: WP-17, a stale dist, a missing export, and Vite are ruled out with evidence. Load is correctly treated as widening the window, not as the cause.

Fix: it addresses the cause by removing the writer from the shared dist, not by guarding one reader. Retry and longer timeouts are correctly rejected. Two notes for the fixer:

1. **The red test.** The Verification plan's reproduction (a reader racing a scaffold run) is itself timing-dependent and slow. A deterministic red test is better: run the scaffold step as SKILL-AC-005 does, and assert that `packages/framework/dist` is not rewritten. Compare the files' mtimes, or their inodes plus contents, before and after. It fails today, every time, and passes after the fix.
2. **Rule 8.** If SKILL-AC-005 moves to a separate sequential invocation, or its pack step changes, list it under rule 8 with its reason. Keep the criterion's assertions as they are.

Must be done:

- Land the fix, red-green, in the PR of whoever owns `scaffold.test.ts` and `skill/scripts/scaffold*`.
- Until then, treat the failure signature `does not provide an export named` in compliance logs as this known race. Name this record when it appears, and don't re-run it away silently.

## Addendum: the starter's in-place pack (`create.offline.test.ts`), same class (ca-cvw.48)

Added 2026-12-04 for the ca-cvw.46 evaluation's N-2, so that the `test-was-wrong` citation for
`packages/create-prototype-app/test/create.offline.test.ts` (PR #237, commits `ebb8cdae` red and
`cd4578c0` green) points at evidence for that file too. No failure was observed from this writer;
the record is the evidence that it is a writer of a folder other files read during the parallel run.

- **The writer.** Before PR #237, `create.offline.test.ts` ran `npm pack` in
  `packages/create-prototype-app` without `--ignore-scripts`. Its `prepack`
  (`node scripts/bundle.mjs`) writes `template/` and `skill/` into that folder and replaces its
  `README.md` with the pinned one (`bundle()`, `scripts/bundle.mjs:20-37`); its `postpack`
  (`--clean`, `:41-46`) removes both folders and writes the repository's README back.
- **Reproduced on this host, 2026-12-04T21:00:48Z** (worktree at `origin/main` 528e10d7, nothing
  else running): `npm pack --json --pack-destination <tmp>` in `packages/create-prototype-app`
  exited 0; the tarball holds 83 `package/template/` and `package/skill/` entries, built in the
  package folder; `README.md` went from inode 2158898 to inode 2233124 with a new mtime (same
  size). So during every such pack the folder holds a bundled `template/` and a pinned README,
  and afterwards a rewritten README.
- **The readers in the same run.** `bin/create-prototype-app.js:48-49` uses a bundled
  `template/package.json` when one exists, and `apps/template` otherwise: a starter run by another
  file during the window (`tests/compliance/criteria/skill/starter-force*.test.ts`, by `BIN`) copies
  the half-written bundle. `tests/skill/cloudflare-setup.test.ts:177` reads the package's
  `README.md`, which is the pinned one, or missing, during the window.
- **The red test.** `ebb8cdae` added the deterministic check this record's Review recommends
  (inode, size and mtime of every file in the package folder before and after the pack); it failed
  on `README.md`, as above. `cd4578c0` stages the package files in a temporary folder, runs
  `bundle(<dir>)` there and packs with `--ignore-scripts`; the check passes.
- **Not a hazard:** `create.registry.test.ts:40` still packs in place, but it runs only from
  `vitest.registry.config.ts` in its own release step (`.github/workflows/release.yml:78`), never
  alongside other files.

Conclusion: the same cause as above (a test file writing a shared folder that other files read
while they run), a different folder. The `test-was-wrong` reason for `create.offline.test.ts` rests
on this addendum.

## Addendum: the apps' `verify` run in place (`tests/skill/examples.test.ts`), same class (ca-cvw.48)

Added 2026-12-04 for the ca-cvw.46 evaluation's N-1. No failure was observed from this writer; this
is the evidence that it is one.

- **The writer.** `tests/skill/examples.test.ts` (SKILL-AC-004) ran
  `npm --workspace apps/<app> run verify` for `apps/template` and `apps/reference`, in place, in the
  parallel Vitest integration run (`vitest.integration.config.ts` includes `tests/skill/**`).
- **Red check, on this host, 2026-12-04** (branch `rc03/test-isolation-followups`, both apps clean
  before): the test was given a before/after snapshot of every path under `apps/<app>` (inode, size,
  mtime) around the unchanged in-place run. Both `verify` runs exited 0 and both tests failed on the
  snapshot: `apps/template` had 54 paths added or changed, `apps/reference` 4 (`+ .framework/` first).
  Left behind: `apps/template/{.dev.vars,.framework,.logs,.wrangler,test-results,node_modules/.vite}`
  and `apps/reference/{.framework,node_modules/.vite}`.
- **The readers in the same run.** Other files copy these folders while this one runs
  (`example-pages.test.ts`, `scratchCopy` in `tests/compliance/criteria/core/support/processes.ts`);
  their skip lists did not name `.mail`, `playwright-report` or `blob-report`. A `.dev.vars` in
  `apps/template` is the SKILL-AC-009 hazard.
- **The fix.** Each `verify` runs in a scratch copy (`scratchAppCopy` in `tests/skill/support.ts`,
  the committed files with the repository's `node_modules` linked in); the snapshot check stays, and
  a positive control requires the copy's own `.framework/`. The copy helpers' skip lists now include
  `.mail`, `playwright-report` and `blob-report`.
