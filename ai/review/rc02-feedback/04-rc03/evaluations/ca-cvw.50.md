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
