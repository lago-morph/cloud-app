# T-36 Red-first test process required by the spec

- **Topic ID:** T-36
- **Source IDs:** SRC-110 (S17)
- **Framework area:** none: spec content (assumed, see Questions)
- **Related topics:** T-14 (`verify` cycle time)

## Merged content

Advisory only (spec feedback):
- S17: "Process honesty: I did not do strict per-test red→green for the pure components. §14 asks
  for red first for every one of ~190 tests. For the parser and merger I wrote the code and the
  tests in one pass, then ran them; they went green directly, so no red was observed. For a spec
  this size, per-test red/green with a ~45 s `verify` cycle is a lot of overhead. I'll try to do
  red-first for the stateful pieces. Flagging it so the evaluator knows." (SRC-110)

## Forced compromise (illustrative example)

- No red was observed for the parser and merger tests (SRC-110).

## Questions and assumptions

- Spec content; framework area assumed "none: spec content" (topic-list.md Q1, Q2; commented on
  G1 `ca-qoi`).
