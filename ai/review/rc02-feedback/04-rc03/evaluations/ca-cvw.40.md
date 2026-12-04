# ca-cvw.40 evaluation (PR #242, branch `rc03/probe-hardening`)

- **Evaluator:** an independent subagent (testing-standards rule 1). It did not write the code or the tests.
- **Commits evaluated:** `62e36cca` (red tests), `fd8a00a1` (fix, docs, DEC-0975), `4bf74c3d` (E2E-065), head `4bf74c3d`.
- **Sources:** bead ca-cvw.40; `evaluations/WP-12.md` N-4, N-5; G3 Q3-15 (a), DEC-0910, DEC-0911; testing-standards rules 1, 2, 4, 6, 8, 10 and `resources/e2e-scenarios.md`.

## Verdict: PASS (no blocking findings; three non-blocking)

Both forms of the probe client now refuse `X-HTTP-Method-Override`, `X-HTTP-Method` and
`X-Method-Override` in `checkRequest`, before any `fetch` or `app.request`, and `probeTestApp`
refuses every request while its test app is signed in, read at each request. The probe stays
observe-only and anonymous; nothing it sends was widened. The new tests fail without the guards,
no once-green assertion is weakened, DEC-0975 is free, and the contract, `cli.md`, the skill
reference, E2E-065 and the CHANGELOG match the code.

## Checks

All runs in `node:22.22.0-bookworm` (Docker) on a copy of head `4bf74c3d`, after `npm ci`.

| Run | Result |
|---|---|
| `vitest` unit, `src/testing/probe*.unit.test.ts` | 2 files, 43 tests pass |
| full `npm run test:unit` | 327 files, 4129 tests pass (the 5 mock-oauth2 tests that fail on the host's Node pass here) |
| `npm run lint` | clean |
| `npm run typecheck` after `npm run build -w packages/framework` | clean (before the build, only `test/integration/local/dev.test.ts`'s `dist/` imports fail, unrelated) |
| `playwright test --project e2e-api -g E2E-065` (local `dev`, scratch copy) | 1 passed (59.6 s), including the new "a method override is refused" line |
| `tests/compliance/harness/catalogue.unit.test.ts` | 18 pass |

### (a) Tests are real (guards removed one at a time, at head)

| Mutation | Result |
|---|---|
| method-override loop in `checkRequest` iterates nothing | the 4 new N-5 tests fail (three names on a stage, in-process); the other 39 pass |
| `probeTestApp` ignores `signedInAs` | 4 new N-4 tests fail (`as()` user/admin, `user` option, `loginWithStub`, `loginWithAuthApp`); `as(mockUsers.anonymous)` still passes |
| `signedInAs` ignores `shared.session` | the `loginWithStub` and `loginWithAuthApp` tests fail; `as()` and `user` option still pass, as they should |

The N-5 stage tests assert `sent` is empty and the in-process one that the stand-in app got no
call; the N-4 `as()` test asserts no log entry was written. "Still sends other headers" pins that
the new list does not over-refuse.

### (b) Every way of being signed in

Read in `test-app.ts` at head. A `TestApp` is signed in through (1) `as(user)` or (2) the `user`
option, both the `user` captured by `testApp(shared, user)`, and (3) a kept session cookie
`shared.session`, set by `loginWithStub`, `loginWithAuthApp`, or, for auth `"app"`
(`keepsAppSessions`), by the app's own sign-in response. `signedInAs` checks the first two
(non-anonymous level) and the third at the time of each request, so a login after
`probeTestApp(...)` is refused and a logout clears it (tested). A mock-login cookie is never kept
for the mock (`shared.session` stays undefined), and an explicit `cookie`/`authorization` header
was already refused. `signedInAs` is not exported from `./testing` (`src/testing/index.ts`).

### (c) Observe-only and anonymous

No new header, method or credential is sent; the change only adds refusals, both before anything
leaves the client. The refusal messages name the method, path and header (or how the app is
signed in) and carry no value. The stage client is unchanged otherwise (`redirect: "manual"`, no
cookie kept, same origin).

### (d) DEC-0975, contract, docs

DEC-0975 is not on `origin/main` nor on any other `origin/rc03/*` branch; the entry only adds. It
states the scope accurately, including what is not refused (`_method` query/form parameter,
hand-made `TestApp` stand-ins). `testing.d.ts` (`ProbeRequestInit.headers`, `probeTestApp`),
`cli.md` `probe`, `skill/reference/testing/probe.md` and E2E-065 step 3 say the same as the code.
The skill reference keeps its "Read this when" opening and stopping condition (rule 10).

### (e) Once-green tests (rule 8)

The only once-green test changed is E2E-065: a third probe file and one more `toContain`
assertion, title extended, tag unchanged; the existing assertions are untouched. Listed as
`strengthened` in the PR and DEC-0975. Correct.

## Findings

### Blocking

None.

### Non-blocking

- **N-1** The auth `"app"` case (a session kept from the app's own sign-in, `keepsAppSessions`) is
  named in DEC-0975 and the contract but has no test. The code path is the same `shared.session`
  check the stub and auth-app tests cover, so the claim holds by reading; a test with an auth
  `"app"` app signing in through its own route would pin it.
- **N-2** The check is keyed on object identity (`WeakMap`), so a copy or wrapper of a signed-in
  test app (`{ ...t.as(u) }`, or an object whose `request` delegates to one) is not checked.
  DEC-0975 records "a hand-made stand-in is not checked"; it could say that a wrapped real test
  app falls under that too. Low risk: it takes deliberate code to reach it.
- **N-3** "Before the app sees the request" is asserted (no log entry) only for the `as()` case;
  the `user` option and session cases check only the refusal. Adding the same `logs()` check there
  would make the claim uniform.
