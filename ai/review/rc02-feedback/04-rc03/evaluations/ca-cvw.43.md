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

## Re-evaluation of `fbe12927` (allowlist)

- **Evaluator:** the same independent subagent. It did not write the fix.
- **Verdict: FAIL** (three blocking findings, R-1 to R-3). The allowlist closes B-1 to B-4 and the call-log leak. But the first message line is still kept word for word apart from a few cut characters and words, so an unquoted secret in that line survives.

### What holds

- **The repeated DEMO-AC-008 / DEMO-AC-007 fault run** was the same injection as in (a), run in `node:22.22.0-bookworm` and reverted afterwards. The output contains no `cookie`, `session_local`, `127.0.0.1`, `PASSSECRET`, `QSECRET` or `FSECRET`: zero matches across the whole run output. The diagnosis survives:
  - DEMO-AC-008 shows `DELETE /api/posts/<id> 0 (no response: TimeoutError: route.fetch: Timeout 1ms exceeded.` and its frame (`demo.ts:320`).
  - DEMO-AC-007 shows `GET /api/shared 0 (no response: Error: EVAL43 outer at /x (code EVAL43)`, its frames and `cause: TimeoutError`.
  - Name, first line, code, frames and the cause's name are enough to tell a timeout, a reset (`code ECONNRESET`) and a closed context apart, which is what link 4 needs.
- B-1 to B-4: the 5 red tests now pass unchanged, and so does the implementer's new ANSI call-log test.
- Also handled: `Bearer` and `BEARER` separated by a tab or NBSP; scheme-less `u:p@host` (becomes `<…>`); a URL followed by a zero-width space; thrown strings; query values in frame paths; `http(s)://` frames; `=`, quotes and brackets anywhere in the line.
- Rule 8: the PR's own first unit test changed its expectations (the cause message and the call-log method and path are no longer kept). The reason is `behaviour-changed`, listed in the PR comment for `fbe12927`. That is a deliberate loss of detail, not a weakened check of the criterion. The cause's `name (code …)` still distinguishes the network errors.

### Blocking

**R-1. Long token-like words and non-ASCII look-alikes in the first line are kept.**
Evidence: `describeFetchError` at `fbe12927` returns these strings unchanged:
- `invalid session eyJhbGci….eyJzdWIi….c2ln…` (a JWT);
- `unexpected body QkFTRTY0…` (base64);
- `rejected session_local SESSIONSECRET…` (a bare cookie value);
- `bad http%3A%2F%2Fh%2Fcb%3Fcode%3D…` (a percent-encoded URL);
- `session＝…` (fullwidth `=`);
- `Веarer …` (Cyrillic `В`, `е`).

`CUT_AT_CHAR` and `CUT_AT_WORD` only recognise ASCII separators and a fixed set of words. Playwright and Node rarely put such a value in the first line, but nothing stops it, and the brief treats any possible leak as blocking.
*Fix:* replace with `<…>` any word that is not ASCII, and any non-path word of 16 or more characters that mixes letters and digits, or contains `%XX`. Path words (starting with `/`) keep their segments, so UUID paths remain readable. Red tests: "drops long token-like words from the first line…" and "drops non-ASCII look-alikes…". The first test also checks that `route.fetch: socket hang up (ECONNRESET) at /api/posts/<uuid>` is still kept, and that check passes on the current code.

**R-2. Only `\n` ends the first line, and control characters are kept.**
`socket hang up\rSECRET` is kept. In a terminal or log viewer, the `\r` also lets later text overwrite the visible message. The separators ` `, ` `, `\u0085`, `\v` and `\f` become whitespace, and the text after them is kept. An OSC escape (`\u001b]8;;…\u0007`) is not stripped by the ANSI pattern, and a bare `\u001b` is left in the output.
*Fix:* split on `/[\r\n\u000b\u000c\u0085  ]/`, and strip every C0/C1 control character after removing ANSI and OSC sequences. Red test: "keeps only the first line whatever the line separator, and no control characters (R-2)".

