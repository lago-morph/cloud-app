# Docs and skill plan (task 3.2)

- **Bead:** `ca-qsy.2.3.2`. Gate: G3 (`ca-vac`). Base: `origin/main` at `5b3b62e1` (framework plan
  `framework-plan.md` @ `947e73d2`).
- **Inputs:** `03-plan/framework-plan.md` (PL-01..PL-40, D-01..D-10, A-01..A-05), the pairs
  `02-requirements/P-01..P-22`, `gates/G2.md`, and the framework's agent skill as shipped in
  `0.2.0-rc02`: `skill/SKILL.md` (router, hard rules, task map), `skill/reference/*.md`,
  `skill/reference/testing/*.md`, `skill/templates/`, `skill/examples/`, plus what binds them:
  `docs/components/skill.md` (SKILL-REQ-001..008, SKILL-AC-001..006, "Implementation"),
  PAR-070..072, `tests/skill/*.test.ts`, `packages/framework/src/check/references.ts`,
  `packages/framework/scripts/bundle-skill.mjs`.
- **Scope:** what an agent building an app on the framework must be told so it knows each new
  option **and its limit**: hard-rule wording, the up-front limits list, the task map, each
  reference, templates and examples. It does not design the API (the framework plan's shape is
  assumed) and does not repeat the plan's runtime/CLI work. Each skill item (SK-xx) names the plan
  items (PL-xx) and pairs (P-xx) it serves, and where a G3 decision changes the text, the variant per
  option.

---

## 1. Constraints the skill work must respect (facts)

| Constraint | Today | Consequence for this plan |
|---|---|---|
| Router size PAR-070 (8,000 UTF-8 bytes), checked by `tests/skill/budgets-and-links.test.ts` | `SKILL.md` is **7,996 bytes** | Any addition to the router (limits section, task-map rows, rule wording) needs bytes taken out elsewhere or PAR-070 raised. Assumption **SA-01**. |
| Reference size PAR-071 (12,000 bytes each) | Near the limit: `owner-tasks.md` 11,513, `troubleshooting.md` 11,375; `http-and-validation.md` 9,560, `deploying.md` 9,254, `sql-and-migrations.md` 9,405, `testing.md` 8,540 | New capabilities go into **new reference files** instead of the near-full ones; the two near-full files must lose text to gain any (SK-17). Assumption **SA-02**. |
| Reference shape (SKILL-AC-002, `structure.test.ts`): title, "Read this when" paragraph, at least one example link, final "Stopping condition" beginning "Stop reading when" | all files comply | Every new reference follows it; the router's task map must link every reference (SKILL-AC-001). |
| Hard rules (SKILL-REQ-003, `hard-rules.test.ts`) check each rule's clauses by regex | rules 1–8 | Changing rule 7 (D-05) or rule 2's scope (PL-03) changes SKILL-REQ-003 and the test in the same PR. Rules 3 and 5 also carry plan-v0.2.0 clauses (`e2e-api`, `e2e:ui`, `@playwright/test`) that must keep matching. |
| skill.md "Implementation": "References are the **thirteen** files named in `references.ts`" | 13 files + `reference/testing/*` | Adding references amends that sentence; `REFERENCE_FILES` changes only if a CHECK diagnostic names a new file (SK-05: `no-raw-html` on server code). |
| Examples (SKILL-REQ-004, `example-copies.test.ts`): whole files copied byte for byte from `apps/template` or `apps/reference`, never `apps/demo` | 8 example pages | A new option gets an example only once the template or reference app uses it; so each feature item puts its smallest use in the reference app (or template, if every new app should start with it). |
| Bundling: `bundle-skill.mjs` copies `skill/` verbatim into the package and the starter | `@latest` default line | PL-37 changes the bundler to substitute the release's own version or tag (SK-04). |

---

## 2. Principles

