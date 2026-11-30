# T-33 Live data, golden data and time facts of the deployment

- **Topic ID:** T-33
- **Source IDs:** SRC-88 (DP §5 items 1–5), SRC-90 (DP §5 items 7–8), SRC-109 (S16), SRC-119 (S26), SRC-126 (S33)
- **Framework area:** none: spec content (assumed, see Questions)
- **Related topics:** T-19 (public tester), T-35 (acceptance model)

## Merged content

Evidence (deployment profile):
- DP §5: live feeds still matched the golden numbers on 2026-11-29 with one drift (session
  `1269417` gained a slides link, 302 vs golden 301); "verify before failing" and report data
  drift. Browser clock at `2026-11-10T17:00:00Z` for "today is Tuesday" scenarios; the server
  still uses the real date for what it stamps. Without a fixed browser clock the default day is
  `Sun 8`. The reference notice's `since` is in the past, so any new username must not see a
  notice and the returning-user case cannot be produced. Salt Lake City is UTC−7 in November; the
  default-day rule uses the conference-local date. (SRC-88)
- DP §5: export file-name date = UTC date of `generatedAt`; everything created persists; use
  unique usernames, never real names or emails. (SRC-90)

Advisory (spec feedback):
- S16: "Golden data matched on the first run; nice oracle." `parseFeed` + `mergeFeeds` deep-equal
  the 857 normalized records; "The §6.3 rules were precise enough to implement straight from the
  text." (SRC-109)
- S26: "Live Sessionize still matches the frozen counts" (Sun 8 = 44); "Good sign that the frozen
  data is representative." (SRC-119)
- S33: live data has started to drift (302 vs 301); "Any acceptance run against live feeds needs
  the 'recount before failing' rule the profile gives, and the spec's README could say the holdout
  run should use frozen feeds for exact counts." (SRC-126)

## Forced compromise (illustrative example)

- Testers recount from live `GET /api/sessions` and report data drift instead of failing on golden
  counts (SRC-88).

## Questions and assumptions

- Spec/test-data content; framework area assumed "none: spec content" (topic-list.md Q1, Q2;
  commented on G1 `ca-qoi`).