**R-3. Frames of inline content keep that content.**
`at data:text/javascript,SECRET:1:1` becomes `at data:text/javascriptSECRET:1`. A `blob:` frame is kept the same way.
*Fix:* drop any frame whose location has a scheme other than `file:` or `node:` (`/^[a-z][a-z0-9+.-]*:/i` without `//`), as frames with `://` already are. Red test: "keeps no data: or other inline-content frame (R-3)".

### Non-blocking

- **N-7.** A bare hostname (`getaddrinfo ENOTFOUND demo.<account>.workers.dev`) is kept. It is not a credential. The harness redacts the account subdomain in its evidence on cloud runs (driver.ts `subdomainRedaction`), but these messages are not passed through that redaction. Consider reducing hostnames in the first line, as URLs already are.
- **N-8.** A custom `error.name` is kept after its characters are filtered (`Bad Name SECRET` becomes `BadNameSECRET`). The name comes from code, not data, so this is low risk.
- **N-2 to N-4** from the first evaluation still apply. N-1 is folded into R-1.

### Tests added by the evaluator (re-evaluation)

`fetch-error.unit.test.ts`, block "describeFetchError: the kept first line and frames carry no unquoted secret (ca-cvw.43 re-evaluation)": four tests. All four are **red at `fbe12927`**, each for the expected reason (the secret is in the output). The other 12 tests in the file pass. After the fix, the re-check covers these four tests, plus one more fault-injection run of DEMO-AC-007 and DEMO-AC-008.

## Third check: `5158e90b` (word-shape allowlist)

- **Evaluator:** the same independent subagent. It did not write the fix.
- **Verdict: FAIL** (three blocking findings, S-1 to S-3).
  - What now holds: R-1 to R-3, and all 9 earlier evaluator tests pass. JWTs, base64 blobs with digits, `name=value`, `name:value`, hostnames, look-alikes, control characters and inline-content frames are all gone.
  - The new category line is a good addition (`connection reset`, `timeout`, `target closed`, `net::ERR_…`).
  - The word shapes still let through secrets that are letters only or digits only, and `describeRecorded` doesn't filter path segments at all.

### Decision on paths with long opaque segments

**Not acceptable.** Capability URLs put the secret in the path: password reset, invite, magic-link and callback routes. The demo is rebuilt from its specification each round, so its routes can't be assumed (demo.ts header). A path segment is kept only if it is one of these:
- lowercase route words (`[a-z]` parts of up to 20 characters, at most 4 parts joined by `-` or `_`);
- a number of up to 4 digits;
- a UUID.

Anything else becomes `…`, in the message and in `describeRecorded`. UUIDs stay because they are identifiers here, such as the post ID that DEMO-AC-008 correlates with the log. The demo's secret-bearing values are signed tokens (DEMO-REQ-007), not UUIDs. If a future demo uses UUIDs as capabilities, this rule has to be revisited.

### Blocking

**S-1. Opaque path segments are kept, and `describeRecorded` does not filter path segments at all.**
Evidence: at `5158e90b`, these messages come out unchanged:
- `route.fetch: socket hang up at /reset/AbCdEfGhIjKlMnOpQrStUvWxYzAbCd` (30 mixed-case letters);
- `/invite/abcDEFghiJKLmnoPQRstu-vwxYZabcDEF_ghiJKLmno` (base64url without digits: `SEGMENT` allows 5 letter parts of 30 characters each);
- `/callback/482913` and `/verify/123456789012` (numeric codes up to 12 digits).

`describeRecorded` prints `GET /api/shared/<base64url token> 404` in full. It only drops the query. That is the text the assertion messages show, for the Recorder's path and for the altered-link listing. If a share token were in the path, an altered link would print a token one character away from a valid one.
*Fix:* apply the segment rule above in `safePath` and in `describeRecorded`. Red tests: "replaces opaque segments of a path in the message…" and "replaces opaque segments of the recorded path too…". They also check that `/api/auth/mock-login` and `/api/posts/<uuid>` are kept, and those checks pass on the current code.

**S-2. Short secrets are kept as message words.**
- `NUMBER` keeps bare numbers of up to 6 digits: `your code is 482913` and `pin 4821 rejected` come out unchanged.
- `WORD` keeps any all-caps word of up to 6 letters: `otp QXZRTB accepted` comes out unchanged.

