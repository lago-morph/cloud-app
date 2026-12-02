# DEMO-AC-008 (e2e-ui): the page's `DELETE /api/posts/<id>` was recorded with status 0, because the test's own `route.fetch()` threw (PR #218, CI run 46805193261 attempt 1)

Diagnosis for 0.2.0-rc03. Form: `skill/templates/ROOT-CAUSE.md`, full lane, sections as `.claude/skills/testing-standards/resources/failure-diagnosis.md` names them.

## Full lane

- **Status:** awaiting review

### Symptom

CI run 46805193261 (PR #218, branch `rc03/wp-11`, head `1188eacb`), attempt 1, job `compliance` 143201425680:

```
Running 61 tests using 2 workers
1) [e2e-ui] › tests/compliance/e2e/demo-criteria.spec.ts:599:1 › [DEMO-AC-008] publishing a post and deleting it through the page each produce an info entry of the demo, written during that request, in the target's log
   Error: deleting the post: DELETE /api/posts/825976ea-a0e8-4a16-bdc2-915c7af4c4de succeeded
   expect(received).toBeGreaterThanOrEqual(expected)
   Expected: >= 200
   Received:    0
     at theMutation (tests/compliance/e2e/support/demo.ts:365:85)
     at act (tests/compliance/e2e/demo-criteria.spec.ts:115:10)
     at tests/compliance/e2e/demo-criteria.spec.ts:616:36
1 failed · 60 passed (15.4m)
compliance: 61 not-run, 70 passed, 1 failed
```

Attempt 2 of the same run (same commit) passed, and so did the next run (46812524574, head `be174858`). The job kept no artifacts (`gh api …/runs/46805193261/artifacts` is empty).

The other failed run on this branch, 46800684028 (head `c5a7788b`), failed on something else: `proxy-evaluator.test.ts` (CLI-AC-010), WP-11's own test, before the fix in `1188eacb`. It is not this failure.

### Evidence

**E1. Status 0 is the recorder's mark for an exception, not an HTTP answer.** `act()` (`demo-criteria.spec.ts:110`) clicks the delete button inside `record()` (`support/demo.ts`). `Recorder.start` intercepts each app API request with `page.route` and forwards it from the test process with `route.fetch()`:

```ts
try {
  const response = await route.fetch();
  ...
  const text = await response.text();
  recorder.done.push({ ...base, status: response.status(), ... });
  ...
} catch {
  recorder.done.push({ ...base, status: 0, response: "", durationMs: ..., receivedAt: Date.now() });
  await route.abort().catch(() => undefined);
}
```

So `route.fetch()` or `response.text()` threw for this one request, and the exception was discarded without being logged. (`capture()` also writes status 0, but on purpose and only for aborted probes. `act()` does not use it.)

**E2. The rest of the flow worked.** In the same test, the same session created the draft and published it. `theMutation` passed for "publishing the post" at line 614, and the delete request was sent: the page sent exactly one state-changing request, which is the length check just before line 365.

**E3. Where `route.fetch()` goes.** Locally, `demoForThisRun` starts a fresh `prototype-framework dev` copy of the demo (`startLocalDemo`). The request goes Playwright's request client (test process) → Vite's dev server → Vite's `/api` proxy (http-proxy) → Wrangler/workerd (`packages/framework/src/cli/dev/runtime.ts`, `commands/dev.ts`). When the upstream (Wrangler) fails before any headers are sent, Vite's proxy logs `http proxy error` and answers 502 (`node_modules/vite/dist/node/chunks/node.js`, Vite 8.3.4: `if (!res.headersSent && !res.writableEnded) res.writeHead(502, …)`), which would have been recorded as 502. A status 0 therefore means the exchange broke between Playwright's client and Vite, or after the response had started (a reset connection or truncated body), or `route.fetch()` hit its own timeout.

**E4. No server-side evidence survives.** The dev copy writes Wrangler's log lines to its `.logs/`, and the temporary copy is removed at `afterAll`. Its output does not reach the job log: the only `"app":"demo"` line near the failure (04:09:05.797, `DELETE /api/posts/8400cdd7… failed with FILES.UNAVAILABLE`) belongs to DEMO-AC-003's in-process run with files unavailable, a different post ID that the test forces on purpose. The log has no `http proxy error`, `ECONNRESET` or `socket hang up`.

**E5. Rare.** Among the failed CI jobs in the last 100 CI runs scanned for record A, DEMO-AC-008 never failed, and no other recorded mutation has status 0.

**E6. WP-11 is not on this path.**
- WP-11's runtime change is `installDeclaredProxy` (`packages/framework/src/cli/proxy.ts`), called from the CLI's `main()`. It installs undici's `EnvHttpProxyAgent` only when `HTTPS_PROXY`/`https_proxy` is set; otherwise it returns `false` and changes nothing.
- CI declares no proxy. `.github/workflows/ci.yml` has no proxy variable, and the compliance step's printed `env:` holds only `IDS`, `DIRECT`, `DIRECT_FILTER` and `MOCK_OAUTH2_URL`.
- WP-11's E2E-061 passes `HTTPS_PROXY` only in the environment of the child `frameworkCli` it starts, never in `process.env` of the Playwright worker that starts the demo's `dev`.
- Even with a declared proxy: the global dispatcher governs only outgoing `fetch` of the CLI process; loopback is always in `NO_PROXY`; Vite's proxy uses Node's `http` (http-proxy), not undici; and `route.fetch()` runs in the Playwright process, which never calls `main()`.
- `git diff --stat origin/main...1188eacb` touches neither `support/demo.ts`, `demo-criteria.spec.ts`, `apps/demo`, `cli/dev/` nor `commands/dev.ts`.

The implementer's "CI sets no proxy" is one input to this. The rest is that WP-11's code is a no-op without a declared proxy and is not on the request's path even with one.

**E7. Compared with record A (`e2e005-018-front-502.md`).** It is a different mechanism in a different component. A's 502 is written by the sign-in stack's Node front (`signin-stack.ts`) when its call into Miniflare throws. Here the request never touches that front or Miniflare: it is Playwright → Vite proxy → Wrangler, and the symptom is a thrown `route.fetch()`, not a 502. What the two have in common is the evidence gap: in both, test-support code catches the exception of one local HTTP exchange and discards its text, and no artifacts were kept. A shared underlying cause, such as the runner stalling, is not shown by any evidence. It is not claimed.

### Causal chain

1. Clicking delete made the page send `DELETE /api/posts/825976ea…`, which the recorder intercepted (E1, E2).
2. The recorder's `route.fetch()` (or reading the body) threw, so the request was recorded with status 0 (E1). A Vite 502 would have shown as 502 (E3).
3. `theMutation` requires a 2xx, so the test failed (Symptom).
4. **Not proven: what the exception was, and on which hop.** `catch {}` discarded it, the dev server's logs were deleted with the copy, and no artifacts were kept (E1, E4). This link stays open. It is not filled with a guess.

### Alternatives ruled out

- **WP-11 (declared proxy):** a no-op without `HTTPS_PROXY`, and CI declares none. It is also not on the request's path (E6).
- **The app refused the delete (4xx/5xx):** an HTTP answer, Vite's 502 included, is recorded with its status. Status 0 means no complete answer reached the recorder (E1, E3).
- **The `files` outage of DEMO-AC-003:** that run is in-process with its own post, and `deletePost` catches file errors, logs a warn and still succeeds (`apps/demo/src/server/posts.ts`) (E4).
- **Session or setup failure:** create and publish in the same session succeeded (E2).
- **Record A's sign-in front:** different component and mechanism (E7).
- **"Flaky"/"timing":** not claimed. Nothing in the log ties the throw to load.

### Proposed fix

No product change. As with record A, the open link needs the exception the next time it happens. Proposed test-support change, adding diagnostics only (no expected result changes):

1. In `Recorder.start`'s `catch`, keep the error and record it with the request, for example in an `error` field, and have `theMutation` include it in its failure message. That shows the hop and the reason: a timeout, `ECONNRESET`, a truncated body.
2. Optionally, when a local demo test fails, copy the dev copy's `.logs/` into the test's output, or upload `test-results/` as a CI artifact on failure, so Wrangler's side is kept.

At the next occurrence, a second diagnosis attempt (2 of 3) closes link 4.

### Verification plan

- The diagnostics change: DEMO-AC-001…010 still pass locally and in CI. A scratch run that makes `route.fetch()` fail, for example by stopping the dev server mid-test, shows the error text in `theMutation`'s message.
- Link 4 is verified only by the next occurrence; this record stays open until then.

### Review

<written by the reviewer, who did not find this cause: `accepted` or `rejected`, with reasons>
