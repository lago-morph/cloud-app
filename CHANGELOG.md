# Changelog

All notable changes to the published packages and the Claude Code plugin from this repository. They are released together at one version:

- `@lago-morph/prototype-framework` (npm)
- `@lago-morph/create-prototype-app` (npm; run as `npm create @lago-morph/prototype-app`)
- `@lago-morph/prototype-framework-skill` (npm)
- the `prototype-framework` Claude Code plugin (marketplace `lago-morph`, this repository)

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow [Semantic Versioning](https://semver.org/); before 1.0.0, a minor version may make breaking changes.

## [Unreleased]

### Added

- `npm run upgrade -- --next` moves an app to npm's `next` (the newest release candidate). An app already on a release candidate follows `next` by itself: `npm run upgrade` moves it to the newer of `latest` and `next`, and `npm run version-check` compares it with both (DEC-0806).
- The skill states what the framework does not do, before a build starts: a "What the framework does not do" list in `SKILL.md`, one line per limit with an ID (`LIM-01` …), and `reference/limits.md` with what each limit rules out, what to do instead and whether it will change. Each later change that removes a limit removes its entry (DEC-0821, DEC-0822).
- The skill's `templates/ROOT-CAUSE.md`: the root-cause record of a test failure, in the full form and the light lane's short form (DEC-0824).
- The skill's `reference/pages-and-headers.md`, describing today's pages and headers; later 0.2.0 changes fill it in (DEC-0822).
- App routes outside `/api`: `defineApp({ pages: (app) => { … } })` registers pages, redirects and fixed URLs at the paths you choose, with any status, headers and body, behind the same request ID, logging, error handling and forgery check as `/api` routes. `/api/auth/*` and `/api/__framework/*` are reserved; a page route under `/api` or an app route inside a reserved path stops `dev` and `deploy` with `CORE.MISCONFIGURED`. A `fallback` option (`include`, `exclude`, or `false`) chooses which unclaimed paths get the client page (DEC-0831).
- `c.var.deployment.publicOrigin`: the stage's public origin, the one the framework's forgery check uses (locally `http://localhost:<port>` of `dev`). Locally the request URL the app sees now names that same origin instead of the Worker's internal port (DEC-0830).
- `html`, a tagged template on the framework's server export for HTML that server code returns: it escapes every value it inserts (`&`, `<`, `>`, `"`, `'`), inserts an earlier `html` result as it is, and works with `c.html()` and `new Response()`. The skill's `reference/pages-and-headers.md` shows how to use it (DEC-0838).
- `npm test -- <file>…` (the new `test` command, `prototype-framework test [files…] [-t <name>] [--dialect sqlite|postgres|both]`) runs only the test files, folders or named tests you give it, with the same settings as `verify` (the same files, 60 s timeouts), on SQLite unless `--dialect` says otherwise, for a fast edit-test loop. `verify` is unchanged and still the check before work is done; the skill's hard rule 3 says a subset run never replaces it. New apps get the `test` script; in an app made earlier, add `"test": "prototype-framework test"` to `scripts` in `package.json`, or run `npm exec --no -- prototype-framework test` (DEC-0862).
- `AppError`: throw `new AppError(status, body)` from a route to answer with any status from 400 to 599 and a JSON object body of your own. The framework adds `requestId` when the body has none, sets `no-store`, redacts secret values and logs 5xx responses with the request ID; `verify` rejects a literal status outside 400–599. The four `FrameworkError` codes stay the default (DEC-0846, DEC-0847).
- `ApiError.body` in the browser: the response body of a failed `api()` call, parsed JSON or text (`null` when no response arrived) (DEC-0848).
- `npm run probe -- --target <t> --stage <s>` checks a deployed stage from outside, production included: it runs the app's `tests/probe/**/*.test.ts` through a client that sends only `GET` and `HEAD`, signed out, and writes an evidence record like `smoke`. Under `verify` the same files run in-process (`probeTestApp`). The framework cannot prove that an app's `GET` route changes nothing, so never change state in a `GET` route. A probe is not the smoke test. New apps get a `probe` script and a probe test; an existing app adds `"probe": "prototype-framework probe"` to its `package.json` scripts and a test under `tests/probe/` (copy the skill's `examples/probe.md`). The skill's `reference/testing/probe.md` describes it, and the "No production check" limit (LIM-12) is gone (DEC-0910…DEC-0914).
- The app has a clock, `c.var.clock.now()`, which the framework's own session and sign-in times read too. It is real time on every deployed stage. In-process tests move it with `TestApp.clock.advance(ms)` and the new `TestApp.clock.set(time)`, and fake timers still move it. Read time your tests must control from it instead of `Date.now()` (DEC-0878).
- How people sign in is the app's choice: `defineApp({ auth })` takes `"cloudflare"` (the default, unchanged), `"app"` or `"none"`. With `"app"` the app checks credentials itself and calls `c.var.session.signIn({ id, level, displayName })` / `c.var.session.signOut()`; the framework keeps the session cookie, the levels, `requireUser`/`requireAdmin`, the forgery check on the public origin and `no-store`, and stores no password. With `"none"` nothing auth-related is registered: no `/api/auth/*` routes (the prefix becomes the app's), no mock, every request anonymous. New `signInRoute()` (put it on every route that receives credentials: cross-origin posts are refused before the handler and responses are never cached) and `requireSameOrigin()`. Deploy registers a sign-in return URL and binds the auth app only for `"cloudflare"`. The skill's limit LIM-03 is gone; `reference/current-user.md` and a new example `app-verified-sign-in.md` show how (DEC-0934…DEC-0941).
- E2E tests can move the local server's clock and reset or seed its data: `localTestControls(baseURL)` from `./testing` gives `clock.advance/set/useRealTime/now` and `resetState({ seed })`, which clears the app's tables, KV and files as `reset-local` does, without stopping `dev`. They exist only on the local `dev` server; the helper refuses any other URL and a deployed stage answers 404. Keep the e2e config's single worker (DEC-0879, DEC-0880, DEC-0881).
- Generated app secrets: an app can declare `{ name: "signingKey", generate: { bytes: 32 } }` in `secrets` (16 to 256 bytes). `deploy` writes a random value on a stage that has none, `dev` does the same in `.dev.vars` on every start, and `createTestApp` gives each test app one; a value that is set is never replaced (rotate it with `secrets set`), and no command prints it. `SecretNames<typeof secrets>` gives the names for `AppEnv` (DEC-0854).
- `npm run secrets -- list --target <t> --stage <s>` shows whether each declared secret and each framework-generated secret is set or missing on the stage, and what writes a missing one; it never shows a value (DEC-0855).
- `npm run version-check` reports a Node outside the supported range `>=22.22.0 <23` and says which Node to use (DEC-0897).
- `npm run doctor`, a readiness check that changes nothing: Node in range, dependencies installed, a local value for each declared secret, the e2e-ui browser (or the `APP_E2E_BROWSER` override), where the cloud credentials come from (never their values), whether a proxy is declared, and the app's own checks; each miss names the request that fixes it. The skill's first step now runs it before `version-check` (DEC-0958, DEC-0961).
- `npm run setup`, one explicit, repeatable setup of a checkout: it installs missing dependencies, sets a random local value for each secret without one, and runs the app's own `setup:app` script; the pinned browser is installed only with `npm run setup -- --install-browser`. An app adds its own read-only checks as a `doctor:app` script (DEC-0959, DEC-0960). Apps made before this release add the two scripts to `package.json` themselves: `"doctor": "prototype-framework doctor"` and `"setup": "prototype-framework setup"` (or run `npm exec --no -- prototype-framework doctor`).
- `@lago-morph/prototype-framework/testing/playwright`: `defineE2eConfig()` builds an app's Playwright configuration (the `e2e-api` and `e2e-ui` projects against a local `dev` server), and new apps' `playwright.config.ts` is that one call. `uiDevices: ["phone"]` or `["phone", "desktop"]` runs the UI tests on a phone, or on both. When the browser Playwright expects is not installed, set `APP_E2E_BROWSER` to a Chromium-based browser already on the machine (its path, or a channel such as `chrome`); the run says it used it, and no version pin changes. With no browser at all, the UI run stops before its tests with the options and installs nothing. An existing app's hand-written config still works; to switch, replace it with the call (DEC-0870..DEC-0873).
- `defineApp({ headers: { "/embed/*": { "X-Frame-Options": "SAMEORIGIN" } } })` sets, replaces or removes (`null`) security headers by path pattern, on routes, the page and static files alike. `dev` and `deploy` refuse `Set-Cookie`, `Cache-Control`, other non-security headers and unknown names with `CORE.MISCONFIGURED` (DEC-0927).
- Scheduled jobs: `defineApp({ schedules: { <name>: { cron, run } } })` runs `run(job)` on each deployed stage on its UTC cron, with the request services (SQL, KV, files, configuration, secrets, log), no user, and a run ID on every log entry; a job that throws is logged as an error naming the job. A stage's values file can change a job's cron or turn it off (`framework.schedules`). `deploy` creates the stage's Cloudflare Cron Triggers and `remove` deletes them. Locally, `npm run run-schedule -- <name>` runs a job in the running `dev` server; in tests, `TestApp.runSchedule(name)`. The skill's new `reference/schedules.md` and `examples/schedules.md` describe them, and limit LIM-06 is gone. A job reads the app's clock as `job.clock`. Day and month names may be in any case. The free Workers plan allows 10 ms of CPU per run. `stop` warns which jobs keep running on the stopped stage. Nothing changes for an app without `schedules`; add the `run-schedule` script to your `package.json` to use it as `npm run run-schedule` (DEC-0886…DEC-0890).

- `--json` on `deploy`, `remove`, `smoke`, `probe`, `secrets` and `verify`: standard output is then exactly one JSON object (`status`, `exitCode`, and on failure a stable `reason` code and the `step`), with the missing secrets by name (`missing-secrets`), a deploy's resources and public origin, and smoke's evidence path; the human text goes to standard error; an interrupted command or one stopped by an invalid proxy still prints its object. Schema: `docs/contracts/schemas/command-outcome.schema.json`. Never a secret value (DEC-0950, DEC-0951, DEC-0974).
- Per-stage custom domains: a stage's values file may declare `framework.domains` (`hostnames`, up to 10, and one `canonical`). `deploy` attaches them as Worker custom domains on every deploy, schema changes included, detaches one you drop from the list, and `remove` detaches them all. The canonical domain becomes the stage's public origin (`c.var.deployment.publicOrigin`, sign-in, the forgery check, deploy's output, which also lists `custom domains:`). Zone features that rewrite pages (Rocket Loader, Email Address Obfuscation, Server-side Excludes, Mirage, Web Analytics' automatic setup) are reported as `warning:` lines with the fix on every deploy; the framework never changes them. Opt-in: only an app that declares domains needs the token's zone permissions Zone Read and Zone Settings Read on those zones; run `npm run cloudflare-setup` after declaring them, which names what is missing and prints a link that adds them. The skill's `deploying.md` §7 describes it, and the limit LIM-07 is gone (DEC-0942…DEC-0947; reverses DEC-0073).

### Changed

- **Every response now carries default security headers** (HTTP-REQ-009): `/api` and page routes, errors, `index.html` and every static file, deployed and in `dev`, get `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and a self-only content security policy that also refuses framing. In 0.2.0-rc03 the policy is sent as `Content-Security-Policy-Report-Only` and `X-Frame-Options` is not sent, so nothing is blocked yet. A later 0.2.0 release candidate enforces both, which blocks third-party scripts, styles, images and fonts, inline code and framing until the app allows them with `headers`. Migration: check the browser console for `[Report Only]` messages now. A header a route sets itself is kept (DEC-0926, DEC-0928, DEC-0929).
- The skill's `wrangler tail` and restore `wrangler d1` commands are now `npm exec --no -- wrangler …`, which runs the Wrangler the framework installed and never fetches one from the registry as plain `npx` might (DEC-0962).
- The skill's e2e guidance: where an app's behaviour is in its UI (a phone-first app, for example), a UI-heavy e2e suite is fine; API behaviour stays in the API tests. Hard rules 1, 3 and 5 name the new Playwright configuration subpath and the browser override (DEC-0874).
- **Breaking for apps that build HTML in server code without `html`:** `verify` (`no-raw-html`) now also rejects server code that builds HTML by string concatenation or with a template literal not tagged `html` (also `String.raw` or another tag), and such a string given to `c.html()` or to an HTML `new Response()`. Migration: wrap the HTML in the framework's `html` helper (`` html`<p>${name}</p>` ``). Hard rule 2 now says so (DEC-0839).
- **Breaking for apps that build HTML in `src/shared`:** `verify` (`no-raw-html`) now also rejects shared code that builds HTML from values (a concatenation or template literal showing markup), since shared code cannot import `html`. Migration: return the data from shared code and build the HTML in server code with `html`, or in browser code with elements and `textContent` (DEC-0842).
- Browser code may import shared code (`src/shared`) as values, not only with `import type`, so a Zod schema, a constant or a helper is written once and runs on both sides. Shared code still imports only `zod` and other shared code, which keeps server code out of the browser bundle; the limit `LIM-09` is gone (DEC-0840).
- `verify`'s `allowed-imports` messages now say what each boundary protects (shared code reaches the browser bundle, browser code may use the DOM, tests are never deployed) (DEC-0841).
- `api()` now throws `HTTP.APP_ERROR` (new code), not `HTTP.NETWORK_ERROR`, for an error response that is not the framework's error envelope (an `AppError` body, or a platform's error page), with `status`, `body` and, when the body has one, its `requestId`. `HTTP.NETWORK_ERROR` now means no response from the app arrived (unreachable, or a success status without a JSON body). Migration: search your browser code for `NETWORK_ERROR` and handle `HTTP.APP_ERROR` where you meant "the server answered with an error" (DEC-0848).
- Hard rule 7 of the skill: a requirement blocked by a framework issue or limit may end in an adapted outcome when the owner, and only the owner, approves it. The skill records it in the `FRAMEWORK-ISSUE.md` entry's new **Owner decision** field with status `adapted`, and "Done means" counts it as finished with a deviation that the agent reports. Without that approval the rule is unchanged: stop work on the requirement and do not declare the app done (DEC-0823).
- The skill's failure procedure has a light lane for a test failure whose cause one quoted line shows and whose fix changes only the test or its data, keeping every check: one subagent diagnoses and fixes, another reviews and re-checks, with a short record. Every other failure keeps the full procedure (DEC-0824).
- When a test fails or times out, `verify` (and `test`) print the test's own error first and count the errors from its teardown after it (afterEach and afterAll hooks, cleanup) in one line, instead of printing them all; their full text is in `.framework/test-logs/<dialect>.log` (DEC-0863).
- The skill's router may be up to 10,000 bytes (PAR-070, was 8,000), to hold the limits list (DEC-0821).
- `c.var` has one more member, `session` (DEC-0935). Nothing to migrate; under the default sign-in mode it refuses.
- `c.var` has one more member, `clock` (DEC-0878). `TestApp.clock.advance(ms)` now throws for a negative or non-finite step; use `set(time)` to move the clock back. The skill's limit LIM-10 (no app clock or test-state control in e2e tests) is gone, and its testing references now say to test expiry with the app's clock, in-process or in e2e tests, never by waiting. To migrate: nothing, unless a test passed a negative step to `advance`.
- The skill's owner tasks no longer carry the steps for upgrading from 0.1.x; they are in these release notes ("Upgrading an app made with 0.1.x" below). The commands that list and read a Cloudflare stage's log entries moved from `reference/troubleshooting.md` to `reference/log.md` (DEC-0825).
- The instructions that say `@latest` now say to use `@next` instead when you are evaluating a development release (release candidate), and the skill knows how to create and upgrade on `next` (DEC-0806).
- `npm run upgrade` with no version leaves an app on a release candidate that is newer than both npm's `latest` and `next` (for example an unpublished local build) where it is, changes nothing and says it is already ahead of the published versions; `npm run upgrade -- --next` or a named version still moves it (DEC-0808).
- The plugin instructions recommend installing it at project (or local) scope, not for every project, and say that apps made with `npm create` already carry the skill and need no plugin (DEC-0807).
- `npm create @lago-morph/prototype-app <dir> --force` no longer replaces an existing `.claude/settings.json` or `.gitignore`: it merges the template's settings into yours (your keys kept, permission lists united without duplicates, missing keys added) and appends the template's missing ignore lines; a `.claude/settings.json` that is not valid JSON stops it with nothing changed (DEC-0810).
- `npm create @lago-morph/prototype-app <dir> --force` no longer overwrites anything: every file already in the folder is kept as it is, only the template's missing files are added, and the files it skipped are listed at the end. An existing `package.json` gains the template's missing dependencies, devDependencies and scripts (your values and other keys kept); one that is not valid JSON stops it with nothing changed. An existing skill copy is kept; `npm run upgrade` refreshes it. The repository's `skill/scripts/scaffold --force` does the same (DEC-0818).
- `npm run cloudflare-setup` lets only one run at a time set up a Cloudflare account. A second run started meanwhile changes nothing and says another setup is running; run it again once the first is done. The lock is freed when a run ends, fails or is stopped with Ctrl-C, and a crashed run's lock frees itself within 10 minutes. It is kept in a small new D1 database, `prototype-setup-lock` (DEC-0811).
- Behind an HTTPS proxy, the framework's commands use it by themselves: with `HTTPS_PROXY` (or `https_proxy`) set, they send their requests through it, except to hosts in `NO_PROXY` and to `localhost`, and `smoke`'s tests do too. You no longer put `NODE_USE_ENV_PROXY=1` in front of each cloud command; setting it still works. A command that would still bypass the proxy (one not started through its npm script or the `prototype-framework` command) stops before its first request and says so (DEC-0902).
- **Behaviour change:** a path outside `/api` that matches no static file and no page route now gets the client page (`index.html`) only for a browser navigation (`GET` or `HEAD` asking for `text/html`, no file extension in the last segment); an unknown file such as `/logo.png`, or a request that does not ask for HTML, now gets 404 instead of `index.html` with 200. On Cloudflare those requests now run the Worker (billed requests); static files still do not. Migration: none for client routes without a file extension; list client routes that have one in `fallback.include`. An app route inside `/api/auth/` or `/api/__framework/` no longer builds; move it (DEC-0831, DEC-0832).
- `setup-account --target cloudflare` and the admin app's Account setup page now take the same account lock as `npm run cloudflare-setup`, so none of the three can run while another is setting up the account: the later one changes nothing and says another setup run is going on (DEC-0819).
- The supported Node is now `>=22.22.0 <23` (was exactly 22.22.0) in the framework's, the starter's and the template's `engines`, so npm no longer warns on a newer Node 22; CI tests the lowest and the newest 22.x. New apps state the range in their `package.json`; an existing app needs no change (DEC-0897).
- `npm create @lago-morph/prototype-app <dir> --name <app>` now also sets the new app's `package.json` `name` to `<app>`, as it already did in `src/app.ts` and the page title. Without `--name` nothing changes; with `--force` an existing `package.json` keeps its name (DEC-0895).
- App names still have no dashes, and the starter's refusal, the build's error and the skill now say why: cloud resources are named `<app>-<stage>` and stage names may contain dashes, so a dashed app name could give two apps the same resource names (DEC-0894).
- The skill that the packages bundle (and so every new app's copy) and the starter's and the framework's npm READMEs now name their own release in the create line, for example `npm create @lago-morph/prototype-app@0.2.0-rc03 my-app`, instead of `@latest` with a note about `@next`. The repository's copy keeps both forms (DEC-0896).

- `deploy` also prints the stage's resources by name: `resources: Worker <app>-<stage>, R2 bucket <app>-<stage>-files, D1 database <app>-<stage>-db-<n>` (DEC-0952).
- `smoke` and `probe` print the evidence record's absolute path; the record stays under `validation/` at the top of the repository. Migration: a script that read the relative path from `smoke: evidence: …` reads an absolute one (DEC-0953).
- Lines that SST prints in a deploy failure are prefixed `[sst]`, and Node's "EnvHttpProxyAgent is experimental" warning is no longer printed by the framework's Node child processes behind a proxy. Installing still shows two deprecation notices from drizzle-kit's `@esbuild-kit` packages; no released drizzle-kit drops them yet (DEC-0954, DEC-0955).

### Fixed

- A declared HTTPS proxy that is not a URL no longer crashes every command and prints the whole proxy URL, password included: the command stops with exit 1 and names the variable only. Known secret values (secret-named variables, a proxy password, generated secrets, a value given to `secrets set`), bearer tokens and URL passwords are redacted from every command's output, including the lines quoted from SST (DEC-0974).
- `deploy`, `dev` and the project's local setup no longer generate `frameworkAuthSecret`, which the password provider's removal retired in 0.2.0; an existing one is left in place (DEC-0856).
- `npm create @lago-morph/prototype-app <dir> --force` no longer adds a template dependency that your `package.json` already lists in another section: a framework you list under `devDependencies`, `peerDependencies` or `optionalDependencies` is no longer added to `dependencies` too. Your entry and version are kept, and the names it left alone are listed at the end. `skill/scripts/scaffold --force` does the same (DEC-0820).
- `npm create @lago-morph/prototype-app <dir> --force` warns when your existing `package.json` has no `"type": "module"`. The app is ES modules and the build may fail without it. The warning gives the exact line to add, and says that adding it changes how your existing `.js` files load (CommonJS). The starter does not add the line itself (DEC-0820).
- `npm run cloudflare-setup` finds the OAuth clients it made by their stored IDs, so on an account with many OAuth clients it no longer risks making a second copy of a client it already has (DEC-0812).
- The admin app's Account setup page stays within Cloudflare's limit of 50 requests per Worker request on the free plan: it sent 53 on a new account and now sends 41, and a run that would go past 50 (for example on an account with a very long API token list) stops, keeps what it did and asks you to run the page again. Its setup lock frees itself within 3 minutes, not 10, if the page is cut off (DEC-0918).

### Upgrading an app made with 0.1.x

`npm run upgrade` to 0.2.0 says Cloudflare setup needs re-running. Once per account, follow the owner tasks' "Cloudflare: one token, one command": put one token with the listed permissions (your old everyday token lacks some) and the account ID in `~/.secrets/cloudflare` or the environment, delete `.env.cloudflare`, and run `npm run cloudflare-setup`. Password accounts and sessions are gone, so everyone signs in again with Cloudflare; the old sign-in and test-mail tables are dropped on the next `dev` or `deploy`, and the app's own data stays. Remove `framework.email` from values files if you like: it is no longer used. The admin app's **Clean up v0.1.x email** page optionally removes the old email resources (sending domain, routing rules, test mailbox); nothing is removed automatically.

## [0.2.0-rc02] - 2026-11-28

Second release candidate of 0.2.0, published to the npm dist-tag `next` (`latest` stays at 0.1.1). It holds what changed since 0.2.0-rc01. Try it with `npm create @lago-morph/prototype-app@0.2.0-rc02 my-app`, or move an app with `npm run upgrade -- 0.2.0-rc02`. **The permission list is now version 3: run `npm run cloudflare-setup` again** after upgrading.

### Changed

- **Cloudflare setup takes one token, which you supply** (DEC-0795…DEC-0800). Put `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment (for example a Claude Code cloud session's environment variables) or in `~/.secrets/cloudflare` in your home directory, which every app and session on the machine shares (`CLOUDFLARE_SECRETS_FILE` names another path). The environment wins. With neither, `npm run cloudflare-setup` prints the two-line template, where it goes and a pre-filled link for the token.
- `cloudflare-setup` checks the token's permissions (missing ones are named with the link; extra ones are fine, so an account admin token works) and then sets the whole account up in one run: the sign-in clients, the auth app, the shared buckets and the admin app. The admin app's Account setup and Everyday token pages are now optional.
- **The framework never deletes, rolls or changes your token.** It makes and replaces only its own file-signing token.

### Removed

- The bootstrap token (`CLOUDFLARE_BOOTSTRAP_TOKEN`), its expiry rule and its self-deletion, and the everyday token as a setup step.
- `.env.cloudflare`: no longer read or written. Move its `CLOUDFLARE_API_TOKEN` (with the permissions setup names) and `CLOUDFLARE_ACCOUNT_ID` to `~/.secrets/cloudflare`, then delete it. Commands print a note while it is there.
- `cloudflare-setup --switch-account`: the account is always your `CLOUDFLARE_ACCOUNT_ID`.

### Fixed

- **A new app's `npm install` no longer crashes** with "Cannot read properties of null (reading 'edgesOut')" in npm 10 (Node 22.22.0) (DEC-0803), and neither does a project that depends on the framework alone. The framework depends on `@vitest/browser-playwright` at its `vitest` version (so it, and its peer `playwright`, are installed with the framework), the template pins it too, and `npm run upgrade` moves it with the framework's version. An app made with 0.2.0-rc01 whose install fails: add `"@vitest/browser-playwright": "5.0.5"` to its `devDependencies` and run `npm install` again.

## [0.2.0-rc01] - 2026-11-07

First release candidate of 0.2.0. It was tagged (`v0.2.0-rc01`) but never published: both of its release runs failed in verify, so it is not on npm (`next` has no 0.2.0 candidate before 0.2.0-rc02, and `latest` stays at 0.1.1). Try 0.2.0-rc02 or later instead. It holds the whole release so far.

0.2.0 replaces sign-in by email and password with sign-in with Cloudflare. It is a breaking release (before 1.0.0, a minor version may make breaking changes). **Password accounts and sessions are dropped, and Cloudflare setup must be run again** (see "Upgrading an app made with 0.1.x").

### Added

- **Sign-in with Cloudflare.** On Cloudflare, people sign in with their Cloudflare account through the account's **auth app**, one per account, which signs people in for all its apps; the apps hold no Cloudflare credential. Only members of the account can sign in. A member with the account role "Super Administrator - All Privileges" or "Administrator" is the app's admin; any other member is a user. Locally and on `test-` stages the authentication mock signs people in, as before.
- **The admin app**, deployed by `cloudflare-setup` with a one-time bootstrap token. Sign in to it with Cloudflare (an administrator role is needed). Its pages: **Account setup** (deploys the auth app and creates the account's shared buckets and the file-ticket signing credential), **Everyday token** (makes the everyday token `prototype-framework`, or brings an existing one to the new permission list in place, and shows a new value once, to you and not to the agent), **Status** (registered apps and recent sign-ins), and an optional **Clean up v0.1.x email**. It keeps no token and no state.
- A production deploy registers the stage's sign-in return address with the auth app; `remove` clears it first.
- The file-ticket signing credential is kept in Cloudflare Secrets Store and bound to each stage at deploy. Where the account offers no Secrets Store, it is kept as before and copied into Worker secrets.
- `./testing`: `createTestApp` can sign people in through a fake auth app (`authAppLoginProvider`, `loginWithAuthApp`, `authApp`) and has a test clock.
- The template: an e2e layer with Playwright (`npm run test:e2e:api`, `npm run test:e2e:ui`; `npm run verify` now also runs the `e2e-api` tests) and a fuzz helper with `fast-check`, each with an example test. `@playwright/test` and `fast-check` are pinned dev dependencies.
- The skill: testing references for end-to-end tests, fuzzing, failing tests and test changes (`skill/reference/testing/`); "done" now includes every flow tested end to end.

### Changed

- `npm run cloudflare-setup` now does only the bootstrap: it checks the bootstrap token, creates the account's two OAuth clients (admin and sign-in) with their secrets in Secrets Store, deploys the admin app, prints its address and deletes the bootstrap token as its last step. The account setup and the everyday token are the admin app's pages. Re-run, it checks everything and gives the next step. It no longer asks for an email domain (`--email-domain` is gone), needs no domain on Cloudflare DNS and no Workers Paid plan.
- The bootstrap token holds exactly four permissions (Workers Scripts, OAuth Client, Secrets Store and Account API Tokens, all Edit). A bootstrap token with no expiry, or with more than 1 day left, is deleted at once without being used.
- The everyday token holds exactly four permissions: Workers Scripts Edit, Workers R2 Storage Edit, D1 Edit and Secrets Store Read. The email and zone permissions are gone. The permission list and the account setup are now version 2, so `npm run upgrade` says that setup must be run again.
- Sessions last 12 hours (were 7 days). A role change or removal takes effect at the person's next sign-in; a session they already have keeps its role until it ends.
- `deploy` no longer needs, reads or binds an email domain: a 0.1.x stage loses its `EMAIL` binding and `FRAMEWORK_MAIL_FROM` on its next deploy.
- `check-login` checks the real sign-in path of a production stage up to the auth app: the app's redirect, a refused bogus callback, then the auth app's acceptance.
- When a release needs Cloudflare setup again, `npm run upgrade` now points to a new bootstrap token and then the admin app's two pages.
- The template's share links accept only the canonical spelling of a signature.

### Removed

- Sign-in by email and password: the password pages and endpoints, and Better Auth. Framework migration 0004 drops the old sign-in and test-mail tables; it runs with the app's migrations on the next `dev` or `deploy`, and the app's own data stays.
- The `mail` command, the mail sink and the email domain and Email Service setup; `./testing`'s `TestApp.mail`.
- The `admins` command: admins are now the account's members with one of its two administrator roles. The template's `mail` and `admins` scripts are removed.

### Upgrading an app made with 0.1.x

1. Run `npm run upgrade -- next` (0.2.0-rc01 itself is not on npm). It pins the framework, refreshes the skill copy, runs `verify` and says that Cloudflare setup needs re-running.
2. Remove the `mail` and `admins` scripts from `package.json` if they are still there. Optionally copy the template's e2e and fuzz files, its `test:e2e:api` and `test:e2e:ui` scripts and its `@playwright/test` and `fast-check` dev dependencies.
3. Run Cloudflare setup again, once per account: make a new bootstrap token with an expiry of 1 day or less and run `npm run cloudflare-setup`, which deploys the admin app. Open the admin app, sign in with Cloudflare, and use its **Account setup** and then its **Everyday token** page. If the Everyday token page makes a new token instead of updating yours, save the new value in place of the old one. Then run `npm run cloudflare-setup` again to check.
4. Everyone signs in again, with Cloudflare. The admin app's **Clean up v0.1.x email** page removes the old email resources if you want it to; it never does so on its own.

## [0.1.1] - 2026-10-27

### Added

- `npm run cloudflare-setup` (`prototype-framework cloudflare-setup`): one re-runnable Cloudflare setup. It runs the local setup first, warns about git, finds the tokens (environment first, then `.env.cloudflare`), checks the account, plan and email domain, and runs the missing account setup steps. It checks the everyday token's permissions once and adds missing ones in place, keeping the value, then deletes the bootstrap token. It finishes with a network check. Both tokens come from pre-filled dashboard links, and no token value is ever printed. See `QUICKSTART.md`.
- `.env.cloudflare`: every Cloudflare command reads the tokens from the environment or this file (mode 600). Commands and `verify` warn, but never fail, when the file is not git-ignored or is tracked.
- `npm create @lago-morph/prototype-app my-app` now installs dependencies, sets random local secrets, adds `.env.cloudflare` to `.gitignore` and makes a first commit.
- `version-check` (changes nothing; suggests upgrades) and `upgrade [<version>]` (`npm run upgrade`: moves the app to a framework release, refreshes its skill copy and runs `verify`).
- `@lago-morph/prototype-framework-skill`: the skill alone, for a cloud environment's setup script. The framework package also ships `skill/`.
- The skill: trigger phrases ("set up Cloudflare", "continue prototype setup"), `npm run version-check` first, and a Cloudflare setup section. The template's `.claude/settings.json` denies reading `.env.cloudflare`.
- `QUICKSTART.md`: local in one line, Cloudflare in one command.

### Changed

- `setup-account` runs as named steps that are checked first and applied only when missing, and records the account setup version in the account's setup record.

- The skill and docs run the framework through `npm run <command>` or `npm exec --no -- prototype-framework <command>`, never `npx prototype-framework`: an unscoped `npx` name could fetch an unrelated package.
- The everyday Cloudflare token now also needs "Email Routing Rules Read" (zone), so it can check the whole account setup by itself.

### Upgrading an app made with 0.1.0

1. Set `@lago-morph/prototype-framework` to `0.1.1` in `package.json` and run `npm install`.
2. Add the template's new npm scripts to `package.json`: `"cloudflare-setup": "prototype-framework cloudflare-setup"`, `"version-check": "prototype-framework version-check"` and `"upgrade": "prototype-framework upgrade"`. Or run them as `npm exec --no -- prototype-framework <command>`. Optionally copy the template's `.claude/settings.json`, which stops Claude Code from reading `.env.cloudflare`.
3. Run `npm run cloudflare-setup` once for each Cloudflare account. It needs the bootstrap token once, from the link it prints: it upgrades the account's setup record and adds "Email Routing Rules Read" to the existing everyday token in place. `deploy` and the other commands keep working without this step.

## [0.1.0] - 2026-10-26

First public release. Release 1 targets local development and Cloudflare (DEC-0508). AWS is deferred to a later release (branch `aws`).

### Added

- Framework: one app definition (`defineApp`) served locally and on Cloudflare Workers, with SQL tables and generated migrations (SQLite locally, D1 on Cloudflare), key-value storage, files with signed upload and download tickets, typed configuration and secrets, a structured log, and login with three access levels (anonymous, user, admin; mock login locally and in test stages, Google login for production stages).
- Framework entry points: `@lago-morph/prototype-framework` (server), `/client` (browser), `/testing` (tests).
- Command line tool `prototype-framework`: `dev`, `verify`, `build`, `generate-migration`, `deploy`, `smoke`, `remove`, `secrets`, `setup-account`, `certify-auth`, `reset-local`.
- `npm create @lago-morph/prototype-app <dir>`: copies the template app, names it after the folder, pins the framework at the matching release and copies the Claude Code skill into `.claude/skills/`.
- Claude Code plugin `prototype-framework`: the framework skill (`/plugin marketplace add lago-morph/cloud-app`, then `/plugin install prototype-framework@lago-morph`).

### Status

- Local development is verified.
- The Cloudflare commands have run against a simulated Cloudflare; see `apps/template/README.md` for what is verified on a real account.
- Google login has not been run against Google.

[0.2.0-rc02]: https://github.com/lago-morph/cloud-app/releases/tag/v0.2.0-rc02
[0.2.0-rc01]: https://github.com/lago-morph/cloud-app/releases/tag/v0.2.0-rc01
[0.1.1]: https://github.com/lago-morph/cloud-app/releases/tag/v0.1.1
[0.1.0]: https://github.com/lago-morph/cloud-app/releases/tag/v0.1.0
