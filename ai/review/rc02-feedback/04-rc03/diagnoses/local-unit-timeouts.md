# Local unit timeouts that pass in CI: host Node cannot strip TypeScript (mock-oauth2), host load (listing, sql/guard)

Diagnosis for 0.2.0-rc03, reported by WP-04 (PR #221: 5 tests) and WP-02 (PR #220: 7 tests). Form: `skill/templates/ROOT-CAUSE.md`, full lane, sections as `.claude/skills/testing-standards/resources/failure-diagnosis.md` names them.

## Full lane

- **Status:** reviewed — accepted

### Symptom

On origin/main `0da10215`, in this host's worktree, with nothing else of ours running (load average 4.6 at the start; 14 cores):

```
$ npx vitest run --config vitest.unit.config.ts tests/support/mock-oauth2/
 × removes the run's container when the runner is interrupted (SIGINT) before teardown, and still dies by the signal 30008ms
 × removes the run's container when the runner is interrupted (SIGTERM) before teardown, and still dies by the signal 30031ms
 × removes the run's container when the runner is interrupted (SIGHUP) before teardown, and still dies by the signal 30031ms
 × removes the run's container when the runner exits without calling teardown 30031ms
 FAIL  tests/support/mock-oauth2/launcher.unit.test.ts > ... > removes its container when the process is interrupted (SIGTERM) while waiting, and still dies by the signal
AssertionError: expected null to be 'SIGTERM'
      Tests  5 failed | 19 passed (24)
real 2m2.156s   user 0m4.637s   sys 0m0.791s
```

The four `global-setup.unit.test.ts` cases hit the 30 s unit timeout; the `launcher.unit.test.ts` case fails its assertion after its own 20 s poll. These are the 5 tests WP-04 reported and the 5 "mock-oauth2 signal tests" of WP-02's 7.

WP-02's other two (`tests/compliance/tools/listing.unit.test.ts`, `packages/framework/src/sql/guard.unit.test.ts`) were reported under load average about 40–50 while 11 other work packages ran.

### Evidence

**E1. The host's Node has no TypeScript type stripping.** `/usr/bin/node` is Ubuntu's package `nodejs 22.22.1+dfsg+~cs22.19.15-1ubuntu1`:

```
$ node -p 'process.features.typescript'          -> false
$ node -p 'process.config.variables.node_use_amaro' -> false
$ node -p 'process.versions.amaro'               -> undefined
$ node --experimental-strip-types -e 'import("./tests/support/mock-oauth2/launcher.ts").then(()=>console.log("loaded"),e=>console.log(e.code))'
ERR_NO_TYPESCRIPT
```

The repository pins Node 22.22.0 (`package.json` engines; CI's `actions/setup-node` with `node-version: 22.22.0`, `.github/workflows/ci.yml`). The official Node 22 builds since 22.18.0 strip types by default; the Debian/Ubuntu `dfsg` build is configured without Amaro, the bundled stripper.

**E2. The five tests spawn plain `node` on `.ts` files.** `global-setup.unit.test.ts` `runner()` spawns `process.execPath --input-type=module -e "<script>"`; the script `import()`s `global-setup.ts` and `launcher.ts`. `launcher.unit.test.ts:142` does the same with `launcher.ts`. Vitest transforms `.ts` for its own workers, not for a child `node`.

**E3. The child dies at once on this host.** The same child script, run by hand with the tests' fake `docker` first on `PATH` (scratch copy, not committed):

```
TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file extension ".ts" for .../tests/support/mock-oauth2/global-setup.ts
exit=1
```

The fake `docker` log stayed empty: the child never reached `setup()` or `startMockOAuth2()`.

**E4. How each test turns that into its symptom.**
- `global-setup.unit.test.ts`: the test awaits the child's first stdout line (`child.stdout.once("data")`) with no handling of the child's exit. The child exits with status 1 before writing anything, so the promise never settles and Vitest's 30 s limit ends the test.
- `launcher.unit.test.ts`: the child (`stdio: "ignore"`) exits with status 1. The test polls up to 20 s for an `inspect` line in the fake docker log, which never comes, then `kill("SIGTERM")` an already-exited process; its `exit` promise resolves with signal `null`, hence `expected null to be 'SIGTERM'`.

WP-04's reading ("the child is not killed by SIGTERM/SIGINT/SIGHUP") is what the assertion text suggests; E3 shows there is no live child to signal.

**E5. Not load.** The run above used 4.6 s of user CPU in 122 s of wall time: the tests wait, they do not compute. Load average was 4.6 at the start. The same 5 fail at that load as at 40–50.

**E6. Not the Docker container.** All five use the tests' fake `docker` shell script (`FAKE_DOCKER`), never the real daemon or the mock-oauth2-server image (DEC-0805, DEC-0814). The failure happens before any `docker` call (E3).

**E7. CI passes them.** The `checks` job's step "Unit tests (all)" (the whole `vitest.unit.config.ts` layer, these files included) succeeded on PR #221's first attempt (run 46764183074, attempt 1). Of the failed jobs in the last 100 CI runs (scanned for the 502 diagnosis), none failed in `tests/support/mock-oauth2/`, `listing` or `sql/guard`.

**E8. Earlier sessions saw the same environment difference.** `ai/implementation/single-cloudflare-token.md` (re-evaluation of `073f9766`: the 4 launcher tests, `process.features.typescript` false) and `ai/review/rc02-feedback/04-rc03/evaluations/WP-01.md` (`example-pages.test.ts`: `ERR_UNKNOWN_FILE_EXTENSION ".ts"`).

**E9. `listing` and `sql/guard` pass alone, including under forced contention.** On origin/main:

| Run | Result | Wall time | Longest tests |
|---|---|---|---|
| both files with 7 other files that spawn `node` (`node-deps`, `lint-records`, `claude-commit-hook`, `lock`, `live-pass/exec`, `e2e/support/apps`, `create`), load 4.5 | 245/245 pass | 17.8 s | — |
| `guard` + `listing`, unpinned, load 4.9 | pass | — | listing "never exits" 10.2 s (its fixed 10 s wait); guard 2.2–3.1 s each |
| same, pinned to one core (`taskset -c 13`) | 19/19 pass | 50.3 s | listing 10.3 s |
| same, pinned to one core shared with 3 busy loops (about 4 runnable tasks per core, the contention of load 56 on 14 cores) | 19/19 pass | 125.4 s | listing 11.6 s and 9.3 s |

The limits are 30 s per test (`vitest.unit.config.ts`) and 40 s for the listing test. When WP-02 ran them, host load was 40–50 and swap was nearly full (now 7.5 of 8 GiB used, `free -h`), which CPU pinning does not reproduce: paging stalls PGlite's WebAssembly start-up and `npx` start-up for longer than CPU sharing does.

### Causal chain

Mock-oauth2 tests (5):
1. The host's Node is the distro build without type stripping (E1).
2. The tests start a child `node` that imports `.ts` files (E2).
3. The child exits at once with `ERR_UNKNOWN_FILE_EXTENSION`, before any fake `docker` call (E3).
4. The tests wait for output or a docker call that never comes: a 30 s timeout (global-setup) or a 20 s poll then a `null` signal (launcher) (E4).
5. CI's official Node 22.22.0 strips types, so the child runs and the tests pass there (E1, E7).

`listing` and `sql/guard` (2): they pass alone at load 4–16 and under 4:1 CPU contention (E9) and in CI. Per failure-diagnosis.md ("If it passes alone, it is a load problem of the run: note it, don't diagnose it"), they are a load problem of that run; WP-02's "re-run alone" was alone in its worktree but not on the host (load about 40, swap nearly full).

### Alternatives ruled out

- **Host CPU load (for the 5):** reproduced at load 4.6 with 4.6 s CPU in 122 s (E5).
- **The mock-oauth2-server container or the Docker daemon:** never called; the tests use a fake `docker` script and fail before its first call (E3, E6).
- **A defect in the signal handling of `global-setup.ts` / `launcher.ts`:** the code under test never loads on this host (E3); CI runs it and passes (E7).
- **A real defect in `listing` or `sql/guard`:** both pass alone, under forced contention and in CI (E9, E7).
- **WP-02's or WP-04's changes:** reproduced on origin/main, where neither PR is merged.

### Proposed fix

No product or test change is needed for a pass in CI. For the local host, options for the owner (none taken here):

1. **Environment (owner's call; installs need approval):** run the suites with the pinned official Node 22.22.0 instead of Ubuntu's 22.22.1 `dfsg` build, for example a Node in the repository's tool cache or a container. That removes the difference at its source, also for `example-pages.test.ts`.
2. **Test robustness (a test change, through the full process):** the spawned-child tests should fail fast with the child's stderr when the child exits early, instead of waiting 20–30 s: race the stdout/inspect wait against the child's `exit`. Optionally a precondition that names the cause (`process.features.typescript` false) instead of a timeout. This does not weaken any check.

For `listing` and `sql/guard`: none; run the unit layer when the host is not saturated, or treat CI as the judge (rule 7 already says so).

### Verification plan

- Option 1: on the official Node 22.22.0, `npx vitest run --config vitest.unit.config.ts tests/support/mock-oauth2/` passes 24/24.
- Option 2: red first: with the host's Node, each changed test fails within a few seconds with `ERR_UNKNOWN_FILE_EXTENSION` in its message (not a timeout); green on CI's Node; then `npm run verify`.

### Review

Reviewer: root-cause reviewer subagent (did not diagnose this failure or write the code), 2026-12-01.

**Verdict: accepted.**

Mock-oauth2 (5 tests): proven, and I confirmed it independently.

- Host Node: `v22.22.1`, `process.features.typescript` false, `node_use_amaro` false, `dpkg` `nodejs 22.22.1+dfsg+~cs22.19.15-1ubuntu1`. CI pins `node-version: 22.22.0` (`ci.yml` lines 42, 67, 109).
- `node --input-type=module -e "await import('<worktree>/tests/support/mock-oauth2/global-setup.ts')"` gives `ERR_UNKNOWN_FILE_EXTENSION` (E3).
- Spawn code: `global-setup.unit.test.ts:95,109` and `launcher.unit.test.ts:142–162`. `process.execPath` imports the `.ts` files. `child.stdout.once("data")` has no exit race. In the launcher test, a 20 s poll is followed by `kill("SIGTERM")`. This matches E2 and E4.
- On host Node, at load 25, in this review's worktree (`npm ci`, origin branch `26dd54d3`): 5 failed and 19 passed. The failures are the same 5 tests, with the same durations of about 20 s and 30 s each and the same `expected null to be 'SIGTERM'`. The run took 9.5 s of user CPU in 124 s of wall time.
- **Decisive experiment (new):** I ran the same worktree, the same command and the same moment's load under the official image `node:22.22.0-bookworm` (`process.features.typescript` = `strip`) through Docker. Nothing was installed on the host. Result: **24/24 passed in 3.5 s**. The only variable changed was the Node build. That proves links 1 and 5, and rules out load and the code under test for these 5.

`listing` and `sql/guard` (2): the handling is correct under failure-diagnosis.md. A failure that passes when re-run alone is a load problem of the run, to be noted and not diagnosed. I re-ran both alone at load 13.7 with swap 7.7 of 8 GiB used: 19/19 passed in 18.4 s. CI's `Unit tests (all)` step succeeded in run 46764183074 attempt 1. One caution: the sentence saying that paging stalls PGlite and `npx` start-up is a plausible mechanism, not a proven one. No experiment reproduced the failure under memory pressure. Read it as a note on the run's conditions, and never cite it as a root cause.

Fix: neither option changes product code.

- **Option 1** (official Node 22.22.0 locally) is an environment decision for the owner. Installs need approval. Running the unit layer in the official `node:22.22.0` Docker image, as above, needs no host install.
- **Option 2** (race the child's `exit` against the wait, and surface its stderr) strengthens the tests and does not weaken them. If taken, it goes through red/green as the Verification plan says, and is listed as `strengthened` under rule 8.

Nothing in this record blocks rc03. Local failures of these 5 tests on host Node are explained, and are not regressions.