*Fix:* keep a bare number only up to 3 digits. A number with a unit (`30000ms`) can stay. Keep an all-caps word only if it is in a fixed set: the errno set, the HTTP methods, and a few acronyms such as `HTTP`, `TLS`, `DNS`, `URL`, `OK`. Red test: "drops short secrets from the message…". It also checks that `Timeout 30000ms exceeded.` and `read ECONNRESET on DELETE` are kept, and they are on the current code.

**S-3. A random-looking dotted name, `code` and `syscall` are kept.**
- `IDENTIFIER` keeps `session.AbCdEfGhIjKlMnOpQrStUvWx` (24 random letters).
- `fields` keeps any `code` of the form `[A-Z0-9_]{1,40}` (`SECRET_ABCDEFGHIJ`) and any `syscall` of up to 12 letters (`Kqzvxmplrtwb`).

*Fix:* each part of a dotted name must be camelCase in which every capital is followed by at least 2 lowercase letters (`^_?[a-z]+(?:[A-Z][a-z]{2,})*$`). That keeps `route.fetch` and `apiRequestContext._wrapApiCall`. Keep a `code` only if it is in the errno set or matches `^(?:UND_)?ERR_[A-Z_]+$` or `^[A-Z]+_ERR$`. Keep a `syscall` only from a fixed set (`connect`, `read`, `write`, `getaddrinfo`, `open`, `close`, `shutdown`). Red test: "drops a random-looking dotted name and keeps only known shapes of code and syscall (S-3)". It also checks that `(code UND_ERR_SOCKET, errno -104, syscall read)` is kept.

### Non-blocking

- **N-9.** Accepted residual risk: lowercase or capitalised words of up to 14 letters (`kqzvxmplrtwbnh`), lowercase route words of up to 20 letters (`deadbeefcafebabe`), and a secret split over several short kept words (`ab cd ef gh`). Real secrets are base64, hex with digits, JWTs or numbers, and all of those are now dropped. A letters-only value of that exact shape in a Playwright or Node network error's first line is not a credible source. Narrowing further would mean a fixed vocabulary of message words. That would be an acceptable alternative design, since the category line already carries the diagnosis.
- **N-10.** Frame paths keep any directory names (`/tmp/<random>/token-AbCdEf123/a.ts`). They are local file-system paths of the runner, not request data. Acceptable.
- I did not repeat the fault-injection run. The change only narrows what is kept, and the unit tests check that the DEMO-AC-008 diagnosis line (`route.fetch: socket hang up (ECONNRESET) at /api/posts/<uuid>`, `Timeout 30000ms exceeded.`, the category) survives. The re-check after S-1 to S-3 should repeat it once, because S-1 changes `describeRecorded`.

### Tests added by the evaluator (third check)

`fetch-error.unit.test.ts`, block "describeFetchError and describeRecorded: no opaque path segment or short secret (ca-cvw.43 third check)": four tests. All four are **red at `5158e90b`**, each for the expected reason (the secret is in the output). Every "still kept" assertion in them passes on the current code, so the requirement keeps today's diagnosis. The other 17 tests pass. Typecheck passes.

## Fourth check: `22140e2b` (closed allowlists)

- **Evaluator:** the same independent subagent. It did not write the fix.
- **Verdict: PASS.** No blocking findings. The residual risks I accept are listed below.

### What I ran

- **All earlier attacks again,** about 45 inputs. Every secret from B-1 to B-4, R-1 to R-3 and S-1 to S-3 is gone:
  - JWT, base64, bare cookie, Bearer with NBSP, fullwidth `=`, Cyrillic look-alikes;
  - `\r` and U+2028 separators, OSC escapes, zero-width-space URLs, scheme-less userinfo, hostnames, percent-encoded URLs;
  - opaque path segments, 6-digit codes, all-caps one-time codes, random dotted names, unknown `code` and `syscall` values, a `cookie=` cause message, `data:`, `blob:`, `http:`, query and Windows frames, `eval` frames, and non-allowlisted methods (`describeRecorded` prints `…`).
  - Message words now come only from a closed vocabulary, so no word of the message can carry information beyond the vocabulary itself.
