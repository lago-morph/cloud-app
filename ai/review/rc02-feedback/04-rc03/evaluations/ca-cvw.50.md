# ca-cvw.50 evaluation (PR #246, branch `rc03/reference-wrangler-isolation`)

- **Evaluator:** an independent subagent (testing-standards rule 1), also the root-cause reviewer. It did not diagnose the failure or write the fix.
- **Commit evaluated:** `e8455ea2` (the fix and the record). The later commits on the branch (`f9929577`, `3b69f445`, `b3c686de`) only add, revert and re-add a no-op comment in `ci.yml` to make CI select every ID.
- **Sources:** release run 47458304574; root-cause record `ai/implementation/root-causes/2026-12-04-ca-cvw.50-reference-dev-state-in-snapshot.md`; `evaluations/ca-cvw.48.md`; docs/components/compliance.md "Driver"; testing-standards rules 1, 6, 7, 8 and `resources/failure-diagnosis.md`.

## Verdict: PASS (no blocking findings; three non-blocking)

The causal chain is proven well enough: the release log shows the same inodes growing in place, and the code and spec show one long-lived process with `apps/reference` as its cwd for the whole run, the harness's `dev`. Narrowing the `apps/reference` snapshot to leave out `LOCAL_STATE_DIRS` fixes the test at the cause, which is a wrong assumption in the test, not a product defect. The guard still catches an in-place `verify` (mutation below). Nothing else is weakened, and `test-was-wrong` is the right reason code.

## Checks

Load limit respected: only the apps/reference case of `tests/skill/examples.test.ts`, one vitest file, one run at a time. Node modules were taken from the fixer's worktree through a symlink (same framework code; the fix is test-only), because `npm ci` was not allowed here. The symlink was removed afterwards.

### (a) Causal chain

| Link | Evidence checked | Result |
|---|---|---|
| Symptom | `gh run view 47458304574 --log-failed` | six entries, all under `.wrangler/state/v3/observability/miniflare-wobs-trace-store/`, same inodes, new sizes and mtimes; `167 passed, 2 not-run, 1 failed` |
| Harness starts `dev` in `apps/reference` for the run | `driver.ts:472`, `node-deps.ts:132-133`, compliance.md "Driver" | confirmed; spec places the local deployment and its `.dev.vars` there |
| `dev` persists in `LOCAL_STATE_DIRS` | `reset-local.ts:13`, `dev/plan.ts` `--persist-to` | confirmed |
| No other in-place writer | grep of every `REFERENCE_DIR` use under `tests/` | in-place CLI calls are `describe` (reads) and cloud-only `admins`, `secrets list`, `deploy`; `reset-local`/`dev`/`smoke` run in copies; every copy helper skips `.wrangler`, `.logs`, `.mail` |
| `fuser` chain and 10-entry local red (evidence 4, 5) | not re-run (load limit, and it needs a full local run) | consistent with the code |

### (b) Fix versus isolating the harness's `dev`

Narrowing the snapshot is the right choice. Moving `dev` into a copy would change the specified harness. `stores.ts:71,144`, E2E-011 and E2E-013 read the deployment's `.dev.vars` and `.logs/` in `apps/reference`, and release.yml sets the secret there. The state is git-ignored and no copy helper takes it over. So it is not the hazard that ca-cvw.46/48 guard against: writes into folders that other files copy.

### (c) Mutation and green

| Run | Result |
|---|---|
| head `e8455ea2` test, with a background writer appending to `apps/reference/.wrangler/state/` and `.logs/` (and new files in `.mail/`) every 2 s, which reproduces the release condition | reference case passes (354 s) |
| mutation: `cwd: inRepo` (in-place `verify`), positive control removed, same background writer | fails on the snapshot only: `apps/reference was written while verify ran … expected [ '+ .framework/', …(9) ]`. Left behind: `.framework/test-logs/{postgres,sqlite}.log` and `node_modules/.vite/`. Nothing under `LOCAL_STATE_DIRS` except the simulated files. |

An in-place reference `verify` writes nothing in the excluded dirs, so the exclusion hides nothing that `verify` does. The test comment says the same, and it is right.

### (d) Rule 8, no weakening

The diff changes only the snapshot's scope for `apps/reference`. The `verify` exit-0 assertion, the positive control, the tag, the timeout and the template's full snapshot are unchanged. `LOCAL_STATE_DIRS` is imported from the framework, so the two lists cannot drift. The PR lists the change as `test-was-wrong` and cites the record. That is right.

### (e) Full-suite evidence

CI run 47486294646 (head `b3c686de`, every ID selected by the `ci.yml` comment): `classify`, `checks` (22.22.0, 22.x), `compliance` and `verify` succeeded; the harness ran `--target local` with its `dev` in `apps/reference`; `tests/skill/examples.test.ts` 2/2 passed (264 s); `compliance: 163 passed, 7 not-run`, 0 failed (the 7 not-run are IDs outside the `--only` list, recorded per COMPL-AC-003; the release run had no `--only`)

## Findings

### Blocking

None.

### Non-blocking

