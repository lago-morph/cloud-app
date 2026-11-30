# Step 2 coverage check (task 2.4)

Mechanical check of `02-requirements/` against `01-topics/topic-list.md` and
`01-topics/sources-index.md`, run by a script on commit `dff2226a` (the 2.3 commit).

| Check | Result |
|---|---|
| Every T-xx in `topic-list.md` has a row in `dispositions.md` | 36 of 36 |
| Every accepted or merged T-xx is in the Trace of the P-xx its disposition names, and every T-xx a pair traces is accepted or merged | yes, no mismatch |
| Every P-xx traces only existing T-xx and SRC-xx IDs | yes (22 pairs) |
| Every SRC-xx in a pair's Trace is a member of one of the pair's topics, and every member of those topics is in the Trace | yes, both directions |
| Every pair has at least one primary or evidence source (F, FI, FF retrospective, KD, DP) outside its "supporting (advisory)" list | yes (spec feedback is never a pair's sole source) |
| Every pair file has the four template sections | yes |
| Every topic rejected as a spec problem is in `spec-side-notes.md` | 8 of 8 (T-29..T-36) |

Gaps found: none, so nothing was fixed.

Totals: 22 accepted (P-01..P-22), 4 merged (T-12, T-13, T-24, T-27), 10 rejected (T-10, T-28,
T-29..T-36). Seven pairs state a conflict with a framework guarantee for G3: P-03, P-04, P-09,
P-10, P-12, P-13, P-20.

## Questions and assumptions

None.
