# Step 2 review, cycle 2 (2.R2)

Fresh review of `02-requirements/` (dispositions.md, P-01..P-22, spec-side-notes.md,
coverage-check.md) against `01-topics/` (topic-list.md, T-01..T-36; sources-index.md as needed),
with spot checks in `sources/` and, where a pair cites a framework rule, in `skill/`. Base:
origin/main `164df559`. Criteria: `feedback-ingestion.md` "Before starting" (goal statement,
neutrality), "Severity", Step 2 "Extra rules for judging [framework]" and "Review criteria
(step 2)". The artifacts were not edited. `reviews/cycle-1.md` was read only after this review was
finished, to check its findings were fixed (see the last section).

## What was checked and found sound

- **Every topic accounted for:** 36 of 36 rows in `dispositions.md` (22 accepted, 4 merged,
  10 rejected), each with a reason; the pair index matches the pair files' Trace lines. No pair
  Trace line changed since the 2.4 script run (`git diff dff2226a..164df559`), so the coverage
  check still holds.
- **Faithful problem statements:** each pair's statement was compared with its topic file(s);
  quotes and attributions hold, apart from R2.2-03.
- **Requirement level:** requirements say what the framework must allow or guarantee, not how;
  P-12 requirement 1 now leaves the criteria open; P-22 keeps the owner's chosen design (F53) at
  requirement level.
- **Neutrality:** no requirement names the conference planner's paths, keys or data; every pair
  argues for a class of apps (one thin argument: R2.2-04).
- **Spec feedback never the sole source:** every requirement rests on F, FI, FF retrospective, KD
  or DP units. Spec-only asks (refuse to start, config changeable without a redeploy, restart
  checks, per-test notices) are kept as illustration only (Q2-c), consistently in P-05 and P-15.
  T-27 (spec-only) is correctly merged as support only.
- **Guarantee conflicts:** P-03, P-04, P-09, P-10, P-12, P-13, P-14, P-20 state their conflict
  and leave it to G3; the list agrees in `dispositions.md`, `coverage-check.md` and the pair files.
  Two further possible conflicts are not stated (R2.2-01, R2.2-02).
- **Rejections and spec-side notes:** T-10's rejection is sound against the goal statement (the
  rules forced no deviation from the spec; the source calls them defensible), and Q2-a offers the
  alternative. T-28 is correctly left without a pair. T-29..T-36: each note's Trace equals the
  topic's SRC list, each note is a faithful one-line summary, and the framework-side
  cross-references (P-15, P-16, P-07, P-11, P-01/P-02/P-04/P-05/P-06/P-15) are correct.

## Findings

### R2.2-01 MINOR: P-01 requirement 2 may conflict with hard rule 2, which the pair doesn't mention

- **Artifact:** `P-01-routes-and-page-status-at-any-path.md`, Justification (second paragraph);
  `dispositions.md` Counts ("Possible G3").
- **Evidence:** requirement 2: "An app can answer a browser navigation (a page request) with a
  status, headers and body of its choosing"; the problem statement names "a server-rendered page
  that must answer with a status such as 403". The Justification says "No feedback item asks to
  remove a framework guarantee" and names only the `/api` confinement as a possible G3. The
  sources name the framework's raw-HTML protection as one of its guarantees: "the framework is
  otherwise very security-minded (no-raw-html, forgery check, redaction)" (F15, SRC-15, in T-02);
  "for a framework this careful about XSS elsewhere (no-raw-html, …)" (SRC-56). `skill/SKILL.md`
  hard rule 2: "Never insert user text as HTML. Build elements and set `textContent`; no
  `innerHTML` or other raw-HTML sinks." Server-rendered HTML bodies are outside that mechanism.
- **Suggested correction:** add to P-01's possible-G3 paragraph that server-rendered page bodies
  may touch hard rule 2 (no raw-HTML sinks), for step 3 to establish; mention it in the
  `dispositions.md` "Possible G3" line.

### R2.2-02 MINOR: P-19 says "no conflict" without considering the framework's own resource names

- **Artifact:** `P-19-starter-naming.md`, Requirement 1 and the last Justification paragraph.
- **Evidence:** requirement 1 allows dashes "unless a target platform's resource naming forbids
  it"; Justification: "No conflict with a framework guarantee." The sources show the framework
  builds resource names by joining the app and stage names with dashes: the Worker is
  "`<app>-<stage>` (`cloudapptest-prod`)" (F37, SRC-37), the database
  "`cloudapptest-test-cat1-db-1`" (F43, SRC-43); stage names themselves contain dashes
  (`test-cat1`). With dashes allowed in app names, `<app>-<stage>` names are no longer
  unambiguous, which may be the reason the builder could not find ("Uncertain whether there is a
  reason (D1/KV naming?)", SRC-03). The requirement's condition covers only platform limits, not
  the framework's own naming scheme.
- **Suggested correction:** widen requirement 1's condition to "unless the platform or the
  framework's own resource naming requires it", and list P-19 as a possible G3 (step 3 to
  establish whether unambiguous resource names are a guarantee), as was done for P-01.

