# Spec-side notes (task 2.3)

Topics rejected in `dispositions.md` as "a spec problem, not a framework problem". They are listed
here with their trace for the owner to pass to the spec program in lago-morph/cloud-app-test.
Nothing is done with them in this program, and nothing in lago-morph/cloud-app-test is changed.

Each note is one line; the topic file (`01-topics/T-xx-*.md`) has the source wording. Where part
of a topic also has a framework side, the pair that covers it is named, so the spec program knows
the framework may change.

| T | Title | Trace (SRC) | Note for the spec program | Framework side (if any) |
|---|---|---|---|---|
| T-29 | Spec editorial errors | SRC-94 (S1), SRC-95 (S2), SRC-96 (S3) | Fix the wrong section reference in `layout-reference.json` (§7.4 → §9.6), check the ui-spec §U13 gap and doubled separator, and move IT-INT-07/08 from the IT-KEY table to §17. | none |
| T-30 | Spec internal inconsistencies and questionable values | SRC-97 (S4), SRC-98 (S5), SRC-99 (S6), SRC-100 (S7), SRC-101 (S8), SRC-113 (S20), SRC-118 (S25), SRC-123 (S30), SRC-143 (SF retro 9) | Resolve the fixed vs steppable server clock, the 200 "sign in required" admin page, the admin copy vs sign-in model, the 06:00 UTC default, the duplicate `userId`/`username`, the notice rule vs its intent, the post-conference default day, and the ambiguous "31 track options". | Test control of time and per-test values: P-15 |
| T-31 | Spec screenshots and visual references | SRC-102 (S9), SRC-114 (S21), SRC-115 (S22), SRC-124 (S31), SRC-125 (S32), SRC-127 (S34) | List the session ids behind every screenshot state, state the font and wrapping differences and the FAB overlap as known differences, and say whether the notice card overlays or pushes content. | none |
| T-32 | Unspecified or ambiguous spec details | SRC-109 (S16), SRC-112 (S19), SRC-116 (S23), SRC-132 (S39) | Specify duplicate-title and numeric-answer handling, which status wins when the guard's store read fails (500 vs 502), the SE-09 position tolerance, and whether sign-out revokes the old cookie. | none |
| T-33 | Live data, golden data and time facts of the deployment | SRC-88 (DP §5 items 1–5), SRC-90 (DP §5 items 7–8), SRC-109 (S16), SRC-119 (S26), SRC-126 (S33) | Say that holdout runs needing exact counts use frozen feeds, and that runs against live data recount before failing; keep the time and data facts a tester of a deployment needs. | none |
| T-34 | Spec over-specification and the two-tier proposal | SRC-122 (S29), SRC-134 (SF retro intro), SRC-135..SRC-142 (SF retro items 1–8), SRC-144 (SF retro "Overall") | Consider splitting the spec into behavioural requirements and copy (tier a) and reference mechanics that are explicitly mappable in HANDOFF.md (tier b): route mapping, error categories rather than exact bodies, security properties rather than exact headers, platform-neutral scheduling and secret lifecycle, tests on behaviour rather than runtime shape. | Routes P-01, headers P-02, error bodies P-04, secrets P-05, schedules P-06, test controls P-15 |
| T-35 | Acceptance model for deployed and adapted builds | SRC-78 (DP §3), SRC-91 (DP §6), SRC-92 (DP §7 rules 1–8), SRC-93 (DP §7 per-scenario notes), SRC-120 (S27), SRC-121 (S28), SRC-122 (S29), SRC-128 (S35), SRC-129 (S36), SRC-130 (S37), SRC-131 (S38) | Mark each holdout step with the access it needs (public / admin / operator), express server-time expectations as format plus API value, state each step's intent, add an adapted/MODIFIED result class to the report format, and check delivery-chain properties (§11.6) with a real browser user agent. | Checking a deployed stage: P-16; platform-injected scripts: P-07 |
| T-36 | Red-first test process required by the spec | SRC-110 (S17) | Reconsider strict per-test red-first for ~190 tests, or say how to evidence it when code and tests are written in one pass. | `verify` cycle time: P-11 (supporting only) |

## Counts

8 topics (T-29..T-36). No framework topic was rejected as a spec problem; the spec-side parts of
framework topics (for example S10, S13, S18 in T-01 and T-04) stay in those topics and their
pairs as supporting evidence.

## Questions and assumptions

None.
