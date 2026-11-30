# Step 2 review, cycle 1 (2.R1)

Fresh review of `02-requirements/` (dispositions.md, P-01..P-22, spec-side-notes.md,
coverage-check.md) against `01-topics/` (T-01..T-36, sources-index.md), with spot checks in
`sources/`. Base: origin/main `86201a5b`. Criteria: `feedback-ingestion.md` "Before starting"
(goal statement, neutrality), "Severity", Step 2 "Extra rules for judging [framework]" and
"Review criteria (step 2)". The artifacts were not edited.

## What was checked and found sound

- **Every topic accounted for:** 36 of 36 rows in `dispositions.md`; 22 accepted, 4 merged,
  10 rejected, each with a reason. Pair traces match their topics' SRC lists (checked by hand for
  the multi-topic pairs P-10, P-11, P-15, P-17, and for P-13).
- **Spec feedback never the sole source:** every pair rests on F/FI/FF-retro/KD/DP units; spec
  units are marked "supporting (advisory)". T-27 (spec-only) is correctly merged as support only.
- **Spec-side notes:** T-29..T-36 traces match the topic files exactly; notes are faithful
  one-line summaries; framework-side cross-references are correct.
- **Neutrality:** requirements are stated for classes of apps; no requirement names the
  conference planner's paths, keys or data.
- **Guarantee conflicts:** P-03, P-04, P-09, P-10, P-12, P-13, P-20 state the conflict and leave
  it to G3 without settling it. ("Hard rule 5 pins `@playwright/test`" in P-13 is not in the
  sources but matches `skill/SKILL.md` hard rule 5.)

## Findings

### R2.1-01 MAJOR: P-14 says "no conflict" although it relaxes a framework testing rule and touches a gate file

- **Artifact:** `P-14-e2e-ui-device-class-and-test-mix.md`, Justification (last paragraph);
  `dispositions.md` Counts (G3 list); `coverage-check.md` totals.
- **Evidence:** P-14: "No conflict with a framework guarantee." Requirement 2: "The testing
  guidance accommodates apps whose acceptance is mostly browser-level, without treating a UI-heavy
  suite as a departure from the skill." The skill rule being relaxed is explicit
  (`skill/reference/testing/e2e.md` "## API first, a few UI tests": e2e-ui "At most a few per
  flow; every other case of the flow is an API test"; T-17/SRC-31: "the skill says e2e-ui should
  be only 'a few per flow'"). T-17's forced compromise was itself an edit of the e2e-ui project
  ("I switched the project to `devices["iPhone 13"]`", SRC-31), i.e. of `playwright.config.ts`,
  which P-13 (from SRC-30, "That's a gate-file change") treats as a guarantee. P-12 treats a
  comparable skill rule (the failure procedure) as a G3 conflict, so the pairs are inconsistent
  and G3 would not see this one.
- **Suggested correction:** add a "Conflict with a framework guarantee (for G3, not settled
  here)" paragraph to P-14: requirement 2 relaxes the API-first test model (state what it
  protects, e.g. suite speed and stability, `verify` needing no browser) and requirement 1 touches
  the e2e-ui project in a gate file; G3 decides. Add P-14 to the G3 lists in `dispositions.md`
  (T-17 row and Counts) and `coverage-check.md`.

### R2.1-02 MINOR: P-22 requirements drop the app-specific part of the owner's design

- **Artifact:** `P-22-fresh-checkout-readiness.md`, Requirement-level improvements and
  Justification.
- **Evidence:** the problem statement lists "start any app-specific local services", and F53
  item 1 (T-26/SRC-53) checks "for this app's local mode, whether the feed server can start";
  F52 step 5 is an app-specific step. Requirement 2 covers only "everything the framework knows the
  app needs", yet the Justification says "Requirements 1–3 state the owner's chosen design (SRC-53)
  at requirement level".
- **Suggested correction:** add a requirement that an app can add its own readiness checks and
  setup steps to the framework's check and setup (under the same no-side-effect and
  explicit-request rules), or state why that part is excluded.

### R2.1-03 MINOR: P-15 overstates what requirements 1–3 cover for T-27