### R2.2-03 MINOR: P-14 attributes a skill quotation to SRC-31 and SRC-64, which don't contain it

- **Artifact:** `P-14-e2e-ui-device-class-and-test-mix.md`, Justification (conflict paragraph).
- **Evidence:** "e2e-ui tests are 'at most a few per flow; every other case of the flow is an API
  test' (`skill/reference/testing/e2e.md`, quoted in SRC-31 and SRC-64)". SRC-31 quotes only "a
  few per flow" (F31: "the skill says e2e-ui should be only 'a few per flow'"); SRC-64 only "a
  few" ("mostly API e2e tests and 'a few' UI tests"). The full sentence is in the framework's own
  `skill/reference/testing/e2e.md` line 14, not in the sources.
- **Suggested correction:** "(`skill/reference/testing/e2e.md`; the sources quote 'a few per
  flow', SRC-31, and 'a few', SRC-64)".

### R2.2-04 MINOR: P-16 requirement 2 is justified by feasibility, not by a class of apps

- **Artifact:** `P-16-checking-deployed-production-stage.md`, Justification.
- **Evidence:** "Requirement 2 is chosen because the route, header and origin knowledge exists in
  the framework already and was the bulk of the hand-written kit (SRC-46)." That says the
  framework *can* describe the contract and that this build's acceptance kit needed it; it doesn't
  say which class of apps needs a framework-produced description of a deployed stage's observable
  contract. The general argument in the first sentence ("confirm production is up", "monitoring")
  supports requirement 1, not requirement 2. The neutrality rule requires every change to be
  justified for a class of apps.
