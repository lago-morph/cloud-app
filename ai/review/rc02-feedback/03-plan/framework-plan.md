# Framework change plan (task 3.1)

- **Bead:** `ca-qsy.2.3.1`. Gate: G3 (`ca-vac`). Base: `origin/main` at `2ad981d9`.
- **Inputs:** the 22 pairs `02-requirements/P-01..P-22` (approved at G2, Q2-01..Q2-07 ratified as
  assumed), `gates/G2.md`, and the framework as it is at `0.2.0-rc02`: runtime and `dist` types
  (`packages/framework/src`, contracts under `docs/contracts/ts`), CLI (`src/cli`), starter
  (`packages/create-prototype-app`), template (`apps/template`), skill (`skill/`, hard rules in
  `skill/SKILL.md`), and the spec documents and decisions named in each item.
- **Scope:** what changes in the framework, the shape of the change (not the API design), the
  compatibility impact for apps on `0.2.0-rc02`, a rough size, and how much is already met. Skill
  and reference wording is listed here only where a hard rule or a check changes; the rest of the
  docs/skill work is task 3.2 (`skill-plan.md`).
- **Neutrality:** each item is justified for a class of apps (named in the item). Nothing here is
  shaped to the conference planner.

**Sizes:** S = up to a day; M = a few days; L = one to two weeks; XL = more, or several
components. Sizes include tests and the spec/doc edits the item names, not the release.

**Compatibility:** *additive* = existing apps keep working unchanged; *behaviour change* = an
existing app keeps compiling but something observable changes; *breaking* = an existing app must
change. Migration paths assume an app on `0.2.0-rc02` upgrading with `upgrade`.

---

## 1. What the code does today (facts the plan rests on)

| Area | Today (`0.2.0-rc02`) | Where |
|---|---|---|
| Routing | App routes only on a sub-app mounted at `/api` (`definition.routes(api)`); framework routes mounted first. On Cloudflare `run_worker_first = ["/api","/api/*"]` and `assets.not_found_handling: "single-page-application"`: every other path, unknown asset-like paths included, gets `index.html` with 200. Locally Vite `appType: "spa"` proxies `/api` to `wrangler dev`. | `core/assemble.ts:57-97`, `targets/cloudflare/settings.ts:26,79,100`, `cli/dev/runtime.ts`; HTTP-REQ-001, HTTP-AC-001, DEC-0122 |
| Reserved paths | `/api/__framework/health`, `/api/__framework/files/:token` (local), `/api/auth/{login,callback,logout,me}`, `/api/auth/mock-login` (local and `test-*`). | `http/runtime.ts:48`, `auth/runtime.ts:232-287`, `auth/mock.ts:46` |
| Headers | API: `Cache-Control: no-store` if the route sets none. Shell and assets: whatever Cloudflare's assets layer sends; no CSP, framing, `nosniff` or referrer headers; no `_headers` file. The framework's admin app does set a full set (`admin-app/html.ts`). | `http/runtime.ts:32-36`; HTTP-REQ-005 |
| Errors | Envelope `{error:{code,message,requestId}}`; app may throw only `HTTP.NOT_FOUND`, `AUTH.FORBIDDEN`, `HTTP.INVALID_INPUT`, `HTTP.CONFLICT` (check `app-error-codes`); `app.onError`/`notFound` banned by `no-env-access`; browser `fetch`/XHR/WebSocket banned by `browser-api-only`. `api()` turns any non-envelope non-2xx into `ApiError HTTP.NETWORK_ERROR` and drops the body. A handler-returned response is never rewritten. | `http/errors.ts`, `http/client.ts`, `check/rules/*`; SYS-REQ-010, CORE-REQ-004/007, HTTP-REQ-002/006, DEC-0127, DEC-0182 |
| Auth | Cloudflare-account sign-in through the shared auth app on production stages, mock on local/`test-*`, stub in `createTestApp`. Stateless HMAC session cookie (`frameworkSessionKey`). Levels anonymous/user/admin from the account role. `forgeryCheck` compares `Origin` to the configured `publicOrigin`. No opt-out: `AppDefinition` is name/config/secrets/tables/routes; auth routes always mounted; deploy always registers the callback on production. An internal redirect-only `LoginProvider` interface exists; no multi-provider chooser. | `auth/*`, `provision/cloudflare/target.ts:138,284,347`; AUTH-REQ-001..009, DEC-0028, DEC-0067, DEC-0690/0691/0703 |
| Origin | Worker variable `FRAMEWORK_PUBLIC_ORIGIN` = `https://<app>-<stage>.<subdomain>.workers.dev`; locally `http://localhost:<vite port>`. App code gets only `c.var.deployment = {app, stage}`. | `targets/cloudflare/bindings.ts`, `provision/cloudflare/names.ts:26`, `core/identity.ts:63`; CORE-REQ-003, DEC-0068 |
| Secrets | Declared as `secrets: readonly string[]` in `defineApp`; read with `c.var.secrets.get`. CLI `secrets set` only (no list/exists). Framework keys generated if absent on deploy (`ensureFrameworkSecrets`) and locally on `dev`. `runLocalSetup` (starter, `cloudflare-setup`) already writes random values for declared app secrets into `.dev.vars`; plain `dev` does not. Missing app secret at deploy: prose on stderr, exit 1. | `secrets/*`, `provision/core/deploy.ts:224-239,396-410`, `provision/core/local-setup.ts`; SEC-REQ-001..005, DEC-0156..0159, DEC-0591 |
| Build/deploy | Worker exports `fetch` only. Cloud deploy writes and runs an SST program; no cron, routes or custom domains (DEC-0073). | `build/build.ts:79-101`, `provision/cloudflare/sst.ts`; DEC-0036, DEC-0084 |
| Names | Worker `<app>-<stage>`, bucket `<app>-<stage>-files`, D1 `<app>-<stage>-db-<n>`; app `^[a-z0-9]{1,20}$` (PAR-290), stage `^[a-z0-9-]{1,20}$` (PAR-291). Resources are found by exact name, never by wildcard (DEC-0331, PROV-AC-006); the code comments state the no-hyphen app rule is what makes `<app>-<stage>` unambiguous. Starter names `package.json` after the directory; `--name` sets only `src/app.ts` and `<title>`; `local-development.md:16` says otherwise. | `provision/cloudflare/names.ts:7`, `provision/core/databases.ts:4`, `core/identity.ts:28-32`, `create-prototype-app/lib/create.mjs:17,366` |
| Imports | Browser code may import `src/shared` type-only; shared code may import only `zod` and shared code. No reason is stated in check.md, DEC-0180 or DEC-0206. | `check/rules/allowed-imports.ts`; CHECK-REQ-001, DEC-0180 |
| Tests | `verify`: typecheck, portability rules, migrations, zod check, then Vitest (Node API, `config: false`, 60 s timeouts, DEC-0208) once per dialect (SQLite, PGlite). No positional args, no subset mode. `TestApp.clock` drives auth only. No upstream fake (`t.request` refuses other origins), no reset/seed beyond a fresh `createTestApp` and CLI `reset-local`. Test-only code is kept out of production by the entry file (DEC-0189, DEC-0052). | `cli/commands/verify.ts`, `cli/verify/tests.ts`, `testing/index.ts` |
| e2e | Template `playwright.config.ts`: `e2e-api` and `e2e-ui` (`browserName: "chromium"`, no device preset), webServer `npm run dev`. "Gate file" is a prose rule (`skill/reference/testing/e2e.md:25`, DEC-0739), not a checksum. `@playwright/test` 1.64.1 pinned (hard rule 5); browser via `playwright install chromium` "when the user agrees". | `apps/template/playwright.config.ts`; PAR-114, DEC-0738/0739 |
| Failure procedure | Diagnoser, reviewer, fixer, re-checker, all separate subagents; record in `test-records/root-causes/`. | `skill/reference/testing/failures.md`; DEC-0738, DEC-0626 |
| smoke | Local or `test-*` only; refuses production before any request; mock sign-in; evidence at `<git root>/validation/<target>/<runId>.json`, printed relative. | `cli/commands/smoke.ts:16,180,328`; DEC-0052, DEC-0086, DEC-0272/0275 |
| CLI output | Deploy prints `deployed <app> stage <stage> ...` and `public origin: <url>`; no Worker name line; no `--json` anywhere. | `provision/core/deploy.ts:137` |
| Proxy | Cloud commands exit 1 when `HTTPS_PROXY` is set without `NODE_USE_ENV_PROXY=1`; re-exec rejected (DEC-0349). SST children already get the variable. `undici` 7.29.1 is a framework dependency. | `cli/commands/smoke-cloud.ts:19-25`, `provision/cloudflare/environment.ts:28` |
| Node | `engines.node: "22.22.0"` in the framework and workspace `package.json` (PAR-111); starter `>=22.12.0`; nothing checks Node at runtime; `version-check` doesn't look at Node. | `packages/framework/package.json` |
| Readiness | No `doctor`/`setup` command. `runLocalSetup` is the nearest. Template `.gitignore` already ignores `.dev.vars`, `.env.cloudflare`, `.framework/`. Skill tells users to run `npx wrangler tail` / `wrangler d1 ...` directly. | `provision/core/local-setup.ts`, `skill/reference/troubleshooting.md:71`, `deploying.md:93-99` |
| Create instructions | `SKILL.md:63`: `@latest <dir>` "(`@next` for a release candidate)"; `local-development.md:10,14,39` say the same, with a `@next` section. `bundle-skill.mjs` copies the skill verbatim. | `packages/framework/scripts/bundle-skill.mjs` |

