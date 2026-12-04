# Checking a production stage from outside: `probe`

Read this when you need to check a deployed stage that `smoke` will not run on, production included: that it is up and answers as expected, without changing its data or signing in; or when someone checks a stage without the source and needs to know what it offers (`describe`).

## What `probe` does

`npm run probe -- --target <t> --stage <s>` runs only `tests/probe/**/*.test.ts` against any deployed stage, production included, or against the running `dev` server (`--target local`). Like `smoke`, it refuses to run when tracked files differ from the last commit, writes an evidence record to `validation/<target>/<runId>.json` at the top of the git repository (commit it with the run's commit), prints the stage's log location for the day, and exits 0 only when at least one test ran and every test passed.

Under `verify` the same file runs in-process, so a probe test is also an ordinary test.

## The probe client

In a probe test, `inject("prototypeFrameworkProbe")` is `true` under `probe`; then `await connectProbeStage()` gives the client for the stage. Under `verify`, wrap an anonymous test app: `probeTestApp(await createTestApp(app, …))`. Both are imported from `@lago-morph/prototype-framework/testing`. `probe.request(path, { method?, headers? })` returns a `Response`. It:

- sends only `GET` (the default) and `HEAD`. Any other method is refused before anything is sent, and the test fails with a message naming the method and the path;
- runs signed out: there is no `as()` and no mock sign-in, a `cookie` or `authorization` header is refused, and no cookie from an answer is kept. `probeTestApp` refuses every request while its test app is signed in (made with `as()` or the `user` option, or after a login), so pass it a test app of its own;
- refuses a method-override header (`X-HTTP-Method-Override`, `X-HTTP-Method`, `X-Method-Override`), so no middleware can turn a `GET` into a write;
- refuses a body and a URL on another origin, and follows no redirect (a redirect answer is returned as it is).

Send every request of a probe test through the probe client. Plain `fetch` (or any other client) bypasses these checks, and nothing then stops a probe from changing production.

So a probe checks what any visitor can see: the health route (`GET /api/__framework/health` answers 204), open routes, that signed-in routes answer 401 `AUTH.UNAUTHENTICATED`, and headers. Anything that needs a user, an admin, or a write belongs in the smoke test on a `test-` stage.

## Describing a stage: `describe`

`npm run describe -- --target <t> --stage <s>` prints what a stage offers to someone outside it: its public origin and custom domains, the sign-in mode, the paths the framework reserves and its own routes there, every app route with its method (pages marked; a final handler that declares a `next` parameter counts as middleware and is not listed), which unclaimed paths get the client page, the headers on its responses (defaults, then your `headers` option by pattern), each scheduled job with the stage's cron and whether it is on, and each secret by name and state. `--target local` describes the `dev` server. Add `--json` for one object on standard output (`stage-description.schema.json`) to give an outside tester or a script.

- It reads your code, the stage's values file and this checkout's records (`dev`'s origin, the last `deploy`'s); it sends no request. So the origin is unknown until `dev` runs or the stage was deployed from this checkout, and on a cloud each secret's state is `not-checked`: `npm run secrets -- list` shows it.
- It never prints a secret value, a token or a credential. Hand its output, not your source, to a tester.
- It describes your code as it is now, which can differ from what is deployed: deploy first when they must match.
- Write probe tests from it: the health route, open routes, and the headers it lists for a path.

## Limits

- **The framework cannot prove that a `GET` changes nothing.** The probe sends only `GET` and `HEAD`, but an app route could still change data on a `GET`. The rule in [http-and-validation.md](../http-and-validation.md), never change state in a `GET` route, is what makes a probe safe on production. If a route breaks it, do not probe that route.
- **A probe is not the smoke test.** Passing it on production changes no claim: an app works on a cloud only after its smoke test passed on a deployed `test-` stage there (hard rule 4).
- Like any visitor's request, each probe request is counted by the platform and written to the stage's log.

## Examples

- [examples/probe.md](../../examples/probe.md): the template's probe test, which runs in-process under `verify` and against a stage under `probe`.

## Stopping condition

Stop reading when your probe test reads only what a signed-out visitor can, passes under `npm run verify`, and you know that a passing probe on production is not the smoke test; or when `describe` has given you the stage's contract.
