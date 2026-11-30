# Source inventory (task 1.2)

Every feedback unit in `ai/review/rc02-feedback/sources/` gets a stable `SRC-xx` ID. Line numbers
are those of the copies in `sources/` (unchanged from lago-morph/cloud-app-test main @
`d24debf2e3f77ebfcfe4588b289ecfec70c4389e`). Summaries are one-line and neutral: they say what
the unit states, not whether it is right.

File abbreviations: **FF** = `framework-feedback.md` (primary), **FI** = `FRAMEWORK-ISSUE.md`
(primary), **DP** = `deployment-profile.md` (evidence of the consequences), **SF** =
`spec-feedback.md` (advisory only).

Numbering: SRC-01..SRC-53 are F1..F53 (SRC-n = Fn); SRC-94..SRC-132 are S1..S39
(SRC-(93+n) = Sn).

## Reconciliation against the expected counts

| Expected | Found | Units | Result |
|---|---|---|---|
| F1–F53 | F1..F53, each once, in order (FF lines 9–275) | SRC-01..SRC-53 | match |
| FI-1…FI-7 | `## 1.` .. `## 7.` (FI lines 5–80); FI-n is this program's ID for heading n | SRC-69..SRC-75 | match |
| KD-1…KD-8 | KD-1..KD-8 in the DP §3 table (DP lines 43–50) | SRC-79..SRC-86 | match |
| S1–S39 | S1..S39, each once, in order (SF lines 9–178) | SRC-94..SRC-132 | match |
| retrospectives | two: FF "retrospective … how much the framework constrained the build" (FF 123–209: intro, items 1–11, "What the framework did well", "Suggested priorities"); SF "retrospective … the spec over-specifies" (SF 83–144: intro, items 1–9, "Overall") | FF: SRC-54..SRC-67 (14 units); SF: SRC-134..SRC-144 (11 units) | present; no separate retrospective files exist |
| (not in the expected list) | FI preamble; DP §1, §2, §3 heading, §4, §5, §6, §7 and per-scenario notes; SF mapping preamble; FF audit lead-in (FF 41) | SRC-68, SRC-76..78, SRC-87..93, SRC-133, SRC-145 | added as unnumbered units (SRC-145 added in review fix 1.F1, R1.1-01, as the next free ID) |

**Count mismatches: none.** Total: 145 units.

Observations (recorded, not acted on):
- DP's header (DP lines 3–5) refers to "S1–S26 and the retrospective" and "F1–F46 and the
  retrospective"; the copied sources run to S39 and F53. DP was written before the later entries.
- The FF retrospective intro (FF 125) says "Earlier entries (F11–F44)"; F45–F53 come after it.

