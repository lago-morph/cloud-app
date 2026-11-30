# Step 1 review, cycle 2

- **Reviewer:** fresh subagent (sources, artifacts and criteria only)
- **Inputs:** at main @ `a64bce86d8d51a934fa4e8e614e6a2eea798ac82` (01-topics last changed in
  `6aed501d34a394a6cde68c4c671460194d8df6f1`):
  `sources/framework-feedback.md`, `sources/FRAMEWORK-ISSUE.md`, `sources/deployment-profile.md`,
  `sources/spec-feedback.md`, `sources/README.md` (all read in full);
  `01-topics/sources-index.md`, `01-topics/topic-list.md`, `01-topics/T-01` … `T-36`,
  `01-topics/coverage-matrix.md`; the templates in `README.md`. Criteria and severity:
  `ai/misc/feedback-ingestion.md` (lago-morph/cloud-app-test), "Review criteria (step 1)" and
  "Severity". `reviews/cycle-1.md` was read only after this review was complete, to confirm its
  fixes.
- **Result:** 0 MAJOR, 10 MINOR

Coverage-matrix check (mechanical, by script): 145 SRC units in `sources-index.md`; for all 36
topics the topic-list members, each topic file's `Source IDs` line, the SRC IDs cited in its
merged content and both directions of the coverage matrix (including the unit counts) agree
exactly. Every SRC unit is in at least one topic. No coverage-matrix errors. Line ranges in
`sources-index.md` were spot-checked against all four sources and are correct; the expected
counts (F1–F53, FI-1…FI-7, KD-1…KD-8, S1–S39, two retrospectives) reconcile.

No omission, misrepresentation, or added or distorted content of MAJOR weight was found. The
findings below are wording, precision and grouping.

## Findings