- **Suggested correction:** name the class that needs requirement 2 (for example apps checked by
  outside testers, security scanners or API consumers who don't have the source), or narrow
  requirement 2 to documenting what the framework adds to every deployed stage (reserved paths,
  default headers, public origin).

### R2.2-05 MINOR: P-17's problem includes install-time deprecation notices that no requirement covers

- **Artifact:** `P-17-command-output.md`, Problem statement (last sentence) and requirement 3.
- **Evidence:** problem: "the output carries warnings that aren't about the user's work:
  dependency deprecation notices on install, …" (SRC-05: "`@esbuild-kit/esm-loader@2.6.5: Merged
  into tsx` … Probably transitive via drizzle-kit"). Requirement 3 covers only "Warnings from
  tools the framework runs on the user's behalf"; `npm install` / `npm ci` is run by the user, and
  the notices come from the framework's dependency tree, not from a command it runs.
- **Suggested correction:** add to requirement 3 (or a new requirement) that installing the
  framework doesn't print deprecation warnings from its own dependencies, or say in the
  Justification that F5 is noted but not adopted (cosmetic, per the source).

### R2.2-06 MINOR: T-28's "kept in the pairs" claim is still inexact

- **Artifact:** `dispositions.md`, T-28 row; `P-17-command-output.md` requirement 4;
  `P-04-app-error-responses.md`; `P-11-fast-test-loop-consistent-with-gate.md`.
- **Evidence:** T-28 row: "Pairs whose requirements touch a positive state it as something to keep
  (P-11 dual dialect, P-17 clear setup/deploy/smoke/remove messages, …)". P-17 requirement 4
  keeps only "messages that say exactly what to do next, and credentials reported by source, never
  by value"; nothing keeps smoke's named passes and evidence file (F35) or remove's clean result
  (F43). Two pairs that change an area with a recorded positive don't keep it: P-04 changes error
  handling but doesn't keep F21 ("handlers can set any status/body/headers …; nothing rewrites
  responses", SRC-21, cited only as a fact in its problem statement); P-11 changes the test loop
  but doesn't keep F13's "works out of the box … with no setup … Postgres runs in-process with no
  Docker" (SRC-13).
- **Suggested correction:** in P-17 requirement 4 add smoke's named results with evidence and
  remove's clean result, or narrow the T-28 row to what P-17 keeps; add a keep sentence to P-04
  (F21: responses a handler returns are not rewritten) and to P-11 requirement 3 (`verify` needs no
  setup or external database), or drop the general claim from the T-28 row.

### R2.2-07 MINOR: P-06 cites DP §4 for requirement 3, which is about local and test triggering

- **Artifact:** `P-06-scheduled-jobs.md`, Justification.
- **Evidence:** "requirement 3 is chosen because scheduled work must be reachable without the
  schedule: … and a public tester could not run the scheduled refresh at all (SRC-87)".
  Requirement 3 is "Scheduled work can be triggered and tested locally and with the framework's
  test tools". SRC-87 is about the live production stage ("BLOCKED, no admin / no test hooks"),
  which requirement 3 doesn't reach and which P-15 requirement 4 and P-16 requirement 1 keep
  closed to test-only access. Read as written, it suggests requirement 3 should let a public
  tester trigger the job in production.
- **Suggested correction:** keep SRC-71 (function and manual admin trigger only) as the reason;
  either drop SRC-87 here or say it shows the cost in production, which requirement 3 doesn't
  address.

### R2.2-08 MINOR: the 2.F1 fix record that cycle 1 points to doesn't exist

- **Artifact:** `reviews/cycle-1.md`; bead `ca-qsy.2.2.6` notes.
- **Evidence:** commit `57006a6a` says "Outcomes recorded in reviews/cycle-1.md Fixes", and the
  bead's note reads "file: …/reviews/cycle-1.md @ 57006a6a… (Fixes section)". `57006a6a` doesn't
  touch `cycle-1.md` (`git show 57006a6a --stat`), and the file on `164df559` ends at "Totals"
  with no Fixes section. The procedure says the fix task records in the review file how each
  finding was resolved or why it was left; the G2 packet will need it.
- **Suggested correction:** in the 2.F2 fix, add the missing "Fixes (2.F1)" section to
  `cycle-1.md` (all 12 were applied, see below) and correct the provenance note.

## Cycle 1 findings: were they fixed?

Checked against `164df559` after this review was finished.

| Finding | Fixed? | Where |
|---|---|---|
| R2.1-01 MAJOR (P-14 G3 conflict) | yes | P-14 conflict paragraph; `dispositions.md` T-17 row and Counts; `coverage-check.md` |
| R2.1-02 (P-22 app-specific steps) | yes | P-22 requirement 6 and Justification |
| R2.1-03 (P-15 overstated T-27 coverage) | yes | P-15 Justification |
| R2.1-04 (P-15 title) | yes | P-15 title and pair index |
| R2.1-05 (P-15 keep F24) | yes | P-15 problem statement and Justification |
| R2.1-06 (P-06 req 3 grounded in spec feedback) | yes | now SRC-71 and SRC-87 (but see R2.2-07) |
| R2.1-07 (P-07 req 3 source) | yes | SRC-50 quoted |
| R2.1-08 (P-11 "offline") | yes | dropped |
| R2.1-09 (P-02 attribution) | yes | SRC-104 (advisory) cited |
| R2.1-10 (P-12 criterion) | yes | requirement 1 "under stated criteria" |
| R2.1-11 (P-01 possible G3 untracked) | yes | `dispositions.md` and `coverage-check.md` "Possible G3" |
| R2.1-12 (P-16 F45 qualification) | yes | "not the framework's fault" kept |

All 12 are fixed in the artifacts; only the record of the fixes is missing (R2.2-08).

## Totals

- MAJOR: 0
- MINOR: 8 (R2.2-01 … R2.2-08)
- Total: 8

## Fixes (2.F2)

Each finding was checked against the topics and sources before it was fixed (F3, F5, F15, F21,
F37, F43 in `sources/framework-feedback.md`; DP §4 in `sources/deployment-profile.md`; hard rule 2
in `skill/SKILL.md`; `skill/reference/testing/e2e.md` line 14). All 8 are valid and were fixed;
none was rejected. No pair's Trace line changed (see `coverage-check.md`, 2.F2 update). The two
new possible conflicts are stated, not settled, and are in the G3 lists of `dispositions.md`
(Counts) and `coverage-check.md`.

| Finding | Outcome | Change |
|---|---|---|
| R2.2-01 | fixed | P-01 Justification: second possible G3 item, hard rule 2 (no raw-HTML sinks) and server-rendered page bodies, citing F15/SRC-15 and SRC-56 (T-02) as cross-references. `dispositions.md` Possible G3 line and `coverage-check.md` updated. |
| R2.2-02 | fixed | P-19 requirement 1: condition widened to "the target platform's or the framework's own resource naming"; "No conflict" replaced by a possible-conflict paragraph (`<app>-<stage>` names; SRC-37, SRC-43, SRC-03), for step 3 to establish. `dispositions.md` T-22 row and Possible G3 line, `coverage-check.md` updated. |
| R2.2-03 | fixed | P-14 conflict paragraph: the full sentence is attributed to `skill/reference/testing/e2e.md`; the sources quote "a few per flow" (SRC-31) and "a few" (SRC-64). |
| R2.2-04 | fixed | P-16 Justification: requirement 2 now names its class (apps checked by people without the source: outside acceptance testers, security reviewers, API consumers) and why only the framework knows the part it adds to every stage. Requirement text unchanged. |
| R2.2-05 | fixed | P-17: new requirement 5 (installing the framework prints no deprecation warnings from its own dependencies); Justification notes the source calls F5 cosmetic. |
| R2.2-06 | fixed | P-17 requirement 4 adds smoke's named results with an evidence file and remove's clean result; P-04 Justification keeps F21 (returned responses are not rewritten); P-11 requirement 3 and Justification keep `verify` working with no setup or external database (F13). `dispositions.md` T-28 row lists these keeps. |
| R2.2-07 | fixed | P-06 Justification: requirement 3 rests on SRC-71; SRC-87 now only shows the cost in production, which requirement 3 doesn't address (production stays closed to test-only access; P-15 requirement 4, P-16 requirement 1). |
| R2.2-08 | fixed | `cycle-1.md`: "Fixes (2.F1)" section added, reconstructed from `57006a6a`'s diff, one outcome per R2.1-xx (12 fixed, 0 rejected). Correction note appended to bead `ca-qsy.2.2.6`. |
