# ca-cvw.43 evaluation (PR #230, branch `rc03/demo-recorder-diagnostics`)

- **Evaluator:** an independent subagent (testing-standards rule 1). It did not write the code.
- **Commit evaluated:** `dbc6d450`.
- **Sources:** bead `ca-cvw.43`. Root-cause record `ai/review/rc02-feedback/04-rc03/diagnoses/demo-ac-008-one-off.md` (Proposed fix 1, Verification plan and Review section). The ca-cvw.41 evaluation (B-1, leaked OAuth `code` and `state`). `.claude/skills/testing-standards/SKILL.md` rules 1, 6, 7, 8 and 12, and `resources/failure-diagnosis.md`.

## Verdict: FAIL (four blocking findings, all in the redaction)

The diagnostics work: a thrown `route.fetch()` now reaches the failing assertion with its name, message, code, stack frames and cause, which is what link 4 needs. The assertions and expected values are unchanged. But the first real run I made with `route.fetch()` throwing put the **admin's full session cookie** (`cookie: session_local=eyJ…`, a signed session token) into the DEMO-AC-008 assertion message (B-1). On a cloud target (`COMPLIANCE_DEMO_BASE_URL`), that would be a live session for the test stage, printed in the public CI job log. The redaction is a denylist of line shapes and header names, and it can also be bypassed in three other ways (B-2 to B-4). I added red tests for each blocking finding. They fail now and must pass after the fix.

## Results by check

### (a) The next occurrence closes link 4: met (diagnostics), but see B-1

I injected a fault locally. It was never committed, and I reverted it afterwards. In `Recorder.start` I called `route.fetch({ timeout: 1 })` for the page's `DELETE`, which gives a real Playwright `TimeoutError` with its call log. For the second `/api/shared?` request (the altered link), I threw `new Error("EVAL43 outer at http://u:PASSSECRET@h.example/x?code=QSECRET#frag=FSECRET", { cause: <a real route.fetch TimeoutError> })` with `code: "EVAL43"`. Then I ran `npx playwright test --project=e2e-ui tests/compliance/e2e/demo-criteria.spec.ts -g "DEMO-AC-00[78]"` in `node:22.22.0-bookworm`, after building the framework.

- **DEMO-AC-007 altered-link check:** `an altered link is refused by the app (responses: GET /api/site 200, GET /api/shared 0 (no response: Error: EVAL43 outer at /x (code EVAL43)` followed by the stack frames, then `cause: TimeoutError: route.fetch: Timeout 1ms exceeded.` and its frame. Name, message, code, stack and cause all arrive. The userinfo, the query and the fragment were removed, and the share token, which is in the query, was not shown.
- **DEMO-AC-008 / `theMutation`:** `deleting the post: DELETE /api/posts/c2b3… 0 (no response: TimeoutError: route.fetch: Timeout 1ms exceeded.` followed by the call log and the stack frame (`demo.ts:320:38`), then `Expected: >= 200, Received: 0`. The hop (`route.fetch`) and the reason are named. The same call log also printed **`- cookie: session_local=<the full signed session token>`** unredacted (B-1).
- Minor, from the same output: the URL's line ends in `%1B[22m`, and `origin:` becomes `<url>`, because the ANSI escape that ends the line is taken as part of the URL. `sec-ch-ua-mobile: ?0` loses its `?0` (N-3).

### (b) Refactor-only, nothing weakened: met

- `theMutation`: `toHaveLength(1)` is still applied to an array with one entry per mutation. Only the entry text changed (`describeRecorded` instead of `METHOD path status`). Both status assertions keep `>= 200` and `< 300`. Only their shared message changed.
- `demo-criteria.spec.ts` altered-link check: `refused.some(4xx)` and `toBe(true)` are unchanged. Only the message changed.
- `Recorded.error` is optional and new. A status-0 record still has `status: 0` and `response: ""`. Nothing compares `Recorded` objects deeply.
- No tags, timeouts or skips changed. The PR's rule 8 list (`refactor-only`) is correct.
- Improvement: the altered-link message used to print `/api/shared?token=<share token>`. It no longer prints the query.