Material not given an SRC ID (titles and file descriptions, no feedback content): FF lines 1–3
(file title and description), SF lines 1–3 (file title and description), FI line 1 (title), DP
lines 1–5 (title, purpose, pointer to the builder's notes), all `###`/`##` date and section
headings (their content is in the units below), `sources/README.md` (copy provenance).

## framework-feedback.md (primary)

| SRC | Native ID | Location (FF) | Summary |
|---|---|---|---|
| SRC-01 | F1 | 9 | Starter inside an existing git repo created no nested repo and committed nothing (positive); in an empty dir it runs `git init` and a first commit. |
| SRC-02 | F2 | 11 | Framework's Node engine pin is the exact patch `22.22.0`, so `EBADENGINE` warns on every newer 22.x; suggests `>=22.22.0 <23` or `^22.22.0`. |
| SRC-03 | F3 | 13 | `--name` allows only 1–20 lowercase letters and digits, no dashes; builder expected kebab-case; unsure of the reason. |
| SRC-04 | F4 | 15 | Starter `--help` is clear and short; `--no-install` allowed probing (positive). |
| SRC-05 | F5 | 17 | Deprecation warnings for `@esbuild-kit/*` during install, probably via drizzle-kit; cosmetic. |
| SRC-06 | F6 | 19 | Local setup wrote random values for the framework's keys and `apiKey` into `.dev.vars` (positive); builder notes the need to verify it is gitignored before committing. |
| SRC-07 | F7 | 23 | Skill and local-development.md say `@latest` while this release is on `@next`; following them would silently install 0.1.x; suggests the skill name the same dist-tag. |
| SRC-08 | F8 | 25 | `package.json` name is the directory (`app`), not `--name`; local-development.md reads as if both get `--name`; minor, unsure if intended. |
| SRC-09 | F9 | 27 | `cloudflare-setup` needs `NODE_USE_ENV_PROXY=1` behind a proxy and says so clearly (positive); the rerun prints an experimental-agent warning twice; asks whether the CLI could set this itself. |
| SRC-10 | F10 | 29 | `cloudflare-setup` reported an already set-up account quickly, with credential sources and no values (positive). |
| SRC-11 | F11 | 31 | First impression: the framework's app model (routes under `/api`, SPA fallback, account-member login, fixed error envelope, no cron/custom domain/outbound HTTP/app secrets mentioned) differs widely from what the spec needs; unsure yet if gaps or unfamiliarity. |
| SRC-12 | F12 | 33 | Hard rules 6/7 (never work around; stop the blocked requirement) mean an app with a fixed URL contract can't be finished; asks the skill to say up front what apps it is not for. |
| SRC-13 | F13 | 37 | Baseline `verify` works out of the box in ~44 s with in-process Postgres (positive); one stray wrangler proxy warning in the output looks like a warning about app code. |
| SRC-145 | FF audit lead-in (follow-up to F11) | 41 | A subagent read `dist/` of 0.2.0-rc02; F11 turned out to be real, not the builder's unfamiliarity; evidence paths are relative to the framework's `dist`. |
| SRC-14 | F14 | 43 | App code can only answer under `/api` (`AppDefinition` fields; `app.route("/api", api)`; `RUN_WORKER_FIRST`, SPA not-found handling); a blocker for fixed URL contracts. |
| SRC-15 | F15 | 45 | No security headers on `/api` or HTML, and no way to add them to static responses (no `_headers`); suggests a strict default CSP and `frame-ancestors 'none'` on the shell. |
| SRC-16 | F16 | 47 | No scheduled jobs; the Worker exports only `fetch`. |
| SRC-17 | F17 | 49 | No custom-domain support; public origin hard-wired to workers.dev; a hand-added domain would likely fail the framework's `/api/auth/*` forgery check (unverified, inferred). |
| SRC-18 | F18 | 51 | App code can't create a secret, CLI can't tell if one exists; deploy generates only framework keys; suggests a `secrets: [{ name, generate }]` declaration. |
| SRC-19 | F19 | 53 | Client `api()` discards non-framework error bodies (502 becomes `HTTP.NETWORK_ERROR`), apps may throw only four codes, and `fetch` is banned in client code, so 5xx error text can't reach the UI. |
| SRC-20 | F20 | 55 | `t.clock` drives only auth, app time is `Date.now()`; works with vi fake timers; docs could say so. |
| SRC-21 | F21 | 57 | Audit positives: handlers set any status/body/headers and several Set-Cookie; nothing rewrites responses; server `fetch` and `AbortSignal.timeout` allowed; 1 MB limit only in `jsonBody`. |
| SRC-22 | F22 | 61 | A timeout under plain `vitest run` buries the cause under many poisoned-stub stack traces; suggests a template `vitest.config.ts` with `verify`'s 60 s timeouts. |
| SRC-23 | F23 | 63 | No supported way for an app to choose its own error body; a post-`next()` middleware crashed until a fresh `Response` was assigned; `app.onError` banned; suggests documenting or an app error formatter. |
| SRC-24 | F24 | 65 | In-process test apps are fast (857-session import ~0.8 s); `vi.stubGlobal("fetch")` works as a feed fake (positive). |
| SRC-25 | F25 | 69 | `verify` ~2.5 min for 172 tests because each runs on SQLite and PGlite; slow for edit-test loops; the two dialects exposed a real test bug. |
| SRC-26 | F26 | 71 | The failure procedure (diagnoser, reviewer, fixer, re-checker, root-cause record) is heavy for trivial failures; builder deviated; suggests a trivial lane. |
| SRC-27 | F27 | 73 | Portability lint passed ~1,500 lines first time; rules were clear from the references (positive). |
| SRC-28 | F28 | 77 | App code can't learn its public origin (`c.env` banned, `c.var.deployment` is `{app, stage}`); local Vite proxy makes request URL and browser Origin differ, giving a 403; loopback workaround; suggests `c.var.deployment.publicOrigin`. |
| SRC-29 | F29 | 79 | Dev HTML has no security headers either (confirms F15); unknown static paths answer 200 with the SPA shell, not 404. |
| SRC-30 | F30 | 83 | Pinned `@playwright/test` 1.64.1 wants a Chromium build not installed; skill says install; builder added a `PW_CHROMIUM_EXECUTABLE` override; suggests the template read such a variable. |
| SRC-31 | F31 | 85 | Template e2e-ui project is desktop Chromium; builder switched to a phone device; skill says "a few" UI tests while this spec's suite is mostly browser-level. |
| SRC-32 | F32 | 89 | Browser code may import `src/shared` only as types, so logic must exist twice (drift test); skill gives no reason; folder name misleading; suggests value imports. |
| SRC-33 | F33 | 91 | e2e-ui layer worked well: 26 tests, ~42 s, no flakiness; port discovery coped with a second server (positive). |
| SRC-34 | F34 | 95 | First-deploy missing-secret stop is precise and scriptable; wrapper generates the key on that message; still a workaround for F18 relying on human-readable output. |
| SRC-35 | F35 | 97 | `smoke` was fast and clear; its evidence file goes to the enclosing git repo's root, which the builder nearly missed. |
| SRC-36 | F36 | 99 | A live 3 MB import ran fine inside the Worker (positive). |
| SRC-37 | F37 | 103 | Custom domain attached outside the framework with Cloudflare's API; Worker name had to be inferred from deploying.md; suggests `deploy` print the Worker name and a `customDomain` stage value. |
| SRC-38 | F38 | 105 | Unknown whether a later `deploy` keeps the hand-attached custom domain. |
| SRC-39 | F39 | 107 | Production deploy needed nothing new beyond the stage file and the signing-key step; the unused framework login still registered the stage, harmless. |
| SRC-40 | F40 | 109 | Framework's prod public origin is still workers.dev; with the app's own `publicOrigin` the workers.dev address can read but not write; the printed `public origin:` line would confuse. |
| SRC-41 | F41 | 113 | Follow-up to F38: the custom domain survived a code redeploy; schema-changing deploy untested. |
| SRC-42 | F42 | 115 | The app signing key persisted across the redeploy, so the wrapper did not regenerate it. |
| SRC-43 | F43 | 117 | `remove` of the test stage was clean and quick (positive). |
| SRC-44 | F44 | 119 | Follow-up to F37: the custom domain's certificate later changed issuer; both valid. |
| SRC-45 | F45 | 213 | Two Playwrights in the sandbox behave differently (ESM vs `NODE_PATH`); the framework's testing setup can't be reused by a black-box tester; kit ships its own harness. |
| SRC-46 | F46 | 215 | The framework offers nothing for black-box testing of a deployed production stage; `smoke` targets only `test-*` stages via the auth mock. |
| SRC-47 | F47 | 219 | Production app held up under black-box testing: 22 scenarios, 16 PASS, 5 known deviations (all framework-driven), 1 app CSS defect, no platform instability. |
| SRC-48 | F48 | 221 | A pinned `@playwright/test@1.63.0` works with preinstalled browsers; template pins 1.64.1; suggests matching common builds or documenting the override. |
| SRC-49 | F49 | 223 | All five known deviations in the run trace to framework limits; every non-cosmetic acceptance difference comes from the framework. |
| SRC-50 | F50 | 227 | The hand-attached custom domain inherited Cloudflare zone-level analytics injection (B-4); breaks spec §11.6; suggests a framework-managed domain check or disable such zone features. |
| SRC-51 | F51 | 229 | Second run confirms F49: all 9 MODIFIED-PASS were framework-driven or due to no admin/test hooks; 12 PASS as written vs 9 after modification. |
| SRC-52 | F52 | 233–254 | A fresh checkout of a framework app isn't runnable and nothing says what to run (five steps listed); suggests an idempotent setup command, a skill first step, an optional SessionStart hook, and declaring `wrangler`; includes an outstanding app task. |
| SRC-53 | F53 | 258–275 | Owner's chosen design (supersedes F52 (a)–(c)): assess-only SessionStart readiness check, setup only on explicit request, permission never inferred, writes confined to the app directory; fix expected in the next rc. |
| SRC-54 | FF retrospective, intro | 125 | The framework constrained the build far more than "any stack" assumes; about a third of design time went into legal workarounds. |
| SRC-55 | FF retrospective, item 1 | 127–130 | Where code can answer: only `/api`; five spec routes moved, changing the tested HTTP contract; nothing in the skill says so up front. |
| SRC-56 | FF retrospective, item 2 | 132–134 | Response control outside `/api`: no page headers; meta CSP/referrer and JS frame check are weaker; the unprotected shell was the biggest surprise. |
| SRC-57 | FF retrospective, item 3 | 136–140 | Authentication model baked in (account members, mock in tests); builder built own auth beside it; framework auth helpers unusable and its `/api/auth/*` prefix got in the way. |
| SRC-58 | FF retrospective, item 4 | 142–146 | Error handling: four throwable codes, `onError` banned, `api()` drops bodies, `fetch` banned; builder built a result wrapper, a 500-restyling middleware and an extra endpoint. |
| SRC-59 | FF retrospective, item 5 | 148–152 | Secrets the app owns: only `get`/`set`, no list/exists; create-if-absent done by a wrapper parsing deploy output; fragile. |
| SRC-60 | FF retrospective, item 6 | 154–157 | No scheduler (daily refresh unmet) and no custom domain (raw API calls, Worker name inferred; framework still believes workers.dev). |
| SRC-61 | FF retrospective, item 7 | 159–161 | The app can't know its origin; local 403; `publicOrigin` config plus loopback relaxation is security logic the builder would rather not have written. |
| SRC-62 | FF retrospective, item 8 | 163–166 | Code organisation: `src/shared` types-only in the browser; logic duplicated with a drift test; the folder name says the opposite. |
| SRC-63 | FF retrospective, item 9 | 168–174 | Database rules (UUID ids, no JSON, no raw SQL, 256 KiB cap, 100 parameters, non-reading `atomic`) shaped the schema more than the domain did, though each is defensible. |
| SRC-64 | FF retrospective, item 10 | 176–181 | Testing scaffolding vs the spec: no steppable server clock, fake feed server or store resets (built as app hooks); `verify` ~3 min; heavy failure procedure; Playwright/browser mismatch. |
| SRC-65 | FF retrospective, item 11 | 183–191 | Hard rules 6/7 read literally would have left the app unfinished; owner chose to adapt the spec; asks the skill to list up front the requirement kinds it cannot meet. |
| SRC-66 | FF retrospective, "What the framework did well" | 193–200 | Positives: one-command setup (F9, F10), offline `verify` (F13), fast test apps (F24), clear deploy errors (F34), quick smoke (F35), clean remove (F43), live import (F36). |
| SRC-67 | FF retrospective, "Suggested priorities" | 202–209 | Priorities (a)–(g): routes outside `/api` and shell headers; `publicOrigin` and custom domain; generated secrets; cron; error formatter or body access; shared value imports; a "not for" section in SKILL.md. |

## FRAMEWORK-ISSUE.md (primary)

| SRC | Native ID | Location (FI) | Summary |
|---|---|---|---|
| SRC-68 | FI preamble | 3 | Suspected framework gaps, each reproducible; on the owner's instruction the spec was adapted, so the affected spec requirements are unmet as written. |
| SRC-69 | FI-1 | `## 1.` 5–14 | App routes can only be served under `/api`; expected a way to register fixed non-`/api` paths or set a page's status; blocked §6.8.2, §6.11, §6.13, §6.15 paths. |
| SRC-70 | FI-2 | `## 2.` 16–25 | No security headers on the HTML shell and static assets; expected the framework to set (or let the app set) them; partial mitigation by meta CSP, meta referrer, client frame refusal. |
| SRC-71 | FI-3 | `## 3.` 27–36 | No scheduled jobs; expected a declared schedule that calls an app function; §6.6 automatic daily refresh blocked. |
| SRC-72 | FI-4 | `## 4.` 38–47 | No custom domain support; expected a per-stage option with the public origin following it; done with Cloudflare's API directly. |
| SRC-73 | FI-5 | `## 5.` 49–58 | App secrets can't be generated create-if-absent; expected a declared generated secret; handled by a deploy wrapper. |
| SRC-74 | FI-6 | `## 6.` 60–69 | Browser helper drops non-framework error bodies and apps can't send 5xx messages; expected body access or an app-usable 5xx code; adapted with `GET /api/import/last-error`. |
| SRC-75 | FI-7 | `## 7.` 71–80 | App code can't learn its public origin; expected `c.var.deployment.publicOrigin`; adapted with `publicOrigin` config and loopback acceptance. |

## deployment-profile.md (evidence of the consequences)

| SRC | Native ID | Location (DP) | Summary |
|---|---|---|---|
| SRC-76 | DP §1 "The deployment" | 7–18 | Deployment facts: canonical custom domain; workers.dev hostname serves the app but POSTs get 403; live feeds; real server clock, test hooks off; no admin; shared persistent store. |
| SRC-77 | DP §2 "Route mapping" | 20–37 | Spec-to-deployed path table (auth, logout 204, client-rendered admin, export, healthz, extra last-error endpoint); spec paths outside `/api` and unknown files return the shell with 200. |
| SRC-78 | DP §3 heading | 39 | Known deviations are reported as MODIFIED-PASS / MODIFIED-FAIL with the KD id, KNOWN-DEVIATION only when no replacement check is possible. |
| SRC-79 | KD-1 | 43 | Routes mapped under `/api`; non-`/api` spec paths serve the shell with 200; unknown static paths 200, not 404. |
| SRC-80 | KD-2 | 44 | No security headers on shell or static assets (`/api/*` has all four); meta CSP without `frame-ancestors`, meta referrer, script frame refusal. |
| SRC-81 | KD-3 | 45 | Logout is `POST /api/logout` → 204, not 302; `/auth/logout` doesn't sign out. |
| SRC-82 | KD-4 | 46 | Admin page HTTP status is always 200; the 403 is on `GET /api/admin/stats`. |
| SRC-83 | KD-5 | 47 | No automatic daily refresh (no scheduler); the manual trigger is admin-only and no admin exists. |
| SRC-84 | KD-6 | 48 | Client reads feed-error text from `GET /api/import/last-error`, not the 502 body, which the browser helper discards. |
| SRC-85 | KD-7 | 49 | App's Origin check uses the configured public origin; the workers.dev hostname can't write. |
| SRC-86 | KD-8 | 50 | Test stage concept, test hooks and frozen-feed server exist only in local mode; `/api/__test/*` 404 in production. |
| SRC-87 | DP §4 "What a public tester can and cannot do" | 52–61 | What a public tester can do, and what is BLOCKED for lack of admin/test hooks: server clock, feed control, store reset/seed, admin stats, scheduled refresh. |
| SRC-88 | DP §5 "Data and time facts", items 1–5 | 65–69 | Live-data drift (302 vs 301 slides; recount before failing), browser clock vs real server time, default day, notice `since` in the past, conference date vs UTC. |
| SRC-89 | DP §5, item 6 "Injected analytics script (ledger B-4)" | 70 | Cloudflare injects a Web Analytics script on the custom domain for browser user agents; meta CSP blocks it; a deployment defect, not a KD. |
| SRC-90 | DP §5, items 7–8 | 71–72 | Export file-name date is the UTC date of `generatedAt`; everything created persists, use unique usernames. |
| SRC-91 | DP §6 "Synthetic scenario feasibility" | 74–90 | Per-SE feasibility for a public tester: feasible, adapted, partly feasible, or BLOCKED (SE-12, SE-19, SE-23, SE-24, parts of others). |
| SRC-92 | DP §7 "How to adapt a scenario", rules 1–8 | 92–103 | Rules to adapt each step: map paths, changed statuses, headers (KD-2), BLOCKED for server-controlled preconditions, server-time values by format, recount, KD-6, never reach admin/hooks. |
| SRC-93 | DP §7 "Per-scenario notes for public-e2e.md" | 105–123 | Per-PE adaptations (mapped paths, KD-1/2/3/4/6 expectations, real waits, no server-side revocation note for PE-15). |

## spec-feedback.md (advisory only)

| SRC | Native ID | Location (SF) | Summary |
|---|---|---|---|
| SRC-94 | S1 | 9 | `layout-reference.json` points to §7.4; the algorithm is §9.6. |
| SRC-95 | S2 | 11 | ui-spec has no §U13 and a doubled separator; treated as a numbering gap. |
| SRC-96 | S3 | 13 | IT-INT-07/08 listed inside the IT-KEY table. |
| SRC-97 | S4 | 15 | Synthetic scenarios need a steppable server clock; the spec defines only a fixed one; builder added a test-only clock endpoint. |
| SRC-98 | S5 | 17 | "Sign in required" admin page returns 200, not 401; followed as written. |
| SRC-99 | S6 | 19 | Admin copy ("registered once signed in") contradicts the sign-in model. |
| SRC-100 | S7 | 21 | Default refresh time described as midnight Central for a Mountain-time conference; noted only. |
| SRC-101 | S8 | 23 | `GET /api/me` returns identical `userId` and `username`; harmless. |
| SRC-102 | S9 | 25 | Screenshots show an email in the header; builder avoids copying screenshot details the text contradicts. |
| SRC-103 | S10 | 31–39 | Route-mapping deviation table; avoided `/api/auth/*` because of the framework's reserved prefix and workers.dev Origin check; logout 204; client-rendered admin. |
| SRC-104 | S11 | 41 | Security headers partial: `/api/*` has them via app middleware; shell gets meta CSP/referrer and a frame check; IT-HTTP-01 / SE-21 fail for `/` and assets. |
| SRC-105 | S12 | 43 | Scheduled refresh partial: function and admin trigger exist, nothing runs it daily; IT-REF-04 trivially true. |
| SRC-106 | S13 | 45 | Error text: browser helper drops the body; importer records last error and client fetches `GET /api/import/last-error`; unsure if faithful. |
| SRC-107 | S14 | 47 | Signing key partial: declared framework secret, create-if-absent in a deploy wrapper; "refuse to start" becomes a per-request failure (no start-up hook). |
| SRC-108 | S15 | 49 | Config keys must be lowerCamelCase in committed per-stage JSON (no env vars) and can't change without redeploy (matters for S4). |
| SRC-109 | S16 | 53 | Golden data matched first time (positive); two unspecified parser choices. |
| SRC-110 | S17 | 55 | Builder did not do strict per-test red-first for pure components; ~45 s `verify` cycle makes it costly. |
| SRC-111 | S18 | 59 | IT-AUTH-12 has no equivalent after the S10 mapping; third case changed; a direct cost of the deviation. |
| SRC-112 | S19 | 61 | Injecting a StoreError is hard when the guard reads the store first; 500 vs 502 unclear. |
| SRC-113 | S20 | 65 | Reference notice `since` makes every early user "returning"; framework config is fixed per deploy, so a test-hook override was added. |
| SRC-114 | S21 | 67 | Build matches screenshots closely; notice-card overlay choice. |
| SRC-115 | S22 | 71 | SE-25 doesn't say which sessions make screenshot 03's marks. |
| SRC-116 | S23 | 73 | SE-09 "within 1 card height" ambiguous; builder's reading. |
| SRC-117 | S24 | 75 | IT-SEL-10 (restart the server process) has no in-process equivalent: each framework test app has fresh storage and a Worker has no process. |
| SRC-118 | S25 | 77 | After the conference the default day is the first day, the least useful; followed the spec. |
| SRC-119 | S26 | 79 | Live Sessionize still matches frozen counts (positive). |
| SRC-120 | S27 | 148 | Spec's acceptance model assumes the evaluator configures the deployment; a public tester has many BLOCKED scenarios; suggests marking each step's required access. |
| SRC-121 | S28 | 150 | Synthetic expectations use literal T0-derived values; rewritten as format + API field. |
| SRC-122 | S29 | 152 | Scenarios against the spec restate paths the deployment doesn't serve; a per-deployment profile holds the translation. |
| SRC-123 | S30 | 156 | "31 track options" ambiguous (32 `<option>`s including "All tracks"). |
| SRC-124 | S31 | 158 | Reference screenshots differ from the text beyond the listed known differences (font wrapping). |
| SRC-125 | S32 | 160 | Screenshot states under-specified even for the builder's suite; same root as S22. |
| SRC-126 | S33 | 162 | Live data drifting from golden values (302 vs 301); README could say holdout uses frozen feeds. |
| SRC-127 | S34 | 164 | Tracks FAB floats over mid-list cards; spec doesn't cover it. |
| SRC-128 | S35 | 168 | Spec result scale has no "adapted" class; kit adapts first; suggests each step state its intent. |
| SRC-129 | S36 | 170 | Kit now has MODIFIED-PASS / MODIFIED-FAIL, counted apart; suggests the spec's report format have such a class. |
| SRC-130 | S37 | 174 | Under the new rule almost every API/auth scenario is MODIFIED because a path mapping counts as a modification; kept on purpose. |
| SRC-131 | S38 | 176 | §11.6 is a property of the whole delivery chain; a CDN-injected beacon (B-4) appeared; holdout should check with a browser user agent. |
| SRC-132 | S39 | 178 | No server-side revocation on sign-out; old cookie works until expiry; spec allows it but should say so. |
| SRC-133 | SF mapping preamble | 29 | The framework serves app code only under `/api`, no shell headers, no cron, browser helper drops bodies; owner chose to adapt; these are deliberate deviations the holdout suite will fail. |
| SRC-134 | SF retrospective, intro | 85 | Much of the spec is implementation shape as MUSTs with exact-match tests; on a constrained platform nearly every adaptation counts as a failure. |
| SRC-135 | SF retrospective, item 1 | 87 | URL paths fixed outside the API namespace with no mapping escape (unlike config names); suggests the evaluator read the route mapping from HANDOFF.md. |
| SRC-136 | SF retrospective, item 2 | 89–96 | Response mechanics prescribed (302, HTML 403, exact error body, exact Content-Type, status ordering); a platform with a standard error envelope can't comply without bypassing it; suggests categories and copy. |
| SRC-137 | SF retrospective, item 3 | 98 | Security as exact headers on every response excludes hosts serving static files directly; suggests stating properties. |
| SRC-138 | SF retrospective, item 4 | 100–102 | Scheduling and secret lifecycle are platform assumptions (daily refresh; app-generated key; "refuse to start" assumes a long-running process). |
| SRC-139 | SF retrospective, item 5 | 104–106 | Algorithms specified to the line; "justified" list: merge order, import diff, layout engine with pixel grid geometry, Tracks-sheet anchor algorithm, visit counting; "not": rendering geometry and scroll-anchor arithmetic; paid off for parser and merger. |
| SRC-140 | SF retrospective, item 6 | 108–115 | Client architecture prescribed as MUSTs, ruling out e.g. server-side rendering that §6.16 allows. |
| SRC-141 | SF retrospective, item 7 | 117 | Copy and accessibility hooks exact with no tolerance; combined with 1–6, correct adaptations fail. |
| SRC-142 | SF retrospective, item 8 | 119–126 | Tests encode implementation (scheduler registry, no new files, process restart, StoreError injection, timeout), assuming a runtime shape serverless/framework stacks lack. |
| SRC-143 | SF retrospective, item 9 | 128–134 | Internal inconsistencies (S6, S20, S4, S22) make the rigidity worse. |
| SRC-144 | SF retrospective, "Overall" | 136–144 | Intent paragraphs excellent; exact contracts assume a conventional long-running server; suggests two tiers: behaviour/copy tested strictly, reference details mappable via HANDOFF.md. |