1. **An option is documented with its limit, in the same place.** Each new capability's
   reference says what it does not do (for example: the observe-only probe cannot prove a `GET`
   has no side effect; the browser override is unpinned; the page fallback wakes the Worker).
2. **Skill text lands in the same PR as the code it describes** and is checked by the docs tests
   there; no separate docs pass. A release's skill never names an option its code lacks.
3. **The limits list is the single up-front statement of what the framework does not do**
   (P-10 r1/r2). Each entry carries an ID, a status and the PL item that removes it; the PR that
   lands that PL item deletes or narrows the entry (enforced by PL-20's docs test).
4. **Hard rules stay few and short.** New guidance goes into references; a hard rule changes only
   where a guarantee changes (rule 2 scope, rule 7 per D-05) or a rule names something that
   changes (rule 1's subpaths, rule 3's e2e runs, rule 4's checks).
5. **Neutral wording.** Examples and limits describe classes of apps (fixed external URLs, public
   sign-up, phone-first UI), never the app the feedback came from.

---

## 3. Skill items

Format: **Serves** (PL / P), **File(s)**, **Change**, **Variants** (where a D-xx decides), **Lands
with** (the PL item whose PR carries it).

### Router (`skill/SKILL.md`)

**SK-01 Hard rules, wording per plan item**
- Serves: PL-03 (P-01 r2), PL-21 (P-10 r3), PL-22 (P-11), PL-25 (P-13, P-14), PL-30 (P-16).
- Change, rule by rule:
  - **Rule 1** (public exports): add any new subpath the plan creates, e.g.
    `/testing/playwright` in `playwright.config.ts` (PL-25), so the rule does not forbid the
    supported config. No change for the server HTML helper (main export).
  - **Rule 2** (no user text as HTML): keep the sentence (it is already unscoped, A-01); add where
    it applies: "In browser code build elements and set `textContent`; in server code that returns
    HTML, build it with the framework's `html` helper" (PL-03). The `no-raw-html` diagnostic for
    server code points to the reference that explains it (SK-05).
  - **Rule 3** (verify before done): unchanged in substance. Add one clause: "a subset run
    (`test …`) never replaces `verify`" (PL-22), and that an `e2e-ui` run with a browser override
    counts only if the run reports the override (PL-25, D-07 (a)/(c)).
  - **Rule 4** (claim cloud only after smoke on a test stage): unchanged; one clause that a
    production probe (PL-30) observes a stage but is not the smoke test and changes no claim.
  - **Rule 5** (pins): unchanged list. Under D-07 (a)/(c) add "a browser override set through the
    framework's option is not a pin change"; under D-07 (b)/(d) nothing. Node is not an app pin
    (D-09 has no rule-5 effect).
  - **Rule 6** unchanged. **Rule 7** per D-05 (below). **Rule 8** unchanged.
- Variants **D-05**: (a) rule 7 gains: "…unless the owner approves an adapted outcome; record it in
  the entry's *Owner decision* field; the requirement then counts as finished with a deviation".
  (b) rule 7 gains: "…stop and ask the owner for a decision, recorded in the entry's *Owner
  decision* field" (the requirement stays unfinished). (c) no change.
- Spec: SKILL-REQ-003 amended for rule 2's scope and rule 7 (if D-05 (a)/(b)); `hard-rules.test.ts`
  gains the new clauses.
- Lands with: each PL item named.

**SK-02 "What the framework does not do" (limits list)**
- Serves: PL-20 (P-10 r1, r2); every PL item that removes a limit.
- File(s): a short router section (one line per limit: ID, the limit, link) and a new reference
  `skill/reference/limits.md` with per entry: what cannot be done, what to do instead (stop and
  record, or the owner decision under D-05), status, and the PL item that would remove it.
- Initial entries (each disappears or narrows when its PL item lands; which remain at rc03 depends
  on G3 and the release split):

  | Limit (ID assigned in the PR) | Removed or narrowed by | Remains permanently if |
  |---|---|---|
  | App routes only under `/api`; every other path serves the client | PL-01, PL-02 | D-01 (c) (then permanent, with the reason) or narrowed under (b) to "only the listed paths" |
  | No security headers on the shell and assets; app can't set page headers | PL-04, PL-05 | — |
  | Only Cloudflare-account members can sign in; auth can't be turned off | PL-06, PL-07/PL-08 | D-02 chooses which models; whatever is not chosen stays listed |
  | One error envelope, four throwable codes; browser can't read a non-envelope body | PL-09, PL-10 | D-03 (c): only the server-side part stays listed |
  | No generated app secrets; no secret status | PL-11, PL-12 | — |
  | No scheduled jobs | PL-14 | — |
  | No custom domains | PL-15, PL-16 | — |
  | App code can't read its public origin | PL-17 | — |
  | Browser code can't run shared code at runtime | PL-18 | D-04 (c) (then permanent, with the reason PL-19 states) |
  | No test clock / upstream fake / reset at e2e level | PL-27, PL-28, PL-29 | — |
  | Production can't be checked by the framework | PL-30, PL-31 | — |
  | App names can't contain dashes (reason: unambiguous `<app>-<stage>` names) | — | D-10 (a): permanent, reason stated; (b): narrowed to the resource name |
  | Portability limits on SQL (no transactions, no dialect features, framework IDs) | — (kept guarantees, T-10 rejected at G2) | always; one line pointing to `sql-and-migrations.md` |

- Router cost: about 600–900 bytes (SA-01).
- Lands with: PL-20 (rc03 per the suggested split), then edited by each PL item's PR; RELEASING.md
  gains "update the limits list" (in PL-20).

**SK-03 First step of every session**
- Serves: PL-38 (P-22 r1, r6; P-13 r2; P-20 r2), PL-36 (P-20).
- Change: "First step: run `npm run version-check`" becomes the readiness check (`doctor`, or
  `version-check --ready`, whichever PL-38 names): it changes nothing; relay each miss and the setup
  request that fixes it; never run `setup` or install a browser without the user's yes (PL-39). A
  Node outside the supported range is reported there (PL-36), so the skill drops "Node 22.22.0"
  wording (owner-tasks.md §header) for the range.
- Variants **D-09**: (a)/(b) the range is stated (`>=22.22.0 <23` or `^22.22.0`); (c) the exact pin
  stays and the readiness text explains the npm warning as harmless within 22.x.
- Lands with: PL-38 (final), PL-36 (rc03) for the Node wording.

**SK-04 Create instructions name the release's own version or tag**
- Serves: PL-37 (P-21).
- Files: `SKILL.md` (§"Examples and templates" line), `local-development.md` (lines 10, 14, 39),
  `owner-tasks.md` §1 (line 17).
- Change: the repo copy keeps the two forms; the bundled copy (written by `bundle-skill.mjs` and the
  starter's bundler) shows one line, `npm create @lago-morph/prototype-app@<exact version>` (or
  `@next` for a candidate). A test in the bundling step checks the substitution happened.
- Lands with: PL-37 (rc03).

**SK-05 Task map rows**
- Serves: all new capabilities. New or changed rows (each links one reference):

  | Task (row) | Reference | PL | Depends on |
  |---|---|---|---|
  | Serve a page or route outside `/api`; choose status, headers, redirects; page and asset headers | new `pages-and-headers.md` | PL-01..05 | D-01 (row text "only `/api`, see limits" under (c)) |
  | Choose how people sign in, or no sign-in | `current-user.md` | PL-06..08 | D-02 |
  | Run work on a schedule | new `schedules.md` | PL-14 | — |
  | Give a stage its own domain | `deploying.md` | PL-15, PL-16 | A-02 |
  | Check a deployed production stage from outside; describe a stage | new `testing/probe.md` (linked from `testing.md`) | PL-30, PL-31 | A-05 |
  | Start work on a fresh checkout (readiness, setup) | `local-development.md` | PL-38, PL-39 | — |
  | What the framework does not do | new `limits.md` | PL-20 | — |

- Existing rows edited: "Add an endpoint" gains "error body" (PL-09/10); "Use an API key" gains
  "generated secrets" (PL-11); "Test …" gains "subset runs" (PL-22).
- Router cost: about 700 bytes (SA-01). SKILL-REQ-002's mandatory task list is unchanged; the new
  rows are additions.

### HTTP, pages and headers

**SK-06 `http-and-validation.md`**
- Serves: PL-03, PL-09, PL-10, PL-18, PL-19 (P-01, P-04, P-09).
- Changes:
  - "Where code goes": `src/shared/**` row and `src/client/**` row per **D-04**: (a) browser may
    value-import shared code; (b) only from the named sub-folder (e.g. `src/shared/runtime`); (c)
    unchanged, plus the stated reason (PL-19) and the folder's new name if renamed. In every
    variant the table says shared code imports only `zod` and shared code, and why: that is what
    keeps server code out of the browser bundle.
  - "Adding a route" step 4 ("every route under `/api`"): stays for `routes(api)`; adds "for paths
    outside `/api`, see `pages-and-headers.md`" under D-01 (a)/(b).
  - "Reporting errors" per **D-03**: (a) a sub-section on the app's error formatter: what it
    receives, that the framework still logs, redacts and adds `requestId`, that unexpected errors
    pass only the catalogue meaning, and that `onError` stays banned; (b) a sub-section on the
    throwable app error (any 4xx/5xx with a JSON body; `requestId` added if absent); (c) only the
    existing "a handler may return any response" made explicit. In all: the four-code table stays
    as the default.
  - "Browser code": `ApiError` gains `body`, and the new code for non-envelope errors (PL-10);
    `HTTP.NETWORK_ERROR` described as "no response arrived" only. The `fetch` ban line stays unless
    the owner lifts it under D-03 (then the line says when `fetch` is allowed and that `api()`
    remains the path for the app's own API).
  - Line "Any path outside `/api` returns this page": per **D-01**: (a) "navigations to paths no
    route claims return this page; unknown files get 404"; (b) "…except the listed paths"; (c)
    unchanged, with a pointer to the limits list.
  - "Check rules that send you here": `allowed-imports` text states what each boundary protects
    (PL-19); `no-raw-html` mentions server code and points to `pages-and-headers.md` (PL-03).
- Budget: page/heading material moves to SK-07 so this file stays under PAR-071.
- Lands with: PL-09/10 (final), PL-18/19 (rc03), PL-03 (final).

**SK-07 New reference `pages-and-headers.md`**
- Serves: PL-01..PL-05 (P-01, P-02). Exists only under D-01 (a)/(b); under (c) the headers half
  still exists (PL-04/05 do not depend on D-01) and the file is named `headers.md`.
- Content: where page routes are registered; the reserved paths (`/api/auth/*`,
  `/api/__framework/*`, any PL-14/PL-28 additions) and the build error on a collision; that the
  framework's request ID, log, error handling, redaction and forgery check apply to these routes
  too; the client-route fallback rule and how to widen or restrict it; 404 for unknown files;
  the server `html` helper and why (rule 2); the default headers table (CSP, framing, `nosniff`,
  referrer policy) and where each applies (Worker responses, shell, assets); the `headers` option,
  what it may override and which headers it refuses (`Set-Cookie`, …).
- Limits stated: unmatched navigations run the Worker (billed requests, A-03); the default CSP
  blocks third-party scripts, styles, images and framing until the app adjusts it; a route the app
  returns raw keeps exactly what the handler set.
- Example: a reference-app page route outside `/api` plus its `headers` entry (copied example page
  `examples/page-and-headers.md`).
- Lands with: PL-01/02/04/05 (final).

### Authentication

**SK-08 `current-user.md` (+ `owner-tasks.md` §6–§7)**
- Serves: PL-06, PL-07, PL-08, PL-17 (P-03, P-08).
- Changes: a new first section "Choosing the sign-in model": the `auth` option, its default
  (today's account sign-in), and the reserved paths per mode; "Which login runs where" gets a
  column per mode. Then per **D-02**:
  - (a) a section per built-in provider (who can sign up, where credentials live, reset flow, what
    the owner does), plus its mock in tests;
  - (b) a section "App-verified sign-in": the session API (`signIn({ id, level })`, `signOut()`),
    what the framework still guarantees (cookie, lifetime, levels, `requireUser`/`requireAdmin`,
    forgery check and `no-store` on the app's sign-in routes, PL-08), what the app owns (credential
    storage and verification, its admin list), and that `createTestApp().as()` and the mock keep
    working;
  - (c) "No sign-in": nothing registered, `c.var.user` always anonymous, the forgery check still on
    unsafe methods; the guards answer 401 for everything.
  - Options combine; the section order follows the owner's choice.
- Limits stated: under (b) the framework does not store or check passwords; under any option the
  forgery check compares against the canonical origin (PL-17), so a custom domain must be declared
  (PL-15), not attached outside the framework.
- `owner-tasks.md` §6/§7: only for modes with owner steps; must free bytes (SK-17).
- Lands with: PL-06 (final), PL-07/08 (later per the split).

### Secrets, configuration, command output

**SK-09 `secrets.md`**
- Serves: PL-11, PL-12, PL-13 (P-05).
- Changes: "Declaring and reading" adds the generated form (`{ name, generate: { bytes } }`):
  generated once when absent on deploy and on `dev`, never regenerated, never printed; "Setting
  values" adds `secrets list` (set/missing/generated, never values) and the `--json` outcome's
  `missing-secrets` reason with names (PL-13), replacing any advice to parse deploy's prose.
- Limits stated: rotation is still `secrets set`; a generated value can't be read back by the CLI.
- Example: the template (or reference app) declares one generated secret; `examples/secrets.md`
  copies it.
- Lands with: PL-11/12 (rc03), PL-13 (final).

**SK-10 `configuration.md`**
- Serves: PL-15 (P-07), PL-17 (P-08).
- Change: the stage values file gains `framework.domains` (list + canonical) as a framework key,
  with a pointer to `deploying.md`; "What not to read" says `c.var.deployment.publicOrigin` is the
  origin to use, never a hard-coded `workers.dev` URL.
- Lands with: PL-17 (rc03), PL-15 (later).

**SK-11 `deploying.md`**
- Serves: PL-13, PL-15, PL-16, PL-17, PL-32, PL-40 (P-07, P-08, P-17, P-22 r5).
- Changes: §2/§3 show the output's new lines (Worker name, every created resource, absolute
  evidence path) and the `--json` mode for scripts; §1 "The stage's address" becomes "the stage's
  public origin: the canonical domain if declared, otherwise `workers.dev`"; a new section
  "Custom domains" (declare, deploy attaches, every deploy keeps them, `remove` detaches, the token
  needs zone permissions, page-altering zone features reported as warnings and how to turn them
  off); the restore steps' `npx wrangler d1 …` lines replaced by the framework command (PL-40) or,
  if PL-40 only documents, by `npm exec --no -- wrangler …` with the reason.
- Limits stated: one canonical origin per stage; DNS for a domain outside the account is the
  owner's.
- Lands with: PL-32 (rc03), PL-13/PL-40 (final), PL-15/16 (later).

### Schedules

**SK-12 New reference `schedules.md` (+ `log.md`)**
- Serves: PL-14 (P-06).
- Content: declaring a named job and its cron per stage; what the handler gets (same services as a
  request, no user, a run ID in the log); failures logged as errors with the job name; running a job
  locally (`run-schedule <name>` or the dev trigger) and in tests (`TestApp.runSchedule`); how to
  find a run's log entries (`log.md` gets one line on run IDs).
- Limits stated: cron granularity and timezone (UTC) of the platform; at-least-once or at-most-once
  semantics as the platform gives them; no catch-up for missed runs (whatever PL-14 settles).
- Example: one job in the reference app with its test.
- Lands with: PL-14 (final).

### Testing

**SK-13 `testing.md`**
- Serves: PL-22, PL-23, PL-27, PL-28, PL-29, PL-30, PL-34 (P-11, P-15, P-16, P-18).
- Changes: "The layers" adds the subset command (`test [files…] [-t name] [--dialect …]`, one
  dialect by default, same config as `verify`) and a "Probe" row (production, observe only,
  `tests/probe/**`); "Time-dependent behaviour" adds the clock service (`c.var.clock`) and that
  `TestApp.clock` and the e2e control drive it, while `vi.useFakeTimers` stays valid in-process;
  the smoke section drops "Behind a proxy, `smoke` needs `NODE_USE_ENV_PROXY=1`" (PL-34) and notes
  cause-first failure output (PL-23); links `testing/probe.md`.
- Lands with: PL-22/23/34 (rc03), PL-27..30 (later).

**SK-14 `testing/e2e.md` and `testing/test-changes.md`**
- Serves: PL-25, PL-26, PL-27..29, PL-38 (P-13, P-14, P-15).
- Changes:
  - The two-projects section describes `playwright.config.ts` as a call to the framework's config
    (PL-25) and its options; the gate rule ("a change that could run fewer tests or pass more
    easily") then applies to the options passed, not to a hand-edited file.
  - Per **D-07**: (a)/(c) "if the pinned browser is missing, set the override variable to a
    preinstalled build; the run reports it; never install without the user's yes"; (b) "the pin
    follows commonly preinstalled builds; install only with the user's yes"; (d) only the readiness
    message and `not-run` reporting (today's text, sharpened).
  - Per **D-08**: (a) device classes (`phone`, `desktop`, both) and "where the app's behaviour is
    in the UI, a UI-heavy suite is fine; API behaviour stays in `e2e-api`" replacing "at most a few
    per flow" for those apps (PL-26); (b) device classes only, the test-mix rule unchanged; (c)
    unchanged.
  - With PL-27..29: e2e may set the clock, register upstream fakes and reset state through the
    framework's helpers (local only; refused on deployed stages); the line "never test expiry here"
    narrows to "never wait in real time".
  - `test-changes.md`: switching a hand-written config to the framework's config is a listed test
    change with reason `framework-upgrade` (or the existing code that fits).
- Lands with: PL-25/26 (final, PL-26 rc03), PL-27..29 (later).

**SK-15 `testing/failures.md` (+ a record template)**
- Serves: PL-24 (P-12).
- Per **D-06**: (a) a "self-evident lane" section: the criteria (evidence is one quoted line, the
  fix is in the test or the test's data, no product code changes; anything else is the full lane),
  who may use it (any subagent that didn't write the failing code), the short record (symptom,
  quoted evidence, fix, lane used), and that a second failure of the same test goes to the full
  lane; (b) a lighter lane that keeps the reviewer but merges diagnoser and fixer and uses the short
  record; (c) unchanged.
- New template `skill/templates/ROOT-CAUSE.md` with both record forms (full and short), listed in
  `templates/README.md` (only under (a)/(b); under (c) optional).
- Lands with: PL-24 (rc03).

**SK-16 New reference `testing/probe.md`**
- Serves: PL-30, PL-31 (P-16).
- Content: what `probe` runs (`tests/probe/**`), on which stages (any, production included), the
  client's limits (`GET`/`HEAD` only, no mock sign-in, unsafe methods refused), evidence like smoke,
  and `describe` for the stage's contract (origins, reserved paths, routes, headers, auth mode).
- Limits stated (A-05): the framework cannot prove an app's `GET` handler has no side effects; the
  rule "never change state in a `GET` route" (http-and-validation.md) is what makes the probe safe.
- Lands with: PL-30/31 (later).

### Local development, troubleshooting, owner tasks

**SK-17 `local-development.md`, `owner-tasks.md`, `troubleshooting.md`**
- Serves: PL-17, PL-22, PL-32, PL-33, PL-34, PL-35, PL-36, PL-37, PL-38, PL-39, PL-40 (P-08, P-17,
  P-18, P-19, P-20, P-21, P-22).
- `local-development.md`: "Starting a new app": the app-name rule **with its reason** and the
  `--name` behaviour as built (PL-35; see Q on `--name`); per **D-10**: (a) "no dashes, because
  `<app>-<stage>` resource names must stay unambiguous"; (b) a dash-free resource name plus a free
  display/package name, and which one appears where; (c) the new separator for new apps and that
  old apps keep the old one; (d) dashes allowed, and the deploy refusal for an ambiguous pair.
  "Commands" gains `test` (PL-22), `setup`, readiness (PL-38/39), `run-schedule` (PL-14), `secrets
  list` (PL-12). "What runs locally" says the local origin matches the browser's (PL-17). Node
  range (PL-36, D-09).
- `owner-tasks.md` (11,513 bytes): needs net-zero edits: the Node line (PL-36), the `@latest` line
  (PL-37), domain token scopes in §2 (PL-15), auth-mode steps (PL-06/07). Bytes come from §10
  "Coming from 0.1.x" (move to the release notes) and from merging duplicated text with §2.
- `troubleshooting.md` (11,375 bytes): line 114 (`NODE_USE_ENV_PROXY`) replaced by "a declared
  proxy is used automatically; if a request would bypass it the command stops and says so"
  (PL-34); `npx wrangler tail` replaced by the framework command or `npm exec --no -- wrangler`
  (PL-40); a short note that lines from SST/wrangler are prefixed with their tool and are not
  framework errors (PL-33); new reason codes from `--json` (PL-13). Bytes come from moving the
  Cloudflare log-download command block into `log.md` or a collapsed example.
- Lands with: per PL item.

### Templates and examples

**SK-18 Templates**
- `templates/FRAMEWORK-ISSUE.md`: per **D-05** (a)/(b) a field "Owner decision: <adapted outcome
  approved / not approved, date, what was recorded>" and, under (a), the status value `adapted`;
  (c) unchanged. SKILL-AC-003's entry-field clauses stay.
- `templates/ROOT-CAUSE.md`: SK-15.
- `templates/production-stage.json`: unchanged (stays schema-valid with no domains); the domains
  key is shown in `deploying.md`.
- `templates/README.md`: rows for any new template.

**SK-19 Examples**
- New or extended example pages, each a byte copy from the template or reference app (SKILL-REQ-004):
  page-and-headers (PL-01..05), schedule (PL-14), generated secret (PL-11, in `secrets.md`),
  sign-in model per D-02 (PL-06/07), e2e config with options (PL-25, in `tests.md`), probe test
  (PL-30). The router's example list gains the new pages (SA-01 budget).

### Spec documents the skill work edits

- `docs/components/skill.md`: SKILL-REQ-003 (rule 2 scope; rule 7 per D-05), "Implementation"
  (reference list no longer "thirteen"; the limits section; the new templates), "Specific content
  the references carry" (current-user under D-02, HTTP under D-03/D-04, testing under D-07/D-08).
- `docs/parameters/parameters.md`: PAR-070 (SA-01).
- Tests: `tests/skill/hard-rules.test.ts`, `structure.test.ts` (task rows), `budgets-and-links.test.ts`
  (unchanged logic), a new limits-list test (PL-20), a bundling substitution test (PL-37).

---

## 4. Variants by decision (summary)

| D | Option → skill text |
|---|---|
| D-01 | (a) `pages-and-headers.md` full; http line "navigations fall back, unknown files 404"; limit removed. (b) same file, listed paths only; limit narrowed. (c) no page section (file becomes `headers.md`); limit permanent with reason. |
| D-02 | (a) provider sections + owner steps. (b) "App-verified sign-in" section. (c) "No sign-in" section. Combined options: sections combine; the auth-mode section exists under every option except "keep as is". |
| D-03 | (a) error-formatter section. (b) throwable app error section. (c) "return any response" made explicit. All: `ApiError.body`, new code; `fetch` line changes only if the ban is lifted. |
| D-04 | (a) client row: value imports from shared. (b) only from the sub-folder; template folder. (c) reason stated; folder renamed; limit permanent. |
| D-05 | (a) rule 7 adapted outcome + issue-template field + status `adapted`; "Done means" counts it. (b) rule 7 stop-and-ask + field. (c) none. |
| D-06 | (a) self-evident lane + short record. (b) lighter lane with reviewer. (c) none. |
| D-07 | (a)/(c) override text in e2e.md, rule 5 clause. (b) release-process note only (RELEASING.md), e2e.md says the pin tracks preinstalled builds. (d) readiness message only. |
| D-08 | (a) device classes + UI-heavy guidance. (b) device classes only. (c) none. |
| D-09 | (a)/(b) range stated in owner-tasks/local-development/readiness. (c) pin stays; warning explained. |
| D-10 | (a) reason stated. (b) display vs resource name explained. (c) separator per app age. (d) ambiguous-pair refusal explained. |

---

## 5. Order (follows the release split in `framework-plan.md` §7; the owner decides after G3)

- **0.2.0-rc03:** SK-02 (limits list and router section; SA-01 settled first), SK-04, SK-01
  (rules 3, 5, 7 per D-05/D-07), SK-03 (Node wording), SK-06 (D-04 part), SK-09 (generated
  secrets, list), SK-10 (`publicOrigin`), SK-11 (output lines), SK-13 (subset command, proxy line),
  SK-14 (PL-26 part, D-08), SK-15, SK-17 (proxy, Node, `--name`, create line), SK-18 (D-05).
- **0.2.0 final:** SK-07, SK-06 (D-01/D-03 parts), SK-01 (rules 1, 2), SK-05 rows, SK-08 (auth
  mode), SK-12, SK-14 (PL-25 part), SK-03 (readiness), SK-11 (`--json`, wrangler), SK-17 (setup,
  readiness, wrangler), SK-19.
- **Later:** SK-08 (models per D-02), SK-10/SK-11 (domains), SK-13/SK-14 (clock, fakes, reset),
  SK-16.

Each release's limits list (SK-02) is edited by the PRs in that release, so the list a release
ships matches its code.

---

## 6. Assumptions (also commented on `ca-vac` as `Q: … Assumed: …`)

- **SA-01. Router budget.** `SKILL.md` is at 7,996 of PAR-070's 8,000 bytes; SK-01/SK-02/SK-05/SK-19
  add roughly 1.5–2 KB. *Assumed:* raise PAR-070 to 10,000 bytes (an `ai-proposed` parameter) rather
  than moving the "Cloudflare setup" section out of the router or cutting the limits list to a bare
  link. Alternatives: move "Cloudflare setup" (≈1.6 KB) into `owner-tasks.md` (but SKILL-REQ-007/008
  want it in the router, and `owner-tasks.md` has no room either); or a limits link only (weakens
  P-10 r1's "up front").
- **SA-02. New reference files.** New capabilities get new references (`pages-and-headers.md`,
  `schedules.md`, `limits.md`, `testing/probe.md`) rather than growing files near PAR-071.
  *Assumed:* acceptable; skill.md's "thirteen files" sentence is amended, and `REFERENCE_FILES`
  changes only where a CHECK diagnostic names a new file.
