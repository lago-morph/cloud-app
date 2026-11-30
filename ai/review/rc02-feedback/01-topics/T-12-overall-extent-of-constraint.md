# T-12 Overall extent of the constraint on the build

- **Topic ID:** T-12
- **Source IDs:** SRC-47 (F47), SRC-49 (F49), SRC-51 (F51), SRC-54 (FF retrospective intro), SRC-68 (FI preamble), SRC-133 (SF mapping preamble), SRC-134 (SF retrospective intro), SRC-144 (SF retrospective "Overall")
- **Framework area:** cross-cutting (assumed; see Questions)
- **Related topics:** T-01, T-02, T-04 (the deviations counted), T-06 (KD-5, not among the counted deviations), T-11 (adapt instead of stop), T-28 (positives), T-34 (spec-side view)

## Merged content

Primary:
- "The deployed framework app held up under black-box testing. 22 scenarios, 16 PASS, 5 known
  deviations (all framework-driven: KD-1 routes, KD-2 shell headers, KD-3 logout, KD-4 admin
  status, KD-6 error text), 1 cosmetic defect that is my CSS (B-1), no instability or errors from
  the platform over ~10 minutes of mixed browser and API traffic, including a live re-import
  triggered by the tester." (SRC-47)
- "Five of the five known deviations seen in this run trace to framework limits (routes only under
  `/api`, no shell headers, no app error bodies in the browser helper). This is the clearest
  measure of the constraint described in the retrospective: every non-cosmetic acceptance
  difference comes from the framework, none from the app logic." (SRC-49)
- "The second run confirms F49. All 9 MODIFIED-PASS scenarios were modified because of
  framework-driven deviations (KD-1 route mapping, KD-2 shell headers, KD-3 logout, KD-4 admin
  status, KD-6 error text) or because the deployment is live with no admin or test hooks. … 12
  PASS as written vs 9 that only pass after modification. That is a fair measure of how far the
  framework forced the build away from the spec's contract." (SRC-51)
- FF retrospective intro: "the overall effect mattered more than any single item: **the framework
  constrained what I could build far more than the spec's technology-neutral wording assumes 'any
  stack' would.** Roughly a third of my design time went into finding legal ways around framework
  rules rather than into the application." (SRC-54)
- FI preamble: suspected framework gaps, each reproducible; "On the owner's instruction, the spec
  was **adapted** to the framework instead of stopping …; each entry says what was adapted, so the
  affected spec requirements are unmet as written." (SRC-68)

Advisory (spec feedback):
- "The owner chose 'adapt the spec to the framework, record every deviation'. So these are
  deliberate deviations from the spec's HTTP contract. The evaluator's holdout suite will fail on
  each of them as written." (SRC-133)
- SF retrospective intro: much of the spec "is not behaviour but implementation shape, written as
  MUSTs and enforced through exact-match tests. With a constrained platform (here, a framework
  that only serves `/api`, sets no page headers, has no cron, owns authentication, and can't write
  secrets), there was almost no room to meet the *intent* differently." (SRC-134)
- SF "Overall": the spec's exact contracts "assume a conventional long-running server that owns
  every URL, every response header, its process lifecycle, a cron facility and a writable secret
  store" (SRC-144).

## Forced compromise (illustrative example)

- Second public run: 12 PASS as written vs 9 MODIFIED-PASS, all modified because of KD-1, KD-2,
  KD-3, KD-4, KD-6 or the lack of admin/test hooks on the live deployment (SRC-51).

## Questions and assumptions

- The framework-area list has no cross-cutting value. Assumed "cross-cutting". Commented on G1
  (`ca-qoi`), topic-list.md Q1.