### (c) No secret leaks through the kept text: not met (B-1 to B-4)

What I checked:

- **Real Playwright errors** (a scratch script outside the test runner, and the run in (a)). `route.fetch()` errors for a socket reset (`socket hang up (ECONNRESET)`, `code` set), a truncated body (`aborted`, with the response headers listed), a timeout, and a closed page. Each puts **every request header** in the message's call log: `cookie`, `authorization`, `origin`, `referer`, and custom headers such as `x-csrf`. On the response side it lists the response headers. They have no `cause`. The full URL with its query is in the `→ METHOD url` line. Chromium leaves the fragment out. No request body appears in the call log.
- **Under the Playwright test runner the call log is coloured.** `formatCallLog` wraps it in `colors.dim`, so each line starts with an ANSI escape. `SENSITIVE_LINE` is anchored at `^\s*`, so none of the header lines match, and only the separate `Bearer|Basic` rule still works. That is B-1.
- Covered correctly: full URLs with userinfo, query or fragment become their path (also in causes). `Bearer`/`Basic` credentials anywhere. Uncoloured `cookie`/`set-cookie`/`authorization`/`*token*`/`*secret*`/`*key*`/`*session*`/`*password*`/`post data`/`body` lines. Case variants (`COOKIE:`, `HTTPS://USER:…`, `BASIC …`). A thrown value that is not an Error. Text that is too long is cut after redaction, not before.

### (d) The redaction in fetch-error.ts can't be bypassed: not met

- Case variants: handled (the new test "is not fooled by case variants" passes).
- ANSI-coloured lines: bypassed (B-1).
- Header names not on the denylist: bypassed (B-2).
- Query values containing `(`, `)` or `'`, relative-path fragments, and protocol-relative userinfo: bypassed (B-3).
- Credentials written inline: bypassed (B-4).
- Encoded characters: `http%3A%2F%2Fh%2Fcb%3Fcode%3DX` survives as is (N-1).
- Nested causes: redaction runs over the whole text, so causes are covered. A cycle stops at depth 3. Causes deeper than 3 are dropped, not leaked.
- `AggregateError`: its `errors` are not described. That loses information but leaks nothing (N-2).

## Findings

### Blocking

**B-1. The session cookie leaks when Playwright colours its call log.** (`SENSITIVE_LINE`, fetch-error.ts)
Evidence: the DEMO-AC-008 run in (a) printed `- cookie: session_local=eyJ2IjozLCJp…` in full, in the assertion message. Locally that is a session signed with a random per-run secret. On a cloud target it is a live session of the test stage, and the job log is public. Cause: the call log's lines start with `\u001b[2m`, and the pattern is anchored at `^\s*`.
*Fix:* strip ANSI escapes (`/\u001b\[[0-9;]*m/g`) before redacting. Red test: "redacts the cookie and authorization lines when Playwright colours its call log (B-1)".

