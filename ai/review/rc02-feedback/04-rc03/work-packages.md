# 0.2.0-rc03 work packages (step 4)

- **Epic:** `ca-cvw` (0.2.0-rc03). Release: `ca-cvw.16` (cut and publish), then `ca-cvw.6` (live pass),
  per `docs/RELEASING.md` "Release candidates" (DEC-0792). Base: `origin/main` at `a11afd45`.
- **Inputs:** `03-plan/framework-plan.md` (PL-01..PL-40), `03-plan/skill-plan.md` (SK-01..SK-19),
  the owner decisions at the end of `gates/G3.md`, the latest comments on the pair beads
  `ca-qsy.2.2.12..33`, and the open children of `ca-cvw`.
- **Scope (owner, 2026-12-01):** every PL and SK item, with the G3 decisions, **except PL-28**
  (upstream fakes, deferred as `ca-cbp.11`) **and PL-35 (b)** (dash display name, deferred as
  `ca-cbp.12`). The "Later (0.3.0 or after)" labels in the plan files are void: PL-07 (b), PL-08,
  PL-15, PL-16, PL-27, PL-29, PL-30, PL-31 and their skill text (SK-08 models, SK-10/SK-11 domains,
  SK-13/SK-14 clock and reset, SK-16) are in rc03. Also in rc03: `ca-qsy.3` (frameworkAuthSecret
  still generated), `ca-cvw.18` (Account setup page and the 50-subrequest limit), `ca-cvw.19`
  (test what `scaffold --force` prints). The other open children of `ca-cvw` are the release
  itself (`ca-cvw.16`, `ca-cvw.6`), not work packages.
- **Q3-16:** the default CSP ships **report-only** in rc03 and is enforced by 0.2.0 final. Because
  RELEASING.md allows no change between the last candidate and the final, enforcement has to ship
  in a later candidate (rc04 or after); see owner question OQ-1.
- This file plans; it does not design APIs. Where the plan leaves a shape open (for example `doctor`
  vs `version-check --ready`, `--json` vs a result file), the implementing WP decides and records a
  decision in its DEC block.

## WP index and beads

| WP | Area | Items | Wave | Size | Bead |
|---|---|---|---|---|---|
| WP-01 | skill foundation | PL-20, PL-21, PL-24, PAR-070; SK-02, SK-15, SK-18, SK-01 r7 | 0 | S | `ca-cvw.20` |
| WP-02 | routing | PL-01, PL-02, PL-17 | 1 | L | `ca-cvw.21` |
| WP-03 | checks | PL-03, PL-18, PL-19 | 1 | M | `ca-cvw.22` |
| WP-04 | errors | PL-09, PL-10 | 1 | M | `ca-cvw.23` |
| WP-05 | secrets | PL-11, PL-12, `ca-qsy.3` | 1 | M | `ca-cvw.24` |
| WP-06 | test-loop | PL-22, PL-23 | 1 | M | `ca-cvw.25` |
| WP-07 | e2e-config | PL-25, PL-26 | 1 | M | `ca-cvw.26` |
| WP-08 | test-controls | PL-27, PL-29 | 1 | M | `ca-cvw.27` |
| WP-09 | schedules | PL-14 | 1 | L | `ca-cvw.28` |
| WP-10 | starter | PL-35 (a) + `--name`, PL-36, PL-37, `ca-cvw.19` | 1 | M | `ca-cvw.29` |
| WP-11 | proxy | PL-34 | 1 | S | `ca-cvw.30` |
| WP-12 | probe | PL-30 | 1 | M | `ca-cvw.31` |
| WP-13 | admin-setup | `ca-cvw.18` | 1 | S-M | `ca-cvw.32` |
| WP-14 | headers | PL-04 (CSP report-only), PL-05 | 2 | M-L | `ca-cvw.33` |
| WP-15 | auth | PL-06, PL-07 (b), PL-08 | 2 | L | `ca-cvw.34` |
| WP-16 | domains | PL-15, PL-16 | 2 | L | `ca-cvw.35` |
| WP-17 | output | PL-13, PL-32, PL-33 | 2 | M-L | `ca-cvw.36` |
| WP-18 | readiness | PL-38, PL-39, PL-40 | 2 | M-L | `ca-cvw.37` |
| WP-19 | describe | PL-31 | 3 | S-M | `ca-cvw.38` |

Sizes as in the framework plan (S ≤ a day, M a few days, L 1–2 weeks), tests and spec edits included.

Beads: each WP bead is a P1 task under `ca-cvw`. Every WP bead depends on `ca-cvw.20` (WP-01), plus
the WP→WP dependencies in the wave schedule. Each pair or bug bead in "Coverage" depends on every WP
bead listed for it, so `ca-cvw.16` (which already depends on the pair and bug beads) is blocked by all
WPs. `ca-cvw.16` was also made to depend on `ca-cvw.19`, which it did not before.

## Coverage

**Plan items:** PL-01 WP-02 · PL-02 WP-02 · PL-03 WP-03 · PL-04 WP-14 · PL-05 WP-14 · PL-06 WP-15 ·
PL-07 (b) WP-15 · PL-08 WP-15 · PL-09 WP-04 · PL-10 WP-04 · PL-11 WP-05 · PL-12 WP-05 · PL-13 WP-17 ·
PL-14 WP-09 · PL-15 WP-16 · PL-16 WP-16 · PL-17 WP-02 · PL-18 WP-03 · PL-19 WP-03 · PL-20 WP-01 ·
PL-21 WP-01 · PL-22 WP-06 · PL-23 WP-06 · PL-24 WP-01 · PL-25 WP-07 · PL-26 WP-07 · PL-27 WP-08 ·
PL-28 **deferred** (`ca-cbp.11`) · PL-29 WP-08 · PL-30 WP-12 · PL-31 WP-19 · PL-32 WP-17 · PL-33 WP-17 ·
PL-34 WP-11 · PL-35 (a) + `--name` WP-10, (b) **deferred** (`ca-cbp.12`) · PL-36 WP-10 (+ readiness
report in WP-18) · PL-37 WP-10 · PL-38 WP-18 · PL-39 WP-18 · PL-40 WP-18.

**Skill items** (skill text ships in the PR of the code it describes; each part names its WP):

| SK | Parts → WP |
|---|---|
| SK-01 hard rules | rule 7 adapted outcome WP-01; rule 2 server scope WP-03; rule 3 subset clause WP-06; rule 1 subpath, rule 3 override clause, rule 5 clause WP-07; rule 4 probe clause WP-12. Each edits `hard-rules.test.ts` and SKILL-REQ-003 for its rule. |
| SK-02 limits list | created by WP-01 with every current limit, each tagged with the WP that removes it; every WP deletes or narrows its own entries; permanent entries (dash-free names with reason, SQL portability) stay |
| SK-03 first step | Node range wording WP-10; readiness as first step WP-18 |
| SK-04 create line | WP-10 |
| SK-05 task-map rows | limits row WP-01; pages/headers row skeleton WP-01, text WP-02/WP-14; sign-in WP-15; schedules WP-09; domains WP-16; probe WP-12 (describe text WP-19); fresh checkout WP-18; row edits: error body WP-04, generated secrets WP-05, subset runs WP-06 |
| SK-06 `http-and-validation.md` | D-04 + import-rule reasons + `no-raw-html` server mention WP-03; D-03 error section, `ApiError.body` WP-04; D-01 lines ("outside `/api`", fallback) WP-02 |
| SK-07 `pages-and-headers.md` | skeleton (current behaviour only) WP-01; page routes, reserved paths, fallback, Worker cost (Q3-13) WP-02; `html` helper WP-03; default headers table, report-only CSP, `headers` option WP-14 |
| SK-08 `current-user.md`, `owner-tasks.md` §6–7 | auth mode, app-verified sign-in, no sign-in WP-15; "custom domain must be declared" limit WP-16 |
| SK-09 `secrets.md` | generated form, `secrets list` WP-05; `--json` `missing-secrets` WP-17 |
| SK-10 `configuration.md` | `publicOrigin` WP-02; `framework.domains` WP-16 |
| SK-11 `deploying.md` | output lines, `--json` WP-17; public origin section and custom domains WP-16; wrangler lines WP-18 |
| SK-12 `schedules.md`, `log.md` | WP-09 |
| SK-13 `testing.md` | subset command, cause-first output WP-06; proxy line WP-11; probe row WP-12; clock service WP-08 (no upstream-fake text: PL-28 deferred) |
| SK-14 `testing/e2e.md`, `test-changes.md` | framework config, D-07 override, D-08 device classes and UI-heavy mix, `test-changes.md` WP-07; e2e clock and reset WP-08 (no upstream-fake text) |
| SK-15 `testing/failures.md` + `ROOT-CAUSE.md` | WP-01 (D-06 (b): lighter lane keeps a reviewer) |
| SK-16 `testing/probe.md` | probe WP-12; `describe` section WP-19 |
| SK-17 local-dev, owner-tasks, troubleshooting | byte-freeing in `owner-tasks.md` and `troubleshooting.md` WP-01; name rule with reason, `--name`, Node range, create line, owner-tasks Node and `@latest` lines WP-10; `test` command WP-06; `secrets list` WP-05; `run-schedule` WP-09; local origin WP-02; proxy line WP-11; SST/wrangler prefix note, `--json` reason codes WP-17; `setup`, readiness, wrangler WP-18; domain token scopes WP-16; auth-mode owner steps WP-15 |
| SK-18 templates | `FRAMEWORK-ISSUE.md` owner-decision field and `adapted` status, `ROOT-CAUSE.md`, `templates/README.md` WP-01 |
| SK-19 examples | page + headers WP-14 (page part may land in WP-02); schedule WP-09; generated secret WP-05; sign-in models WP-15; e2e config WP-07; probe test WP-12 |

