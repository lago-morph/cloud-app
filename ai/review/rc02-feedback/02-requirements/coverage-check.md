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
T-29..T-36). Eight pairs state a conflict with a framework guarantee for G3: P-03, P-04, P-09,
P-10, P-12, P-13, P-14, P-20. Possible G3 (step 3 to establish): P-01 (`/api` confinement; hard
rule 2 for server-rendered pages), P-19 (`<app>-<stage>` resource names).

Update in review fix 2.F1 (cycle 1): P-14 gained a stated G3 conflict (R2.1-01) and P-01 is listed
as a possible G3 item (R2.1-11). No pair's Trace line changed in 2.F1 (the new citations, SRC-104
in P-02, SRC-71/SRC-87 in P-06, SRC-50 in P-07, SRC-24 in P-15, SRC-52/SRC-53 in P-22, were
already in those Traces), so the checks above still hold and were not re-run.

Update in review fix 2.F2 (cycle 2): P-01 gained a second possible G3 item, hard rule 2 for
server-rendered page bodies (R2.2-01), and P-19 is listed as a possible G3 item (R2.2-02). No
pair's Trace line changed in 2.F2. P-01 now cites SRC-15 and SRC-56, and P-19 cites SRC-37 and
SRC-43, in their Justification only, as cross-references to other topics' sources (T-02 / P-02
and T-20 / P-17), not as members of the pair's trace; every other new citation (SRC-21 in P-04,
SRC-13 in P-11, SRC-05/SRC-35/SRC-43 in P-17) was already in that pair's Trace. The checks above
still hold and were not re-run.

## Questions and assumptions

None.
