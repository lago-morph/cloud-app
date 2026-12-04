# End-to-End Scenarios

These scenarios verify the system requirements on the assembled framework, the template, the reference app, and the demo app. Component acceptance criteria verify each contract in detail; these scenarios show the parts add up to the system specification. Each scenario names the system requirements it verifies; the reverse view is generated (CONVENTIONS §3).

Unless stated otherwise:
- framework-level scenarios run against the reference app (`apps/reference/`); E2E-002 and E2E-015 use the demo;
- cloud scenarios run on test stages, which sign in with the authentication mock only; the scenarios that name the production-check stage `prodcheck` (COMPL §2) run there instead, where there is no mock and sign-in goes through the account's auth app;
- the real sign-in is the owner's, once per release, in each scenario's `live sign-in` part (a milestone part); automated runs never sign in on Cloudflare's own page;
- locally, `dev` signs in with the mock only. A scenario part that needs the real sign-in path runs the reference app's production bundle and the auth app's Worker under local workerd, with mock-oauth2-server as the OAuth issuer and the fake Cloudflare API for `/user` and `/memberships` (plan-v0.2.0 §4.3, §7a.1.4);
- each scenario records an evidence record (COMPL-REQ-003).

Each scenario's "Where" line names the targets it runs on, as the "Where" column does for component criteria. "Milestone" marks a milestone item (COMPL-REQ-006).

#### E2E-001 — New app, no cloud
Verifies: SYS-REQ-022, SYS-REQ-025, SYS-REQ-029
Where: Local
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

On a machine with no cloud credentials and networking to cloud providers blocked:
1. Scaffold a new app with the `npm create` starter (`@lago-morph/create-prototype-app`), packed as it is published, with the template and the skill bundled. Give it the framework as an `npm pack` tarball at an exact version. The app imports every public subpath.
2. Run `dev`; use each capability through the template's pages.
3. Run `verify`.

Pass: the app works locally and `verify` passes.

#### E2E-002 — One source, both clouds
Verifies: SYS-REQ-001, SYS-REQ-023, SYS-REQ-030
Where: Local, cloud
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

From one commit:
1. Deploy the demo to a Cloudflare test stage and an AWS test stage. (The AWS stage: deferred, branch `aws`.)
2. Run the demo smoke test on each (`smoke`), and locally.

Pass: the Cloudflare and local smoke runs pass, and no source file differs between them. (The AWS smoke run: deferred, branch `aws`.)

#### E2E-003 — Portability is enforced
Verifies: SYS-REQ-002, SYS-REQ-004, SYS-REQ-006, SYS-REQ-011, SYS-REQ-025
Where: Local
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

In a scaffolded app, introduce, one at a time:
- an AWS SDK import;
- a Cloudflare binding read;
- a `node:fs` import;
- a use of `caches.default`;
- raw SQL;
- a right outer join;
- a SQLite-only function;
- an `any`-typed escape;
- an edited applied migration.

Pass: `verify` fails on each, naming the rule and the skill reference to read, except that non-Web-API globals such as `caches.default` may instead fail by type checking (CHECK §2).

#### E2E-004 — Every capability on every target
Verifies: SYS-REQ-009, SYS-REQ-011, SYS-REQ-013, SYS-REQ-014, SYS-REQ-015, SYS-REQ-016, SYS-REQ-026, SYS-REQ-028
Where: Local, cloud
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

Run the full compliance suite on local, Cloudflare, and AWS for one commit. (Release 1: local and Cloudflare; AWS is deferred (branch `aws`, DEC-0508).)

Pass: every applicable acceptance criterion passes on every target, and each target has a valid evidence record.

#### E2E-005 — Access levels, and nothing of the login provider exposed
Verifies: SYS-REQ-005, SYS-REQ-017, SYS-REQ-020
Where: Local, cloud
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

On each cloud test stage, and locally under `dev`, use the mock to act as anonymous, user, and admin in a browser against the reference app, exercising its protected routes. Locally, also sign in through the auth app (mock-oauth2-server as the issuer, the fake Cloudflare API for `/user` and `/memberships`) as a member with a non-administrator role and as one with an administrator role, whose identities carry an email address, and exercise the same routes over HTTP. Inspect every API response, including those of the sign-in redirects and the callback, and the app-facing types.

Pass: each level gets exactly its permitted actions, through the mock and through the auth app. No response or app-facing type exposes login-provider names, login-provider tokens, issuers, or email addresses; in particular, neither signed-in member's email address appears in any app response.

#### E2E-006 — Production deployments have no mock
Verifies: SYS-REQ-020, SYS-REQ-027
Where: Cloud
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

Redeploy the `prodcheck` stage (COMPL §2) on each cloud.

Pass: `/api/auth/mock-login` returns 404, the deployed bundle contains no mock code, and `/api/auth/login` redirects to the auth app's `/start`, carrying the app ID `<app>-prodcheck` and the return URL `<public origin>/api/auth/callback` of the stage's public origin (DEC-0667).

#### E2E-007 — Role from membership
Verifies: SYS-REQ-018
Where: Local; live sign-in: cloud (milestone)
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