**Pair and bug beads → WPs** (each depends on every WP listed):

| Bead | Pair / bug | WPs |
|---|---|---|
| `ca-qsy.2.2.12` | P-01 routes and page status | WP-01, WP-02, WP-03 |
| `ca-qsy.2.2.13` | P-02 security headers | WP-14 |
| `ca-qsy.2.2.14` | P-03 auth models (latest comment: all of PL-06, PL-07 (b), PL-08 in rc03) | WP-15 |
| `ca-qsy.2.2.15` | P-04 error responses | WP-04 |
| `ca-qsy.2.2.16` | P-05 generated secrets | WP-05, WP-17, WP-18 |
| `ca-qsy.2.2.17` | P-06 scheduled jobs | WP-09 |
| `ca-qsy.2.2.18` | P-07 custom domains (latest comment: in rc03) | WP-16 |
| `ca-qsy.2.2.19` | P-08 public origin | WP-02 |
| `ca-qsy.2.2.20` | P-09 shared logic | WP-03 |
| `ca-qsy.2.2.21` | P-10 limits, blocked requirement | WP-01 |
| `ca-qsy.2.2.22` | P-11 fast test loop | WP-06 |
| `ca-qsy.2.2.23` | P-12 failure procedure | WP-01 |
| `ca-qsy.2.2.24` | P-13 preinstalled browsers | WP-07, WP-18 |
| `ca-qsy.2.2.25` | P-14 device class, test mix | WP-07 |
| `ca-qsy.2.2.26` | P-15 test control (latest comment: PL-27, PL-29 in rc03; PL-28 deferred) | WP-08 |
| `ca-qsy.2.2.27` | P-16 production checks (latest comment: in rc03) | WP-12, WP-19 |
| `ca-qsy.2.2.28` | P-17 command output | WP-17 |
| `ca-qsy.2.2.29` | P-18 proxy | WP-11 |
| `ca-qsy.2.2.30` | P-19 starter naming (PL-35 (b) deferred) | WP-10 |
| `ca-qsy.2.2.31` | P-20 Node range | WP-10, WP-18 |
| `ca-qsy.2.2.32` | P-21 create line | WP-10 |
| `ca-qsy.2.2.33` | P-22 fresh checkout | WP-18 |
| `ca-qsy.3` | bug: frameworkAuthSecret still generated | WP-05 |
| `ca-cvw.18` | bug: Account setup page subrequests | WP-13 |
| `ca-cvw.19` | task: test `scaffold --force` output | WP-10 |

---

## Rules for every WP

**Process.** The repo's process applies to each WP as its own item: one worktree and branch per WP
(`rc03/wp-xx-<area>`), the testing-standards skill (`.claude/skills/testing-standards/SKILL.md`)
with its separate roles (implementer, test-case author, runner, evaluator; diagnoser and
root-cause reviewer on failures), red/green unit tests, a brief with a "Tests" section, and a PR that
lists the test impact and every once-green test change by reason code (rule 8). Skill text, spec
requirements and decisions ship in the same PR as the code. Each WP's PR updates `CHANGELOG.md`
`[Unreleased]` (behaviour changes under "Changed" with the migration line from framework-plan §5).

**Acceptance evidence common to every code WP** (each WP below adds its specific evidence):
1. Unit tests red first for each behaviour; every fix red/green.
2. Integration tests on real local dependencies (Miniflare/workerd, PGlite, file system, the pinned
   mock-oauth2-server image) in `packages/framework/test/integration/<component>/` or the component's
   compliance criteria; fakes only for Cloudflare APIs (`tests/compliance/criteria/_fakes/`), and a
   run on fakes is not evidence for a criterion whose Where column says Cloud: those run on a
   `test-` stage.
3. E2E for every new or changed user- or operator-facing flow: happy path, expected errors, edge
   cases (listed first per `resources/edge-cases.md`), API-first in `e2e-api`, `e2e-ui` only for what
   only a browser shows; the scenario added or changed in `docs/acceptance/e2e-scenarios.md` with a
   decision-log entry.
4. Fuzz targets: only those named in the WP, small run, fixed seed, never against a cloud stage.
5. `scripts/ci/path-map.json` kept current for every new test file, component or doc a test reads.
6. Docs tests green (`tests/skill/*`: router budget, reference shape, hard rules, example copies;
   the limits-list test from WP-01).
7. Rule 10 statement in the PR when the WP changes testing skill text, hard rules or "Done means".
8. The evaluator's verdict is the pass; the PR links it.

**Shared files (hotspots) and how WPs avoid conflicts.** These files are edited by many WPs, always
by small, line-local additions; each WP rebases onto `main` and re-runs the docs tests right before
opening its PR, and the orchestrator merges one PR at a time:

| File | Edited by | Convention |
|---|---|---|
| `skill/SKILL.md` (router) | most WPs | WP-01 raises PAR-070 and adds the limits section first; later WPs touch only their own task-map row, limits line or hard-rule clause |
| `skill/reference/limits.md` | every WP | one entry per limit, each tagged with its WP; a WP edits only its entries |
| `skill/reference/pages-and-headers.md` | WP-01, WP-02, WP-03, WP-14 | WP-01 creates the skeleton with one heading per owner WP; each WP fills only its heading |
| `docs/components/skill.md`, `tests/skill/hard-rules.test.ts` | WP-01, 03, 06, 07, 12 (+ new references: 09, 12) | one clause per rule; the "references" sentence lists files, not a count (WP-01 changes "thirteen") |
| `docs/decisions/decision-log.md` | every WP | append only; IDs from the WP's DEC block (below) |
| `docs/acceptance/e2e-scenarios.md` | most WPs | IDs from the WP's E2E block |
| `docs/parameters/parameters.md` | WP-01, 10, 14, 15, 16, 09 | IDs from the WP's PAR block |
| `CHANGELOG.md` | every WP | one bullet per change under `[Unreleased]` |
| `scripts/ci/path-map.json` | most WPs | add entries only |
| `packages/framework/src/core/public.ts`, `docs/contracts/ts/core.d.ts` (`AppDefinition`) | WP-02 (page routes, fallback option), 04, 05, 09, 14, 15 | each adds one optional field with its own doc comment; no reordering |
| `packages/framework/src/testing/test-app.ts`, `docs/contracts/ts/testing.d.ts` | WP-08, 09, 15 | each adds its own members (`clock` wiring, `runSchedule`, session API in `as()`) |
| `packages/framework/src/cli/wiring.ts`, `cli/main.ts`, `docs/components/cli.md` | WP-05, 06, 09, 11, 12, 17, 18, 19 | one binding / one command section each; WP-11 owns startup, WP-17 owns the shared `--json` flag parsing |
| `packages/framework/src/build/build.ts` | WP-02, 09, 14 | WP-02: assets config and fallback; WP-09: `scheduled` export; WP-14: `_headers` writer |
| `packages/framework/src/provision/cloudflare/sst.ts` | WP-09, 16, 17 | WP-09 cron triggers; WP-16 custom-domain resources; WP-17 child-output filter only |
| `packages/framework/src/provision/core/deploy.ts` | WP-05, 16, 17 | WP-05 secret generation; WP-16 domain attach; WP-17 output lines and JSON result |
| `packages/framework/src/provision/cloudflare/target.ts` | WP-05, 15, 16 | WP-05 drops frameworkAuthSecret; WP-15 decides whether the callback is registered (auth mode); WP-16 computes the callback URL from the canonical origin. Merge order WP-15 then WP-16 |
| `packages/framework/src/cli/dev/runtime.ts`, `cli/dev/plan.ts` | WP-02, 14 | sequenced: WP-14 starts after WP-02 merged |
| `skill/reference/testing.md`, `testing/e2e.md` | WP-06, 07, 08, 11, 12 | section-local; WP-07 owns the two-projects section, WP-08 the time/state sections |
| `skill/reference/troubleshooting.md`, `owner-tasks.md` | WP-01 (frees bytes), 10, 11, 15, 16, 17, 18 | net-zero or within the room WP-01 frees (PAR-071 12,000 bytes) |

