# T-34 Spec over-specification and the two-tier proposal

- **Topic ID:** T-34
- **Source IDs:** SRC-122 (S29), SRC-134 (SF retrospective intro), SRC-135 (item 1), SRC-136 (item 2), SRC-137 (item 3), SRC-138 (item 4), SRC-139 (item 5), SRC-140 (item 6), SRC-141 (item 7), SRC-142 (item 8), SRC-144 ("Overall")
- **Framework area:** none: spec content (assumed, see Questions)
- **Related topics:** T-01, T-02, T-04, T-05, T-06, T-18 (the framework side of items 1–4 and 8), T-12 (overall measure), T-35

## Merged content

Advisory only (spec feedback retrospective "the spec over-specifies, leaving no flexibility"):
- Intro: the spec says it can be built "on **any** technology stack … and still behave
  identically"; "In practice, much of it is not behaviour but **implementation shape**, written as
  MUSTs and enforced through exact-match tests"; on a constrained platform "Nearly every adaptation
  counts as a straight failure against the tests." (SRC-134)
- 1. URL paths are fixed outside the API namespace and asserted by tests; config renaming has an
  escape (§12.1) but routes don't; "A one-line rule, 'the evaluator reads the route mapping from
  HANDOFF.md', would have made the whole contract portable at no cost to intent." (SRC-135)
- 2. Response mechanics prescribed where the outcome would do: 302 from logout, a 403 on an HTML
  admin page, exact `{"error":"<string>"}`, exact `Content-Type`, specific status codes and 413 vs
  400 ordering. "Specifying *categories* … and *user-visible copy* would have kept the intent and
  allowed the mechanics to vary." (SRC-136)
- 3. Security as exact headers on every response; "The intent … is right", but this excludes hosts
  that serve static files directly; "Stating the security *properties* and letting the builder
  show how they're met … would be stack-neutral." (SRC-137)
- 4. Scheduling mechanism and secret lifecycle are platform assumptions; "The 'refuse to start'
  wording assumes a long-running process." (SRC-138)
- 5. Algorithms specified to the line with exact output comparison. "*Where it's justified:*
  merge order (§6.4), the import diff (§9.7), the layout engine with grid geometry in pixels
  (`1.3 px per minute`, `max(20, … - 2)`, "short below 40 px"; §9.6, IT-CLI-23), the Tracks-sheet
  anchor algorithm (§9.4), visit counting with exact 60 s / 15 min thresholds (§6.11). For the
  parser and merger this paid off: the golden data made them easy to verify (S16)." "*Where it's
  not:* the *rendering* geometry and the scroll-anchor arithmetic are UI details. Pinning them to
  pixel formulas leaves no room for a different but equally good layout (a CSS grid, a list view
  on narrow screens)." (SRC-139)
- 6. Client architecture prescribed (§6.16, §9.1–§9.5: full list once, `kp_tracks`, scroll memory
  per day, 60 s ping on four DOM events, detail-sheet state machine): "good ideas, but MUSTs rule
  out, for example, server-side rendering with progressive enhancement, which §6.16 itself lists
  as allowed." (SRC-140)
- 7. Copy and accessibility hooks exact with no tolerance; "combined with items 1–6 it means even a
  correct adaptation … fails the copy-plus-status assertions together." (SRC-141)
- 8. Tests encode implementation rather than behaviour in places (IT-REF-04, IT-KEY-06, IT-SEL-10,
  IT-HTTP-06 / IT-API-09, IT-FEED-05), each assuming "a process, a registry, a filesystem,
  separable stores" (S19, S24). (SRC-142)
- Overall: "The spec's *intent* paragraphs are excellent"; the exact contracts "assume a
  conventional long-running server …" and "make 'any stack' true only for stacks shaped like that
  one." Suggests two tiers: (a) behavioural requirements and copy; (b) reference implementation
  details, "explicitly mappable in HANDOFF.md", tested through the declared mapping. "That would
  have let this build pass without changing anything a user sees." (SRC-144)
- S29: "That split works, and it's the same two-tier idea as the retrospective: behaviour in the
  scenarios, mechanics in a mappable profile." (SRC-122)

## Forced compromise (illustrative example)

- Item 7: an admin page that can't return 403 fails the copy-plus-status assertions together even
  though it is a correct adaptation (SRC-141; KD-4 in T-01).

## Questions and assumptions

- Spec content; framework area assumed "none: spec content" (topic-list.md Q1, Q2; commented on
  G1 `ca-qoi`).
