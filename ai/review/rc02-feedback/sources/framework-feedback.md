# Framework feedback (raw, append-only)

Observations about the cloud-app framework (`@lago-morph/*` packages, the starter, its skill, scripts, Cloudflare setup/deploy, testing tools), written as they occur. Entries are never edited; follow-ups refer back to earlier entries.

---

### 2026-11-29 — creating the app with `npm create @lago-morph/prototype-app@next app -- --name cloudapptest`

**F1. No nested git repository was created — good.** The starter printed `This folder is inside an existing git repository: no new repository, and nothing committed.` So there was nothing to remove. (The task brief anticipated a nested `.git`; with 0.2.0-rc02 it didn't happen.) Note that a probe run in an empty `/tmp/probe` *does* `git init` and makes a first commit, which is fine there.

**F2. Engine pin is an exact patch version.** `npm warn EBADENGINE ... package: '@lago-morph/prototype-framework@0.2.0-rc02', required: { node: '22.22.0' }, current: { node: 'v22.23.5' }`. An exact pin (`22.22.0`) warns on every newer 22.x patch. Suggest `>=22.22.0 <23` or `^22.22.0` unless something really breaks on 22.23.

**F3. App name rules forbid dashes.** `--name <app>: 1-20 lowercase letters and digits`. My target hostname is `cloud-app-test`, so I had to pick `cloudapptest`. Not a problem, just a small surprise; I'd have expected kebab-case to be allowed since Worker names allow it. Uncertain whether there is a reason (D1/KV naming?).

**F4. `--help` is clear and short.** Usage line listed every flag; `--no-install` let me probe the layout in /tmp first. Positive.

**F5. Deprecation warnings during install**: `@esbuild-kit/esm-loader@2.6.5: Merged into tsx` and `@esbuild-kit/core-utils`. Probably transitive via drizzle-kit. Cosmetic.

**F6. Local setup wrote `.dev.vars` automatically** (`set a random local value for frameworkSessionKey, frameworkAuthSecret, frameworkLocalTicketKey, apiKey in .dev.vars`). Nice. Need to verify `.dev.vars` is gitignored before committing.

### 2026-11-29 — reading the skill and running the first-session steps

**F7. The skill tells you to use `@latest`, but this release is on `@next`.** SKILL.md ("A new app starts from the template: `npm create @lago-morph/prototype-app@latest <dir>`") and reference/local-development.md both say `@latest`. `latest` is 0.1.1 while the skill I'm reading is 0.2.0-rc02. Someone following the skill's own instruction for a second app would silently get the old 0.1.x framework with a different auth model. Suggest: the skill copied by an `@next` starter should say `@next`, or say "the same dist-tag you used".

**F8. `package.json` name is `app` (the directory), not the `--name` I passed.** `npm run` prints `> app@0.0.0 ...`. `src/app.ts` correctly has `name: "cloudapptest"`. local-development.md says the starter "names the app after the directory (`package.json` and `name` in `src/app.ts`; pass `-- --name <name>` to choose)", which I read as both getting the `--name`. Minor; uncertain whether intended.

**F9. `cloudflare-setup` needs `NODE_USE_ENV_PROXY=1` in this sandbox, and says so clearly.** First run: `cloudflare-setup failed: HTTPS_PROXY is set, but this process was not started with NODE_USE_ENV_PROXY=1, so Node's fetch would bypass the proxy: run the command again with NODE_USE_ENV_PROXY=1 in its environment`. Excellent error message: it told me exactly what to do. Rerun printed an `[UNDICI-EHPA] Warning: EnvHttpProxyAgent is experimental` twice (once for npm, once for the CLI) — noise. Could the CLI set this up itself when it sees HTTPS_PROXY, instead of asking for it on every cloud command?

**F10. `cloudflare-setup` said the account was already set up** (`Everything is already set up and current: nothing to do.` / `account setup: current (setup version 2)`). Fast and clear. It reported where each credential came from without printing values. Positive.

**F11. Big one, first impression: the framework's model of an app is very different from what this spec needs.** Reading the references: every route is mounted under `/api`; any other path returns `index.html`; login is "members of the owner's Cloudflare account" via the account's auth app (prod) or a mock (test stages); error bodies are `{ "error": { "code", "message", "requestId" } }`; no mention of cron/scheduled jobs, custom domains, outbound HTTP, or app-written secrets. The spec needs `/auth/*`, `/admin` (server-rendered, 403), `/export/{token}`, `/healthz`, open username sign-in, `{"error":"<string>"}` bodies, a daily refresh, and a self-generated signing key. I have a subagent auditing the compiled source to see what's actually possible before I decide anything. Not sure yet whether these are framework gaps or just my unfamiliarity.

**F12. Hard rules 6/7 ("Never work around the framework" … "stop work on the blocked requirement") are in tension with a fixed external spec.** If the framework can't serve `/healthz`, the rule says record an issue and stop that requirement. That's sensible for a greenfield app but means an app with a fixed URL contract can't be finished on this framework at all. It would help if the skill said up front what kinds of apps it is NOT for (fixed non-`/api` URLs, own auth, cron, custom domains), so someone can decide before starting.

### 2026-11-29 — baseline `npm run verify` on the untouched template

**F13. Baseline verify works out of the box in this sandbox, ~44 s.** Type check, portability rules, migration checker, zod version, 28 tests on SQLite + 28 on Postgres (PGlite), then 3 e2e-api specs. All green with no setup. Nice that Postgres runs in-process with no Docker. One stray wrangler banner leaked into the output during the migration checker (`▲ [WARNING] Proxy environment variables detected. We'll use your proxy for fetch requests.`) — harmless but looks like a warning about my code.

### 2026-11-29 — results of auditing the framework's compiled source (follow-up to F11)

A subagent read `dist/` of 0.2.0-rc02. F11 turned out to be real, not just my unfamiliarity. Evidence paths are relative to `node_modules/@lago-morph/prototype-framework/dist`.

**F14. App code can only answer under `/api`.** `AppDefinition` has only `name, config, secrets, tables, routes`, and `core/assemble.js` does `app.route("/api", api)`. On Cloudflare `RUN_WORKER_FIRST = ["/api","/api/*"]` with `notFoundHandling: "single-page-application"`, so every other path is a static asset or `index.html`. You can't have `/healthz`, `/export/<token>`, `/auth/logout`, or a server-rendered `/admin` with status 403. For any app with an externally fixed URL contract, this is a blocker.

**F15. No security headers anywhere, and no way to add them to static responses.** No CSP, X-Frame-Options, nosniff or Referrer-Policy on `/api` or HTML (the only hits are in the local file route and the separate admin app). Static assets never reach the Worker and there's no `_headers` support. I was surprised: the framework is otherwise very security-minded (no-raw-html, forgery check, redaction), but the HTML shell can be framed by anyone. Suggest the framework set a strict default CSP and `frame-ancestors 'none'` on the shell.

**F16. No scheduled jobs.** No cron/scheduled support; the Worker exports only `fetch`. "Refresh every day at 06:00" has no home.

**F17. No custom domain support.** The public origin is hard-wired as `https://<worker>.<subdomain>.workers.dev` (`provision/cloudflare/names.js:12`), and the framework's forgery check compares `Origin` with that `FRAMEWORK_PUBLIC_ORIGIN`. Not only is there no option, but adding a custom domain by hand will likely make the framework's own `/api/auth/*` POSTs fail with `AUTH.REQUEST_FORGERY` from the custom host (unverified; inferred from `auth/runtime.js:154-167`).

**F18. App code cannot create a secret, and the CLI can't tell you whether one exists.** `SecretsService` has only `get`; the CLI has only `secrets set`. Deploy auto-generates the framework's *own* keys (`ensureFrameworkSecrets`) but not app secrets. For "generate a signing key on first deploy if absent", the framework already has the exact mechanism internally but doesn't offer it to apps. Suggest a `secrets: [{ name, generate: "random32" }]` declaration option.

**F19. The client `api()` helper throws away non-framework error bodies.** A custom `{"error":"Feed \"main\" failed: HTTP 500"}` with status 502 becomes `ApiError("response did not come from the app (status 502)")` with code `HTTP.NETWORK_ERROR` and the body is lost. App code may only throw four codes (404/403/400/409), so there is no way to send a meaningful 502 message to the browser. And `fetch` is banned in client code, so you can't read it yourself. Any "show the server's error text" UX is impossible for 5xx.

**F20. Testing clock: `t.clock` only drives auth; app time is `Date.now()`.** Fine with vi fake timers, but the doc for `t.clock` could say so: I assumed at first it was a general clock.

**F21. Positives from the audit:** handlers can set any status/body/headers and multiple Set-Cookie headers; nothing rewrites responses; server-side `fetch` and `AbortSignal.timeout` are allowed; the 1 MB body limit is only inside `jsonBody`, so a handler can enforce its own smaller limit.

### 2026-11-29 — first in-process probe with `createTestApp`

**F22. A test that times out under plain `vitest run` buries the real failure under dozens of stack traces.** I ran one file with `npx vitest run tests/probe.test.ts` (outside `verify`, which sets 60 s timeouts). Vitest's default 5 s timeout hit during an 857-session import. The disposal then fired while requests were in flight, and every pending call logged a full JSON stack: `Attempted to use poisoned stub. Stubs to runtime objects must be re-created after calling Miniflare#setOptions() or Miniflare#dispose()`, 12+ times. The actual cause (`Test timed out in 5000ms`) was at the bottom. Suggest shipping a `vitest.config.ts` in the template with the same 60 s timeouts `verify` uses, so running a single file behaves the same.

**F23. Unclear how app middleware should replace a response after an error.** I wanted `{"error":"Something went wrong…"}` instead of the framework's 500 envelope. Inside an `api.use` I checked `c.error` after `next()` and set `c.res = undefined` before building a new response; Hono's `c.header` then crashed, and the framework's error handler crashed the same way several times, logging one entry per middleware layer. My mistake, really (I fixed it by assigning a fresh `Response`), but it shows there is no supported way for an app to choose its own error body. `app.onError` is banned by `no-env-access`. Suggest documenting "set `c.res = new Response(...)`" or allowing an app error formatter.

**F24. In-process test apps are fast and pleasant.** The whole 857-session import through `createTestApp` (Miniflare D1) took about 0.8 s. `vi.stubGlobal("fetch")` works as the feed fake, because the framework's `t.request` doesn't go through global fetch. Positive.

### 2026-11-29 — first full `verify` with the real app (~170 tests)

**F25. `verify` takes ~2.5 min with 172 tests, because every test runs twice (SQLite + PGlite).** That's acceptable as a gate but slow for an edit-test loop. I'm iterating with `npx vitest run <file>` and running `verify` at milestones. The two-dialect run did its job, though: it exposed a tie-ordering bug in my test (random UUID tie-break), which showed up on one dialect and not the other.

**F26. The failure procedure is heavy for trivial failures.** testing/failures.md requires, for *every* failure, a diagnoser subagent, a separate reviewer subagent, a fixer, and a re-checker, plus a record in `test-records/root-causes/`. For a test that asserts an order the API never promised (cause visible from one line of code), I wrote the record but reviewed it myself. That deviates from the skill and I've marked it in the record. Suggest a "trivial / self-evident" lane, e.g. when the record's evidence is a single quoted line.

**F27. The portability lint passed my ~1,500 lines of server code on the first run.** No `as` casts, no `any`, no raw SQL, and `onConflictDoNothing` / `onConflictDoUpdate` with composite targets were accepted. The rules were clear enough from the references that I didn't trip any. Positive.

### 2026-11-29 — implementing my own Origin check (spec §6.9) under `npm run dev`

**F28. App code can't learn its own public origin.** The framework computes `FRAMEWORK_PUBLIC_ORIGIN` (dev: `--var FRAMEWORK_PUBLIC_ORIGIN:…` in `cli/dev/plan.js`; cloud: the workers.dev URL) and uses it for its own forgery check. But `c.env` is banned and nothing on `c.var` exposes it (`c.var.deployment` is only `{app, stage}`). Locally the Vite proxy runs with `changeOrigin: true`, so `c.req.url` is the *Wrangler* loopback port while the browser's `Origin` is the *Vite* port, which is random on every `dev` start. Result: my first local `POST /api/register` with a correct browser Origin got `403 {"error":"forbidden"}`. Workaround inside the rules: when no `publicOrigin` is configured and the request URL is loopback, accept a loopback `Origin`. Suggest exposing `c.var.deployment.publicOrigin`; any app that builds absolute links (share links, exports) needs it.

**F29. No security headers on the dev HTML either (confirms F15):** `curl -i http://localhost:<port>/` → `Content-Type`, `Cache-Control`, `Etag` only. Unknown static paths (`/nonexistent.png`) answer **200** with the SPA shell, not 404 (spec P1 wants 404). That's what `appType: "spa"` does; it also means a typo'd asset URL silently returns HTML.

### 2026-11-29 — first browser run (screenshots, then e2e-ui)

**F30. The pinned `@playwright/test` 1.64.1 wants a Chromium build that isn't installed, and the skill's answer is "install it".** `browserType.launch: Executable doesn't exist at /opt/pw-browsers/chromium_headless_shell-1255/...` (the sandbox has build 1243). testing/e2e.md says `npm exec --no -- playwright install chromium` "once, when the user agrees". In this environment I'm told not to install browsers, so I added an optional `PW_CHROMIUM_EXECUTABLE` to the e2e-ui project's `launchOptions` in `playwright.config.ts`. That's a gate-file change; it doesn't run fewer tests. Suggest the template read such an env var itself, since pinned Playwright versions will often disagree with preinstalled browsers.

**F31. The template's e2e-ui project is desktop Chromium; this spec is phone-first.** I switched the project to `devices["iPhone 13"]` with `browserName: "chromium"`. Mentioning it because the skill says e2e-ui should be only "a few per flow", while this spec's synthetic suite (25 scenarios) is almost entirely browser-level.

### 2026-11-29 — first `verify` with the real client

**F32. "Shared" code can't be shared with the browser at runtime.** `verify` → `prototype-framework/allowed-imports`: `Import of "../shared/browse": browser code may import "../shared/browse" (shared code) only with a type-only import.` (6 errors). It is in the table in http-and-validation.md ("shared code with `import type` only"), so it's my miss. But it surprised me: a folder called `shared` whose code the browser can't run means the conference profile, the username rule and the time formatting must exist twice (server and client). My spec explicitly wants pure logic "shared by client and tests" and constants in "one conference profile". Workaround inside the rules: client copies under `src/client/` plus a unit test that fails if they drift from `src/shared`. The skill gives no reason for the restriction. If it's about bundle contents, allowing value imports from `src/shared` (which may only import zod) seems safe. Otherwise the folder name is misleading.

**F33. The e2e-ui layer worked very well once running.** 26 Playwright browser tests against `npm run dev` plus my feed server, ~42 s, no flakiness in two runs. The template's `webServer.wait` port discovery coped with my second web server without trouble.

### 2026-11-29 — first Cloudflare deploy of a test stage and smoke run

**F34. The first-deploy secret stop is well designed, and scriptable.** `deploy failed at step 5 (code): required secrets are not set: plannerTokenSecret` / `stage state: code deployed; the app is stopped` / `next action: set them with secrets set …`. Because it names the missing secret precisely, my wrapper `scripts/deploy-stage.sh` can do create-if-absent for the signing key: catch that message, generate 32 random bytes, `secrets set` from stdin, deploy again. Total ~2 min. Still a workaround for F18; it relies on parsing human-readable output that could change.

**F35. `smoke` against the stage was fast and clear.** 9 s, four named passes, the day's log prefix, and an evidence file `validation/cloudflare/<runId>.json` written at the top of the *enclosing* git repository (here the repo root, not `app/`). The skill does say that, but I nearly missed it because I looked in `app/` first.

**F36. Positive: a live 3 MB Sessionize import ran fine inside the Worker** (parse + merge + 857 inserts in one `atomic`) on whatever plan this account has. I was worried about CPU limits and D1 statement sizes; neither bit.

### 2026-11-29 — production stage and the custom domain cloud-app-test.shareplay.com

**F37. Custom domain: done outside the framework (confirms F17).** The framework has no setting for it, so I used Cloudflare's standard Worker custom domain: `GET /zones?name=shareplay.com` for the zone id, then `PUT /accounts/{id}/workers/domains` with `{"hostname":"cloud-app-test.shareplay.com","service":"cloudapptest-prod","environment":"production","zone_id":…}`. It succeeded first try with the framework's own `CLOUDFLARE_API_TOKEN` (so the token "prototype-framework-cli" or whatever this one is has Workers/zone rights). The certificate was live within seconds: `issuer: C=US; O=Let's Encrypt; CN=YE1`, `subject: CN=shareplay.com`, `SSL certificate verify ok`, through a plain CONNECT tunnel. I had to know the Worker's name is `<app>-<stage>` (`cloudapptest-prod`), which I got from deploying.md §1 ("the stage's address is `https://<app>-<stage>…`"), not from any explicit "worker name" output. Suggest: `deploy` print the Worker name, and offer `"customDomain"` in the stage values file.

**F38. Unknown yet: does a later `deploy` keep the custom domain?** The framework provisions via SST with `url: true` and a `setRoute` that toggles workers.dev. If a redeploy reconciles routes/domains, it could drop mine. I'll redeploy and re-check, and record the answer as a follow-up.

**F39. Production deploy needed nothing new from me** beyond `config/cloudflare/prod.json` (copied from the template) and the same signing-key step as F34. Clear, ~1 m 50 s. The production stage's framework login (Cloudflare account members) is unused by this app; deploy still registered the stage with the auth app, harmless.

**F40. The framework's public origin for prod is still the workers.dev URL.** With my `publicOrigin` config the app's own Origin check uses the custom domain, so the workers.dev address can *read* but not *write* (403 on POST). That's what I want for one canonical origin, but anyone using the printed `public origin:` line would be confused. Another reason for F28's `publicOrigin` support.

### 2026-11-29 — follow-ups after redeploying prod and removing the test stage

**F41. Follow-up to F38: the custom domain survives a framework redeploy.** After `scripts/deploy-stage.sh prod` (code unchanged), `GET /accounts/{id}/workers/domains` still lists `["cloud-app-test.shareplay.com","cloudapptest-prod"]` and `https://cloud-app-test.shareplay.com/api/healthz` → `200 {"status":"ok"}`. So attaching a domain outside the framework is stable, at least for code redeploys. Untested: a schema-changing deploy (the framework copies the database and "switches"; it may or may not recreate the Worker).

**F42. The signing key persisted across the redeploy.** The second prod deploy did not stop for `plannerTokenSecret`, so the wrapper did not regenerate it (spec §12.3 persistence, IT-KEY-02 in spirit), as intended.

**F43. `remove` of the test stage was clean and quick:** `deleted database cloudapptest-test-cat1-db-1` / `removed stage test-cat1 … its log entries stay in the shared log bucket`. No leftovers printed. Positive.

**F44. Follow-up to F37 (certificate detail):** a later `curl -v https://cloud-app-test.shareplay.com/` shows `issuer: C=US; O=Google Trust Services; CN=WE1`, `SSL certificate verify ok`, HTTP/2 200 with `<title>KubeCon Planner`. Right after attaching it was Let's Encrypt `YE1`. Cloudflare evidently replaced the initial certificate with its own Edge certificate for the custom domain. Both valid; just noting that F37's issuer isn't the final one.

---

### 2026-11-29 — retrospective (owner asked for this explicitly): how much the framework constrained the build

Earlier entries (F11–F44) record each limit as I hit it. This entry pulls them together, because the overall effect mattered more than any single item: **the framework constrained what I could build far more than the spec's technology-neutral wording assumes "any stack" would.** Roughly a third of my design time went into finding legal ways around framework rules rather than into the application. Each constraint below says what I wanted, what the framework allowed, what it cost, and whether the result still meets the spec.

**1. Where code can answer (F14, FRAMEWORK-ISSUE #1).** `defineApp` takes only `routes: (api) => …`, and it mounts them at `/api`. Every other path is a static asset or the SPA `index.html`, and that fallback returns 200 even for unknown files (F29).
- *What I wanted:* `/auth/*`, `/export/{token}`, `/healthz` and a server-rendered `/admin` that can answer 403, exactly as specified.
- *Effect:* five spec routes had to move. This was not a stylistic choice: the HTTP contract the evaluator tests against is now different.
- *Hard to discover:* nothing in the skill says up front "your app cannot own any URL outside `/api`". I learned it from a subagent reading `dist/core/assemble.js`.

**2. Response control outside `/api` (F15, F29, FRAMEWORK-ISSUE #2).** Static assets never reach the Worker (`RUN_WORKER_FIRST = ["/api","/api/*"]`) and there's no `_headers` support.
- *Effect:* I could not send CSP, X-Frame-Options, nosniff or Referrer-Policy on the page itself. The mitigation (meta CSP, meta referrer, a JS frame check) is weaker: `frame-ancestors` doesn't work in a meta tag, and a JS frame check runs only after load.
- *Consequence:* for a framework this careful about XSS elsewhere (no-raw-html, redaction, its own forgery check), leaving the HTML shell unprotected was the biggest surprise.

**3. Authentication model baked in (F11, current-user.md).**
- *What the framework assumes:* "users" are members of the owner's Cloudflare account, admins are account Administrators, and test stages use a mock.
- *What I needed:* the spec's open username sign-in.
- *What I had to do:* build my own cookie, token service, guard and admin list beside the framework's auth, and steer around the framework's `/api/auth/*` prefix. That prefix gets a forced no-store and an Origin check against the *workers.dev* origin (F17/F40), which would have broken sign-in on the custom domain.
- *Effect:* the framework's auth helpers (`requireUser`, `requireAdmin`, `mockUsers`, `getCurrentUser`, `login`) were all unusable. A whole capability went unused, and its reserved paths only got in the way.

**4. Error handling (F19, F23, FRAMEWORK-ISSUE #6).**
- *What the framework allows:* apps may throw only four codes (404, 403, 400, 409). Any other throw becomes 500 with a catalogue message, and `app.onError` is banned.
- *Spec mismatch:* the spec requires `{"error":"<string>"}` bodies, 502 for feed failures and 413 for oversize bodies.
- *Browser side:* `api()` throws away any body that isn't the framework's envelope, and `fetch` is banned, so the browser can't read the 502 message the spec tells it to show.
- *What I had to build:* a result wrapper around `api()`, a custom post-`next()` middleware to restyle 500s (which crashed the first time), and an extra endpoint (`/api/import/last-error`) the spec doesn't have, just to get one sentence of error text to the screen.

**5. Secrets the app owns (F18, F34, FRAMEWORK-ISSUE #5).**
- *What the framework allows:* app code can only `get` a secret, and the CLI can only `set` one, with no list or exists command.
- *Spec mismatch:* the spec's "generate the key if absent, never regenerate it" lifecycle is exactly what the framework already does for its *own* keys.
- *What I had to build:* a shell wrapper that parses the deploy's human-readable failure message.
- *Fragility:* it works, but it breaks if that wording changes.

**6. No scheduler, no custom domain (F16, F17, F37).** Two common needs of a deployed app.
- *Scheduled refresh:* the daily refresh is unmet; only a manual trigger exists.
- *Custom domain:* attached with raw Cloudflare API calls, outside the framework. I had to infer the Worker name (`<app>-<stage>`) from a sentence in deploying.md.
- *Origin knowledge:* the framework still believes the public origin is workers.dev.

**7. The app can't know its own origin (F28, FRAMEWORK-ISSUE #7).** `c.var.deployment` is `{app, stage}` only, and `c.env` is banned. Locally, the Vite proxy rewrites Host and the browser port is random.
- *Effect:* my spec-mandated Origin check returned 403 for a legitimate local request.
- *Fix and cost:* I added a `publicOrigin` config for prod plus a loopback-only relaxation for dev. That relaxation is security logic I would rather not have had to write.

**8. Code organisation rules (F32).** Browser code may import `src/shared` for *types only*.
- *Spec mismatch:* the spec asks for one conference profile and a layout engine shared by client and tests.
- *Effect:* profile constants, time formatting and the username rule exist twice, held together by a drift test.
- *Why it hurts:* the folder is named `shared` but can't be shared at runtime, which is the opposite of what the name says.

**9. Database rules (sql-and-migrations.md).** Each rule is defensible for portability, and the lint caught nothing in my code (F27), but together they shaped the schema more than the domain did:
- `id()` must be a UUID, so every natural key (feed session id, username) became a separate unique text column;
- no JSON type;
- no raw SQL;
- a 256 KiB result cap, so lists are paginated;
- 100 bound parameters per statement, so inserts are chunked;
- `atomic` steps can't read.

**10. Testing scaffolding vs. this spec (F22, F25, F26, F30, F31).**
- *The skill's model:* mostly API e2e tests and "a few" UI tests.
- *The spec's model:* 25 browser scenarios that need a steppable server clock, a fake feed server with failure switches, and store resets. None of these exist in the framework, so I built them all as app-level test hooks.
- *Speed:* `verify` takes about 3 minutes because everything runs twice (SQLite and Postgres).
- *Process:* the failure procedure (diagnoser, reviewer, fixer and re-checker subagents for every failure) is heavy for trivial test bugs.
- *Browsers:* the pinned Playwright didn't match the sandbox's browsers, and the skill's remedy is to install browsers.

**11. Hard rules 6/7 ("never work around the framework; stop the blocked requirement").** Read literally, they would have left the app unfinished (no sign-in URLs, no export, no admin, no health check). I stopped and asked the owner. They chose "adapt the spec to the framework", and that decision is the only reason the app exists. The skill should tell builders *before they start* which kinds of requirements it cannot meet:
- fixed non-`/api` URLs;
- own authentication;
- response headers on the page;
- cron;
- custom domains;
- app-generated secrets.

That way someone with an external spec can decide in minutes instead of discovering it halfway through.

**What the framework did well** (so this isn't one-sided):
- one-command setup that tells you exactly what to do (F9, F10);
- `verify` that works offline with an in-process Postgres (F13);
- fast in-process test apps (F24);
- clear deploy errors for missing secrets (F34);
- a quick smoke run with an evidence file (F35);
- clean stage removal (F43);
- a live 3 MB import inside a Worker that just worked (F36).

**Suggested priorities for the framework:**
- (a) let an app own routes outside `/api` and set headers on the shell;
- (b) expose `publicOrigin` and support a per-stage custom domain;
- (c) declared generated secrets;
- (d) declared cron;
- (e) an app error formatter, or `api()` access to the response body;
- (f) allow value imports from `src/shared` in the browser;
- (g) a "what this framework is not for" section at the top of SKILL.md.

### 2026-11-29 — preparing a portable acceptance-test kit (ai/acceptance/) for a tester with only public access

**F45. Two Playwrights in one sandbox, and they behave differently.** The app pins `@playwright/test` 1.64.1 (whose browser build isn't installed, F30), while the sandbox has a global `playwright` 1.63.0 (`/opt/node-tools/node_modules`, via `NODE_PATH`) that launches the preinstalled Chromium with no options. A tester with no app checkout can use the global one, but only from CommonJS: `import { chromium } from "playwright"` fails with `ERR_MODULE_NOT_FOUND … Did you mean to import "playwright/index.js"?` (ESM ignores `NODE_PATH`), while `require("playwright")` in a `.cjs` file works. Not the framework's fault, but the framework's testing story (pinned Playwright, its own runner config) can't be reused by a black-box tester, so the kit ships its own small CommonJS harness.

**F46. The framework offers nothing for black-box testing of a deployed production stage.** `smoke` only targets `test-*` stages and logs in through the auth mock; there's no "public smoke" mode. Everything the acceptance kit needs (route knowledge, headers, what's observable without admin) had to be written by hand from my own notes.

### 2026-11-29 — first public acceptance run against the production stage

**F47. The deployed framework app held up under black-box testing.** 22 scenarios, 16 PASS, 5 known deviations (all framework-driven: KD-1 routes, KD-2 shell headers, KD-3 logout, KD-4 admin status, KD-6 error text), 1 cosmetic defect that is my CSS (B-1), no instability or errors from the platform over ~10 minutes of mixed browser and API traffic, including a live re-import triggered by the tester.

**F48. Follow-up to F45: a pinned `@playwright/test@1.63.0` installed in a scratch folder works with the sandbox's preinstalled browsers** (`PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`, revision 1243), giving testers `expect()` and ESM. The acceptance kit now recommends it, with the CommonJS harness as fallback. The framework template pins 1.64.1, so its own e2e config cannot use these browsers without `executablePath`; matching the template's Playwright pin to commonly preinstalled builds, or documenting the override, would remove a class of setup friction.

**F49. Five of the five known deviations seen in this run trace to framework limits** (routes only under `/api`, no shell headers, no app error bodies in the browser helper). This is the clearest measure of the constraint described in the retrospective: every non-cosmetic acceptance difference comes from the framework, none from the app logic.

### 2026-11-29 — second public acceptance run (report `ai/acceptance/tests/2026-11-29T0317Z-cloud-app-test.shareplay.com.md`)

**F50. The custom domain brought a third-party script the framework knows nothing about (ledger B-4).** The tester found `<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/…" data-cf-beacon=…>` in the HTML shell. I confirmed: it appears only for browser user agents on `cloud-app-test.shareplay.com`, never on the workers.dev address, and it is not in `index.html`. That's Cloudflare's zone-level Web Analytics automatic injection on `shareplay.com`. The framework's meta-CSP workaround (KD-2) happened to block it, but the injection breaks spec §11.6 and produces a CSP error on every page. This is a consequence of F17/F37: because the framework has no custom-domain support, the domain was attached outside it and inherited zone settings nobody reviewed. A framework-managed custom domain could check or disable such zone features (Web Analytics auto-install, Rocket Loader, email obfuscation and similar HTML rewriting) as part of deploy. Also worth noting: the API `GET /accounts/{id}/rum/site_info/list` returned an empty list with the framework's token, so the source wasn't discoverable from the account side with the tools at hand.

**F51. The second run confirms F49.** All 9 MODIFIED-PASS scenarios were modified because of framework-driven deviations (KD-1 route mapping, KD-2 shell headers, KD-3 logout, KD-4 admin status, KD-6 error text) or because the deployment is live with no admin or test hooks. With the new reporting rule this is now visible in the headline numbers: 12 PASS as written vs 9 that only pass after modification. That is a fair measure of how far the framework forced the build away from the spec's contract.

### 2026-11-29 — the owner asked: in a *new* cloud sandbox, who sets up Playwright, wrangler and the rest?

**F52. Nobody does, automatically: a fresh checkout of a framework app is not runnable, and nothing says what to run.** I checked what the repo ships:
- **Hooks:** no hooks of any kind. The only settings file, `app/.claude/settings.json` from the starter, holds permission *deny* rules for Cloudflare secrets.
- **Agent config:** no `CLAUDE.md`, `AGENTS.md`, agent definitions or `.mcp.json`.
- **Skill:** the framework skill (`app/.claude/skills/prototype-framework/`) loads only when an agent works under `app/`. Its first-session step is `npm run version-check`, explicitly skipped "if the app is not installed yet (no `node_modules`)". It never says *how* to get from a bare checkout to a working one.
- **Hooks in npm:** `package.json` has no `postinstall`/`prepare`.

So in a new sandbox the developer (or agent) has to know, unprompted, all of this:
1. **`cd app && npm ci`.** This installs the framework, **wrangler** (it arrives as a framework dependency, not declared by the app), vite, vitest and `@playwright/test` 1.64.1. Expect the `EBADENGINE` warning, because the framework pins exactly Node 22.22.0 (F2).
2. **Recreate the git-ignored local secrets.** `npm run dev` generates only the framework's own keys (`frameworkSessionKey`, `frameworkAuthSecret`, `frameworkLocalTicketKey`); an **app-declared** secret is not generated. In this app that means `plannerTokenSecret` must be set by hand with `secrets set plannerTokenSecret --target local --stage local` (value on stdin). The starter's install did it once at creation time ("set a random local value for … in .dev.vars"), which hides the need until the second machine. It's unverified whether `cloudflare-setup` also fills missing local app secrets in a fresh sandbox.
3. **Get a browser the pinned Playwright accepts.** 1.64.1 wants Chromium build 1255; cloud sandboxes ship 1243 under `/opt/pw-browsers`. Options: `PW_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium npm run test:e2e:ui` (an override I added to `playwright.config.ts`, F30), or `npx playwright install chromium`, which the skill only allows "when the user agrees" and the sandbox discourages. `npm run verify` itself needs no browser, so this only bites on the e2e-ui step.
4. **Cloud commands** need `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` in the environment settings and `NODE_USE_ENV_PROXY=1` behind the sandbox proxy (F9). Every cloud command, every time.
5. **Local mode for this app** also needs `node scripts/feed-server.mjs` running (Playwright starts it for tests; a human running `npm run dev` must start it).

What's documented today is scattered: HANDOFF.md §7 has steps 1 and 5; README mentions step 3's variable; nothing covers step 2 or the proxy variable for development. I learned each of these by failing.

**Suggestions for the framework:**
- (a) an `npm run setup` (or `prototype-framework setup-local`) that is idempotent: install check, every declared secret generated into `.dev.vars` when missing (it already knows how), browser check with a clear fix;
- (b) the skill's "first step of every session" should start with "if `node_modules` is missing, run …" instead of "skip the check";
- (c) optionally ship a SessionStart hook in the template's `.claude/settings.json` that runs that setup, so a new cloud session on any framework app is ready without anyone knowing the list above;
- (d) declare `wrangler` as a direct dev dependency, or say in the skill that it comes through the framework, since troubleshooting.md tells people to run `npx wrangler …`.

**Outstanding task (agreed with the owner to consider, not yet done):** for this app, add `app/scripts/setup-dev.sh` (`npm ci`, then create `plannerTokenSecret` in `.dev.vars` only if missing, then print the browser and proxy hints), a "Developer setup" section in `app/README.md`, and optionally a SessionStart hook in `.claude/settings.json` that runs it. The hook needs the owner's approval, because it runs on every session start and costs the install time.

### 2026-11-29 — owner's chosen solution for F52 (supersedes suggestions (a)–(c) and the outstanding-task design in F52)

**F53. Suggested solution: a read-only readiness check at session start, and setup only on explicit request.** The owner specified this design; I'm recording it as the suggested fix for the framework (a fix is planned for the next rc) and as the plan for this app until then.

1. **A SessionStart hook that only *assesses*, never changes anything.** On every session start it checks what development needs and reports what's missing:
   - is `node_modules` installed and does it match the lockfile;
   - is the Node version compatible;
   - are the framework's and the app's declared local secrets present in `.dev.vars`;
   - does a browser the pinned Playwright can launch exist (or is `PW_CHROMIUM_EXECUTABLE` set);
   - for cloud commands, are `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` set (presence only, never print values) and is `NODE_USE_ENV_PROXY=1` needed behind a proxy;
   - for this app's local mode, can the feed server start.

   It writes no files, installs nothing, touches no settings, and makes no network changes. If anything is missing, it **warns the user** that the current environment cannot support development until it is set up, lists what's missing, and says how to ask for setup (below).
2. **A setup procedure in the skill, run only when the user explicitly and unambiguously asks for setup** (for example "run the development setup", "set up this environment for development"). The procedure does the work: `npm ci`, generate missing local secrets into `.dev.vars`, and resolve the browser question.
3. **Permission to set up is never inferred.** A request to build, test, run, deploy or "continue development" is **not** permission to set up. If the environment isn't ready, the agent stops, repeats the warning, and asks the user to say explicitly that they want setup run. Reason: in a shared environment the setup can disturb existing state (global npm/Node tooling, a shared browser install, `~/.secrets`, user-level settings, other projects' `.dev.vars`), so it must be a deliberate decision by the user, every time.
4. **Scope discipline for the setup itself:** confine writes to the app directory (`node_modules`, `.dev.vars`), never change global npm config, global packages, user-level Claude/Cloudflare settings, or shared browser installs without naming each such change and getting a separate yes.

Why this is better than F52's (c): an auto-running *installer* hook would pay the install cost on every session and, worse, mutate a shared environment without anyone deciding to. The assess-only hook gives the same visibility with no risk; the explicit-permission rule keeps the risky part a human decision.

**Status for this app:** not implemented. Outstanding until the owner asks for it. The framework's next rc is expected to address this, and the owner does not want interim problems before then.