**ID blocks** (published IDs are never renumbered; an unused reserved ID simply stays unused, as gaps
already exist in the log). New requirement and acceptance IDs inside a component document
(`HTTP-REQ-…`, `CLI-REQ-…`, …) take the next free number on `main` when the WP rebases before its PR.

| WP | DEC | E2E | PAR |
|---|---|---|---|
| WP-01 | 0821–0829 | 021–024 | 488–491 |
| WP-02 | 0830–0837 | 025–028 | 492–495 |
| WP-03 | 0838–0845 | 029–032 | 496–499 |
| WP-04 | 0846–0853 | 033–036 | 500–503 |
| WP-05 | 0854–0861 | 037–040 | 504–507 |
| WP-06 | 0862–0869 | 041–044 | 508–511 |
| WP-07 | 0870–0877 | 045–048 | 512–515 |
| WP-08 | 0878–0885 | 049–052 | 516–519 |
| WP-09 | 0886–0893 | 053–056 | 520–523 |
| WP-10 | 0894–0901 | 057–060 | 524–527 |
| WP-11 | 0902–0909 | 061–064 | 528–531 |
| WP-12 | 0910–0917 | 065–068 | 532–535 |
| WP-13 | 0918–0925 | 069–072 | 536–539 |
| WP-14 | 0926–0933 | 073–076 | 540–543 |
| WP-15 | 0934–0941 | 077–080 | 544–547 |
| WP-16 | 0942–0949 | 081–084 | 548–551 |
| WP-17 | 0950–0957 | 085–088 | 552–555 |
| WP-18 | 0958–0965 | 089–092 | 556–559 |
| WP-19 | 0966–0973 | 093–096 | 560–563 |

---

## Work packages

### WP-01