Side observation (not a pair, not planned): `secrets.md` says DEC-0698 retired
`frameworkAuthSecret`, but deploy and local code still generate it.

---

## 2. Possible guarantee conflicts: established

### P-01 (a): app code confined to `/api`. **Real (contract-level), G3 decision D-01.**

HTTP-REQ-001 (derives from SYS-REQ-008) is binding: "All API routes MUST be under `/api`. Every
other path MUST serve the browser client, with unknown non-API paths serving the client's entry
page", checked by HTTP-AC-001 (`GET /some/deep/link` returns the entry page). DEC-0122 makes it
structural on Cloudflare (non-`/api` paths never reach the Worker). P-01 requirements 1 and 3 contradict
both. What is *not* found: any stated security or portability reason of the form "app code never
serves the shell". The protective intent behind SYS-REQ-008/DEC-0006/DEC-0040 is one origin and no
CORS, which routes outside `/api` don't affect. So the conflict is with a binding requirement and
its acceptance check, not with a safety property; the cost side is operational (more requests
reach the Worker, see Q3 assumption A-03).

### P-01 (b): hard rule 2 for server-rendered pages. **Not real.**

Hard rule 2's text ("never insert user text as HTML") is unscoped; its enforcement, `no-raw-html`,
scans only `src/client/**`. App server code can already return HTML today (`c.html(...)` from an
`/api` route, which a browser navigating there renders), unchecked. P-01 requirement 2 doesn't
require breaking rule 2 (an app can escape what it renders), so no guarantee is removed; P-01
makes an existing gap more visible. The plan closes the gap with a non-G3 item (PL-03) that extends
the protection to server-rendered HTML. Recorded as assumption A-01.

### P-19: unambiguous `<app>-<stage>` resource names. **Real, G3 decision D-10.**