- **All 13 evaluator tests** pass unchanged. So do the implementer's tests: 21 in the file.
- **The fault-injection run of DEMO-AC-007 and DEMO-AC-008,** in `node:22.22.0-bookworm`. The injection was reverted and never committed. The output has no `cookie`, `session_local`, `127.0.0.1`, `PASSSECRET`, `QSECRET` or `FSECRET` in any kept text. The only two matches are Playwright's code frame quoting my injected source line.
  - DEMO-AC-008: `DELETE /api/posts/<uuid> 0 (no response: TimeoutError: route.fetch: Timeout 1ms exceeded.` with the frame `demo.ts:320`, then `category: timeout`.
  - DEMO-AC-007: `GET /api/shared 0 (no response: Error: … at /x` with frames, then `cause: TimeoutError` and `category: timeout`.

### The diagnostic still tells the failure kinds apart

Checked through `describeFetchError`:

| Failure | First line | Category |
|---|---|---|
| socket hang up (ECONNRESET) | `route.fetch: socket hang up (ECONNRESET) at /api/posts/<uuid>` | `connection reset` |
| read ECONNRESET | `route.fetch: read ECONNRESET` | `connection reset` |
| connect ECONNREFUSED | `route.fetch: connect ECONNREFUSED …` | `connection refused` |
| timeout | `route.fetch: Timeout 30000ms exceeded.` | `timeout` |
| net::ERR_CONNECTION_RESET | `route.fetch: net::ERR_CONNECTION_RESET at /api/a` | `net::ERR_CONNECTION_RESET` |
| target closed | `route.fetch: Target page, context or browser has been closed` | `target closed` |
| aborted | `route.fetch: aborted` | `aborted` |
| undici `other side closed` | `route.fetch: other side closed` | none |

The cause's `code`, `errno` and `syscall` are kept when they are known values. That is enough to close link 4 at the next occurrence. The other side of the hop (the dev server's `.logs/`) is still not kept, which is Proposed fix 2 and optional.

### Accepted residual risk

These shapes pass, and I accept them on purpose:

1. **Lowercase route words in a path:** up to 20 characters of `[a-z-]`, or a capitalised word. Examples: `/join/purple-monkey`, `/a/deadbeefcafebabe`, `/x/abcd/efgh/ijkl`.
   - A lowercase passphrase or a word-code in a path would be shown.
   - I accept this because `describeRecorded` only sees the demo's own `/api/**` requests. The demo's only capability value is the share token, which DEMO-REQ-007 requires to be signed with an app secret, and the current demo puts it in the query. A signed token is base64 or hex, longer than 20 characters or containing digits, `_` or capitals, so it becomes `…`. The same goes for any long or mixed token in a path.
   - Route words are also what makes the hop readable.
2. **Numbers of up to 4 digits in a path** (`/verify/4821`). A PIN in an API path is not a credible shape for the demo. Removing it would hide the short IDs and versions of real routes.
3. **UUIDs in a path.** They are identifiers here: the post ID that DEMO-AC-008 correlates with the log. If a future demo uses a UUID as a capability, this has to be revisited.
4. **Durations of up to 6 digits plus `ms`** (`482913ms`). Only a secret that happens to end in `ms` would pass.
5. **The error's and its causes' `name`** (`[A-Za-z][A-Za-z0-9_]{0,40}`). It is a class name set by code, not data.
6. **Stack frame paths** (N-10). They are the runner's file-system paths, not request data.

### Non-blocking

- **N-2 (still open).** For an `AggregateError` with an empty message (Node's dual-stack connect), the output is `AggregateError: `. Its inner errors' `code`s are not listed. Describing `errors[0..2]` the way causes are described would help.
- **N-4 (still open).** If a `cause` getter throws, `describeFetchError` throws inside the Recorder's `catch`, so the record is lost and the route is not aborted. Wrap the call.
- **N-11.** undici's `other side closed` gets no category, and `disposed` (`Response has been disposed`) is not in the vocabulary. Map `other side closed` to `connection reset` and add `disposed`.

### Tests

The evaluator added none in this round. The 13 earlier evaluator tests cover every blocking finding, and all of them pass.