**Skill foundation: limits list, router room, blocked-requirement outcome, lighter failure lane.**
Wave 0 (alone, first). Size S.
- **Items:** PL-20 (limits list kept current, docs test, RELEASING.md checklist line), PAR-070 raised
  to 10,000 bytes (Q3-19), PL-21 (Q3-05 (a): rule 7 "adapted" outcome approved by the owner only;
  "Done means" counts it as finished with a deviation), PL-24 (Q3-06 (b): lighter lane that keeps a
  reviewer, merges diagnoser and fixer, short record); SK-02, SK-15, SK-18, SK-01 rule 7, SK-05 limits
  row, SK-17 byte-freeing (owner-tasks §10 "Coming from 0.1.x" moved to release notes, duplicated text
  merged; troubleshooting's Cloudflare log-download block moved to `log.md`), SK-07 skeleton.
  Pairs P-10 (`ca-qsy.2.2.21`), P-12 (`ca-qsy.2.2.23`); first part of P-01's skill text.
- **Files:** `skill/SKILL.md`, new `skill/reference/limits.md`, new `skill/reference/pages-and-headers.md`
  (skeleton describing today's behaviour only: routes under `/api`, no page headers; one heading per
  later owner WP), `skill/reference/testing/failures.md`, `skill/templates/FRAMEWORK-ISSUE.md`,
  new `skill/templates/ROOT-CAUSE.md`, `skill/templates/README.md`, `skill/reference/owner-tasks.md`,
  `skill/reference/troubleshooting.md`, `skill/reference/log.md`, `docs/components/skill.md`
  (SKILL-REQ-003 rule 7, SKILL-AC-003 fields kept, "thirteen" sentence), `docs/parameters/parameters.md`
  (PAR-070), `docs/RELEASING.md` (checklist line), `tests/skill/hard-rules.test.ts`,
  `tests/skill/structure.test.ts`, new limits-list test under `tests/skill/`.
- **Overlaps:** every later WP edits the router, `limits.md` and `pages-and-headers.md`; avoided by
  running WP-01 alone first.
- **Depends on:** nothing. Every other WP depends on WP-01.
- **Acceptance evidence:** limits-list test red first (an entry without an ID or WP tag fails; a
  limit whose WP is merged but whose entry remains fails, or the equivalent rule chosen in the PR);
  `hard-rules.test.ts` red first for the new rule 7 clause; budgets test passes at 10,000 bytes;
  structure test covers the new references; rule-10 statement (quality and progressive disclosure)
  in the PR because rule 7, "Done means" and `failures.md` change. No runtime code, no e2e scenario
  (process/skill only).

### WP-02

**Routing, page responses and the app's public origin.** Wave 1. Size L.
- **Items:** PL-01 (routes at any non-reserved path; reserved prefixes win, collisions refused at
  build; same middleware chain), PL-02 (navigation fallback to the shell for unclaimed paths, app
  option to widen or restrict it, 404 for unknown file paths: **behaviour change**), PL-17
  (`c.var.deployment.publicOrigin`; local request URL matches the browser's origin; outputs name the
  canonical origin). G3: Q3-01 (a), Q3-13 (c) (state the Worker cost). SK-05 row text, SK-06 D-01
  lines, SK-07 page section, SK-10 `publicOrigin`, SK-17 local origin, SK-19 page example (may be
  completed in WP-14). Pairs P-01 (`ca-qsy.2.2.12`, with WP-01, WP-03), P-08 (`ca-qsy.2.2.19`).
- **Files:** `packages/framework/src/core/assemble.ts`, `core/public.ts`, `core/identity.ts`,
  `targets/cloudflare/settings.ts` (`not_found_handling`), `targets/cloudflare/bindings.ts`,
  `cli/dev/runtime.ts`, `cli/dev/plan.ts`, `cli/commands/dev.ts`, `build/build.ts`, `build/bundle.ts`,
  `http/runtime.ts` (reserved paths), `apps/reference` (a page route outside `/api`),
  `docs/contracts/ts/core.d.ts`, `docs/components/http.md` (HTTP-REQ-001, HTTP-AC-001),
  `docs/components/core.md` (CORE-REQ-003), `docs/components/cloudflare.md`, `docs/components/local.md`,
  decision log (DEC-0122 and DEC-0068 amended), `skill/reference/http-and-validation.md`,
  `pages-and-headers.md`, `configuration.md`, `local-development.md`.
- **Overlaps:** `cli/dev/*` and `build/build.ts` with WP-14 (sequenced after WP-02), `build.ts` with
  WP-09 (different function); `core/public.ts`/`core.d.ts` with WP-04, 05, 09 (one field each);
  `core/identity.ts` with WP-10 (`checkAppName` text only); `assemble.ts` with WP-08 (clock variable,
  line-local) and WP-15 (wave 2, after); `http-and-validation.md` with WP-03, WP-04 (section-local).
- **Depends on:** WP-01. Blocks WP-14, WP-15, WP-16, WP-19.
- **Acceptance evidence:** unit tests for route collision refusal, fallback decision (method, `Accept`,
  extension, app option), `publicOrigin`; integration on workerd and the Vite dev runtime: app route
  outside `/api` with any status/redirect, unknown file path 404, deep link gets the shell, matched
  static file served without the Worker, reserved paths win; HTTP-AC-001 rewritten and criterion green;
  Cloud evidence on a `test-` stage for the asset/fallback behaviour (Where = Cloud); e2e-api: page
  route, redirect, 404 for unknown file, deep link; one e2e-ui test that a deep link renders the
  client; new E2E scenarios; once-green HTTP-AC-001 test changes listed as `behaviour-changed`
  (Q3-01). Fuzz: none new (consider path-matching fuzz only if the evaluator asks).

### WP-03

**Safe server-rendered HTML and runtime-shared code.** Wave 1. Size M.
- **Items:** PL-03 (escaping `html` tagged template on the server export; `no-raw-html` extended to
  server code: **breaking** only for apps already returning concatenated HTML; Q3-11 (a)), PL-18
  (Q3-04 (a): browser code may value-import `src/shared`; shared still imports only `zod` and shared),
  PL-19 (diagnostic and check.md state what each boundary protects; check.md wording fixed). SK-01
  rule 2, SK-06 D-04 part and "Check rules that send you here", SK-07 `html` helper section. Pairs P-01
  (part), P-09 (`ca-qsy.2.2.20`).
- **Files:** `packages/framework/src/check/rules/no-raw-html.ts`, `check/rules/allowed-imports.ts`,
  `check/references.ts` (if the diagnostic names `pages-and-headers.md`), check fixtures and
  `packages/framework/test/integration/check/`, new server HTML helper under `src/http/` and its export
  in `src/index.ts`, `docs/contracts/ts/http.d.ts` (or `index.d.ts`), `docs/components/check.md`
  (CHECK-REQ-001, CHECK-AC-001), decision log (DEC-0180/DEC-0206 amended), `skill/SKILL.md` rule 2,
  `skill/reference/http-and-validation.md`, `pages-and-headers.md`, `docs/components/skill.md`
  SKILL-REQ-003, `tests/skill/hard-rules.test.ts`.
- **Overlaps:** `check/rules/app-error-codes.ts` belongs to WP-04 (different file); hard-rule 1
  subpath enforcement (if it lives in `allowed-imports.ts`) is also touched by WP-07: WP-07 adds one
  subpath entry, line-local; skill files as in the hotspot table.
- **Depends on:** WP-01.
- **Acceptance evidence:** CHECK-AC-001 fixtures red first for the new allowed and still-refused
  imports (value import from shared allowed; shared importing server code still refused);
  `no-raw-html` fixtures red first for concatenated server HTML, untagged interpolating templates,
  and the helper's allowed use; unit tests for the helper's escaping (all five characters, nested
  values, arrays, attribute context); **fuzz target**: the escaping helper (no unescaped `<`, `&`, `"`
  in output for arbitrary input), small run, fixed seed; template and reference app still pass
  `verify`; once-green CHECK-AC-001 changes as `behaviour-changed` (Q3-04). No e2e flow changes.

### WP-04

**App error responses and the browser client.** Wave 1. Size M.
- **Items:** PL-09 (Q3-03 (b): throwable app error with any 4xx/5xx and a JSON body; handler adds
  `requestId` if absent; `onError` stays banned; logging and redaction unchanged), PL-10 (`ApiError.body`;
  non-envelope errors get a new code instead of `HTTP.NETWORK_ERROR`: **behaviour change**; `fetch` ban
  kept). SK-06 D-03 part and `ApiError`, SK-05 "Add an endpoint" row edit. Pair P-04 (`ca-qsy.2.2.15`).
- **Files:** `packages/framework/src/http/errors.ts`, `core/errors.ts`, `core/error-handler.ts`,
  `http/client.ts`, `client/index.ts`, `check/rules/app-error-codes.ts`, `docs/contracts/ts/errors.d.ts`,
  `client.d.ts`, `core.d.ts`, `docs/components/core.md` (CORE-REQ-004/007), `http.md` (HTTP-REQ-002/006),
  `docs/spec/system-spec.md` (SYS-REQ-010), decision log (DEC-0127, DEC-0182 amended),
  `skill/reference/http-and-validation.md`, `apps/reference` (one use for the example).
- **Overlaps:** `core.d.ts`/`core/public.ts` export list (one line), `http.md` (section-local),
  `http-and-validation.md` (section-local).
- **Depends on:** WP-01.
- **Acceptance evidence:** unit tests red first for the app error (status range validation, body
  passthrough, `requestId` added, secrets redacted in logs, unexpected errors still catalogue-only)
  and for `api()` (envelope error, non-envelope JSON error, text body, real network failure keeps
  `NETWORK_ERROR`); integration on workerd for the handler path; e2e-api: an app error with a custom
  body reaches the client with status and body; scenario added; once-green client tests that asserted
  `NETWORK_ERROR` for a non-envelope 5xx listed as `behaviour-changed` (Q3-03). Fuzz: existing error
  fuzz targets re-run if touched.

### WP-05

**Generated app secrets, secret status, and the retired frameworkAuthSecret.** Wave 1. Size M.
- **Items:** PL-11 (`{ name, generate: { bytes } }` secrets; generated on deploy if absent, never
  regenerated; filled on every `dev`), PL-12 (`secrets list` per stage: set/missing/generated, never
  values), bug `ca-qsy.3` (verify DEC-0698; stop generating `frameworkAuthSecret` in deploy and local
  code, or correct the spec, with evidence). SK-09 (generated form, list), SK-05 "Use an API key" row
  edit, SK-17 `secrets list` command, SK-19 generated-secret example. Pair P-05 (`ca-qsy.2.2.16`, with
  WP-17, WP-18); bug `ca-qsy.3`.
- **Files:** `packages/framework/src/secrets/*` (`names.ts`, `local.ts`, `dev-vars.ts`, `service.ts`,
  `set-command.ts`), `cli/commands/secrets.ts`, `secrets-cloud.ts`, `cli/commands/dev.ts`
  (missing-secret fill), `provision/core/deploy.ts` (`ensureFrameworkSecrets`), `provision/core/local-setup.ts`,
  `provision/cloudflare/target.ts` (frameworkAuthSecret), `core/public.ts` (secret declaration type),
  `docs/contracts/ts/secrets.d.ts`, `core.d.ts`, `docs/components/secrets.md` (SEC-REQ-001..005),
  `cli.md`, decision log (DEC-0156..0159, DEC-0698 follow-up), `skill/reference/secrets.md`,
  `local-development.md`, `apps/template` or `apps/reference` (one generated secret).
- **Overlaps:** `deploy.ts` with WP-16, WP-17 (wave 2, after); `target.ts` with WP-15/16 (after);
  `local-setup.ts` with WP-18 (after); `cli/commands/dev.ts` with WP-02 (different function:
  secrets fill vs origin/proxy flags).
- **Depends on:** WP-01. Blocks WP-17, WP-18.
- **Acceptance evidence:** unit tests red first for the declaration type, generate-if-absent, never
  regenerate, byte length, never printed; red/green test reproducing `ca-qsy.3` (frameworkAuthSecret
  generated) before its fix; integration against the local target (`.dev.vars`) and the fake
  Cloudflare secret API; Cloud criterion on a `test-` stage for deploy-time generation and `secrets
  list` (Where = Cloud); e2e-api/CLI: `secrets list` locally and on a test stage, missing and
  generated states; scenario added; once-green tests asserting frameworkAuthSecret generation listed
  as `behaviour-changed` (DEC-0698) or `test-was-wrong` with its root-cause record.

### WP-06

**Subset test runs and cause-first failure output.** Wave 1. Size M.
- **Items:** PL-22 (`test [files…] [-t name] [--dialect sqlite|postgres]` reusing the `verify`
  runner's config, one dialect by default; `verify` unchanged), PL-23 (the test's own error first,
  teardown errors after a failure collapsed into one line, full text in a log file). SK-01 rule 3
  subset clause, SK-13 subset and cause-first, SK-05 "Test …" row edit, SK-17 `test` command. Pair P-11
  (`ca-qsy.2.2.22`).
- **Files:** `packages/framework/src/cli/verify/tests.ts`, `cli/verify/test-runner-child.ts`,
  `cli/commands/verify.ts`, new `cli/commands/test.ts`, `cli/wiring.ts`, `cli/main.ts`,
  `apps/template/package.json` (`test` script) and the starter's copy, `docs/components/cli.md`
  (CLI-REQ), `skill/SKILL.md` rule 3, `skill/reference/testing.md`, `local-development.md`,
  `tests/skill/hard-rules.test.ts`.
- **Overlaps:** `verify.ts` with WP-17 (`--json`, wave 2, after); `wiring.ts`/`main.ts`/`cli.md`
  (one entry); template `package.json` with WP-10 (engines vs scripts, line-local) and WP-18 (scripts).
- **Depends on:** WP-01. Blocks WP-17.
- **Acceptance evidence:** unit tests red first for argument parsing, dialect selection, file and
  name filtering, failure formatting (cause first, teardown collapse); integration: a subset run
  uses the same include and 60 s timeouts as `verify` (DEC-0208) on both dialects with real SQLite and
  PGlite; e2e (CLI, `e2e-api`): `npm test -- <file>` in a created app, a failing test shows its own
  error first, unknown file and bad flag errors; scenario added; rule-10 statement (rule 3 changes).

### WP-07

**Framework-owned Playwright configuration, browser override, device classes, test mix.** Wave 1.
Size M.
- **Items:** PL-25 (new `/testing/playwright` export building the `e2e-api`/`e2e-ui` projects;
  device classes `phone`/`desktop`; browser override by an environment variable, used only when set
  and reported in the run; a missing browser fails with the options, never installs; Q3-07 (a),
  Q3-08 (a)), PL-26 (UI-heavy test-mix guidance where behaviour is in the UI; API behaviour stays in
  `e2e-api`). SK-01 rules 1 (subpath), 3 (override clause), 5 (override is not a pin change); SK-14
  (two-projects section, D-07, D-08, `test-changes.md`); SK-19 e2e config example. Pairs P-13
  (`ca-qsy.2.2.24`, with WP-18), P-14 (`ca-qsy.2.2.25`).
- **Files:** new `packages/framework/src/testing/playwright.ts` (+ public entry), `packages/framework/package.json`
  `exports`, new contract under `docs/contracts/ts/`, `apps/template/playwright.config.ts` (and the
  reference app's), `check/rules/*` public-subpath list (if rule 1 is enforced there),
  `docs/components/compliance.md` or `local.md`, decision log (DEC-0739 amended), PAR-114 note,
  `skill/SKILL.md` rules 1/3/5, `skill/reference/testing/e2e.md`, `testing/test-changes.md`,
  `skill/examples/tests.md`, `tests/skill/hard-rules.test.ts`, `docs/components/skill.md`.
- **Overlaps:** public-subpath list with WP-03 (one entry); `testing/e2e.md` with WP-08 (section-local);
  `package.json` exports (only WP-07 adds a subpath).
- **Depends on:** WP-01. Blocks WP-18 (readiness reports the override and a launchable browser).
- **Acceptance evidence:** unit tests red first for project generation per device option and override
  handling (unset → pinned browser; set → executable/channel used and reported; missing browser →
  failure message naming the options, nothing installed); integration: the template's config built
  from the export produces the same projects as today's hand-written file; e2e: the template's
  `e2e-api` and `e2e-ui` runs pass through the new config, a run with the override set reports it, a
  run with neither browser reports `not-run`; scenario added; switching the template's config is a
  listed test change (rule 8, `refactor-only` or the code `test-changes.md` names); rule-10 statement
  (rules 1, 3, 5 and e2e guidance change).

### WP-08

**Test clock for app time and state reset at the end-to-end level.** Wave 1. Size M.
- **Items:** PL-27 (a clock service, e.g. `c.var.clock`, used by the framework's own time too;
  `TestApp.clock` drives it; an e2e control sets/steps it on the local app; test-only code only in the
  local/test entry (DEC-0189), refused on every deployed stage), PL-29 (`resetState()`/seed helper for
  e2e through a test-only reserved route under `/api/__framework/`, reusing `reset-local` internals).
  **Not** PL-28 (deferred, `ca-cbp.11`). SK-13 clock section, SK-14 e2e clock and reset ("never test
  expiry here" narrows to "never wait in real time"). Pair P-15 (`ca-qsy.2.2.26`).
- **Files:** `packages/framework/src/testing/test-app.ts`, `testing/index.ts`, `testing/connect.ts`,
  `testing/public.ts`, `core/assemble.ts` (clock variable), `auth/runtime.ts` (time source wiring only),
  the local/test entry generation (`build/bundle.ts` or `cli/dev/*`, local entry only),
  `cli/commands/reset-local.ts`, `docs/contracts/ts/testing.d.ts`, `core.d.ts`, `docs/components/core.md`
  or a testing component doc, decision log (DEC-0189/DEC-0673 follow-ups), `skill/reference/testing.md`,
  `testing/e2e.md`.
- **Overlaps:** `test-app.ts`/`testing.d.ts` with WP-09 (`runSchedule`) and WP-15 (session API):
  member-local; `assemble.ts` with WP-02 (line-local; reserved test routes stay under the already
  reserved `/api/__framework/*` prefix, so no change to WP-02's collision logic); local entry
  generation with WP-02 (if both touch `cli/dev/*`, the second to merge rebases); `auth/runtime.ts`
  with WP-15 (WP-08 touches only the `now` source).
- **Depends on:** WP-01.
- **Acceptance evidence:** unit tests red first for the clock service, `TestApp.clock` moving app and
  auth time, the reset helper; a test that the production bundle contains no test-only route
  (DEC-0189) and that a deployed stage refuses the control; integration on workerd and both dialects
  (reset clears and seeds SQL, KV, files); e2e-api: set/step the clock and observe a time-dependent
  response, reset between tests, refusal on a non-local target; scenario added; rule-10 statement
  (testing guidance changes). Fuzz: none.

### WP-09

**Scheduled jobs.** Wave 1. Size L.
- **Items:** PL-14 (`defineApp({ schedules })` with named jobs and a cron per stage; the Worker
  exports `scheduled`; the handler gets the request services without a user and a run ID in the log;
  failures logged as errors with the job name; cron triggers in the SST program per stage; local
  trigger by CLI `run-schedule <name>` (and/or a dev trigger under `/api/__framework/`);
  `TestApp.runSchedule(name)`). SK-12 (`schedules.md`, `log.md` run IDs), SK-05 row, SK-17
  `run-schedule`, SK-19 schedule example. Pair P-06 (`ca-qsy.2.2.17`).
- **Files:** `packages/framework/src/core/public.ts`, new schedule module under `src/core/`,
  `build/build.ts` and `build/bundle.ts` (generated entry exports `scheduled`), `provision/cloudflare/sst.ts`
  (cron triggers), `docs/contracts/schemas/stage-config.schema.json` (if cron is per stage in stage
  config), new `cli/commands/run-schedule.ts`, `cli/wiring.ts`, `testing/test-app.ts`,
  `docs/contracts/ts/core.d.ts`, `testing.d.ts`, `docs/spec/system-spec.md` (new SYS-REQ),
  `docs/components/core.md`, `cloudflare.md`, `cli.md`, decision log (DEC-0036/DEC-0084 follow-up:
  the Worker no longer exports `fetch` only), new `skill/reference/schedules.md`, `skill/reference/log.md`,
  `docs/components/skill.md` (references list), `apps/reference` (one job + test).
- **Overlaps:** `build.ts` with WP-02 and WP-14 (different functions); `sst.ts` with WP-16, WP-17
  (different functions); `stage-config.schema.json` with WP-16 (`framework.domains`, a different
  key); `test-app.ts` with WP-08, WP-15 (member-local); `core/public.ts` (one field).
- **Depends on:** WP-01. Blocks WP-19 (describe may list schedules).
- **Acceptance evidence:** unit tests red first for declaration validation (names, cron syntax),
  handler context (no user, run ID, services), error logging; integration on workerd: the bundle's
  `scheduled` export runs a job against real SQLite/PGlite; `run-schedule` locally; Cloud evidence on a
  `test-` stage that the cron trigger is created and fires (Where = Cloud), and that `remove` deletes
  it; e2e (CLI/API): run a job locally and observe its effect, unknown job name error; scenario added.

### WP-10

**Starter name rule and `--name`, Node range, create line naming the release.** Wave 1. Size M.
- **Items:** PL-35 (a) (dash-free rule stated with its reason wherever shown: starter error,
  `checkAppName`, docs; Q3-10 (a)) and `--name` also sets `package.json`'s name (Q3-17 (a)); **not**
  PL-35 (b) (deferred, `ca-cbp.12`); PL-36 (Q3-09 (a): `engines.node` `>=22.22.0 <23` in framework,
  workspace, starter and template; CI on the lowest and newest 22.x; `version-check` reports a Node
  outside the range); PL-37 (bundled skill and starter README say `@<exact version>`, or `@next` for a
  candidate; repo copy keeps both forms); task `ca-cvw.19` (tests on what `scaffold --force` prints:
  skipped/merged files, skipped dependencies, the missing `"type": "module"` warning). SK-03 Node
  wording, SK-04, SK-17 (name rule, `--name`, Node range, create line; owner-tasks Node and `@latest`
  lines). Pairs P-19 (`ca-qsy.2.2.30`), P-20 (`ca-qsy.2.2.31`, with WP-18), P-21 (`ca-qsy.2.2.32`);
  task `ca-cvw.19`.
- **Files:** `packages/create-prototype-app/lib/create.mjs`, `packages/create-prototype-app/scripts/bundle.mjs`,
  `packages/create-prototype-app/package.json`, `packages/create-prototype-app/test/*`,
  `packages/framework/src/core/identity.ts` (`checkAppName` message), `packages/framework/package.json`,
  root `package.json`, `apps/template/package.json` (`engines`), `packages/framework/scripts/bundle-skill.mjs`,
  `cli/commands/version-check.ts`, `.github/workflows/ci.yml` (Node matrix), `skill/scripts/scaffold.mjs`,
  `skill/scripts/scaffold.unit.test.ts`, `docs/parameters/parameters.md` (PAR-111 range, PAR-290
  reason), `docs/RELEASING.md` (substitution step), `skill/SKILL.md` (create line),
  `skill/reference/local-development.md`, `owner-tasks.md`.
- **Overlaps:** `core/identity.ts` with WP-02 (different function); template `package.json` with WP-06
  and WP-18 (line-local); `version-check.ts` with WP-18 (WP-18 reuses WP-10's Node check);
  `owner-tasks.md` within WP-01's freed room; `ci.yml` (only WP-10 changes the Node matrix).
- **Depends on:** WP-01. Blocks WP-18.
- **Acceptance evidence:** starter unit/offline tests red first for the reason text, `--name` setting
  `package.json`, and SKILL-AC-009-style output tests for `scaffold --force` (each red before green per
  `ca-cvw.19`); bundling test red first proving the substitution (exact version in an rc's bundled
  `SKILL.md`, `local-development.md`, READMEs); `version-check` unit tests for in-range, below, above;
  CI run green on the lowest and the newest 22.x (evidence: the run links); e2e (CLI): create with
  `--name`, a dashed name refused with the reason; scenario changed; once-green tests on the old
  `package.json` name behaviour listed as `behaviour-changed` (Q3-17).

### WP-11

**Declared proxy used automatically.** Wave 1. Size S.
- **Items:** PL-34 (Q3-14 (a): with `HTTPS_PROXY`/`https_proxy` set, the CLI installs undici's
  `EnvHttpProxyAgent` as the global dispatcher before any request, honouring `NO_PROXY`; no re-exec;
  the existing check stays as a fallback that fails if a request would still bypass the proxy;
  children keep `NODE_USE_ENV_PROXY=1`). SK-13 proxy line, SK-17 troubleshooting line. Pair P-18
  (`ca-qsy.2.2.29`).
- **Files:** `packages/framework/src/cli/main.ts` (startup), `cli/commands/smoke-cloud.ts`,
  `provision/cloudflare/environment.ts`, `docs/components/cli.md` (CLI-REQ-003), decision log
  (DEC-0349 mechanism amended), `skill/reference/testing.md`, `troubleshooting.md`.
- **Overlaps:** `cli/main.ts` with WP-17 (`--json` flag) and new-command WPs (one line each); WP-11
  owns startup. `troubleshooting.md` within WP-01's freed room.
- **Depends on:** WP-01. Blocks WP-17 (warning suppression for the proxy in children), WP-18 (proxy
  state in readiness).
- **Acceptance evidence:** unit tests red first for dispatcher installation (`HTTPS_PROXY`,
  lowercase, `NO_PROXY`, unset) and the fallback check; integration with a local forward proxy on the
  machine (a real proxy process, not a mock) proving cloud-command HTTP goes through it without
  `NODE_USE_ENV_PROXY`; offline run with `unshare -rn sh scripts/offline.sh` where applicable (never
  by unsetting `HTTPS_PROXY`); e2e (CLI): a cloud command behind the proxy against the fake Cloudflare
  API; once-green tests asserting exit 1 without `NODE_USE_ENV_PROXY` listed as `behaviour-changed`
  (Q3-14).

### WP-12

**Observe-only production probe.** Wave 1. Size M.
- **Items:** PL-30 (Q3-15 (a): `probe --target <t> --stage <s>` (or `smoke --observe`) runs
  `tests/probe/**/*.test.ts` against any stage, production included; the probe client allows only
  `GET`/`HEAD` and no mock sign-in; evidence like smoke; the limit that a `GET` cannot be proven
  side-effect free is documented). SK-16 (`testing/probe.md`, probe part), SK-01 rule 4 clause, SK-13
  probe row, SK-05 probe row, SK-19 probe example. Pair P-16 (`ca-qsy.2.2.27`, with WP-19).
- **Files:** new `packages/framework/src/cli/commands/probe.ts`, `cli/wiring.ts`, probe client under
  `src/testing/`, evidence writing shared with `cli/commands/smoke.ts` (reuse, no behaviour change to
  smoke), `apps/template/tests/probe/` (one probe test) and the vitest/verify include rules,
  `docs/contracts/ts/testing.d.ts`, `docs/contracts/schemas/evidence.schema.json` (if the evidence gains
  a kind), `docs/components/cli.md`, decision log (DEC-0052 note: no mock, so unaffected),
  new `skill/reference/testing/probe.md`, `skill/reference/testing.md`, `skill/SKILL.md` rule 4,
  `docs/components/skill.md`, `tests/skill/hard-rules.test.ts`.
- **Overlaps:** `smoke.ts` with WP-17 (absolute evidence path, `--json`): WP-12 only extracts shared
  evidence code if needed, WP-17 rebases; `testing.d.ts` (member-local); `testing.md` (section-local).
- **Depends on:** WP-01. Blocks WP-17 (smoke/evidence code), WP-19.
- **Acceptance evidence:** unit tests red first for the client refusing unsafe methods and mock
  sign-in, target/stage handling, evidence content; integration against a local stage; Cloud evidence
  on a `test-` stage standing in for production (Where = Cloud; never a real production stage of an
  app); e2e (CLI): probe pass, probe failure, unsafe-method refusal; scenario added; rule-10 statement
  (rule 4 changes).

### WP-13

**Account setup page and the Workers 50-subrequest limit (`ca-cvw.18`).** Wave 1. Size S-M.
- **Items:** bug `ca-cvw.18`: measure the real subrequest count of the admin app's Account setup page
  (checks before and after taking the setup lock, plus OAuth), then cut calls (skip the second check
  when nothing changed, batch reads) or split the work across requests; make sure a cut-off request
  does not leave the lock held for its full TTL, or document why not.
- **Files:** `packages/framework/src/admin-app/setup-page.ts`, `admin-app/app.ts`,
  `provision/cloudflare/setup-steps.ts`, `account-setup-run.ts`, `setup-lock.ts`, their unit tests and
  `admin-app/fake-cloudflare.test-support.ts`, `docs/components/setup.md`, decision log (follow-up to
  DEC-0819).
- **Overlaps:** setup and token code with WP-16 (zone scopes in the token template, wave 2, after).
- **Depends on:** WP-01. Blocks WP-16.
- **Acceptance evidence:** a red test first that counts the page's Cloudflare API calls against the
  fake Cloudflare and fails above the budget chosen (a PAR from the block, below 50 with headroom);
  then the fix; the measurement method and numbers recorded in the decision; integration on workerd
  for the page; Cloud evidence on a test account of the real count (Where = Cloud) if the criterion
  requires it; E2E-017 (setup) still green; no once-green test weakened.

### WP-14

**Secure default headers (CSP report-only) and app-adjustable headers.** Wave 2. Size M-L.
- **Items:** PL-04 (default set on Worker responses (unless the route set the header), on the shell
  and assets through a generated `_headers` file, and in Vite dev: `Content-Security-Policy` as
  **`Content-Security-Policy-Report-Only` in rc03** (Q3-16 (b)), `X-Frame-Options`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`; new
  HTTP-REQ with the table; the switch to enforced built in as one constant/flag so the later candidate
  is a one-line change; see OQ-1, OQ-2), PL-05 (declarative `headers` option in `defineApp`: path
  pattern → values, override or remove a default; validated at build, `CORE.MISCONFIGURED` for
  unknown or forbidden headers such as `Set-Cookie`). SK-07 headers section (default table, report-only
  status and when it becomes enforced, the `headers` option, the limit that the default blocks
  third-party content once enforced), SK-05 row text, SK-19 page-and-headers example. Pair P-02
  (`ca-qsy.2.2.13`).
- **Files:** `packages/framework/src/http/runtime.ts` (root middleware), `build/build.ts` (`_headers`
  writer into the assets directory), `cli/dev/runtime.ts` (Vite middleware), `core/public.ts`
  (`headers` option), `targets/cloudflare/settings.ts` (if needed), `docs/contracts/ts/core.d.ts`,
  `docs/components/http.md` (new HTTP-REQ), `cloudflare.md`, `local.md`, decision log (report-only
  rollout), `skill/reference/pages-and-headers.md`, `skill/examples/` (new page-and-headers example),
  `apps/reference` (a `headers` entry).
- **Overlaps:** `cli/dev/runtime.ts`, `build/build.ts`, `settings.ts`, `pages-and-headers.md` with
  WP-02 (sequenced: WP-14 starts after WP-02 merged); `build.ts` with WP-09 (different function);
  `core/public.ts` (one field); `http/runtime.ts` with WP-02 (reserved paths, already merged).
- **Depends on:** WP-01, WP-02. Blocks WP-19.
- **Acceptance evidence:** unit tests red first for the default set, route-set header precedence,
  `headers` option merge/override/remove, build-time refusal of forbidden and unknown headers,
  `_headers` file content; integration on workerd and Vite dev: Worker responses, shell and a static
  asset all carry the defaults with CSP report-only; Cloud evidence on a `test-` stage that assets and
  the shell get the `_headers` values without waking the Worker (Where = Cloud); e2e-api: headers on
  an API route, a page route, the shell and an asset; one e2e-ui test that the report-only policy does
  not block the template's own page; scenario added; **fuzz target**: the `headers` option's path
  pattern matcher (fixed seed, small run).

### WP-15

**Auth mode, app-verified sign-in, sign-in protections on the real origin.** Wave 2. Size L.
- **Items:** PL-06 (`defineApp({ auth })` with today's default and `"none"`: no `/api/auth/*` routes,
  no mock, no auth-app binding, no callback registration or preflight on deploy, `c.var.user` always
  anonymous, forgery check still on unsafe methods; reserved paths per mode), PL-07 (b) (session API,
  e.g. `c.var.session.signIn({ id, level })`/`signOut()`, issuing the framework's signed session after
  the app verified credentials; cookie, lifetime, levels, `requireUser`/`requireAdmin` unchanged;
  `createTestApp().as()` and the mock keep working; admin list owned by the app), PL-08 (forgery check
  and forced `no-store` on the app's sign-in routes, compared to the canonical origin from PL-17).
  G3: Q3-02 (b) + (c); latest pair comment: all in rc03. SK-08 (auth mode, app-verified sign-in, no
  sign-in; `owner-tasks.md` §6–7), SK-05 sign-in row, SK-19 sign-in example. Pair P-03
  (`ca-qsy.2.2.14`).
- **Files:** `packages/framework/src/auth/*` (`runtime.ts`, `session.ts`, `login-provider.ts`,
  `mock.ts`, `public.ts`, `levels.ts`, `cookies.ts`), `core/assemble.ts` (conditional auth mount),
  `core/public.ts` (`auth` option), `http/runtime.ts` (forgery check on flagged routes),
  `provision/cloudflare/target.ts` (callback registration and preflight per mode), `provision/core/deploy.ts`
  (preflight), `testing/test-app.ts`, `docs/contracts/ts/auth.d.ts`, `core.d.ts`, `testing.d.ts`,
  `docs/components/auth.md` (AUTH-REQ-001..009), `provisioning.md`, `docs/spec/system-spec.md`
  (SYS-REQ amendment), decision log (DEC-0028/0067/0690 amended), `skill/reference/current-user.md`,
  `owner-tasks.md`, `apps/reference` (an app-verified sign-in use).
- **Overlaps:** `target.ts` with WP-16 (merge order WP-15 then WP-16; WP-15 owns "whether", WP-16
  owns "which URL"); `assemble.ts` with WP-02/WP-08 (merged before); `test-app.ts` with WP-08/WP-09
  (member-local); `auth/runtime.ts` with WP-08 (only the `now` source); `owner-tasks.md` within
  WP-01's freed room.
- **Depends on:** WP-01, WP-02 (PL-17 canonical origin, assemble/reserved paths), WP-08 (test-app
  clock wiring, to avoid a three-way edit). Blocks WP-19.
- **Acceptance evidence:** unit tests red first for each mode's registration (nothing unused
  registered under `"none"`), session issue/clear, levels, guards, forgery check and `no-store` on
  flagged routes against the canonical origin; integration on workerd with real D1/SQLite and PGlite
  and the pinned mock-oauth2-server for the default mode; Cloud evidence on a `test-` stage that
  deploy with `"none"` registers no callback and that app-verified sign-in works on the deployed origin
  (Where = Cloud); e2e-api: no-auth app (no auth routes, unsafe cross-origin refused), app-verified
  sign-in/out, level checks, expired session; one e2e-ui test for the cookie in the browser;
  scenarios added; **fuzz targets**: existing `signing` and `return-to` targets re-run, plus the
  session API's input validation (fixed seed).

### WP-16

**Per-stage custom domains and page-altering zone features.** Wave 2. Size L.
- **Items:** PL-15 (`config/cloudflare/<stage>.json` lists domains and one canonical; deploy attaches
  them as Worker custom domains in the SST program on every deploy, data-copy deploys included;
  `FRAMEWORK_PUBLIC_ORIGIN` and the auth callback follow the canonical domain; `remove` detaches;
  `cloudflare-setup`'s token template gains opt-in zone scopes; Q3-12 (a), reverses DEC-0073), PL-16
  (zone HTML-altering settings read on attach and each deploy and reported as warnings with the fix;
  the optional opt-in "turn them off" config only per OQ-3). SK-10 `framework.domains`, SK-11 public
  origin section and "Custom domains", SK-08 "custom domain must be declared" limit, SK-05 domains
  row, SK-17 owner-tasks token scopes. Pair P-07 (`ca-qsy.2.2.18`).
- **Files:** `packages/framework/src/provision/cloudflare/sst.ts`, `names.ts`, `target.ts`,
  `token-policies.ts`, `permissions.ts`, `cloudflare-setup.ts`/`setup-steps.ts` (token template),
  `provision/core/deploy.ts`, `remove.ts`, `targets/cloudflare/bindings.ts`, `config/*` stage-config
  loading, `docs/contracts/schemas/stage-config.schema.json`, `docs/components/cloudflare.md`,
  `provisioning.md`, `config.md`, decision log (DEC-0073 reversed), `skill/reference/configuration.md`,
  `deploying.md`, `current-user.md`, `owner-tasks.md`, `skill/templates/production-stage.json`
  (stays valid without domains).
- **Overlaps:** `target.ts` with WP-15 (merge after WP-15); `sst.ts` with WP-09 and WP-17 (different
  functions); `deploy.ts` with WP-17: whichever merges second adds the domain lines to deploy output and
  its JSON result; `stage-config.schema.json` with WP-09 (different key); token/setup code with WP-13
  (merged before).
- **Depends on:** WP-01, WP-02 (PL-17), WP-13. Blocks WP-19.
- **Acceptance evidence:** unit tests red first for stage-config validation (one canonical, valid
  hostnames), origin selection, token scope additions only when domains are declared, zone-setting
  warnings; integration against the fake Cloudflare APIs for attach/keep/detach (not evidence for the
  Cloud criteria); Cloud evidence on a `test-` stage with a test zone: attach, data-copy deploy keeps
  the domain, `remove` detaches, sign-in callback on the canonical domain (Where = Cloud; owner
  supplies the test zone, see OQ-4); e2e (CLI/API): deploy with a domain, the app answers on it,
  `publicOrigin` names it, warnings printed for an altering zone setting; scenario added.

### WP-17

**Machine-readable outcomes, complete output, foreign warnings and deprecations.** Wave 2. Size M-L.
- **Items:** PL-13 (`--json` (or a result file) for `deploy`, `remove`, `smoke`, `secrets`, `verify`:
  one JSON object on stdout with `status`, `step`, stable reason codes such as `missing-secrets` with
  names, created resource names, evidence path; human text to stderr; schema under
  `docs/contracts/schemas/`), PL-32 (deploy prints the Worker name and every created resource; smoke
  prints the evidence file's absolute path, location unchanged, Q3-18 (a)), PL-33 (SST/wrangler output
  labelled or suppressed, the experimental proxy warning suppressed in children; dependency audit:
  update or override deprecated transitive packages, record any that remain). SK-11 output lines and
  `--json`, SK-09 `missing-secrets`, SK-17 troubleshooting (tool prefix note, reason codes). Pair P-17
  (`ca-qsy.2.2.28`), P-05 (PL-13 part).
- **Files:** `packages/framework/src/provision/core/output.ts`, `deploy.ts`, `remove.ts`,
  `cli/commands/smoke.ts`, `secrets*.ts`, `verify.ts`, `cli/io.ts`, `cli/args.ts`, `cli/main.ts`
  (shared `--json` flag), the child-process runner in `provision/cloudflare/sst.ts`/`environment.ts`,
  root `package.json`/`package-lock.json` (`overrides`), new schema in `docs/contracts/schemas/`,
  `docs/components/cli.md`, `provisioning.md`, decision log, `skill/reference/deploying.md`,
  `secrets.md`, `troubleshooting.md`.
- **Overlaps:** `deploy.ts` with WP-05 (merged before) and WP-16 (second to merge adds domain lines);
  `smoke.ts` with WP-12 (merged before); `verify.ts` with WP-06 (merged before); `sst.ts` with WP-09,
  WP-16 (different functions); `cli/main.ts` with WP-11 (merged before); `package-lock.json` with any
  WP adding a dependency (regenerate on rebase).
- **Depends on:** WP-01, WP-05, WP-06, WP-11, WP-12.
- **Acceptance evidence:** unit tests red first for each command's JSON result (success, each failure
  step, `missing-secrets` names), stdout/stderr split, output lines, child-output labelling; schema
  validation test of every emitted object; integration against the local target and the fake
  Cloudflare API; Cloud evidence on a `test-` stage for deploy/remove/smoke `--json` and the output
  lines (Where = Cloud); e2e (CLI): a scripted deploy reading the JSON, a missing-secret failure read by
  reason code; `npm install` of a created app shows no deprecation warnings, or the PR lists the
  remaining upstream ones; scenarios added; once-green output assertions changed listed as
  `behaviour-changed` (PL-32/PL-33).

### WP-18

**Read-only readiness check, one explicit setup, no direct wrangler instructions.** Wave 2. Size M-L.
- **Items:** PL-38 (`doctor` or `version-check --ready`: dependencies, Node in range (from WP-10),
  declared local secrets present (from WP-05), a launchable browser or override (from WP-07), cloud
  credentials by source, proxy state (from WP-11), app-declared read-only checks; each miss names the
  setup request that fixes it; template ships a session-start hook/instruction that runs it), PL-39
  (`setup` built on `runLocalSetup`: install, fill declared local secrets, app setup steps; anything
  outside the app (browser install, global tools) listed separately and run only with its own
  confirmation flag; idempotent), PL-40 (framework commands or documented `npm exec --no -- wrangler`
  for `wrangler tail` and the D1 commands; **the shape waits for OQ-5**; the rest of WP-18 does not).
  SK-03 readiness as first step, SK-11 wrangler lines, SK-17 setup/readiness/wrangler, SK-05 fresh
  checkout row. Pairs P-22 (`ca-qsy.2.2.33`), P-05 (PL-38/39 part), P-13 (PL-38 part), P-20 (PL-38
  part).
- **Files:** new `packages/framework/src/cli/commands/doctor.ts` (or `version-check.ts`), new
  `cli/commands/setup.ts`, `provision/core/local-setup.ts`, `cli/wiring.ts`, PL-40 commands (e.g.
  `cli/commands/logs.ts`) if OQ-5 says wrap, `core/public.ts` or `package.json` convention for app
  checks, `apps/template` (session-start hook or agent instruction, `package.json` scripts),
  `packages/create-prototype-app` (copies the hook), `docs/components/cli.md`, `setup.md`, decision log,
  `skill/SKILL.md` (first step), `skill/reference/local-development.md`, `troubleshooting.md`,
  `deploying.md`.
- **Overlaps:** `local-setup.ts` with WP-05 (merged before); `version-check.ts` with WP-10 (merged
  before); template `package.json` with WP-06/WP-10 (merged before); `deploying.md` with WP-16/WP-17
  (section-local); router first-step line (only WP-18).
- **Depends on:** WP-01, WP-05, WP-07, WP-10, WP-11.
- **Acceptance evidence:** unit tests red first for each readiness check (present/missing, by source,
  never a value printed) and for setup's idempotence and confirmation flags; a test that readiness
  changes nothing (file system snapshot before/after); integration in a real created app on the file
  system; e2e (CLI): fresh checkout → readiness lists misses → `setup` → readiness clean; browser
  install refused without its flag; scenario added; rule-10 statement if the skill's first step or
  "Done means" wording changes.

### WP-19

**Stage contract description.** Wave 3. Size S-M.
- **Items:** PL-31 (`describe --target <t> --stage <s> [--json]`: public origin(s), framework
  reserved paths, app routes and methods (from build-time route introspection), default and app-set
  headers, auth mode, schedules if WP-09 exposes them; from the build plus stage state, no live call).
  SK-16 `describe` section, SK-05 probe row text. Pair P-16 (`ca-qsy.2.2.27`, with WP-12).
- **Files:** new `packages/framework/src/cli/commands/describe.ts`, `cli/wiring.ts`,
  `build/inspect.ts` (route introspection), `docs/components/cli.md`, `build.md` or `core.md`,
  decision log, `skill/reference/testing/probe.md`.
- **Overlaps:** `build/inspect.ts` (only WP-19); `probe.md` with WP-12 (merged before).
- **Depends on:** WP-01, WP-02, WP-09, WP-12, WP-14, WP-15, WP-16 (it describes what they add). If
  WP-17 has merged, its `--json` convention is reused.
- **Acceptance evidence:** unit tests red first for introspection of `/api` routes, routes outside
  `/api`, reserved paths per auth mode, headers (defaults and app-set), domains; integration on a built
  reference app; e2e (CLI): `describe` local and on a `test-` stage, `--json` validated against its
  schema; scenario added.

---

## Wave schedule

| Wave | WPs (run in parallel, each in its own worktree) | Starts when |
|---|---|---|
| 0 | WP-01 skill foundation | now |
| 1 | WP-02 routing · WP-03 checks · WP-04 errors · WP-05 secrets · WP-06 test-loop · WP-07 e2e-config · WP-08 test-controls · WP-09 schedules · WP-10 starter · WP-11 proxy · WP-12 probe · WP-13 admin-setup | WP-01 merged |
| 2 | WP-14 headers (after WP-02) · WP-15 auth (after WP-02, WP-08) · WP-16 domains (after WP-02, WP-13) · WP-17 output (after WP-05, WP-06, WP-11, WP-12) · WP-18 readiness (after WP-05, WP-07, WP-10, WP-11) | each as soon as its own dependencies have merged (not the whole of wave 1) |
| 3 | WP-19 describe | WP-02, WP-09, WP-12, WP-14, WP-15, WP-16 merged |
| release | `ca-cvw.16` cut and publish 0.2.0-rc03 (RELEASING.md "Release candidates", npm `next`), then `ca-cvw.6` live pass | every WP merged and every pair/bug bead closed |

**Merge order inside a wave** where files overlap (the later one rebases): wave 1: WP-08 before
WP-02 if both are ready (smaller change to `assemble.ts`); WP-03 before WP-07 (public-subpath
list). Wave 2: WP-15 before WP-16 (`target.ts`); WP-17 and WP-16, whichever is first, the other adds
the domain output lines.

**Critical path:** WP-01 (S) → WP-02 (L) → WP-15 or WP-16 (L) → WP-19 (S-M) → release. Every other
WP finishes inside that span.

**After rc03 (not in this plan):** the switch of the default CSP from report-only to enforced, in a
later 0.2.0 candidate before the final (OQ-1); PL-28 (`ca-cbp.11`); PL-35 (b) (`ca-cbp.12`).

---

## Owner questions

- **OQ-1. Where does the CSP enforcement switch go?** Q3-16 (b) says report-only in rc03 and enforced
  by 0.2.0 final, and RELEASING.md "Promote to final" allows no change between the last candidate and
  the final. So enforcement needs its own candidate (rc04 or later). Planned around: WP-14 ships
  report-only with the switch as a single flag; no bead created for the switch. Should a bead for
  it be filed (e.g. under the 0.2.0 final release `ca-3aa`)?
- **OQ-2. Does report-only cover the framing headers too?** Q3-16 names "the default CSP". PL-04's
  set also has `X-Frame-Options: DENY` (and `frame-ancestors 'none'` inside the CSP), which would
  break deliberately framed apps at once if enforced in rc03. Planned around: WP-14 makes
  `X-Frame-Options` part of the same switch so either answer is a one-line change; the PR ships
  whatever the owner answers.
- **OQ-3. PL-16's opt-in "turn the zone features off" config:** the approved plan marks it optional.
  Planned around: WP-16 builds the warnings; the opt-in config is built only if the owner says so.
- **OQ-4. A Cloudflare zone for the custom-domain Cloud tests (WP-16):** Cloud evidence needs a test
  zone in the test account. Which zone or domain may the tests use?
- **OQ-5. PL-40: wrap or document?** The plan allows either framework commands (e.g. `logs --tail`
  and a database command, size M) or documenting `npm exec --no -- wrangler …` with the reason (size S).
  Planned around: WP-18's PL-40 part waits for the answer; the rest of WP-18 proceeds.
