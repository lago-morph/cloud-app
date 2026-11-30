# T-35 Acceptance model for deployed and adapted builds

- **Topic ID:** T-35
- **Source IDs:** SRC-78 (DP §3 heading), SRC-91 (DP §6), SRC-92 (DP §7 rules), SRC-93 (DP §7 per-scenario notes), SRC-120 (S27), SRC-121 (S28), SRC-122 (S29), SRC-128 (S35), SRC-129 (S36), SRC-130 (S37), SRC-131 (S38)
- **Framework area:** none: spec content (assumed, see Questions)
- **Related topics:** T-19 (framework side: no black-box support), T-12 (MODIFIED counts), T-34, T-07 (S38 delivery chain)

## Merged content

Evidence (deployment profile):
- §3 heading: known deviations are not new bugs; replace the step with its deployed equivalent and
  report `MODIFIED-PASS` / `MODIFIED-FAIL` citing the KD id; `KNOWN-DEVIATION` only when no
  replacement check is possible (SRC-78).
- §6: per-SE public feasibility: feasible (browser clock at T0), feasible with a substitute
  (SE-06, SE-08 step 6 via `page.route`; SE-13 by a real ≥ 301 s wait instead of advancing the
  server clock), adapted (SE-01), partly (SE-11, SE-14, SE-18, SE-21), BLOCKED (SE-12, SE-19,
  SE-23, SE-24) (SRC-91).
- §7 rules 1–8: map paths; expect changed statuses (KD-3, KD-4, KD-1); check §11.2 headers on
  `/api/*`, record KD-2 on non-/api paths; mark server-controlled preconditions BLOCKED; assert the
  format of server-time values against the API field; recount on count mismatch; expect KD-6 for
  browser-faked 502s; never reach admin, Cloudflare or test hooks (SRC-92).
- §7 per-scenario notes for public-e2e.md: per-PE adaptations (mapped paths, KD-1/2/3/4/6
  expectations, real waits ≥ 301 s, and for PE-15 that replaying the old cookie value still works
  because "the spec has no server-side session revocation"; for PE-05, 32 track options and 13
  event options "including the 'All …' option"; for PE-22, reference screenshots show an email in
  the header and a different font, "neither is a defect", and the Tracks FAB floats over mid-list
  cards by design) (SRC-93).

Advisory (spec feedback):
- S27: the spec's acceptance model "assumes the evaluator configures the deployment"; a black-box
  tester of an already deployed instance can't; of the 25 synthetic scenarios, "by my count 5
  are fully blocked (SE-12, SE-19, SE-23, SE-24, and most of SE-14)" and several more are
  partial. "Suggest marking each holdout step with the access it needs (public /
  admin / operator)." (SRC-120)
- S28: synthetic expectations are literal values derived from the server's T0; rewritten as
  "format + equals the API field converted to conference time"; "The spec could express them that
  way from the start." (SRC-121)
- S29: scenarios against the original spec restate unserved paths; the translation lives in a
  per-deployment profile; "That split works." (SRC-122)
- S35: the spec's result scale has no notion of an *adapted* step; the kit adapts first and
  records "scenario said / ran instead / why"; suggests each step state its intent in one line.
  (SRC-128)
- S36: modified tests are a separate result class (`MODIFIED-PASS` / `MODIFIED-FAIL`) counted
  apart; "If the spec's own report format … had such a class, results from different stacks would
  be directly comparable." (SRC-129)
- S37: under the new rule almost every API or auth scenario becomes MODIFIED, "even when the intent
  is fully kept", because a path mapping counts as a modification; kept on purpose because "a path
  change *is* a change to the spec's contract" (SRC-130).
- S38: §11.6 applies to the HTML as delivered; "the holdout suite should check it with a real
  browser user agent: a plain `curl` doesn't see the injection" (SRC-131).

## Forced compromise (illustrative example)

- The second public run reported 12 PASS as written vs 9 MODIFIED-PASS (F51, T-12); S37 records
  that a path mapping alone makes a scenario MODIFIED (SRC-130).

## Questions and assumptions

- Spec/acceptance content; framework area assumed "none: spec content" (topic-list.md Q1, Q2;
  commented on G1 `ca-qoi`).