**B-2. Header values under names that are not on the denylist are kept.** (`SENSITIVE_LINE`)
Playwright lists every header the page sent and received. `x-csrf`, `x-xsrf-*`, `cf-access-jwt-assertion` and any custom auth header keep their values. The demo is rebuilt from its specification, so its headers cannot be known in advance (demo.ts's header comment).
*Fix:* allowlist, don't denylist. In a call log, keep only the `→ METHOD url` and `← status` lines, or redact the value of every `name: value` line in it. Diagnosis needs neither header values nor names. Red test: "redacts the value of every request and response header line, whatever its name (B-2)".

**B-3. Query, fragment and userinfo are removed only when the URL has a scheme and the value has no `( ) ' " < >`.**
`QUERY_PATTERN` stops at `( ) ' " < >`, so `?token=ab(SECRET)` keeps `(SECRET)`. That applies to `describeRecorded`'s path as well: `encodeURIComponent` leaves `( ) '` unencoded, and Chromium leaves `( )` unencoded. A `#fragment` on a relative path (`/callback#access_token=…`) is kept. A protocol-relative `//user:pass@host` is kept.
*Fix:* in `describeRecorded`, cut the path at the first `?` or `#`. In the free text, drop from `?` or `#` to the next whitespace, and drop `userinfo@` before a host. Red tests: "drops the whole query string even when a value holds ( ) or a quote (B-3)" and "drops a fragment and the userinfo of a URL without a scheme (B-3)".

**B-4. Credentials written inline are kept.** (`SENSITIVE_LINE` needs one header per line)
`headers: { cookie: '…', authorization: 'Token …' }` (util.inspect style, as in undici and Node errors that carry options) and `{"set-cookie":"…"}` (JSON) keep their values. Only `Bearer` and `Basic` are caught inline.
*Fix:* redact the value after `cookie|set-cookie|authorization|proxy-authorization|*token*|*secret*|*key*|*session*|*password*`, followed by `:`, `=` or `":"`, anywhere in a line, up to the closing quote, comma or end of line. Red test: "redacts credentials written inline rather than one per line (B-4)".

A sturdier design that closes B-2 and B-4 together: keep only the error's first message line, its `code`, the `→`/`←` lines of the call log, the stack frames and the causes processed the same way. Drop everything else in the message.

### Non-blocking

**N-1.** A URL that is entirely percent-encoded (`http%3A%2F%2F…%3Fcode%3D…`) is kept as is. That needs an app to put an encoded URL in a path or in an error message, which is unlikely here. Decoding once before redacting would cover it.

**N-2.** For an `AggregateError` (Node's dual-stack connect failure), only the outer error is described, not `errors[]`. The `code` is usually on the outer error. Listing the first few `errors` would help a future diagnosis.

**N-3.** The ANSI escape that ends a line becomes part of a URL (`…/abc%1B[22m`, `origin: <url>`). `QUERY_PATTERN` also eats `?0` in `sec-ch-ua-mobile: ?0`. Both are cosmetic. B-1's ANSI strip fixes the first.

**N-4.** `describeFetchError` runs inside the `catch`. If it threw, for example on a throwing `cause` getter, the record would be lost and the route never aborted. Before this change, the bare `catch {}` could not throw. Wrapping it (`try { … } catch { "<error not describable>" }`) keeps the record. This is unlikely.

**N-5.** Outside this PR, other messages still print `.path` with its query (for example `demo-criteria.spec.ts` lines 165–166, 682–693, and `E2E-005.spec.ts` line 108). Those are pre-existing, and the share token is not in those paths. They are worth a follow-up through `describeRecorded`.

**N-6.** Proposed fix 2 (artifacts) was skipped, and the PR explains why. I agree: it is optional, and Playwright traces would carry the same unredacted headers.

## Tests added by the evaluator

`tests/compliance/e2e/support/fetch-error.unit.test.ts`, block "describeFetchError: redaction cannot be bypassed (ca-cvw.43 evaluation)": six tests. Five are **red at `dbc6d450`, each for the expected reason**: the listed secret is in the output. They are B-1 (SESSIONSECRET), B-2 (all four header values), B-3 ×2, and B-4. One is green (case variants). Run with `npx vitest run --config vitest.unit.config.ts tests/compliance/e2e/support/fetch-error.unit.test.ts` in `node:22.22.0-bookworm`. CI on this commit is expected to fail on these five until the fix lands. Typecheck passes.

## Re-evaluation

After the fix, the re-evaluation checks B-1 to B-4 and these five tests. It also repeats the fault injection in (a), confirming that no `cookie:` value, header value or query appears in the DEMO-AC-007 and DEMO-AC-008 messages, and that the error, code, stack and cause are still shown.