- **Artifact:** `P-15-test-control-time-upstreams-state.md`, Justification.
- **Evidence:** "its only framework consequence, that tests need values to vary without a
  redeploy, is covered by requirements 1–3." Requirements 1–3 cover time, outbound HTTP and stored
  state. The notices override (S20/SRC-113, "this framework's config is fixed per deploy", T-27's
  forced compromise) is a per-test configuration value, which none of them covers and which Q2-c
  explicitly does not adopt.
- **Suggested correction:** say that T-27's clock point is covered by requirement 1 and its
  per-test configuration point (notices) is not adopted (Q2-c), instead of claiming full coverage.

### R2.1-04 MINOR: P-15 title promises restarts, which the pair does not adopt

- **Artifact:** `P-15-test-control-time-upstreams-state.md` title; `dispositions.md` Pair index.
- **Evidence:** title "Test control of time, upstreams, state and restarts"; the Justification
  says restart checking "is not a requirement here (Q2-c)".
- **Suggested correction:** drop "and restarts" from the title (both places).

### R2.1-05 MINOR: T-28 disposition names a "keep" that P-15 does not state

- **Artifact:** `dispositions.md`, T-28 row.
- **Evidence:** "Pairs whose requirements touch a positive state it as something to keep (P-11
  dual dialect, P-17 …, P-15 fast in-process test apps, P-19 …)". P-15 mentions F24 only in its
  problem statement; no requirement or justification sentence keeps it (unlike P-11 req 3, P-17
  req 4, P-19 req 3).
- **Suggested correction:** add to P-15 that the new controls keep in-process test apps fast
  (SRC-24), or remove P-15 from the T-28 list.

### R2.1-06 MINOR: P-06 requirement 3 is justified by spec feedback, inconsistent with Q2-c

- **Artifact:** `P-06-scheduled-jobs.md`, Justification.
- **Evidence:** "requirement 3 because a schedule that can't be exercised in tests leaves the
  same gap (S12 calls the scheduler test "trivially true"; supporting only)". No primary unit in
  T-06 asks for testable schedules; Q2-c declines other requirements that rest on spec feedback
  alone.
- **Suggested correction:** ground requirement 3 in a primary or framework source (FI-3/SRC-71:
  the function and a manual admin trigger exist; DP §4/SRC-87: a tester cannot run the scheduled
  refresh; the framework's own testing rules), or list it under Q2-c.

### R2.1-07 MINOR: P-07 requirement 3 cites the advisory source instead of the primary one

- **Artifact:** `P-07-per-stage-custom-domains.md`, Justification.
- **Evidence:** "Requirement 3 is chosen because what users receive is a property of the whole
  delivery chain (S38, supporting only)". The primary F50 (SRC-50) proposes it directly: "A
  framework-managed custom domain could check or disable such zone features (Web Analytics
  auto-install, Rocket Loader, email obfuscation and similar HTML rewriting) as part of deploy."
- **Suggested correction:** give SRC-50 as the reason for requirement 3; keep S38 as support.

### R2.1-08 MINOR: P-11 attributes "offline" to F13

- **Artifact:** `P-11-fast-test-loop-consistent-with-gate.md`, Problem statement (last sentence).
- **Evidence:** "baseline `verify` worked offline with no setup (SRC-13)". F13 says "works out
  of the box in this sandbox … All green with no setup"; "offline" appears only in the FF
  retrospective's positives list (SRC-66, "`verify` that works offline with an in-process
  Postgres"), which is not in T-14.
- **Suggested correction:** drop "offline", or cite SRC-66.

### R2.1-09 MINOR: P-02 attributes "set by app middleware" to KD-2

- **Artifact:** `P-02-security-headers-on-every-response.md`, Problem statement (last sentence).
- **Evidence:** "Responses under `/api` can carry headers set by app middleware (SRC-80)."
  KD-2 (SRC-80) says only "`/api/*` responses do carry all four §11.2 headers exactly"; "(set by
  app middleware)" is S11 (SRC-104, advisory).
- **Suggested correction:** cite SRC-104 (advisory) for "set by app middleware", or keep SRC-80
  and drop the mechanism.

### R2.1-10 MINOR: P-12 requirement 1 fixes the builder's example criterion

