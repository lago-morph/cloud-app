# ca-cvw.45 evaluation (PR #238, branch `rc03/stop-exit-code`)

- **Evaluator:** an independent subagent (testing-standards rule 1). It did not write the code or the tests.
- **Commits evaluated:** `e7e5a0b7` (red), `5e6957aa` (green).
- **Sources:** `bd show ca-cvw.45`; WP-09 re-check N-8 (`WP-09.md`); testing-standards rules 1, 2, 6, 8 and `resources/failure-diagnosis.md`.

## Verdict: PASS (no blocking findings; three non-blocking)

The stop's own result now sets the exit code. A failed listing of the stage's jobs after a
successful stop prints `stop: warning: could not list the stage's scheduled jobs: <reason>` and
exits 0. The reason cannot carry a Cloudflare API message or response body: the listing is local
(see (b)). Without the fix, the same reason reached the terminal unredacted through `runCommand`'s
`describeFailure`, so the fix only reduces exposure.

## Checks

### (a) The red test is real, and the exit code follows the stop

All runs used `node:22.22.0-bookworm` (`npm ci`, then vitest with `vitest.unit.config.ts`), one file at a time.

| Commit | File | Result |
|---|---|---|
| `e7e5a0b7` (old code + new test) | `stop-start.unit.test.ts` | 1 failed / 7 passed. The new test fails for the expected reason: the rejection `values file values.prod.yaml is invalid near cf-token-…` propagates out of `stopCommand` |
| `5e6957aa` (head) | same | 8/8 pass |

I also ran a throwaway probe file against head (deleted, not committed). It listed jobs that threw
a `TypeError`, `null`, `undefined`, a plain object or a number:
- After a successful stop, each case exits 0 and prints the warning.
- After a failed stop (`stopApp` fails), each case exits 1. `stageJobs` is never called then, so
  the listing can't change that exit.

The existing test "no jobs on the stage, a failed stop, and start print no warning" also covers
the failed stop and `start`. The exceptions are in non-blocking finding 1.

### (b) Can the reason text leak a secret?

The brief assumed the reason is typically a Cloudflare API error. It is not. The production
`stageJobs` (`stop-start.ts` `bindings`) makes no network call:
- `loadApp(appDir)` runs esbuild on the app and imports it. Its errors are wrapped as
  `CORE.MISCONFIGURED "the app's entry module … could not be loaded: <detail>"`. `appName` has
  already loaded the same module successfully before the stop.
- `createDeployment`.
- `resolveStageConfig` reads the committed values file `config/<target>/<stage>.json`. Its
  messages name the file, keys, jobs and paths, never config values. A JSON syntax error includes
  Node's parse message, which can quote a fragment of the committed file. Committed values files
  hold no secrets by design (secrets are declared by name only).
- `stageCrons` names jobs and crons.

None of these sources carries URL userinfo, query tokens, Basic base64, or encoded or multi-line
secret forms from a Cloudflare response. Those are the leak classes WP-17's and WP-18's
evaluations found. An app module whose top-level code throws a message containing a secret would
already fail at `appName`, before the stop, through the pre-existing unredacted
`describeFailure` path. So this PR adds no new exposure, and the env-name redaction is
defence-in-depth, not a boundary. Not blocking.

### (c) No once-green test changed; nothing else in stop changed

- `git diff origin/main...HEAD`: the test file only gains one `it` block. No existing assertion,
  tag or timeout changed, so the PR's "none" is correct (rule 8).
- `stop-start.ts`: the only behaviour change is the guarded warning. It adds a new private
  `stageJobsWarning` and `CREDENTIAL_NAME`, and the call site now goes through them.
  `runStop`/`runStart`, argument parsing, the exit mapping and `start` are unchanged.

## Non-blocking findings

1. **Two contrived throws still escape.** A thrown null-prototype object, or an `Error` whose
   `message` getter throws, makes `messageOf` throw inside the `catch`. `stop` then exits 1 after a
   successful stop (probe: `rejected: TypeError: Cannot convert object to primitive value`). The
   real `stageJobs` can't produce either: `loadApp` wraps import failures in a `FrameworkError`,
   and the rest throw `FrameworkError` or fs errors. A fixed fallback text, or a `try` around
   `messageOf`, would close it if wanted.
2. **The name heuristic can garble the reason.** Any non-empty value of an env var named like
   `*AUTH*`, `*KEY*` or `*TOKEN*` is replaced everywhere in the text. A short value such as
   `e`, `1` or `true` turns the message into noise (probe: `GH_AUTH=e` gives
   `th[redacted] fil[redacted]`). It also misses encoded forms (`%2F` vs `%252F`). Given (b) this
   is cosmetic. This is a third ad-hoc redaction alongside WP-17's `redact.ts` and WP-18's
   `relay-redact.ts`. Consider reusing one shared redactor with a minimum value length, or just
   printing the `FrameworkError` code plus message.
3. **The test covers `Error` and a thrown string only.** It does not cover a failed stop together
   with a throwing listing. That combination is safe by construction (the listing is never
   called), and the existing failed-stop test asserts `asked === 0`.