A person's level comes from their membership of the owner's Cloudflare account (SYS-REQ-018 as amended by DEC-0690). A role change or a removal takes effect at the person's next sign-in; an existing session keeps its level until it expires (PAR-250, 12 hours) or the person signs in again (SYS-REQ-018 and AUTH-REQ-005 as amended by DEC-0703; DEC-0791). Locally, with the reference app's production bundle, the auth app, mock-oauth2-server and a fake memberships API:
1. A member whose roles include no administrator role signs in through `/api/auth/login`: `/api/auth/me` shows level `user`, and an admin-only reference route answers 403 `AUTH.FORBIDDEN`.
2. A member with an administrator role (PAR-413) signs in: level `admin`, and the admin-only route answers 200.
3. With both sessions kept, the first member is promoted to an administrator role, the second is demoted, and a third signed-in member is removed from the account, all in the fake memberships API. Each existing session keeps its level, also after the role-refresh interval (PAR-425) has passed: the first stays `user`, the second `admin` (the admin-only route still answers 200), and the third `user`.
4. Each of them signs in again: the first is now `admin` and the second `user`; the third, no longer a member, is refused, and the callback signs no one in.
5. In-process, with `createTestApp` using the auth-app provider over the fake binding and its clock (workerd's clock cannot be moved, DEC-0765): a member's existing session takes the level of their new sign-in at its next role refresh; a demoted admin who does not sign in again keeps `admin` in their existing session until just before 12 hours after its sign-in, and just after it the session is gone (anonymous, 401 `AUTH.UNAUTHENTICATED` on a user-only route).
6. Someone with no accepted membership of the account is refused: the app's callback signs no one in.

Live sign-in (milestone, once per release; plan-v0.2.0 §7 "Live", steps 3 and 4): the owner's real sign-in to `prodcheck` (E2E-008) shows level `admin`, and, if the owner can invite one, a member with no administrator role signs in there and is shown `user`.

Pass: each step shows the level stated; a role change or removal takes effect at the person's next sign-in, with no deploy and no command, and an existing session keeps its level until it expires (PAR-250, 12 hours) or the person signs in again; nobody outside the account gets a session.

#### E2E-008 — Sign-in through the auth app on the production stage
Verifies: SYS-REQ-019, SYS-REQ-027
Where: Cloud; live sign-in: cloud (milestone)
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

On the `prodcheck` stage of each cloud, after it is redeployed, run `check-login` (DEC-0670), over HTTP only and with no Cloudflare credential:
1. `GET /api/auth/login`, sent with a forged host, redirects to the auth app's `/start` with exactly the app ID `<app>-prodcheck`, the return URL `<public origin>/api/auth/callback` taken from the deployment rather than the forged host, and a state;
2. the app's callback, given that state and a bogus code, signs no one in;
3. the auth app's `/start` accepts the redirect, which shows the return URL is registered for the app ID, and sends the browser on to Cloudflare's authorization endpoint with PKCE.

Live sign-in (milestone, once per release; plan-v0.2.0 §7 "Live", step 3): the owner follows the same redirect in a browser, signs in on Cloudflare's own login page, and lands back on `prodcheck` signed in.

Pass: on every cloud compliance run, `check-login` exits 0 and its evidence record shows E2E-008 passed; the live sign-in's latest record passed and has not been invalidated (COMPL-REQ-006).

#### E2E-009 — Large photos
Verifies: SYS-REQ-008, SYS-REQ-014
Where: Local, cloud
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

On each target, upload a 20 MB and a 100 MB photo through the reference app from a real browser, view them, and download them.

Pass: the downloads are byte-identical to the originals. App browser code made requests only to the app's API and through framework helpers. No app code or app configuration contains storage or CORS settings.

#### E2E-010 — Schema evolution with data
Verifies: SYS-REQ-012
Where: Cloud (milestone)
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

Deploy reference app version 1 and load its data fixture, including files. Deploy version 2, which adds a defaulted column, adds an index, and drops a column. Deploy version 2 again.

Pass: all data not explicitly dropped survives the first upgrade, the stage is left with one database, and the second deploy applies nothing and causes no downtime.

#### E2E-011 — Logs land in the shared bucket
Verifies: SYS-REQ-007, SYS-REQ-021
Where: Local, cloud
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

On each cloud, exercise the reference app, including its route that throws a plain `Error`. Find that request's entry by its requestId in the account's log bucket, using only commands copied from the skill's troubleshooting reference. On AWS (deferred, branch `aws`, DEC-0508), repeat with the stage role denied writes to the log bucket, a stage-scoped deny that leaves the shared bucket untouched. Locally, repeat with an injected failing log writer.

Pass: app and framework entries appear under the app and stage prefix with timestamps, and the forced error's entry is found by its requestId. With log writes failing, the app still works.

#### E2E-012 — Stages are isolated
Verifies: SYS-REQ-024
Where: Cloud (milestone)
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

Deploy two test stages of the reference app on each cloud, with different data. Remove one.

Pass: the other stage's data and the shared resources are intact, and nothing of the removed stage remains except its entries in the shared log bucket.

#### E2E-013 — Errors are uniform and safe
Verifies: SYS-REQ-010
Where: Local, cloud
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

Against the reference app on each target, send:
- invalid input;
- an unauthenticated request;
- a forbidden request;
- a request to an unknown route;
- a request to the route that throws a plain `Error`.

Pass: every response is a catalogue error with the right status. None contains stack traces, provider messages, or secret values.

#### E2E-014 — Secrets and configuration discipline
Verifies: SYS-REQ-015, SYS-REQ-016
Where: Local, cloud
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

Set the reference app's secret with the CLI on each cloud, deploy, and scan:
- the repository;
- the build outputs;
- the deployed browser assets;
- the logs.

Locally, change a configuration value and rebuild.

Pass: the secret value appears nowhere scanned, each deployed stage reports exactly its committed configuration values, and the local configuration change takes effect only after the rebuild.

#### E2E-015 — Demo built from the skill
Verifies: SYS-REQ-029, SYS-REQ-030
Where: Local, cloud (milestone)
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

Give a fresh AI agent only the skill, the template, and the demo specification, and have it build the demo. Record the agent's model and inputs.

Pass: the result of the last attempt meets every demo acceptance criterion. Every `FRAMEWORK-ISSUE.md` entry raised has been resolved in the skill or framework, and the build has been repeated until none remain open.

#### E2E-016 — Architecture review
Verifies: SYS-REQ-002, SYS-REQ-003, SYS-REQ-005, SYS-REQ-007
Where: Local; review: milestone
Origin: ai-proposed (reviewed by the owner before 2026-10-31)

An automated scan of every app-facing contract (`docs/contracts/ts/` excluding `internal/`, and `framework.openapi.yaml`) finds no provider or protocol terms. The scan uses case-sensitive whole-word matching over identifiers, string literals, and comments. Its term list is kept in one file: S3, R2, D1, Aurora, Lambda, Worker, Cloudflare, AWS, Google, OIDC, OAuth, ID token, access token, refresh token, PKCE, issuer, Better Auth, scrypt, Email Service, Secrets Store. A review, a milestone checklist item, then confirms three things:
- each component document has a portability note;
- no capability contract references another capability's adapter;
- no design adds features beyond its requirements.

Pass: the scan finds nothing, and the review is recorded with its findings resolved.

#### E2E-017 — Setup with one token
Verifies: SYS-REQ-015, SYS-REQ-018
Where: Local
Origin: ai-proposed

From a new project and an account with nothing set up, follow the setup flow with the user's one token (DEC-0795…DEC-0800; rewritten from the bootstrap-and-admin-app flow by DEC-0801), locally, against the fake Cloudflare API, with a temporary home directory:
1. Run `cloudflare-setup` with no credential. It prints the two-line template `CLOUDFLARE_API_TOKEN=` / `CLOUDFLARE_ACCOUNT_ID=`, the secrets file's path, the token's pre-filled link and the next prompt, writes nothing and sends nothing.
2. Put the token and the account ID in `~/.secrets/cloudflare` and run it again. It sets the account up in one run: both OAuth clients with their secrets in Secrets Store, the admin app, the auth app with its D1 database, the shared buckets, the signing credential and the setup record; it prints the next step.
3. Run it a third time. It finds everything set up and changes nothing.
4. Run the admin app that the setup uploaded, with its bindings, under local workerd, with mock-oauth2-server as Cloudflare's OAuth. An administrator signs in.

Expected errors and edge cases:
- one of the two settings missing is named, with the template; nothing is sent;
- a token missing a permission gets that permission named as the dashboard shows it, with the link; nothing is written and the token is kept;
- the environment wins over the secrets file; a secrets file others can read is warned about and the run still completes;
- a setup interrupted while deploying the admin app completes when run again, making nothing twice (one of each client, database and signing token);
- a second run started while the first is writing the account setup says another setup is running and what to do, writes nothing, and exits 1; the first completes with one of each client (DEC-0811);
- across every run the user's token is never updated, rolled or deleted, and its policies are unchanged;
- an anonymous visitor, a member with no administrator role and someone outside the account are refused by the admin app.

The live run of the same steps is the owner's (SETUP-AC-011, SKILL-AC-006).

Pass: each step and each expected error behaves as stated. No token value, OAuth token or client secret appears in any output, project file or admin-app response.

#### E2E-018 — Sign-in through the auth app
Verifies: SYS-REQ-017, SYS-REQ-018, SYS-REQ-019
Where: Local
Origin: ai-proposed

Over HTTP, locally, with the reference app's production bundle, the auth app, mock-oauth2-server and the fake memberships API (preamble):
1. Register the app's return URL with `deploy`'s own registry link, as a production deploy does.
2. A member with no administrator role signs in through `/api/auth/login`, the auth app's `/start`, the issuer's login and both callbacks, and is level `user`. A member with an administrator role (PAR-413) is level `admin`.
3. Sign out: the session ends.
4. Clear the registration with `remove`'s registry link: the auth app refuses the app's sign-in again.

Expected errors and edge cases:
- a return URL not in the registry is refused with no redirect, including one that differs only by a trailing slash, case, port or percent-encoding, one on another origin, and one with a query;
- an app ID that does not match the return URL is refused;
- a code reused, or issued for another app, signs no one in. Of concurrent redemptions of one code, exactly one succeeds. A code past its 60-second lifetime (PAR-414) is the auth app's unit tests' case, with a fake clock (DEC-0765);
- declined consent, someone with no membership of the account, and a pending member sign no one in;
- an ID token with no `email` signs in through the `/user` fallback, which is the email the auth app stores; with no email from either, the sign-in is refused;
- with the auth app unavailable, requests between role refreshes keep working. At the next role refresh the session ends and the request is handled as anonymous; the two retries before that are AUTH-AC-012's (`createTestApp`, counting calls). A sign-in in flight fails with the app's `authError=login_failed` and no session. A sign-in started then stops at the unavailable auth app's own pages. Once the auth app is back, signing in works again.

One UI test signs in through the sign-in pages in a browser (E2E-005's auth-app part). The transaction cookie's attributes are checked on the way (AUTH-AC-006).

Pass: each step and each expected error behaves as stated, and no app response carries a provider token or the member's email address.

#### E2E-020 — Upgrade from the oldest release that installs
Verifies: SYS-REQ-012, SYS-REQ-025, SYS-REQ-029
Where: Local
Origin: ai-proposed

The baseline is 0.2.0-rc02, the oldest published release whose `npm create` installs cleanly (DEC-0804, DEC-0816). Locally, with no cloud credentials and with the npm registry:
1. Make an app with the published 0.2.0-rc02 `npm create` starter, which installs the published 0.2.0-rc02 framework. Use it under `dev` and store some of the app's own data.
2. Upgrade it with its own `npm run upgrade -- next` (0.2.0-rc02's command) to this repository's build, packed as `npm publish` packs it and served for the framework's scope by a local registry on npm's `next`, as a release candidate is published (DEC-0792). The build's version is the repository's, or the next release candidate while the repository is still at the baseline's version.
3. Add a migration of the app's own (the baseline already applied every migration the build ships), and run `dev` again.
4. With the build not published (npm's `next` back at the baseline), run the build's plain `npm run upgrade` and `version-check`; then, with a newer candidate on `next` (the build packed once more under the next candidate's version), `version-check` again, and the build's `npm run upgrade -- --next` (DEC-0806, DEC-0808).

Expected errors (0.2.0-rc02's command; each stops before changing anything):
- `npm run upgrade -- --next`, which 0.2.0-rc02 predates: it is refused as a usage mistake (that release takes `next`);
- a version the registry does not have.

Pass:
- the framework pin moves to the build's version and every companion pin to the build's own dependency version, `@vitest/browser-playwright` included (set to another version before the upgrade, so that its move is seen);
- the committed skill copy (`.claude/skills/prototype-framework`) is the build's bundled `skill/`, byte for byte, with its version marker: the repository's `skill/` with its create line naming the build's version (DEC-0896);
- the upgrade's `verify` passes;
- the next `dev` has applied every framework migration of the build and every migration of the app, the one added in step 3 included, each recorded with its file's checksum, and the app's data survives;
- step 4's plain `upgrade` says the app is already ahead of the published versions and changes nothing (no pins, no install, no skill refresh, no `verify`); `version-check` reports nothing newer, then names the newer candidate on `next` and `npm run upgrade -- --next`;
- that `npm run upgrade -- --next`, the build's own, moves the framework pin to the newer candidate and the companion pins to its versions (`@vitest/browser-playwright` set to another version again first), makes the skill copy the newer candidate's, byte for byte, passes `verify`, and leaves the app's own migration and its checksum entry in place.

#### E2E-041 — A fast test loop in a new app
Verifies: SYS-REQ-025
Where: Local
Origin: ai-proposed

In an app made with the `npm create` starter (E2E-001's app, with no network), during development (pair P-11, CLI-REQ-008, DEC-0864):
1. Run one test file with `npm test -- <file>`, and one test by name with `npm test -- -t <name>`.
2. Add a test that fails and whose teardown also fails (an afterEach hook and an afterAll hook that throw), and run that file with `npm test -- <file>`; then remove it.

Expected errors (each exits 2 and runs no test):
- a test file that does not exist;
- an option `test` does not have.

Pass:
- step 1 runs only the named file (or test), on SQLite only, passes, and says that a subset run is not `verify`;
- in step 2 the line after the failing test's name is the test's own error, the teardown errors are summarised in one line each that names `.framework/test-logs/sqlite.log`, none of their text is printed, and the log holds it.

`verify` is unchanged: it still runs every test on both dialects (E2E-001, CLI-AC-002).

#### E2E-033 — App-chosen error responses reach the browser client
Verifies: SYS-REQ-008, SYS-REQ-010
Where: Local, cloud
Origin: ai-proposed

On the reference app (DEC-0846, DEC-0848, DEC-0849):
1. Call `GET /api/ref/app-error`, whose route throws `AppError(502, { message, retryAfter })`, over HTTP, twice.
2. Call the same route through the package's `/client` `api()` helper.

Expected errors:
- a route whose `AppError` body carries its own `requestId` (`/api/ref/app-error-own-id`, 422);
- a framework error (`/api/errors/HTTP.NOT_FOUND`) through `api()`.

Edge cases: an unknown `/api` path still answers the framework's 404 `ErrorResponse`.

Pass: each HTTP response is 502 with exactly the route's body plus that request's own `requestId`, JSON, and `Cache-Control: no-store`; `api()` throws `ApiError` with code `HTTP.APP_ERROR`, status 502, the body (with its `requestId`) as `body` and that ID as `requestId`; the 422 keeps the app's `requestId`, and `api()` reports it as the request ID; the framework error is still `HTTP.NOT_FOUND` with its `ErrorResponse` as `body`; the unknown path is a schema-valid 404 `ErrorResponse`.
#### E2E-025 — Pages, redirects and the client fallback outside `/api`
Verifies: SYS-REQ-008
Where: Local, cloud
Origin: ai-proposed

Against the reference app's page routes (`apps/reference/ROUTES.md` "Page routes") on each target, with HTTP requests and, for what only a browser shows, a browser (DEC-0831, DEC-0833):
1. Request the fixed page path `/status`, its redirect `/old-status`, and the page with its own status `/forbidden-page`.
2. Post the form outside `/api` (`/signout-form`) anonymously and with a mock session.
3. Navigate (`Accept: text/html`) to `/`, to unclaimed deep links (with a trailing slash, a query, a name starting like `/api`), and open a deep link in a browser.
4. Request unknown file paths (`.js`, `.css`, `/status.json`), a deep link without `Accept: text/html`, and an unknown `/api` path.

Expected errors: `/forbidden-page` answers 403 with its own HTML; the form post with a session from another origin is refused with `AUTH.REQUEST_FORGERY`; `GET` on the POST-only form is 405 `HTTP.METHOD_NOT_ALLOWED` with `Allow: POST`.

Pass: `/status` answers 200 with `publicOrigin` equal to the origin the run reaches the app at; `/old-status` is a 301 to `/status`, and a browser following it shows `/status`; the anonymous and the same-origin form posts are 303 to `/`; every navigation gets the same client page as `/`, and the browser renders the client at the deep link; every unknown file path and the non-navigation get 404, never the client page; the unknown `/api` path stays a JSON 404 `HTTP.NOT_FOUND`.

#### E2E-037 — Generated secrets and secret status
Verifies: SYS-REQ-015
Where: Local, cloud
Origin: ai-proposed

The reference app declares the generated secret `signingKey` (32 bytes) beside `apiKey` (SEC-REQ-006, SEC-REQ-007).

Locally, on a copy of the reference app with no `.dev.vars`:
1. Run `secrets list --target local --stage local`. Every secret is listed as missing: `apiKey` with the `secrets set` command, `signingKey` and the framework's two secrets as generated by the next `dev`.
2. Run `dev`. It names `signingKey` among the secrets it generated. `GET /api/ref/generated-secret` reports 32 bytes. `secrets list` now lists `signingKey` and the framework's secrets as set and `apiKey` as missing.
3. Stop `dev` and start it again. It generates nothing, and the digest that `GET /api/ref/generated-secret` reports is unchanged.

On the run's Cloudflare test stage, which the run has deployed:
4. Run `secrets list --target cloudflare --stage <stage>`. `apiKey`, `signingKey` and `frameworkSessionKey` are listed as set.
5. Read `GET /api/ref/generated-secret` (32 bytes), deploy the stage again, and read it again.

Expected errors:
- `secrets list` with a secret name, or without `--stage`, is refused as a usage mistake (exit status 2) and lists nothing;
- `secrets list` for a test stage that was never deployed exits 0 and lists every secret as missing, saying the stage has no Worker yet.

Pass: each step and each expected error behaves as stated; the digest is the same before and after the second `dev` start and the redeploy; no command output and no response contains the generated value.

#### E2E-065 — Observe a stage from outside with `probe`
Verifies: SYS-REQ-020, SYS-REQ-028
Where: Local
Origin: ai-proposed

On a copy of the template under `dev` (a git repository of its own, so the evidence record names a commit), run `npm run probe -- --target local` (PL-30, DEC-0910, DEC-0914, DEC-0975):
1. with the template's own probe test;
2. with a probe test added that expects an answer the app does not give;
3. with a probe test added that sends `POST` to an app route, another that sends a `cookie` header, and another that sends an `X-HTTP-Method-Override` header on a `GET`.

Expected errors: a probe run with no committed tree (tracked files changed) stops before any test runs, names the files, and writes no record.

Pass:
- step 1 exits 0, its record validates against `evidence.schema.json`, names the command `probe --target local --stage local`, and every result is a passed `probe: …` result;
- step 2 exits 1 and its record has that test's result `failed`, the others `passed`;
- step 3 exits 1, and each added test fails with the client's refusal naming its method or header; the refusal is made before anything is sent (the client's integration tests show it against a port where nothing listens).

The same command on a deployed stage, a `test-` stage standing in for production, is CLI-AC-010's cloud part.
#### E2E-049 — Test controls: the app's clock and its state from an e2e test
Verifies: SYS-REQ-020, SYS-REQ-022, SYS-REQ-025
Where: Local, cloud
Origin: ai-proposed

Locally, run a copy of the reference app under its own `dev` and, through `./testing`'s `localTestControls`, drive it over HTTP only (DEC-0882):
1. Set its clock to a leap day, step it a day, step it by 0, set it back before now; read the app's clock (`/api/ref/clock`) after each.
2. Sign in with the mock, step the clock to just before the session's lifetime (PAR-250), then just past it; return to real time.
3. Load the reference app's data fixture and a KV entry; step the clock; reset; reset twice more (once with an empty seed); then reset with a seed of one parent and one child row.

Expected errors: a seed naming an unknown table, and clock requests with no operation, two operations, a negative step, a time that is not a number or outside `Date`'s range, or `real` other than `true`, are refused with `HTTP.INVALID_INPUT` and change nothing; a reset or clock request from another origin, or with no `Origin`, is refused with `AUTH.REQUEST_FORGERY` and changes nothing (DEC-0883).

On a test stage: call the same helper with the stage's URL, and send the control requests to the stage directly.

Pass:
- locally, the app's clock shows each set and step; the session is still signed in just before its lifetime and anonymous just past it; after a reset the app reads no fixture rows, files or KV entry and its clock is real time again; after the seeded reset it reads exactly the seeded rows;
- on a test stage, the helper refuses the stage's URL before sending anything, the stage answers every control request 404, and its clock is real time.

#### E2E-061 — A cloud command behind a declared proxy
Verifies: SYS-REQ-023, SYS-REQ-029
Where: Local
Origin: ai-proposed

Behind an HTTPS proxy, a cloud command uses the proxy with nothing extra set (DEC-0902, CLI-REQ-007; pair P-18). Locally, with no network: a real forward proxy runs as its own process and is the only way to `api.cloudflare.com`, which it tunnels to a local stand-in for the Cloudflare API (a throwaway certificate for that host, trusted through `NODE_EXTRA_CA_CERTS`) that answers every request as Cloudflare answers an invalid token.
1. Run the package binary's `setup-account --target cloudflare` in an empty folder with a token and an account ID, `HTTPS_PROXY` naming the proxy, and no `NODE_USE_ENV_PROXY`.
2. Again with lower-case `https_proxy` and a `NO_PROXY` entry that only ends like the API's host (`i.cloudflare.com`).
3. Again with `HTTPS_PROXY` and the old `NODE_USE_ENV_PROXY=1` together.

Expected error: a proxy that refuses the API's host.

Pass:
- in steps 1–3 the proxy tunnelled `api.cloudflare.com:443` and the stand-in received the command's requests with the token as a bearer token; the command reports the API's answer and exits 1; its output never names `NODE_USE_ENV_PROXY` and never holds the token;
- with the refusing proxy the command exits 1, names no proxy variable to set, the proxy logged the refused host, and the stand-in received nothing.

#### E2E-085 — Script the cloud commands from their `--json` outcomes
Verifies: SYS-REQ-015, SYS-REQ-028
Where: Local, cloud
Origin: ai-proposed

A script reads what `secrets`, `smoke`, `deploy` and `remove` did from the one object each prints on standard output with `--json`, never from their human text, which goes to standard error (CLI-REQ-009; PL-13, PL-32; DEC-0950…DEC-0953).

Locally, on a copy of the template (a git repository of its own):
1. Run `secrets set apiKey --target local --stage local --json` with the value on standard input, then `secrets list --target local --stage local --json`.
2. Start `dev` and run `smoke --target local --json`.

On a new Cloudflare test stage, with a copy of the reference app:
3. Run `deploy --target cloudflare --stage <stage> --json` before `apiKey` is set.
4. Set `apiKey` and run the same deploy again; then, with the copy committed as a git repository of its own, run `smoke --target cloudflare --stage <stage> --json`.
5. Run `remove --target cloudflare --stage <stage> --json`.

Expected errors: `deploy --target local --json` (a usage mistake) exits 2, and `smoke --json` with a tracked file changed exits 1; each still prints one object, with `status` `usage-error` and reason `usage`, and `status` `failed` and reason `uncommitted-changes`.

Pass:
- every run's standard output is exactly one line, a JSON object valid against `docs/contracts/schemas/command-outcome.schema.json`;
- step 1 reports the secret's name and location, and lists `apiKey` as set with no missing owner secret; step 2 reports `ok`, the passed count and the evidence record's absolute path, which exists under the copy's `validation/local/`, and the human text prints the same path;
- step 3 reports `failed` at step `code` with reason `missing-secrets` and `missingSecrets` `["apiKey"]`; step 4's deploy reports `ok` with the resources `Worker reference-<stage>`, `R2 bucket reference-<stage>-files` and `D1 database reference-<stage>-db-1`, and a public origin on that Worker, and its smoke reports `ok` with the evidence record's absolute path, under the copy's `validation/cloudflare/`; step 5 reports `ok`;
- no command's output, on either stream, contains the value given on standard input.

#### E2E-057 — Name a new app, and get the release's own create line
Verifies: SYS-REQ-029
Where: Local
Origin: ai-proposed

With the `npm create` starter packed as `npm publish` packs it (template and skill bundled), and without installing dependencies (`--no-install`; E2E-001 covers the install):
1. Read the packed starter's README and its bundled skill (`SKILL.md`, `reference/local-development.md`, `reference/owner-tasks.md`), then make an app with no options and read its committed skill copy.
2. Make an app in a folder with a dash, with `--name` set to a valid name; make another in a dashed folder without `--name`; make apps with a one-character name and a 20-character name (PAR-290).
3. Make an app with a dashed `--name`; then the same command with the dash removed.

Expected errors (each exits 1 and creates no folder): a `--name` with a dash, an empty one, one of 21 characters, one with an uppercase letter, one with a non-ASCII letter. Each message names the app-name rule and its reason: cloud resources are named `<app>-<stage>` and stage names may contain dashes, so a dash in an app name could give two apps the same resource names.

Pass:
- the README, the bundled skill and the app's skill copy give `npm create @lago-morph/prototype-app@<version>`, the starter's own version, with no `@latest` (DEC-0896);
- with `--name`, `package.json` `name`, the app name in `src/app.ts` and the `<title>` of `index.html` all carry that name (DEC-0895); without it, the app name is the folder's with the dash dropped and the package name is the folder's;
- every refused name leaves no folder behind, and the corrected command then succeeds (DEC-0894).

#### E2E-045 — The app's e2e layer on the framework's Playwright configuration
Verifies: SYS-REQ-022, SYS-REQ-025, SYS-REQ-029
Where: Local
Origin: ai-proposed

In a copy of the template, whose `playwright.config.ts` is the framework's `defineE2eConfig` call (DEC-0870..DEC-0873):
1. Run its `e2e-api` and `e2e-ui` projects with the pinned browser installed.
2. Switch the copy to both device classes (`uiDevices: ["phone", "desktop"]`) and run `--project e2e-ui` with `APP_E2E_BROWSER` naming a Chromium executable on the machine, while the pinned browsers' directory (`PLAYWRIGHT_BROWSERS_PATH`) is empty.
3. With the browsers' directory empty and no override, run `e2e-api` and `e2e-ui` again.
4. With the browsers' directory empty, run `--project e2e-ui` with `APP_E2E_BROWSER` naming an executable that does not exist.

Expected errors and edge cases: no browser at all (step 3); an override naming a missing browser (step 4); a phone and a desktop project from one spec (step 2); e2e-api never needs the browser (step 3).

Pass:
- step 1 passes every e2e-api and e2e-ui test and reports the pinned browser;
- step 2 passes the UI test in both `e2e-ui-phone` and `e2e-ui-desktop` and reports the override with the executable's path;
- step 3 still passes every e2e-api test, while e2e-ui fails before its tests with a message naming the options (install the pinned browser only with the user's yes, set `APP_E2E_BROWSER`, report `not-run`) and saying nothing was installed; the UI tests do not run, and the browsers' directory is still empty;
- step 4 fails e2e-ui the same way, naming the override that could not launch, with no UI test run and nothing installed.

#### E2E-073 — Security headers on every response, adjustable by path
Verifies: SYS-REQ-006, SYS-REQ-008
Where: Local, cloud
Origin: ai-proposed

Against the reference app, whose `headers` option adds `X-Robots-Tag: noindex` on `/*`, replaces the referrer policy on `/status`, and on `/reports/*` replaces the referrer policy and removes `X-Content-Type-Options` (`apps/reference/ROUTES.md` "Headers"), on each target, with HTTP requests and, for what only a browser shows, a browser (HTTP-REQ-009, DEC-0926..DEC-0931):
1. Request `/` (the shell), the first script the shell loads (a static file), an API route (with and without a query), the client page for a deep link, and `HEAD /`.
2. Request `/forbidden-page` (403), an unknown `/api` path, an unknown file and `/api/ref/throw-plain` (500).
3. Request `/status`, `/status/`, `/statusx`, the redirect `/old-status`, and deep links under `/reports/*` (the client page).
4. In a browser, open a deep link, sign in with the mock, upload a small image, let its preview load, and download it.

Expected errors: the 403, 404 and 500 responses carry the same headers as successful ones.

Pass: every response in steps 1–3 (except where step 3 says otherwise) carries `Content-Security-Policy-Report-Only` with the default policy, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and `X-Robots-Tag: noindex`, and neither `Content-Security-Policy` nor `X-Frame-Options` (both off until enforcement, DEC-0926); `/status` alone has `Referrer-Policy: no-referrer`; the client page for a `/reports/*` deep link has `Referrer-Policy: same-origin` and no `X-Content-Type-Options`, its pattern's headers rather than the shell's (DEC-0932); on Cloudflare the policy also names the stage's own R2 host, never a wildcard; in step 4 the browser reports no content security policy violation (on Cloudflare the upload and preview use the account's R2 host).

#### E2E-081 — Give a stage its own domain
Verifies: SYS-REQ-020, SYS-REQ-028
Where: Local, cloud
Origin: ai-proposed

Locally, on a copy of the reference app (PL-15, DEC-0942, DEC-0947):
1. Declare two custom domains with one canonical in `config/cloudflare/test.json` and run `build --target cloudflare --stage test-<id>`.
2. Make the canonical one not in the list; then list a `workers.dev` address; build each.
3. Declare a custom domain in `config/local.json` and run `build --target local --stage local`.

On a cloud run, in the operator's test zone (`COMPLIANCE_CLOUDFLARE_TEST_ZONE`, a zone of the test account the owner assigned to these tests; without it the scenario is `blocked`, never skipped or passed):
4. Give a further `test-` stage a hostname in no zone of the account and deploy it.
5. Give it `<stage>.<zone>` instead and deploy it; request `/api/ref/deployment` on that domain.
6. Read the zone's page-altering settings the way deploy does (the test changes none).

Expected errors: step 2's builds and step 3's build fail naming `framework.domains`; step 4's deploy stops at step 1 naming the hostname, before anything is created.

Pass: step 1 builds; step 5's deploy prints `public origin: https://<stage>.<zone>` and `custom domains: <stage>.<zone>`, the app answers on the domain with `publicOrigin` naming it, and deploy printed a `warning:` line for exactly the page-altering features step 6 found on. Keeping, detaching and signing in on the domain are CF-AC-004's.

#### E2E-077 — An app with no sign-in
Verifies: SYS-REQ-017, SYS-REQ-019
Where: Local, cloud
Origin: ai-proposed

Run a copy of the reference app with `auth: "none"` (ROUTES.md "App-verified sign-in"; DEC-0939): locally under its own `dev`; on the cloud, deployed to its own test stage and removed afterwards. Over HTTP only:
1. Request every framework sign-in route (`/api/auth/login`, `me`, `callback`; POST `logout`, `mock-login`).
2. Read `c.var.user` (`/api/ref/me`) and the guarded routes, with no cookie and with cookies named like the framework's session.
3. Post to the app's sign-in and sign-out routes (`signInRoute()`) from another origin and with no `Origin`; post to sign-out from the public origin.

Pass: every framework sign-in route answers 404; every request is anonymous and the guards answer 401 `AUTH.UNAUTHENTICATED`; the cross-origin and Origin-less posts are 403 `AUTH.REQUEST_FORGERY`; the session API answers 500 `CORE.MISCONFIGURED`; on the cloud, `deploy` mentions no auth app, return URL or callback.

#### E2E-078 — App-verified sign-in and sign-out
Verifies: SYS-REQ-017, SYS-REQ-018, SYS-REQ-019
Where: Local, cloud
Origin: ai-proposed

Run a copy of the reference app with `auth: "app"` (ROUTES.md "App-verified sign-in"; DEC-0939): locally under its own `dev`, with the local test controls' clock; on the cloud, deployed to its own test stage and removed afterwards. The app keeps its own accounts, admin list and lockout; the framework issues and keeps the session.
1. Sign up two accounts whose names are a prefix of one another, one with a non-ASCII display name; try a name the app refuses and a taken name.
2. Sign in: read `/api/auth/me`, the guarded routes, and a state-changing route from the public origin and from another.
3. Sign in with a wrong password, an unknown name and a prefix of a name; post sign-ins from another origin six times, and once with no `Origin`.
4. Add the second account to the app's admin list (as a mock admin) and sign it in.
5. Fail one account's password five times, then give the right one.
6. Sign out from another origin, then from the public origin; replay a copy of the cookie taken before; sign in again.
7. Locally, move the app's clock to just before the session's lifetime (PAR-250), then just past it.
8. In a browser (locally): fail the sign-in form once, then sign in with it, read the cookie and `document.cookie`, reload.

Pass:
- step 2: the user with the given ID and display name; the session cookie is HttpOnly, SameSite=Lax, lasts PAR-250, and the response is `no-store`; the user route 200, the admin route 403; the cross-origin state-changing request 403; `/api/auth/login` is 404;
- step 3: one 401 answer for all three, no cookie, `no-store`; every cross-origin or Origin-less sign-in is 403 `AUTH.REQUEST_FORGERY` with no cookie and `no-store`, and does not count towards the lockout;
- step 4: level `admin`, and the first user's session stays `user`;
- step 5: the right password then gets 429;
- step 6: the cross-origin sign-out is refused and the session stays; the sign-out is `no-store` and leaves the browser anonymous; the replayed copy is still signed in (stateless sessions, DEC-0028); the new sign-in works;
- step 7: signed in just before, anonymous (guards 401) just past;
- step 8: the failed form shows the app's message and sets no cookie; after the sign-in the browser holds an HttpOnly, SameSite=Lax session cookie that `document.cookie` does not show, and stays signed in after the reload.

#### E2E-053 — Scheduled jobs run on their own
Verifies: SYS-REQ-031
Where: Local; cloud (milestone)
Origin: ai-proposed

Locally, with `dev` running for a copy of the reference app, run `run-schedule heartbeat` twice, then read `GET /api/ref/schedule`; run `run-schedule refFail` (a job that throws), `run-schedule heart` (an undeclared name that is a prefix of a declared one), `run-schedule` with no name, a trigger request without its header, and `run-schedule heartbeat` after `dev` has stopped. On the reference app's Cloudflare test stage, whose values file runs `heartbeat` every minute, wait for the job to fire with no request.

Pass: locally, each `run-schedule heartbeat` exits 0 with a distinct run ID, the API shows the last run, and its log entry in `.logs/` carries that run ID; `refFail` exits 1 with its code and run ID and its error entry names the job; the undeclared name and the missing name exit 2 and run nothing; the headerless trigger is refused; with `dev` stopped the command exits 1 and says to start `dev`. On the cloud, `GET /api/ref/schedule` shows a run on that stage scheduled after the deploy.

#### E2E-089 — A fresh checkout: readiness, one explicit setup, readiness again
Verifies: SYS-REQ-022, SYS-REQ-029
Where: Local
Origin: ai-proposed

A fresh checkout of an app is checked without being changed, then set up on one explicit request (PL-38, PL-39; pair P-22; DEC-0958…DEC-0960). An app is made with the packed `npm create` starter and the packed framework, with `--no-install`; it declares its own read-only check (`doctor:app`: a local service's marker file exists) and setup step (`setup:app`: makes it), committed. A `git clone` of it is the fresh checkout (no `node_modules`, no `.dev.vars`, no marker). The pinned browsers' directory (`PLAYWRIGHT_BROWSERS_PATH`) is empty, the home folder is empty, and there are no Cloudflare settings.
1. Run `npm install` (on a checkout without `node_modules`, the setup request starts with it).
2. Run `npm run doctor` twice.
3. Run `npm run setup` (no flag), then `npm run doctor`.
4. Run `npm run setup` again; then `npm run doctor` with `APP_E2E_BROWSER` naming an executable.

Expected errors: `npm run setup -- --yes` and `npm run doctor -- --fix` each exit 2 and change nothing; the app's own check fails before setup.

Pass:
- step 2 exits 0, lists the missing local secret (`apiKey`), the missing pinned browser and the failing app check, each with the request that fixes it (`npm run setup`; `npm run setup -- --install-browser` only with the user's yes), and the checkout, the home folder (apart from npm's own `~/.npm`) and the browsers' directory are exactly as before; both reports are equal;
- step 3 fills the local secrets, runs `setup:app`, says the browser was not installed and how to ask for it, and installs nothing (the browsers' directory stays empty, and the home folder holds only npm's own `~/.npm`; npm's cache is not inherited from the runner); the next report shows only the browser missing;
- step 4's setup says every step is already done and leaves `.dev.vars` as it was; the report with the override says ready;
- no output holds a `.dev.vars` value.

#### E2E-093 — Describe a stage's contract with `describe`
Verifies: SYS-REQ-020, SYS-REQ-028
Where: Local, cloud
Origin: ai-proposed

Someone who does not read the source learns what a stage offers from `describe --json` and checks the running stage against it (PL-31, DEC-0966, DEC-0970). Locally, with `dev` running for a copy of the reference app:
1. run `describe --target local --json`; request every framework route it lists, signed out and without `Origin`, an unlisted path inside each reserved prefix, and a listed page route; request `/status`, `/api/ref/config` and `/reports/q3` and compare their headers with the description;
2. stop `dev` and run `describe` again.

On the run's reference test stage: run `describe --target <t> --stage <test stage> --json` where the harness deployed it from, request the health route, the listed mock sign-in, `/status` and `/reports/q3`.

Expected errors: `--target local --stage prod` is a usage mistake (exit 2, outcome `usage-error`, reason `usage`); a production stage without its values file exits 1 (outcome `failed`, reason `build-failed`).

Pass:
- every `--json` run prints one object on standard output that validates against `stage-description.schema.json`;
- step 1: the described public origin is the dev server's; no listed framework route answers the router's `HTTP.NOT_FOUND`, and each unlisted reserved path does; the page route answers 200; each response carries exactly the headers the description's defaults and patterns give for its path (`/status` the exact pattern, `/reports/*` with a default removed, `/api/ref/config` the defaults and `/*` only);
- step 2: exit 0, the origin unknown, and a note saying to start `dev`;
- on the test stage: the described origin is the stage's, health answers 204, the listed mock sign-in exists, and the headers match as locally.

## Retired scenarios

A retired scenario is kept here for the record, outside any `####` heading and with no `Where:` line, so the compliance catalogue no longer expects it. Its ID is never reused (CONVENTIONS §2, §4). E2E-019 is retired (DEC-0804). v0.2.0 rewrote E2E-005…E2E-008 in place for sign-in through the auth app and removed their password, mail and `admins` clauses: E2E-005's mock-only cloud run, E2E-006's test-mail route and sign-in page, E2E-007's sign-up, `mail last` and `admins grant`/`revoke` steps on `prodcheck`, and E2E-008's eight password and mail steps of `check-login` (DEC-0753, DEC-0754).

| Retired ID | Former scenario | Former Where | Reason or replacement |
| --- | --- | --- | --- |
| E2E-019 | Upgrade from 0.1.x: an app made with the published 0.1.1 starter and framework keeps its data through its own `npm run upgrade -- 0.2.0` and the next `dev`, which drops the Better Auth and test-mail tables | Local | No app was built on 0.1.1, so upgrading from it is not supported or tested (owner, DEC-0804). The published 0.1.1 starter's own `npm install` now fails (npm 10.9.4 edgesOut crash, DEC-0803). The `upgrade` command stays covered by the CLI criteria and its unit tests, and schema evolution with data by E2E-010. An upgrade from 0.2.0-rc02, the oldest release that installs, is E2E-020 (DEC-0816). |
