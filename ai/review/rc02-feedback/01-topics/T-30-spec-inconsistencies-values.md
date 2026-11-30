# T-30 Spec internal inconsistencies and questionable values

- **Topic ID:** T-30
- **Source IDs:** SRC-97 (S4), SRC-98 (S5), SRC-99 (S6), SRC-100 (S7), SRC-101 (S8), SRC-113 (S20), SRC-118 (S25), SRC-123 (S30), SRC-143 (SF retrospective item 9)
- **Framework area:** none: spec content (assumed, see Questions)
- **Related topics:** T-35 (DP §7 per-scenario note on PE-05: the "All …" option count), T-18 (S4, S20 test hooks), T-27 (S4, S20 and fixed config), T-31 (S22), T-29

## Merged content

Advisory only (spec feedback):
- S4: "Synthetic scenarios need a *steppable* server clock, but the spec only defines a fixed
  one." §6.1 `PLANNER_TEST_NOW`; SE-13 step 5 and SE-19 move the server clock. "Uncertain what's
  intended." Builder's choice: a test-only clock endpoint when test hooks are enabled, 404
  otherwise. (SRC-97)
- S5: "'Sign in required' admin page returns 200, not 401. §6.11 and P5. Deliberate, I assume …
  but it's unusual and a tester checking status codes might expect 401. Following the spec as
  written." (SRC-98)
- S6: "Admin copy contradicts the sign-in model." ui-spec §U12 says "A user is registered once
  they have signed in", but under §6.8 a user is registered when they create the username. "The
  copy is normative so I'll use it verbatim, but the wording is misleading." (SRC-99)
- S7: default refresh time "06:00 UTC = midnight Central" for a conference in Mountain time;
  "reads like a leftover from a different conference/profile. Not changing behaviour; noting it."
  (SRC-100)
- S8: "`GET /api/me` returns `userId` and `username` with identical values. Redundant, harmless.
  Following spec." (SRC-101)
- S20: with the reference notice set, every user created before 12 Nov 23:50 UTC counts as
  "returning"; "That's literally what §6.12 says (`createdAt < since`), but it contradicts the
  intent ('never bother brand-new users')." Builder added a test-hook override and local mode
  defaults to `[]`. (SRC-113)
- S25: after the conference everyone lands on Sun 8, "the least useful day for 'come back for
  slides and recordings' (§1.2). The spec is explicit, so I followed it; maybe 'last day' or
  'first day with marks' after the conference would serve the intent better." (SRC-118)
- S30: "'31 track options' is ambiguous": golden.json lists 31 values excluding `All tracks`, so
  the dropdown has 32 `<option>`s; PE-05 was written wrong and the tester caught it. "Suggest
  saying '31 track values (plus `All tracks`)'." (SRC-123)
- SF retrospective item 9: the inconsistencies make the rigidity worse: admin copy vs sign-in
  model (S6), notice vs intent (S20), clock (S4), screenshot state (S22). "When a spec is this
  exact, its gaps and contradictions force guesses that the exact tests then judge." (SRC-143)

## Forced compromise (illustrative example)

- A test-only server-clock endpoint (S4): the spec defines only a fixed clock from configuration
  while scenarios step it, and "With a config value, the only way to change it is to change config
  and restart, which the spec does not describe" (SRC-97; S15 adds that the framework's config
  can't change without a redeploy, see T-27). A notices override `PUT /api/__test/notices` with an empty local default
  (S20): "The SE environment says notices default to none and are set per scenario, but this
  framework's config is fixed per deploy." (SRC-113)

## Questions and assumptions

- Spec content; framework area assumed "none: spec content" (topic-list.md Q1, Q2; commented on
  G1 `ca-qoi`).