- **Artifact:** `P-12-proportionate-failure-procedure.md`, requirement 1.
- **Evidence:** "a failure whose cause is self-evident and shown by a single piece of quoted
  evidence can be handled with less ceremony". The single quoted line is the builder's example
  (SRC-26: "e.g. when the record's evidence is a single quoted line"); requirement 2 then says the
  criteria are to be stated, so requirement 1 pre-empts them at design level.
- **Suggested correction:** requirement 1: "a failure whose cause is self-evident, under stated
  criteria, can be handled with less ceremony"; move the single-quoted-line criterion to the
  Justification as the source's example.

### R2.1-11 MINOR: P-01's possible G3 conflict is not tracked

- **Artifact:** `P-01-routes-and-page-status-at-any-path.md`, Justification; `dispositions.md`
  Counts.
- **Evidence:** "If step 3 finds that confining app code to `/api` is itself a guarantee (for
  example that app code never serves the shell), that becomes a G3 decision." The dispositions
  and coverage-check list seven G3 pairs and do not mention this conditional one, so step 3 has no
  pointer to it.
- **Suggested correction:** add P-01 to the Counts as "possible G3 (step 3 to establish)", or
  open a Q2 item for it.

### R2.1-12 MINOR: P-16 drops the source's qualification on F45

- **Artifact:** `P-16-checking-deployed-production-stage.md`, Problem statement.
- **Evidence:** "The framework's test setup (pinned Playwright, its own runner config) can't be
  reused by an outside tester, so the acceptance kit shipped its own harness (SRC-45)." F45 begins
  "Not the framework's fault, but …" (T-16/T-19), and no requirement addresses reuse of the test
  setup.
- **Suggested correction:** keep the qualification ("not the framework's fault, per the
  source") or drop the sentence, since no requirement follows from it.

## Totals

- MAJOR: 1 (R2.1-01)
- MINOR: 11 (R2.1-02 … R2.1-12)
- Total: 12

## Fixes (2.F1)

Applied in commit `57006a6a` ("2.F1: fix step 2 review cycle 1 findings (12 fixed, 0
rejected)"). That commit did not write this section; it was reconstructed in 2.F2 (R2.2-08) from
the commit's diff and the findings above. All 12 findings were fixed; none was rejected.

| Finding | Outcome | Change in `57006a6a` |
|---|---|---|
| R2.1-01 MAJOR | fixed | P-14: "No conflict" replaced by a "Conflict with a framework guarantee (for G3, not settled here)" paragraph (API-first test model; e2e-ui project in the gate file `playwright.config.ts`). `dispositions.md`: T-17 row → P-14 (G3) with reason; Counts list P-14. `coverage-check.md`: eight G3 pairs. |
| R2.1-02 | fixed | P-22: new requirement 6 (an app can add its own readiness checks and setup steps under the rules of requirements 1 and 3); Justification covers 1–3 and 6 and cites F52/F53 (SRC-52, SRC-53). |
| R2.1-03 | fixed | P-15 Justification: T-27's clock point covered by requirement 1; its per-test configuration values (S20) not adopted (Q2-c). |
| R2.1-04 | fixed | P-15 title "… and restarts" dropped, in the pair file and the `dispositions.md` pair index. |
| R2.1-05 | fixed | P-15 Justification: in-process test apps stay fast and stubbing global `fetch` keeps working (SRC-24), so the T-28 "keep" for P-15 now holds. |
| R2.1-06 | fixed | P-06 Justification: requirement 3 grounded in SRC-71 (FI-3) and SRC-87 (DP §4); S12 kept as support only. (SRC-87's use was corrected again in 2.F2, R2.2-07.) |
| R2.1-07 | fixed | P-07 Justification: requirement 3 rests on SRC-50 (quoted); S38 support only. |
| R2.1-08 | fixed | P-11 problem statement: "offline" dropped. |
| R2.1-09 | fixed | P-02 problem statement: headers under `/api` cited to SRC-80, "set by app middleware" to SRC-104 (advisory). |
| R2.1-10 | fixed | P-12 requirement 1: "under stated criteria"; the single-quoted-line example moved to the Justification as the source's example (SRC-26). |
| R2.1-11 | fixed | `dispositions.md` Counts and `coverage-check.md`: "Possible G3 (step 3 to establish): P-01". |
| R2.1-12 | fixed | P-16 problem statement keeps the source's qualification ("not the framework's fault", SRC-45) and says no requirement asks to make the test setup reusable. |