| ID | Severity | File / location | Finding | Source evidence (SRC / file:line) | Suggested correction |
|---|---|---|---|---|---|
| R1.2-01 | MINOR | `T-01` "Forced compromise", last bullet | Misattribution. "F47 / F51 count KD-1, KD-3 and KD-4 among the framework-driven deviations behind the MODIFIED-PASS results". F47 (first run) reports them as "known deviations"; the MODIFIED-PASS class appears only in the second run (F51, S36). | SRC-47, FF:219 "16 PASS, 5 known deviations (all framework-driven: KD-1 routes, … KD-4 admin status, KD-6 error text)"; SRC-51, FF:229 "All 9 MODIFIED-PASS scenarios were modified because of framework-driven deviations (KD-1 …)" | "F47 counts KD-1, KD-3 and KD-4 among the five framework-driven known deviations of the first run; F51 among the causes of the 9 MODIFIED-PASS results of the second run (see T-12)." |
| R1.2-02 | MINOR | `T-12` "Related topics" | Imprecise. "T-01, T-02, T-04, T-06 (the deviations counted)": the deviations counted in F47, F49 and F51 are KD-1, KD-2, KD-3, KD-4 and KD-6; KD-5 (T-06, scheduler) is not among them. | SRC-47 FF:219, SRC-49 FF:223 "(routes only under `/api`, no shell headers, no app error bodies in the browser helper)", SRC-51 FF:229 (KD-1, KD-2, KD-3, KD-4, KD-6) | Drop T-06 from "(the deviations counted)", or list it separately (e.g. "T-06 (KD-5, not among the counted deviations)"). |
| R1.2-03 | MINOR | `T-04` merged content, S13 bullet (advisory) | Omission of a stated outcome (slight minimisation of the workaround's result). S13 says the extra endpoint lets the UI still show the exact copy; T-04 keeps only the uncertainty. | SRC-106, SF:45 "so `Could not load the schedule: Feed "main" failed: HTTP 500` and `Refresh failed: Feed "colocated" failed: HTTP 503` still show the exact copy. Uncertain whether this counts as faithful" | Add "so the UI still shows the exact copy" before the "Uncertain…" quote. |
| R1.2-04 | MINOR | `T-05` "Forced compromise" | Missing example. The only compromise given is the deploy wrapper. The sources record a second compromise on the same secret: the "refuse to start on a short key" rule became a per-request failure, because a Worker has no start-up hook. It is in merged content but not in the compromise field. | SRC-107, SF:47 "The 'refuse to start when shorter than 32 bytes' rule becomes 'every request that needs a token fails with a logged error naming PLANNER_TOKEN_SECRET': a Worker has no start-up hook to refuse at."; SRC-138, SF:102 "I could only meet this in a deploy script plus a per-request check" | Add a second bullet quoting S14's per-request check (SRC-107, SRC-138). |
| R1.2-05 | MINOR | `topic-list.md` T-28 members; `T-28` | Grouping. T-28 collects the positives (Q3), but leaves out positive remarks that the sources make: the two-dialect run "did its job" (F25), the production deploy was "Clear" and needed nothing new (F39), and the hand-attached domain survived a redeploy (F41). They stay in their subject topics, so nothing is lost, but the collection is incomplete. | SRC-25, FF:69 "The two-dialect run did its job, though: it exposed a tie-ordering bug in my test"; SRC-39, FF:107 "Production deploy needed nothing new from me … Clear, ~1 m 50 s."; SRC-41, FF:113 "the custom domain survives a framework redeploy" | Add SRC-25 and SRC-39 (and SRC-41 if wanted) to T-28 with their positive quotes; update the matrix. |
| R1.2-06 | MINOR | `T-35` merged content, DP §6 bullet | Imprecise. SE-13 is listed as "partly" feasible; DP says it is feasible with a substitute (a real wait). The bullet also drops the `page.route` cases (SE-06, SE-08 step 6). | SRC-91, DP:84 "SE-13 \| Feasible except 'advance the server clock': instead wait ≥ 301 s of real time and fetch again (expect 410)"; DP:80–81 "SE-06 \| Feasible with `page.route` abort." / "SE-08 step 6 \| Feasible with `page.route` fulfilling 500" | Write "feasible with a substitute (SE-06, SE-08 step 6 via `page.route`; SE-13 by a real ≥ 301 s wait)" and keep "partly" for SE-11, SE-14, SE-18, SE-21. |
| R1.2-07 | MINOR | `T-35` merged content, DP §7 per-scenario bullet; `T-30` / `T-31` related topics | Partial summary. SRC-93 also records, for PE-05, the 32 options including "All …" (S30's issue) and, for PE-22, that reference screenshots show an email and a different font and that the Tracks FAB over mid-list cards is by design (S9, S31, S34). These are not mentioned in T-35, and T-30 / T-31 don't point to SRC-93. | SRC-93, DP:118 "PE-05 \| Step 4: 32 track options and 13 event options including the 'All …' option"; DP:122 "Reference screenshots show an email in the header … and a different font …; neither is a defect. The Tracks FAB floats over mid-list cards by design" | Add these two notes to the SRC-93 bullet in T-35, or add T-35 (SRC-93) to the related topics of T-30 and T-31. |
| R1.2-08 | MINOR | `T-26` merged content, F52 bullet | Elision of content. "What's documented today is scattered … I learned each of these by failing." drops which steps are documented and which aren't. | SRC-52, FF:246 "HANDOFF.md §7 has steps 1 and 5; README mentions step 3's variable; nothing covers step 2 or the proxy variable for development." | Quote the full sentence in place of the ellipsis. |
| R1.2-09 | MINOR | `sources-index.md` SRC-06 summary | Wording (slight modification). "builder still had to verify it is gitignored" reads as an obligation already carried out; the source is a pending to-do. | SRC-06, FF:19 "Nice. Need to verify `.dev.vars` is gitignored before committing." | "builder notes the need to verify it is gitignored before committing." |
| R1.2-10 | MINOR | `T-23` "Forced compromise" | Wording. "the `EBADENGINE` warning on every install" generalises; the source says the exact pin warns on every newer 22.x patch, and F52 says to expect it on `npm ci`. | SRC-02, FF:11 "An exact pin (`22.22.0`) warns on every newer 22.x patch."; SRC-52, FF:240 "Expect the `EBADENGINE` warning" | "None recorded beyond the `EBADENGINE` warning on any newer 22.x patch, expected on every `npm ci` here (SRC-02, SRC-52)." |

**Totals: 0 MAJOR, 10 MINOR (10 findings).** Cycle 2 has no MAJOR finding, so under the cycle
rule review 3 (1.R3) does not run; 1.F2 may fix these MINOR findings or carry them into the G1
packet.

## Cycle-1 fixes confirmed

All 13 cycle-1 findings (R1.1-01 … R1.1-13) were checked against the current artifacts and are
fixed as their fix rows state: SRC-145 exists (FF 41) and is quoted in T-01 and T-11; T-26's
forced compromise states the F53 supersession and "Outstanding until the owner asks for it";
T-30 states the causes as S4 and S20 give them; T-34 item 5 and SRC-139 quote the full
"justified" list; T-35 keeps "by my count … most of SE-14"; T-04 carries F11's "outbound HTTP"
mention; SRC-06, SRC-09, SRC-34 are in T-28; SRC-60 is in T-08; SRC-68 and SRC-133 are in T-11;
T-05 marks suggestion (a) as superseded; T-16 says "the app's `playwright.config.ts` (a gate
file)"; T-27 uses "Advisory only (spec feedback)" and the parenthetical on the anticipated
mapping; T-04 quotes KD-6 in full. None left unfixed.

## Fixes (filled in by the fix task)

| ID | Fixed in (file @ sha) | How | Or: why not fixed |
|---|---|---|---|
| R1.2-01 | `01-topics/T-01-routes-only-under-api.md` @ b08b4da2 | Verified (FF:219, FF:229). Last forced-compromise bullet now attributes KD-1/3/4 to F47's five known deviations (first run) and to the causes of F51's 9 MODIFIED-PASS results (second run). | |
| R1.2-02 | `01-topics/T-12-overall-extent-of-constraint.md` @ b08b4da2 | Verified (FF:219, 223, 229). T-06 moved out of "(the deviations counted)" and listed as "KD-5, not among the counted deviations". | |
| R1.2-03 | `01-topics/T-04-app-error-bodies-and-api-helper.md` @ b08b4da2 | Verified (SF:45). Added "so the UI still shows the exact copy" before the "Uncertain…" quote. | |
| R1.2-04 | `01-topics/T-05-app-owned-secrets.md` @ b08b4da2 | Verified (SF:47, SF:102). Second forced-compromise bullet: the per-request check replacing "refuse to start" (SRC-107, SRC-138). | |
| R1.2-05 | `01-topics/T-28-what-worked-well.md`, `topic-list.md`, `coverage-matrix.md` @ b08b4da2 | Verified (FF:69, 107, 113). SRC-25, SRC-39 and SRC-41 added to T-28 (Source IDs, merged content with quotes, related topics + T-07), to T-28's topic-list members and to both directions of the matrix (T-28 count 16 → 19). No ID renumbered. | |
| R1.2-06 | `01-topics/T-35-acceptance-model-adapted-builds.md` @ b08b4da2 | Verified (DP:80–81, 84). §6 bullet now has "feasible with a substitute (SE-06, SE-08 step 6 via `page.route`; SE-13 by a real ≥ 301 s wait …)"; "partly" kept for SE-11, SE-14, SE-18, SE-21. | |
| R1.2-07 | `01-topics/T-35-acceptance-model-adapted-builds.md`, `T-30-spec-inconsistencies-values.md`, `T-31-spec-screenshots.md` @ b08b4da2 | Verified (DP:118, 122). PE-05 and PE-22 notes added to T-35's SRC-93 bullet; T-30 and T-31 related topics point to T-35 (worded without the SRC ID, so each topic still cites only its own members). | |
| R1.2-08 | `01-topics/T-26-fresh-checkout-readiness-setup.md` @ b08b4da2 | Verified (FF:246). Full sentence quoted in place of the ellipsis. | |
| R1.2-09 | `01-topics/sources-index.md` @ b08b4da2 | Verified (FF:19). Summary now "builder notes the need to verify it is gitignored before committing." | |
| R1.2-10 | `01-topics/T-23-node-engine-pin.md` @ b08b4da2 | Verified (FF:11, FF:240). Forced compromise reworded as suggested. | |

**Fix totals: 10 fixed, 0 rejected, 0 left.** Consistency re-check after the fixes (script):
145 SRC units; for all 36 topics the topic-list members, each file's `Source IDs` line, the SRC
IDs cited in its body and both directions of the matrix (with counts) agree; every SRC unit is in
at least one topic. Review cycle 3 (1.R3 / 1.F3) was closed as not needed (cycle 2 had no MAJOR).