The guarantee exists and is load-bearing: DEC-0331 fixes the names, PROV-AC-006 has every
operation find a stage's resources from the stage name alone with no local state, exact names only
(`databases.ts`: "app names have no hyphens, so the match is unambiguous"; `names.ts:7` likewise;
`accountResourceClash` relies on it for the account's `prototype-*` resources). With dashes in
app names, app `a-b` stage `c` and app `a` stage `b-c` both own Worker `a-b-c` and database
`a-b-c-db-1` in the same account, so `remove` or a data-copy deploy of one could hit the other.
P-19 requirement 1 is conditional ("unless the framework's own resource naming requires a narrower
rule, in which case the rule's reason is stated"), so keeping the rule and stating the reason
satisfies it; the decision is whether to keep or widen.

---

## 3. G3 decisions (options and their effect on the plan; not settled here)

Each lists the options; the plan items below are written so each option maps to a scope change.
The G3 packet (task 3.P) adds recommendations.

| ID | Pair | Guarantee in play | Options | Effect on the plan |
|---|---|---|---|---|
| D-01 | P-01 (a) | HTTP-REQ-001 / HTTP-AC-001 / DEC-0122 (`/api` only; every other path serves the client) | (a) Amend: app routes at any non-reserved path; unknown non-route paths: navigations get the shell, asset-like paths 404. (b) Amend partly: app routes may also be declared at a listed set of top-level paths; shell fallback unchanged otherwise. (c) Keep; state the limit (P-10). | (a) PL-01 + PL-02 full (M+M), behaviour change for unknown asset paths. (b) PL-01 reduced (S-M), PL-02 only the page-status part. (c) PL-01/PL-02 dropped; P-01 met only by PL-20 (limit stated), P-01 stays largely unmet. |
| D-02 | P-03 | Framework owns identity and admin (account members, account roles, mock) | (a) More built-in sign-in models behind `LoginProvider` (e.g. a self-registration provider) with framework-owned credentials. (b) App establishes identity (verifies its own credentials), framework issues and keeps the session, levels, forgery check, no-store. (c) App may opt out of framework auth entirely (no routes, no registration, no `c.var.user`). Options combine; (c)'s "nothing unused registered" part is needed under any option for P-03 r3. | (a) PL-07 = new provider(s), XL (credential storage, reset flows; DEC-0696 removed password login once). (b) PL-07 = a session-issuing API, L. (c) PL-06 only, M. PL-06 and PL-08 are needed in every option except "keep as is". |
| D-03 | P-04 | One envelope, four throwable codes, `onError` ban, browser `fetch` ban | (a) App error formatter registered in `defineApp` (framework still catches, redacts, adds request ID) + `api()` exposes status/body. (b) Throwable app error carrying any 4xx/5xx status and a JSON body, envelope otherwise unchanged, + `api()` body access. (c) Only `api()` body access (handler-returned responses already free). In all options the `fetch` ban can stay (the client covers the need) or be lifted. | (a) PL-09 M, PL-10 S-M. (b) PL-09 S-M, PL-10 S-M. (c) PL-10 only. Lifting the `fetch` ban: remove `browser-api-only`'s `fetch` entry, S, but loses the single-client guarantee (SYS-REQ-008). |
| D-04 | P-09 | `allowed-imports` type-only boundary for browser→shared | Established: shared code can only import `zod` and shared code, so a value import cannot pull server code into the browser bundle; no stated reason exists (CHECK-REQ-001, DEC-0180, DEC-0206). The boundary that does protect something is "shared imports nothing but zod/shared", which stays. (a) Allow value imports from `src/shared` in browser code (keep shared's own restriction). (b) Allow them only from a sub-folder (e.g. `src/shared/runtime`). (c) Keep; state the reason (none found) and rename the folder. | (a) PL-18 S. (b) PL-18 S + template folder. (c) PL-18 dropped; PL-19 only. |
| D-05 | P-10 | Hard rule 7 (never declare done with a blocked requirement) | (a) Rule 7 gains an owner-approved "adapted" outcome: the deviation is recorded (in `FRAMEWORK-ISSUE.md` or a deviations file) and "Done means" counts it as finished-with-deviation. (b) Rule 7 unchanged; add a defined "stop and ask the owner" record so the stop is a decision point, not a dead end. (c) No change. | (a) PL-21 S (skill + template), "Done means" text changes. (b) PL-21 smaller, S. (c) PL-21 dropped. |
| D-06 | P-12 | Independent review of every failure diagnosis | (a) A "self-evident" lane with stated criteria (e.g. evidence is one quoted line, fix is in the test, no product code changes), recorded with the lane used, no separate reviewer. (b) Lighter lane keeps a reviewer but drops the separate diagnoser and the full record. (c) No change. | (a)/(b) PL-24 S (skill `failures.md` + record template). (c) dropped. |
| D-07 | P-13 | Hard rule 5 pin and the gate-file status of `playwright.config.ts` | (a) Framework-supported browser override (env var or config option read by a framework-owned config, PL-25), pin unchanged, run labelled as using an override. (b) Align the pin to commonly preinstalled builds each release. (c) Both. (d) No change; readiness only (PL-38). | (a) PL-25 M. (b) a release-process step, S per release, no code. (d) PL-25 reduced to the readiness message. |
| D-08 | P-14 | API-first test model; gate-file status of the e2e-ui project | (a) Device classes become a supported option in the framework-owned config (PL-25); guidance accepts UI-heavy suites when behaviour is in the UI (still e2e-api for API behaviour). (b) Device option only, guidance unchanged. (c) No change. | (a) PL-25 + PL-26. (b) PL-25 only. (c) both dropped for P-14. |
| D-09 | P-20 | Exact Node pin = tested runtime | (a) Range `>=22.22.0 <23`, CI runs the lowest and the newest 22.x. (b) `^22.22.0` (same today; differs only if Node 23+ is ever allowed). (c) Keep the exact pin; readiness explains the warning. | (a)/(b) PL-36 S + a CI job. (c) PL-36 = message only. |
| D-10 | P-19 | Unambiguous `<app>-<stage>` names (DEC-0331, PROV-AC-006) | (a) Keep the rule; state the reason wherever it is shown (starter error, docs, `checkAppName`). (b) Allow dashes in a separate display/package name while the resource name stays dash-free (derived or given). (c) Allow dashes in app names and change the resource separator (e.g. `--`) for new apps. (d) Allow dashes and refuse ambiguous pairs per account at deploy. | (a) PL-35 S, no compatibility impact. (b) PL-35 M, additive. (c) PL-35 L, **breaking for existing stages' names** unless old names are kept for old apps (two naming schemes). (d) PL-35 M, needs an account-wide scan at deploy; still ambiguous for exact-name lookups across apps. |


---

## 4. Plan items

Format per item: **Parts** (R = runtime and `dist` types, C = CLI, S = starter/template,
H = hard rules and checks, D = docs/spec), **Shape**, **Compatibility**, **Size**, **Already met**,
**Class of apps**.

### Routing and responses (P-01, P-02)

**PL-01 App routes at any non-reserved path** (P-01 r1, r4; D-01)
- Parts: R, C (dev runtime, build), H, D.
- Shape: `defineApp` gets a second mount point (e.g. `pages(app)` or routes registered on a root
  sub-app) for paths outside `/api`; framework routes and the documented reserved prefixes
  (`/api/auth/*`, `/api/__framework/*`, plus any new ones from PL-14/PL-28) win and are refused at
  build if an app route collides. The same middleware chain (request ID, log, error handler,
  redaction, forgery check) already sits on the root app, so app routes outside `/api` get it
  unchanged (r4). Cloudflare: drop the SPA `not_found_handling` in favour of `none`, so unmatched
  asset requests fall through to the Worker, which serves app routes and the fallback (PL-02);
  `run_worker_first` stays `/api` only, so matched static files are still served without the
  Worker. Local: the Vite middleware proxies non-asset, non-Vite paths to the Worker instead of
  `appType: "spa"`. Spec: HTTP-REQ-001, HTTP-AC-001, DEC-0122 amended; `core.d.ts` contract.
- Compatibility: additive for routes; see PL-02 for the fallback change.
- Size: M. Already met: no. Class: apps with fixed external URL contracts (health checks, OAuth/SSO
  callbacks, share links, status pages).

**PL-02 Page responses and the client-route fallback; 404 for unknown files** (P-01 r2, r3; D-01)
- Parts: R, C (dev), D.
- Shape: an app route outside `/api` may return any status, headers and body (redirects
  included); this already holds for returned responses (SRC-21), so the work is the mount (PL-01)
  plus the fallback: the Worker serves the shell (via the assets binding) only for navigations
  (`GET`, `Accept: text/html`, no file extension) on paths not claimed by a route, with an app
  option to restrict or widen which paths fall back; asset-like misses get 404. Local mirrors it.
- Compatibility: **behaviour change**: an unknown asset-like path now gets 404 instead of the shell
  with 200; deep links (no extension) still get the shell by default. Migration: none needed unless
  an app serves client routes with file extensions, which then declares them.
- Size: M. Already met: partly (returned responses unrewritten). Class: every app with static
  files (silent HTML-for-404 hides errors).

**PL-03 Safe server-rendered HTML** (P-01 r2; P-01 (b), not a G3 item)
- Parts: R, H, D.
- Shape: an escaping HTML helper on the server export (tagged template that escapes
  interpolations, like the admin app's `esc()`), and `no-raw-html` extended to server code: flag
  `c.html()`/`new Response` HTML bodies built by string concatenation or untagged templates with
  interpolations. Hard rule 2 text unchanged (already unscoped); its reference says how it applies
  on the server.
- Compatibility: **breaking only for apps that already return concatenated HTML from server code**
  (new `verify` failures); migration: wrap in the helper. Expected to be rare.
- Size: S-M. Already met: browser side only. Class: any app rendering a page on the server.

**PL-04 Secure default headers on every response** (P-02 r1, r3)
- Parts: R, C (build writes `_headers` into the assets directory; dev middleware), D.
- Shape: one framework default set: `Content-Security-Policy` (self-only, `frame-ancestors 'none'`),
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy:
  strict-origin-when-cross-origin`. Worker responses get them in the root middleware (unless the
  route set the header); static assets and the shell get them through a generated Cloudflare
  `_headers` file, so assets still never wake the Worker; Vite dev adds the same. Documented as a
  table in the HTTP reference and spec (new HTTP-REQ).
- Compatibility: **behaviour change**: an app that loads third-party scripts, styles or images, or
  that is embedded on purpose, breaks under the default CSP until it adjusts (PL-05). Migration:
  release notes name the default; the app sets its policy with PL-05. Option for the owner: ship
  the CSP in report-only first (one release).
- Size: M. Already met: API `no-store` only; admin app has the full set. Class: every app with an
  HTML page.

**PL-05 App-adjustable headers on shell, pages and assets** (P-02 r2)
- Parts: R (type for the option), C (build merges into `_headers` and middleware), D.
- Shape: a declarative `headers` option in `defineApp` (path pattern → header values, override or
  remove a default), applied to Worker responses and written into `_headers` for assets; validated
  at build (`CORE.MISCONFIGURED` on unknown or forbidden headers such as `Set-Cookie`).
- Compatibility: additive. Size: S-M. Already met: route responses only. Class: apps with
  third-party embeds, analytics, or deliberate framing.

### Authentication (P-03)

**PL-06 Auth mode in the app definition; nothing unused registered** (P-03 r3; D-02)
- Parts: R, C (deploy, build), D (AUTH, PROV).
- Shape: `defineApp({ auth: "cloudflare" | ... | "none" })`, default today's behaviour. With
  `"none"`: no `/api/auth/*` routes, no mock, no auth-app binding, no callback registration or
  preflight on deploy, `c.var.user` always anonymous (or absent from the type); the forgery check
  still runs for unsafe methods (it then keys on the app's own cookie through PL-08). Reserved paths
  per mode documented.
- Compatibility: additive (default unchanged). Size: M. Already met: no. Class: public sites,
  APIs with their own credentials, apps with no users.

**PL-07 Sign-in models other than account membership** (P-03 r1; D-02 decides which)
- Parts: R (new provider or session API, `dist` types), C (deploy wiring), D (AUTH, new SYS-REQ amendment), testing (mock per model).
- Shape by option: (a) a self-registration `LoginProvider` with framework-held credentials and its
  migrations; (b) a server API, e.g. `c.var.session.signIn({ id, level })` / `signOut()`, that issues
  the framework's signed session after the app verified credentials, keeping cookie format,
  lifetime, levels, `requireUser`/`requireAdmin`; the test mock and `createTestApp.as()` keep
  working because they use the same session; admin list owned by the app (config or data).
- Compatibility: additive. Size: (a) XL, (b) L. Already met: the internal `LoginProvider` interface
  and the "more than one provider" design note (AUTH §2) exist; no chooser. Class: apps for the
  public, customers, or an own user directory.

**PL-08 Sign-in protections on the actual origin** (P-03 r2; depends on PL-17)
- Parts: R, D.
- Shape: forgery check and forced `no-store` applied to the app's sign-in routes (an app route
  flag or the session API of PL-07 marking them), comparing to the canonical origin (PL-17), so a
  custom domain works.
- Compatibility: additive. Size: S once PL-17 lands. Already met: for the built-in routes, against
  workers.dev only. Class: as PL-07, plus every app on a custom domain.

### Errors and the browser client (P-04)

**PL-09 One supported way to shape error responses** (P-04 r1, r2, r4; D-03)
- Parts: R, H (`app-error-codes`, `no-env-access` keep banning `onError`), D (CORE-REQ-007, HTTP-REQ-002, SYS-REQ-010 amendment), contract `core.d.ts`.
- Shape by option: (a) `defineApp({ errorBody(err, ctx) })` called by the framework's handler, which
  still catches everything, logs with request ID, redacts secrets, and for unexpected errors passes
  only the catalogue meaning; (b) a throwable `AppError(status, body)` for 4xx/5xx with an app JSON
  body, the handler adding `requestId` if absent. Both keep `onError` banned.
- Compatibility: additive (envelope stays the default). Size: S-M. Already met: handler-returned
  responses (SRC-21). Class: apps implementing an existing API contract, proxies of an upstream,
  apps showing server messages.

**PL-10 `api()` exposes status and body of any response** (P-04 r3; D-03)
- Parts: R (`/client` `dist` types), D (HTTP-REQ-006, DEC-0127).
- Shape: `ApiError` gains `status` (already) plus `body` (parsed JSON or text); non-envelope
  error responses become a distinct code (e.g. `HTTP.APP_ERROR`) instead of `HTTP.NETWORK_ERROR`,
  which stays for real network failures; optionally a raw mode returning `{ status, headers, body }`.
- Compatibility: **behaviour change**: an app that branches on `NETWORK_ERROR` for a non-envelope
  5xx sees the new code. Migration: release note; search for `NETWORK_ERROR`. Size: S-M. Already
  met: no. Class: as PL-09.

### Secrets (P-05)

**PL-11 App-declared generated secrets** (P-05 r1)
- Parts: R (secret declaration type), C (deploy, `dev`, local setup), D (SEC-REQ amendments).
- Shape: a secret entry may be `{ name, generate: { bytes } }` alongside plain names. Deploy reuses
  `ensureFrameworkSecrets` (generate if absent, never regenerate); `dev` reuses
  `addMissingDevSecrets` so local is covered on every start, not only by `runLocalSetup`.
- Compatibility: additive (strings still accepted). Size: S-M. Already met: the lifecycle exists for
  framework keys; `runLocalSetup` already fills declared app secrets locally (but with no stated
  strength and not on `dev`). Class: apps with own signing/encryption/webhook keys.

**PL-12 Secret status without values** (P-05 r2)
- Parts: C, D (CLI-REQ).
- Shape: `secrets list --target <t> --stage <s>`: each declared and framework secret with
  set/missing/generated, never values (Cloudflare secret-name listing; `.dev.vars` locally); also
  reported by readiness (PL-38).
- Compatibility: additive. Size: S. Already met: no. Class: every app with secrets.

**PL-13 Machine-readable command outcomes** (P-05 r3, P-17 r2)
- Parts: C, D (CLI spec).
- Shape: a `--json` flag (or a result file) for `deploy`, `remove`, `smoke`, `secrets`,
  `verify`: one JSON object on stdout with `status`, `step`, stable reason codes (e.g.
  `missing-secrets` with names), created resource names, evidence path; human text moves to stderr
  in that mode. Schema under `docs/contracts/schemas/`.
- Compatibility: additive. Size: M. Already met: no. Class: every app that scripts deploys or CI.

### Scheduling, domains, origin (P-06, P-07, P-08)

**PL-14 Scheduled jobs** (P-06)
- Parts: R (`defineApp({ schedules })`, handler context type), C (build emits a `scheduled`
  export; SST program adds cron triggers per stage; `dev` exposes a trigger), testing
  (`TestApp.runSchedule(name)`), D (new requirement, SYS-REQ, CF).
- Shape: an app declares named jobs with a cron expression per stage (in stage config or the
  definition); the framework's `scheduled` handler builds the same services as a request (SQL, KV,
  files, config, secrets, log with a run ID, no user), logs failures as errors with the job name;
  locally a CLI `run-schedule <name>` or a dev-only reserved path triggers it; `createTestApp`
  runs it in-process.
- Compatibility: additive. Size: L. Already met: no. Class: apps with periodic refreshes,
  clean-ups, reminders, digests.

**PL-15 Per-stage custom domains** (P-07 r1, r2; A-02)
- Parts: C (stage config `framework.domains`, SST program custom-domain resource, `cloudflare-setup`
  token template gains zone scopes), R (public origin from the canonical domain), D (reverses
  DEC-0073; CF, PROV, CFG schema `stage-config.schema.json`).
- Shape: `config/cloudflare/<stage>.json` lists domains and one canonical; deploy attaches them as
  Worker custom domains in the SST program (so every deploy, data-copy deploys included, keeps them
  until removed from config or the stage is removed); `FRAMEWORK_PUBLIC_ORIGIN` and the auth
  callback registration follow the canonical domain; `remove` detaches.
- Compatibility: additive; apps that want domains need a token with zone permissions (owner
  re-runs setup's token step). Size: L. Already met: no. Class: any app with real users.

**PL-16 Page-altering zone features surfaced** (P-07 r3)
- Parts: C, D.
- Shape: on attach and on each deploy, read the zone's HTML-altering settings (Web Analytics
  auto-inject, Rocket Loader, email obfuscation, similar) and report them as warnings with the fix
  (optionally an opt-in config to turn them off).
- Compatibility: additive. Size: S-M. Already met: no. Class: as PL-15.

**PL-17 Public origin readable by app code; local agreement; canonical outputs** (P-08)
- Parts: R (`c.var.deployment.publicOrigin`), C (dev runtime, deploy/smoke output), D (CORE-REQ-003,
  DEC-0068 amendment).
- Shape: add `publicOrigin` to the deployment object (same value the forgery check uses; the
  platform environment stays closed). Locally, make the request URL the app sees match the browser's
  origin (the dev proxy sets the forwarded host/port or the Worker rewrites `c.req.url` from
  `FRAMEWORK_PUBLIC_ORIGIN`). With PL-15, every output naming the origin names the canonical one.
- Compatibility: additive. Size: S-M. Already met: the origin is computed and passed locally
  (`--var`), just not exposed. Class: apps building absolute links or checking Origin.

### Shared code (P-09)

**PL-18 Runtime-shared logic** (P-09 r1; D-04)
- Parts: H (`allowed-imports`), S (template folder if option b), D (CHECK-REQ-001, DEC-0180).
- Shape: allow value imports from `src/shared` (or a sub-folder) in browser code; shared code
  keeps importing only `zod` and shared code, so no server code reaches the bundle. Fixtures in
  CHECK-AC-001 updated.
- Compatibility: additive (relaxes a check). Size: S. Already met: server code may value-import
  shared code today. Class: almost every app with a browser client (validation, formatting,
  constants).

**PL-19 Import rule states its reason; names match** (P-09 r2)
- Parts: H (diagnostic text), D, S (folder name only if D-04 (c)).
- Shape: the `allowed-imports` diagnostic and check.md state what each boundary protects; resolve
  the check.md wording ("Zod schemas usable from both sides") with the rule.
- Compatibility: additive (a folder rename under D-04 (c) would be a template-only change, not
  forced on existing apps). Size: S. Already met: no. Class: all apps.

### Limits and blocked requirements (P-10)

**PL-20 Up-front limits list, kept current** (P-10 r1, r2)
- Parts: D (a "What the framework does not do" section in the skill entry point and README;
  details in 3.2), H (a docs test that each listed limit carries an ID and that each removed limit's
  plan item deletes its line).
- Shape: one list with IDs (fixed paths, own auth, page headers, cron, custom domains, generated
  app secrets, … as long as each is unmet), each with its status and the plan item that removes it;
  the release checklist (RELEASING.md) gains "update the limits list".
- Compatibility: none. Size: S. Already met: no (limits are scattered). Class: anyone evaluating
  the framework.

**PL-21 An outcome for a blocked requirement** (P-10 r3; D-05)
- Parts: H (rule 7, "Done means"), S (template `FRAMEWORK-ISSUE.md` gets an "owner decision"
  field, or a deviations template).
- Shape per D-05 option. Compatibility: process only. Size: S. Already met: no.
  Class: apps built to an external spec.

### Test loop and procedure (P-11, P-12)

**PL-22 Supported subset runs with the gate's configuration** (P-11 r1, r3)
- Parts: C (`prototype-framework test [files…] [-t name] [--dialect sqlite|postgres]`, or `verify
  -- <files>` limited to the test step), S (template `test` script), D (CLI-REQ, testing reference).
- Shape: reuses the `verify` test runner (same include, 60 s timeouts, dialect env), default one
  dialect for speed with a flag for both; `verify` unchanged (all tests, both dialects, no setup).
- Compatibility: additive. Size: S-M. Already met: no (positional args rejected). Class: every app
  with more than a handful of tests.

**PL-23 Cause-first failure reporting** (P-11 r2)
- Parts: C (`formatTestRun`, runner child).
- Shape: print the test's own error (and timeout reason) first; collapse teardown/disposal errors
  that follow a failure into one summarised line (full text in a log file).
- Compatibility: output only. Size: S. Already met: partly (`verify` already groups failures by
  test). Class: all apps.

**PL-24 Proportionate failure lane** (P-12; D-06)
- Parts: H (skill `testing/failures.md`, record template). Size: S. Compatibility: process only.
  Already met: no. Class: all apps.

### e2e-ui (P-13, P-14)

**PL-25 Framework-owned Playwright configuration with browser and device options** (P-13 r1, r2; P-14 r1; D-07, D-08)
- Parts: R (new export, e.g. `/testing/playwright` `defineE2eConfig({ uiDevices, browser })`, `dist`
  types), S (template `playwright.config.ts` becomes a call to it), H (hard rule 1 lists the new
  subpath; e2e.md's gate rule then covers the options, not a hand-edited file), D (DEC-0739).
- Shape: the framework builds the `e2e-api`/`e2e-ui` projects (today's template content); options:
  device classes (`phone`, `desktop`, both → one project per class from Playwright's device
  presets); browser selection by an environment variable naming an executable or channel, used only
  when set and reported in the run; when the pinned browser is missing and no override works, the
  run fails with a message naming the options (install with approval, set the override, report
  `not-run`), never installing anything.
- Compatibility: additive; existing apps keep their hand-written config (still valid), migration
  is replacing it with the call. Size: M. Already met: port discovery and stable runs (keep).
  Class: apps developed in containers/CI/sandboxes; phone-first apps.

**PL-26 Test-mix guidance for UI-heavy apps** (P-14 r2; D-08)
- Parts: H/D (testing references; "a few per flow" rule). Size: S. Compatibility: none. Already
  met: no. Class: apps whose behaviour is mostly visible in the UI.

### Test controls (P-15)

**PL-27 Test clock for app time at every level** (P-15 r1, r4)
- Parts: R (a clock service, e.g. `c.var.clock.now()`, used by the framework's own time too),
  testing (`TestApp.clock` drives it; e2e: a test-only reserved route or `connectTestStage`-like
  helper sets/steps it on the local app), D (testing.d.ts: what the clock affects).
- Shape: test-only control lives only in the local/test entry (DEC-0189 pattern), so production
  bundles can't contain it; refused on any production stage.
- Compatibility: additive; apps keep `Date` unless they adopt the service (the skill's
  `vi.useFakeTimers` advice stays valid in-process). Size: M. Already met: auth-only clock;
  in-process fake timers. Class: apps with time-dependent behaviour.

**PL-28 Upstream fakes at the end-to-end level** (P-15 r2, r4)
- Parts: R (outbound HTTP through a framework hook in local/test mode), testing (`/testing`
  helper to register fake responses and failure switches for a host), D.
- Shape: in the local runtime only, a test-only reserved route lets the e2e test register
  responses per host/path; the Worker's global `fetch` to those hosts is answered from the
  registry. In-process stubbing of global `fetch` stays as is.
- Compatibility: additive. Size: M-L. Already met: in-process only. Class: apps with upstream
  dependencies.

**PL-29 Reset and seed state at the end-to-end level** (P-15 r3, r4)
- Parts: testing (`resetState()` / seed helper for e2e), R (test-only reserved route in the local
  entry), C (reuse `reset-local` internals).
- Compatibility: additive. Size: S-M. Already met: fresh `createTestApp` in-process; CLI
  `reset-local`. Class: stateful apps tested through the browser.

### Production checks (P-16)

**PL-30 Observe-only production check** (P-16 r1; A-05)
- Parts: C (`probe --target <t> --stage <s>` or `smoke --observe`), testing (a probe client that
  allows only `GET`/`HEAD`, no mock sign-in), D (cli.md; DEC-0052 unaffected since no mock).
- Shape: runs `tests/probe/**/*.test.ts` against any stage, production included; pass/fail with
  evidence like smoke; refuses unsafe methods in the client.
- Compatibility: additive. Size: M. Already met: no (smoke refuses production by design). Class:
  every deployed app; outside monitoring.

**PL-31 Stage contract description** (P-16 r2)
- Parts: C (`describe --target <t> --stage <s> [--json]`), R (route introspection of the app's
  Hono routes at build).
- Shape: prints the public origin(s), framework reserved paths, app routes and methods, default
  and app-set headers (PL-04/05), auth mode; from the build plus stage state, no live call needed.
- Compatibility: additive. Size: S-M. Already met: no. Class: apps reviewed or tested by people
  without the source.

### Command output and proxy (P-17, P-18)

**PL-32 Complete command output** (P-17 r1, r4)
- Parts: C.
- Shape: deploy prints the Worker name and every created resource name (database, bucket,
  domains); smoke prints the evidence file's absolute path (location unchanged, or moved to the app
  root as an owner option, which would be a behaviour change); keep every praised message.
- Compatibility: additive (location change only if chosen). Size: S. Already met: most messages
  (keep). Class: every app that deploys.

**PL-33 Foreign warnings labelled or suppressed; no install deprecations** (P-17 r3, r5)
- Parts: C (child-process output filter for SST/wrangler, `NODE_NO_WARNINGS`-style suppression of
  the experimental proxy warning in children), packaging (dependency audit: find the deprecated
  transitive packages, update or override them).
- Compatibility: output only. Size: S-M (r5 may be limited by upstream dependencies; then the item
  records which remain). Already met: no. Class: every app.

**PL-34 Declared proxy used automatically** (P-18; A-04)
- Parts: C (startup), D (DEC-0349 amended, CLI-REQ-003).
- Shape: when `HTTPS_PROXY`/`https_proxy` is set, the CLI installs undici's `EnvHttpProxyAgent` as
  the global dispatcher before any request (honours `NO_PROXY`), so `NODE_USE_ENV_PROXY` is no
  longer needed and nothing re-execs; the existing check stays as a fallback that fails if a request
  would still bypass the proxy (r2). Children keep getting `NODE_USE_ENV_PROXY=1`.
- Compatibility: additive (setting the variable still works). Size: S. Already met: r2 (detection).
  Class: apps built behind corporate proxies, CI, sandboxes.

### Starter, Node, release tags (P-19, P-20, P-21)

**PL-35 App-name rule and `--name`** (P-19; D-10)
- Parts: S (`create.mjs` message), R (`checkAppName`/PAR-290 text), D (local-development.md:16,
  PAR-290 note), plus option-dependent work (D-10).
- Shape: always: state the reason with the rule ("keeps `<app>-<stage>` resource names
  unambiguous"); make docs and starter agree (either `--name` also sets `package.json`, or the docs
  say it doesn't; recommended to decide in 3.P). Option (b)/(c)/(d) per D-10.
- Compatibility: (a)/(b) none or additive; (c) breaking for existing stages unless old names are
  kept. Size: S to L by option. Already met: git behaviour and `--help` (keep). Class: every new app.

**PL-36 Supported Node range** (P-20; D-09)
- Parts: packaging (`engines` in framework, workspace and starter `package.json`; PAR-111), CI (a
  job on the newest 22.x), C (readiness/`version-check` reports a Node outside the range).
- Compatibility: additive. Size: S. Already met: starter already uses a range. Class: every app.

**PL-37 Create instructions that lead to the same release** (P-21)
- Parts: packaging (`bundle-skill.mjs` and the starter's `bundle.mjs` substitute the release's own
  version, or its dist-tag, in the copied `SKILL.md`, `local-development.md`, READMEs), D
  (RELEASING.md step).
- Shape: the bundled copy says `npm create @lago-morph/prototype-app@<exact version>` (or `@next`
  for a candidate), so a reader of an rc's skill gets that rc; the repo copy keeps both forms.
- Compatibility: none. Size: S. **Already partly met:** `SKILL.md:63` and `local-development.md:14,39`
  already say to use `@next` for a release candidate; the default line still reads `@latest`, so a
  reader who misses the parenthetical still gets the older framework.

### Fresh checkout (P-22)

**PL-38 Read-only readiness check** (P-22 r1, r6; P-13 r2; P-20 r2; P-05 r2 locally)
- Parts: C (`doctor` or `version-check --ready`), S (template ships a session-start hook/agent
  instruction that runs it), R (app hook: an app-declared list of read-only checks, e.g. a script
  path in `package.json` or `defineApp`), D.
- Shape: reports, changing nothing: dependencies installed, Node in range, declared local secrets
  present, a launchable browser for e2e-ui, cloud credentials present (by source, never value),
  proxy state, app checks; each miss names the setup request that fixes it.
- Compatibility: additive. Size: M. Already met: `version-check` (versions only). Class: every app
  worked on from more than one machine, session or agent.

**PL-39 One explicit, repeatable setup** (P-22 r2, r3, r4, r6)
- Parts: C (`setup` command built on `runLocalSetup`), S, D.
- Shape: runs only on request; installs dependencies, fills every declared local secret (PL-11),
  runs app setup steps; anything outside the app (browser install, global tools) is listed
  separately and runs only with its own confirmation flag; idempotent; per-machine files stay
  ignored.
- Compatibility: additive. Size: S-M. **Already partly met:** `runLocalSetup` does install and
  local secrets; `.dev.vars`, `.env.cloudflare`, `.framework/` are already ignored (r4 met).
  Class: as PL-38.

**PL-40 Tools the user is told to run directly** (P-22 r5)
- Parts: C (framework commands for the two cases, e.g. `logs --tail` and a database command, or
  `npm exec --no -- wrangler` documented as coming through the framework), D (troubleshooting.md,
  deploying.md).
- Compatibility: none. Size: S (document) to M (wrap). Already met: no. Class: every app.

---

## 5. Breaking changes and behaviour changes (summary)

| Item | Change | Kind | Migration for apps on 0.2.0-rc02 |
|---|---|---|---|
| PL-02 | Unknown asset-like paths return 404 instead of the shell with 200 (only under D-01 (a)) | behaviour change | None for extension-less client routes; declare any client route with an extension |
| PL-03 | `verify` flags server code that returns concatenated HTML | breaking (only for such apps) | Wrap the HTML in the framework helper |
| PL-04 | Default CSP and framing headers on shell, assets and responses | behaviour change | Apps with third-party content or deliberate framing set their policy (PL-05); report-only first is an option |
| PL-10 | Non-envelope error responses become `ApiError` with a new code and a body instead of `HTTP.NETWORK_ERROR` | behaviour change | Check code that branches on `NETWORK_ERROR` |
| PL-15 | Custom domains need a token with zone scopes | additive (opt-in) | Only apps that add domains re-run setup's token step |
| PL-32 | Smoke evidence location (only if moved to the app root) | behaviour change (optional) | Look for evidence under the app's `validation/` |
| PL-35 | Resource separator change (only under D-10 (c)) | **breaking** | Old stages keep old names or are redeployed and removed; not recommended without a dual scheme |

No item changes an existing public export's signature; every runtime change is additive by
default.

---

## 6. P-xx → PL-xx matrix

| Pair | Requirements → plan items | G3 |
|---|---|---|
| P-01 | r1 PL-01; r2 PL-02, PL-03; r3 PL-02; r4 PL-01 | D-01 (P-01 (a) real); P-01 (b) not real (A-01) |
| P-02 | r1 PL-04; r2 PL-05; r3 PL-04 | — |
| P-03 | r1 PL-07; r2 PL-08 (+PL-17); r3 PL-06 | D-02 |
| P-04 | r1 PL-09; r2 PL-09; r3 PL-10; r4 PL-09 | D-03 |
| P-05 | r1 PL-11 (+PL-39); r2 PL-12 (+PL-38); r3 PL-13 | — |
| P-06 | r1–r3 PL-14 | — |
| P-07 | r1 PL-15 (+PL-17); r2 PL-15; r3 PL-16 | — (A-02) |
| P-08 | r1–r3 PL-17 | — |
| P-09 | r1 PL-18; r2 PL-19 | D-04 |
| P-10 | r1 PL-20; r2 PL-20; r3 PL-21 | D-05 |
| P-11 | r1 PL-22; r2 PL-23; r3 PL-22 | — |
| P-12 | r1, r2 PL-24 | D-06 |
| P-13 | r1 PL-25; r2 PL-25, PL-38 | D-07 |
| P-14 | r1 PL-25; r2 PL-26 | D-08 |
| P-15 | r1 PL-27; r2 PL-28; r3 PL-29; r4 PL-27, PL-28, PL-29 | — |
| P-16 | r1 PL-30; r2 PL-31 | — (A-05) |
| P-17 | r1 PL-32; r2 PL-13; r3 PL-33; r4 PL-32; r5 PL-33 | — |
| P-18 | r1 PL-34; r2 PL-34 | — (A-04) |
| P-19 | r1 PL-35; r2 PL-35; r3 PL-35 (keep) | D-10 (real) |
| P-20 | r1 PL-36; r2 PL-36, PL-38 | D-09 |
| P-21 | r1 PL-37 | — |
| P-22 | r1 PL-38; r2 PL-39; r3 PL-39; r4 PL-39 (met); r5 PL-40; r6 PL-38, PL-39 | — |

Every pair and every requirement maps to at least one item.

---

## 7. Suggested release grouping (for the owner after G3; not decided)

Releases follow RELEASING.md "Release candidates" (DEC-0792): each group goes out as further
candidates before its final.

- **0.2.0-rc03 (small, additive, unblock common cases):** PL-37, PL-36 (if D-09 a/b), PL-35 (a)
  docs/reason fix, PL-34, PL-32, PL-17, PL-11, PL-12, PL-18/PL-19 (per D-04), PL-20, PL-22, PL-23,
  PL-24 and PL-21 (per D-05/D-06), PL-26.
- **0.2.0 final:** PL-01, PL-02, PL-03, PL-04, PL-05, PL-09, PL-10, PL-06, PL-14, PL-25, PL-13,
  PL-33, PL-38, PL-39, PL-40. These carry the behaviour changes, so landing them before the
  final avoids a breaking 0.2.x.
- **Later (0.3.0 or after):** PL-07 (+PL-08), PL-15, PL-16, PL-27, PL-28, PL-29, PL-30, PL-31,
  PL-35 options (b)–(d).

---

## 8. Assumptions (also commented on `ca-vac` as `Q: … Assumed: …`)

- **A-01.** P-01 (b) is not a guarantee conflict: hard rule 2 is unscoped text enforced only for
  browser code, and server HTML is already possible from `/api`. *Assumed:* no G3 decision; PL-03
  extends the protection to server-rendered HTML as an ordinary plan item.
- **A-02.** P-07 reverses DEC-0073 ("no custom domains in this version"), a scope decision, not a
  guarantee. *Assumed:* the reversal is part of approving the plan, and zone-scoped token
  permissions are acceptable for apps that opt in.
- **A-03.** D-01 (a) switches Cloudflare assets from SPA fallback to Worker-handled fallback, so
  navigations to unmatched paths now invoke the Worker (billed/quota'd requests); matched static
  files still don't. *Assumed:* acceptable for the target app size.
- **A-04.** P-18 can be met without re-exec (DEC-0349 rejected re-exec) by installing undici's
  proxy dispatcher in-process. *Assumed:* this amends DEC-0349's mechanism without reversing its
  reason, so it is no G3 decision.
- **A-05.** P-16's "observe only" is enforced by a probe client limited to `GET`/`HEAD` and no mock
  sign-in; the framework cannot prove app endpoints have no side effects on `GET`. *Assumed:*
  enough for P-16 r1, with that limit documented.
