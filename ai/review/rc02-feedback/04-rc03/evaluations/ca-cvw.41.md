# ca-cvw.41 evaluation (PR #228, branch `rc03/e2e-front-diagnostics`)

- **Evaluator:** an independent subagent (testing-standards rule 1). It did not write the code.
- **Commit evaluated:** `7a67c779`.
- **Sources:** bead `ca-cvw.41`. Root-cause record `ai/review/rc02-feedback/04-rc03/diagnoses/e2e005-018-front-502.md` (Proposed fix 1 and 2, and the Review section's artifact suggestion). `.claude/skills/testing-standards/SKILL.md` rules 1, 6, 7, 8, 9 and 12, and `resources/failure-diagnosis.md`.

## Verdict: FAIL (two blocking findings, both small)

The diagnostics work. If the front throws, the exception and its stack reach stderr, the harness's raw report and the job log, and the assertion message shows the 502 body. The assertions and expected values are unchanged. But the new stderr line logs the full request URL, query string included. On the sign-in callbacks that URL carries the OAuth authorization code and `state`, so the line puts sign-in codes in the public job log and in the new artifact (B-1). The ci.yml comment also claims the evidence is redacted. That is not true for this job's `--target local` run (B-2). Once B-1 and B-2 are fixed, a re-evaluation only needs to check those two findings.

## Results by check

### (a) The next occurrence identifies which call threw: met

I injected a fault locally in a scratch commit. It was never pushed, and the branch was deleted afterwards. The fault was a `throw` at the top of `forward` for `/api/levels/current`. Then I ran `npx playwright test --project=e2e-ui -g "auth-app part" tests/compliance/e2e/E2E-005.spec.ts`. The output:

```
signin-stack front (app): GET /api/levels/current threw, answering 502: Error: EVAL41 injected failure
    at …signin-stack.ts:163 …
    Error: user: GET /api/levels/current is permitted; body: Error: EVAL41 injected failure …
    Expected: 200
    Received: 502
```

Through the harness (`npm run compliance -- --target local --only "E2E-005,E2E-018" --out /tmp/…`), the stderr line and the stack also appear in the run's own output (which is the CI job log), in `raw/playwright.log` and in `raw/playwright.json`. The thrown call is named by its stack frame, which is what link 4 of the record needs. The implementer reported the same result for a `getWorker` throw in the PR comment.

### (b) Refactor-only, nothing weakened: met

- All 16 `expect(hop.status[, label]).toBe(n)` → `expectStatus(hop, n[, label])` in `E2E-007-E2E-018-signin.spec.ts` keep the same value and the same expected status. `expectStatus` still runs `expect(hop.status, msg).toBe(status)`, and only the message gains the body.
- `E2E-005.spec.ts` `checkLevel`: only the two messages change.
- `Browser.me()` still throws on a body that is not JSON. Only the error text is better.
- The catch's new `headersSent` → `res.destroy()` branch changes no expected result. Before, a second `writeHead` would have thrown an unhandled rejection. Now the client sees a reset connection, which still fails the test.
- No tags, timeouts or skips changed. The PR's rule 8 list (`refactor-only`) is correct.

### (c) Security of the new output and artifact: two blocking findings

What the artifact contains, from a local harness run of E2E-005/E2E-018 at this commit plus the scratch fault: `validation/local/<run>.json` and `raw/{dev.log, playwright.json, playwright.log, vitest.json, vitest.log, typecheck.log, build.log, expected.json}`. In that run I checked the evidence folder for the reference app's local `apiKey` value (from `apps/reference/.dev.vars`): no match. I checked it for `__Host-session=` cookie values: none. The only secret-like values in it were the sign-in codes from B-1.

### (d) ci.yml conventions and the path map: met

- `actions/upload-artifact@cf430e03…` is pinned to a full SHA with its version comment, as the repo's other actions are. I checked that this SHA is the `v7.0.2` tag (`gh api repos/actions/upload-artifact/git/ref/tags/v7.0.2`).
- The step is guarded with `if: failure() && env.IDS != ''`, uses `if-no-files-found: ignore` and 7-day retention. `permissions: contents: read` is enough for it.
- `tests/ci-classify.unit.test.ts`, which holds the ci.yml checks, passes: 36 of 36.
- Path map (rule 12): no new files. `tests/compliance/e2e/support/**` and `.github/workflows/**` (`everything`) already cover the changed files.
- CI on `7a67c779` passed: run 46806471475, all four jobs green.

## Findings

### Blocking

**B-1. The front's stderr line logs sign-in codes and `state` (signin-stack.ts, the `.catch` in `forward`).**
The line prints `${req.url}`, which includes the query string. On the auth front, `/callback?code=<authorization code>&state=<state>` is the provider's redirect. On the app front, `/api/auth/callback?code=<auth app code>&state=…` is the auth app's redirect. Evidence: with a scratch throw on the gate's `/callback`, the harness run's output, `raw/playwright.log` and `raw/playwright.json` all contained:

```
signin-stack front (gate): GET /callback?code=--Vi4Zwk6qjupUyr…&state=ph_7K6c6glTk7…  threw, answering 502: …
```

The harness echoes this output to the CI job log, and this repository is public. The failure-only artifact keeps it as well. The codes come from a throwaway local stack, but the brief treats any leak of sign-in codes as blocking, and this output is new: before this PR, `req.url` was never logged.
*Fix:* log the method and only the path, for example `new URL(req.url ?? "/", origin).pathname`. Alternatively, replace the values of `code`, `state` and any other query value with `<redacted>`. Diagnosis needs only the route. Show it red-first: assert that the logged line for a callback URL contains no `code=` value. A small exported helper that formats the line can be unit-tested without Miniflare.

**B-2. The ci.yml comment claims redaction that this job does not do.**
The comment says: "The harness redacts the test secret and tokens from it (writeEvidence)." In `tests/compliance/harness/driver.ts`, `redactions` gains entries only on cloud runs: `deployWithTestSecret`, `redeployProdcheck`, the created tokens and `subdomainRedaction`. This job runs `--target local`, so `writeEvidence` gets an empty redaction list. The driver never learns the local `apiKey` value, which lives in `apps/reference/.dev.vars`, so it cannot redact it. My sample run did not leak that value. But the comment states a protection that does not exist, and the next person who adds output will rely on it.
*Fix:* make the comment say what is true. On `--target local`, nothing is redacted. The folder holds per-run random values from a discarded runner, and no test prints the local `apiKey` or cookies. Optionally, have the driver read the local `apiKey` from `.dev.vars` and add it to `redactions` on local runs, so that a failing leak-scan test's message cannot put it in the artifact.

### Non-blocking

**N-1.** No automated test covers the front's catch. Two fault-injection checks covered it by hand: the implementer's and this one. That is acceptable under test economy for test-support diagnostics. If B-1's fix extracts a formatter, its unit test also covers the line's shape.

**N-2.** `Browser.me()` puts the whole body in its error, while `expectStatus` and `bodyText` cut at 2000 characters. This is a cosmetic inconsistency.

**N-3.** The 502 body now carries the stack: file paths and line numbers, no secrets. Before, it carried `String(e)`. That is fine for a test-only front.

## Tests added by the evaluator

None. The coverage gap for B-1 belongs with its fix: red-first, written by the implementer.