- **N-1 (process)** The fix was committed with the record, before review. `resources/failure-diagnosis.md` step 3 fixes only after acceptance. The fix was accepted unchanged, so nothing has to be redone.
- **N-2** The exclusion covers the whole top-level `.wrangler/`, `.logs/` and `.mail/` of `apps/reference`. A future test that runs `reset-local`, `dev` or a local D1 command in `apps/reference` in place would no longer be caught by this guard. Such a test would wipe or fork the harness's deployment state mid-run. That hazard is different from the one this guard covers (these dirs are never copied), and none exists today (check (a)). If it matters, a separate check that the harness's `dev` is the only process writing there would cover it. This guard should not.
- **N-3** ca-cvw.48 N-2 still applies: the failure message truncates to `[ '+ .framework/', …(9) ]`. Here the diagnoser needed the full list (the release log only showed it through the diff body). Printing `changed.slice(0, 20)` in the message would help the next diagnosis.

## Re-review of 6290856f (`.framework/vite` exclusion)

- **Reviewer:** a new independent subagent (testing-standards rule 1; `resources/failure-diagnosis.md` step 2). It did not diagnose ca-cvw.50, write the fix or write `6290856f`. The first re-reviewer died mid-review; its mutation run is reused below as evidence (its transcript, 2026-12-05 06:50:58Z–06:52:23Z).
- **Scope:** only the delta `6290856f` on top of `6b0b8388`: `tests/skill/examples.test.ts` (snapshot skip list) and the record's Addendum.

### Verdict: PASS (no blocking findings; two non-blocking)

### Checks

**(1) The exclusion is justified.** Confirmed in code: `devPaths(appDir).viteCache` = `<app>/.framework/vite` (`dev/plan.ts:25`); `dev` passes it as `cacheDir` to `startClient` (`commands/dev.ts:80`), which hands it to Vite's `createServer` (`dev/runtime.ts:208`) with no `optimizeDeps`. Installed Vite is 8.3.4; `createDepsOptimizer` (node.js chunk line 35747) and `environment.waitForRequestsIdle().then(onCrawlEnd)` (35827) are where the Addendum says. So the harness's `dev`, which serves the run from `apps/reference`, can write `.framework/vite/` at any time during this test. It is git-ignored (`.gitignore` `.framework/`) and no copy helper takes it over (`scratchAppCopy` skips the whole `.framework`, `APP_LOCAL_STATE`). Same class as `LOCAL_STATE_DIRS`; the Addendum's chain holds.

**(2) Exactly scoped.**
- The new entry is computed as `relative("app", devPaths("app").viteCache)` with `/` separators, i.e. `.framework/vite`: one path, derived from the framework, so it cannot drift.
- Matching moved from "top-level name" to "app-relative path". For top-level entries `rel === name`, so `.wrangler`, `.logs`, `.mail` match exactly as before; a nested folder of the same name (`x/.wrangler`) is still not skipped. No other exclusion widened.
- `.framework/` itself, `.framework/local/` (incl. `dev-server.json`) and `.framework/test-logs/` stay in the snapshot: only the exact `.framework/vite` subtree is skipped. Directory entries carry no mtime, so `dev` writing inside `.framework/vite` does not change the `.framework/` line.
- `apps/template` still has an empty skip set: full snapshot unchanged.
- The exit-0 assertion, the positive control (`verify ran in the copy`), the tag and the timeout are unchanged. Rule 8: `test-was-wrong`, same record, is right.

**(3) The guard still catches an in-place `verify`.** `verify` writes `.framework/test-logs/<dialect>.log` (`verify/tests.ts:199-200`) and its Vitest writes `node_modules/.vite/`; nothing in `verify` uses `viteCache` (only `dev` does; `deploy` uses its own `cacheDir`).

| Run (head `6290856f`, `apps/reference` case only, one vitest file, node_modules symlinked from worktree `agent-ad294ff1bd0ca41e5` at the same head) | Result |
|---|---|
| Mutation (previous re-reviewer, 06:50:58Z–06:52:18Z): `cwd: inRepo`, positive control removed, background writer every 2 s appending to `.wrangler/state/sim.sqlite`, `.logs/sim.log` and creating `.framework/vite/deps/_m<i>.js` | **fails** on the snapshot: `apps/reference was written while verify ran … expected [ '+ .framework/test-logs/', …(8) ] to deeply equal []`. Left behind: `.framework/test-logs/{postgres,sqlite}.log`, `node_modules/.vite/vitest`. The list has 9 entries while the writer created about 40 new files under `.framework/vite/deps/` in that window, so `.framework/vite` is not in it. |
| Green (this reviewer, 20:05:02Z–20:06:37Z local clock): unmodified test, `.framework/{local,vite/deps}` present before, background writer every 2 s appending to `.wrangler/state/sim.sqlite`, `.logs/sim.log`, `.framework/vite/_metadata.json` and creating `.framework/vite/deps/_m<i>.js` (48 files written) | **passes**: `Tests 1 passed | 1 skipped (2)`, 94 s |

### Findings

#### Blocking

None.

#### Non-blocking

- **N-4 (process)** As N-1: `6290856f` changed the test and added the Addendum before review, and the Addendum was not run ("code reading only"). This re-review supplies the run evidence above; nothing has to be redone.
- **N-5** N-3 still applies and cost this review a direct check: the failure message truncates at `…(8)`, so whether `.framework/vite` was absent from the mutation's list had to be inferred from the count. Printing the full `changed` list (or its first 20 entries) in the message would make this direct.
