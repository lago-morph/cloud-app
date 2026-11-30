# T-32 Unspecified or ambiguous spec details

- **Topic ID:** T-32
- **Source IDs:** SRC-109 (S16), SRC-112 (S19), SRC-116 (S23), SRC-132 (S39)
- **Framework area:** none: spec content (assumed, see Questions)
- **Related topics:** T-33 (S16 golden data), T-18 (S19 relates to StoreError injection tests)

## Merged content

Advisory only (spec feedback):
- S16: two choices not specified: "(a) which question id wins if two questions have the same
  trimmed title (I keep the first; doesn't occur in the data); (b) whether a numeric
  `answerValue` counts as an answer (I stringify it)." (SRC-109)
- S19: IT-API-09 / IT-HTTP-06 (inject a StoreError) "are hard to do faithfully when the guard
  itself needs the store"; the guard reads the user record first, so the guard fails first; the
  response is still the generic 500, but A4 says 502 for a StoreError. Builder accepted either 500
  or 502. "Uncertain; the spec could say which wins when the guard's store read fails."
  (SRC-112)
- S23: SE-09 "stay at the same vertical position (within 1 card height)" is ambiguous because
  cards vary from ~90 px to ~250 px; builder used the anchor card's own height (min 150 px).
  "Uncertain whether that's the intended reading." (SRC-116)
- S39: no server-side revocation on sign-out: replaying the old cookie works until it expires (7
  days). "The spec allows that (stateless tokens, §6.8.5–6.8.6), but a tester reasonably expects
  'signed out' to mean the old cookie is dead. Worth stating explicitly in the spec." (SRC-132)

## Forced compromise (illustrative example)

- IT-API-09 accepts either 500 or 502 with the generic message (SRC-112).

## Questions and assumptions

- Spec content; framework area assumed "none: spec content" (topic-list.md Q1, Q2; commented on
  G1 `ca-qoi`).
