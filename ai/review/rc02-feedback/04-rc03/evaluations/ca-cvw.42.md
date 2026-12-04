# ca-cvw.42 evaluation (PR #241, branch `rc03/mock-oauth2-fail-fast`)

- **Evaluator:** an independent subagent (testing-standards rule 1). It did not write the code or the tests.
- **Commit evaluated:** `c91975e8` (one commit: new helper `tests/support/mock-oauth2/child-exit.ts`, changes to `global-setup.unit.test.ts` and `launcher.unit.test.ts`).
- **Sources:** bead ca-cvw.42; root-cause record `diagnoses/local-unit-timeouts.md` (accepted), "Proposed fix" option 2 and "Verification plan"; testing-standards rules 1, 2, 6, 8.

## Verdict: PASS (no blocking findings; three non-blocking)

The five spawned-child tests now race their wait against the child's `close` and, when the child is gone
early, fail at once with its exit code, signal and stderr (plus a Node 22.22.0 hint when the stderr shows
`ERR_UNKNOWN_FILE_EXTENSION`). No assertion was removed, loosened or re-timed; every path that passed
before still passes and every path that failed before still fails, only sooner. The record's verification
plan also asks for `npm run verify`, which the PR did not report; I ran it (see (c)).

## Checks

### (a) Red on the host's Node: fails fast with exit code and stderr

Host `/usr/bin/node` v22.22.1 (Ubuntu dfsg), `process.features.typescript` false, head `c91975e8`,
`npx vitest run --config vitest.unit.config.ts tests/support/mock-oauth2/`:

| Test | Result |
|---|---|
| global-setup: interrupted SIGINT / SIGTERM / SIGHUP, exits without teardown (4) | fail in 229–279 ms: `the child node exited (code 1, signal null) before printing its run directory. Its stderr: ... TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file extension ".ts" for .../global-setup.ts` + the Node 22.22.0 hint |
| launcher: interrupted (SIGTERM) while waiting | fails in 323 ms: `... (code 1, signal null) before it was sent SIGTERM. Its stderr: ... ERR_UNKNOWN_FILE_EXTENSION ... launcher.ts` + hint |
| the other 19 | pass |

Wall time 4.1 s (the record measured 2 min 2 s on main). This is exactly the plan's red criterion.

### (b) Green on the supported Node, and no weakened assertion

In Docker `node:22.22.0-bookworm` (`process.features.typescript` = `strip`; `npm ci` in the container,
nothing installed on the host): `tests/support/mock-oauth2/` 24/24 pass in 2.8 s. CI on the PR:
`checks (Node 22.22.0)` and `checks (Node 22.x)` pass.

Reading the diff: the assertions after the wait (`expect(await exited).toBe(signal)`, `toBe(3)`,
`toContain("rm -f ...")`, the launcher's `name`/`rm` checks), the 20 s poll limit and the 30 s test
limit are unchanged. In the launcher test the new `closed` check only fires when the child closed before
the `kill`, a case whose `exit` signal was already `null`, i.e. a failure before too. In
`firstStdout`, `close` can only precede the first `data` when the child wrote nothing, so a child that
prints its run directory behaves as before.

Mutations on Node 22.22.0 (each reverted with `git checkout -- <file>`):

| Mutation | Result |
|---|---|
| M1: `global-setup.ts` throws at load, only in the child | the 4 global-setup tests fail in 0.2–0.4 s with `exited (code 1, signal null) before printing its run directory` and `Error: MUTANT-M1` in the stderr; no TypeScript hint (correctly) |
| M2: `launcher.ts` throws at load, only in the child | the launcher SIGTERM test fails in 0.5 s with `before it was sent SIGTERM` and the child's stderr; 16 others pass |
| M3: both signal handlers `process.exit(0)` instead of re-raising the signal | the 4 signal tests still fail with `expected null to be 'SIGINT'/'SIGTERM'/'SIGHUP'` (the existing assertion, not masked by the new early-exit path); the teardown test passes, as it should |

Rule 8: the PR lists the 5 changed once-green tests as `strengthened`; that is right.

### (c) What the verification plan requires beyond the PR's runs

The record's option 2 plan: red on host Node with the cause in the message (done, (a)); green on CI's
Node (done, (b)); **then `npm run verify`**. The PR reports the unit layer and root `tsc`, not
`npm run verify`. I ran it in `node:22.22.0-bookworm`: build, `typecheck`, `lint`, `test:unit` and both
apps' `verify` passed (the chain is `&&`, and it reached its last step). The last step
(`tests/skill/example-pages.test.ts`, `example-copies.test.ts`) failed 1/8 because that image has no
Chromium (`Executable doesn't exist`; with the host's browser cache mounted, `libnspr4.so` missing). Re-run
in `mcr.microsoft.com/playwright:v1.64.1-noble` (official Node v26.13.0, `strip`): 8/8 pass. That
step does not touch the changed files; the failure is the image, not the PR.

### (d) Scope

Test code only: no product code, no published package, no CHANGELOG, no decision. The new file is
under `tests/support/mock-oauth2/**`, already in the path map (AUTH, SETUP) and in the root
`tsconfig.json`'s `include` (typecheck clean in the verify run).

## Findings

### Blocking

None.

### Non-blocking

- **N-1** The PR's evidence omits `npm run verify`, which the record's verification plan names. I ran
  it ((c)); it passes on the supported Node except for a Chromium-less image, and the browser step passes
  in the Playwright image. A future PR under this record should report it, and state which image runs the
  browser step.
- **N-2** `global-setup.unit.test.ts` now pipes the runner's stderr (was `inherit`) and shows it only
  when the child exits before its first stdout line. When a test fails later (the child printed its
  directory, then misbehaved, as in M3), the child's stderr is no longer visible anywhere. Adding
  `stderr()` to the later assertion messages (e.g. `expect(await exited, stderr()).toBe(signal)`) would
  keep that diagnostic.
- **N-3** The hint says "process.features.typescript is false" whenever the stderr contains
  `ERR_UNKNOWN_FILE_EXTENSION`, without checking it. A different cause of that error (e.g. a new
  extension) would get a misleading hint. Checking `process.features.typescript` (the parent and child
  share `process.execPath`) before printing the hint would make it exact.
