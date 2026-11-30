# rc02 feedback ingestion: conventions

This directory (`REVIEW_BASE=ai/review/rc02-feedback`) holds the sources and every artifact of the
rc02 feedback-ingestion program, beads epic `ca-qsy.2`. It follows the procedure
`ai/misc/feedback-ingestion.md` in lago-morph/cloud-app-test (main @
`d24debf2e3f77ebfcfe4588b289ecfec70c4389e`), framework variant. Only steps 1 to 3 run here.

## Goal statement

The framework should be able to host apps built to a wide range of specs, including externally
fixed ones (fixed paths, headers, auth, error bodies, schedules), without forcing deviations,
while keeping the guarantees it exists to provide.

Reviews (from step 2 on) and dispositions judge against this sentence. Step 1 judges nothing.

## Directory layout

```
ai/review/rc02-feedback/
  README.md                  this file (task 1.1)
  beads-plan.sh              the script that built the program's beads (run once)
  sources/                   unchanged copies of the four sources, provenance in sources/README.md
    framework-feedback.md    primary
    FRAMEWORK-ISSUE.md       primary
    deployment-profile.md    evidence of the consequences
    spec-feedback.md         advisory only
  01-topics/                 step 1 (E1)
    sources-index.md         1.2 source inventory (SRC-xx)
    topic-list.md            1.3 grouping plan (T-xx)
    T-xx-<slug>.md           1.4 one file per topic
    coverage-matrix.md       1.5 SRC -> T and T -> SRC
    reviews/cycle-N.md       1.R1..1.F3 review/fix cycles
  02-requirements/           step 2 (E2)
    dispositions.md          2.1 every T-xx accepted, merged or rejected
    P-xx-<slug>.md           2.2 one file per problem/requirement pair
    spec-side-notes.md       2.3 topics that are spec problems, for the spec program
    reviews/cycle-N.md       2.R1..2.F3
  03-plan/                   step 3 (E3)
    framework-plan.md        3.1 framework change plan, with a P-xx -> plan-item matrix
    skill-plan.md            3.2 docs and skill plan
  gates/
    G1.md, G2.md, G3.md      gate packets for the owner
```

One Markdown file per bead. No file is shared by several writers.

## Sources and their weight

| File | Role |
|---|---|
| `sources/framework-feedback.md` (F1..F53 and the retrospective) | primary |
| `sources/FRAMEWORK-ISSUE.md` (FI-1..FI-7) | primary |
| `sources/deployment-profile.md` (KD-1..KD-8, adaptations, limits) | evidence of the consequences |
| `sources/spec-feedback.md` (S1..S39 and the retrospective) | advisory only |

Don't edit the copies. If a source changes in cloud-app-test, copy it again and update
`sources/README.md`.

## Writing rules

- Framework feedback (and `FRAMEWORK-ISSUE.md`) is the primary source; spec feedback is
  advisory only. Spec feedback can only support or illustrate a framework pair; it can never be
  the sole source of one.
- The output changes the framework, never the spec. Items that are really spec problems are
  passed back to the spec program as notes (step 2, `02-requirements/spec-side-notes.md`), not
  acted on.
- Step 1 consolidates only: no elaboration, judging, or deciding. Topic content stays in the
  sources' wording as far as possible.
- **Neutrality.** The feedback comes from one spec. Don't tailor the framework to it: every
  change must be justified as useful to *a class of apps*, not to the conference planner in
  particular. A requirement is stated for a class of apps ("an app can serve routes at any
  path"), not for this app ("serve `/healthz`").
- Where a feedback item asks to remove a framework guarantee (for example a hard rule), the pair
  states the conflict. It is not settled in step 2; it becomes a G3 decision.

## Out of scope

- The spec and `test-kit/` in lago-morph/cloud-app-test. Nothing in lago-morph/cloud-app-test is
  changed.
- Implementation, testing and release of the framework changes, which follow this repo's own
  conventions after G3.

## Stable IDs

IDs are never reused or renumbered. A removed item keeps its ID and is marked as withdrawn.

| ID | Meaning | Where defined |
|---|---|---|
| `SRC-xx` | one source unit | `01-topics/sources-index.md` |
| `F-n` / `Fn` | framework-feedback entry (native) | `sources/framework-feedback.md` |
| `FI-n` | FRAMEWORK-ISSUE entry `## n.` | `sources/FRAMEWORK-ISSUE.md` |
| `KD-n` | known deviation | `sources/deployment-profile.md` §3 |
| `S-n` / `Sn` | spec-feedback entry (native) | `sources/spec-feedback.md` |
| `T-xx` | topic | `01-topics/topic-list.md` |
| `P-xx` | problem/requirement pair | `02-requirements/` |
| `R<step>.<cycle>-xx` | review finding, e.g. `R1.2-03` | `<step dir>/reviews/cycle-N.md` |
| `Q<gate>-xx` | question for the owner, e.g. `Q1-04` | the gate packet `gates/G<n>.md` |

Unnumbered source material (retrospective paragraphs, deployment-profile adaptations and limits)
gets an `SRC-xx` ID with file + heading + line range instead of a native ID.

## Provenance

After committing a bead's file, append `file: <path> @ <commit sha>` to that bead's notes. Every
later edit appends a new line. PRs merge with merge commits, never squash, so the SHAs survive.

## Execution

One orchestrator session runs the whole procedure, from step 1 to G3, without handoffs between
steps. It spawns subagents for drafting, reviewing and fixing and keeps only their short
results. Anything a later task needs goes into that task's bead (notes or comments), never into
a cross-cutting handoff file.

## Questions

Questions go to the owner only at human gates. Between gates, the agent:
1. records its assumption in its own file (a "Questions and assumptions" section);
2. comments on the next gate bead: `bd comments add <gate> "Q: … Assumed: …"`;
3. carries on.

The gate packet numbers the questions `Q<gate>-xx`.

## Reviews

- **Fresh reviewer.** A new subagent given only the sources, the artifacts and the review
  criteria, never the drafter's reasoning.
- **Severity.**
  - MAJOR in step 1: an omission, a misrepresentation, or added or distorted content.
  - MAJOR in step 2: a topic not accounted for, an unfaithful problem statement, a requirement
    written at design level, a requirement that only serves this one spec, or a missing or weak
    justification.
  - MINOR: wording, grouping or clarity.
- **Cycles.** Review N+1 runs only if review N had a MAJOR finding. Otherwise close the
  remaining review and fix beads as "not needed: cycle N had no MAJOR". At most 3 cycles;
  leftover findings go into the gate packet.
- **Step 1 criteria.** Compare `01-topics/*` with all the files in `sources/`. Look for:
  omissions, elaboration, modification, derivative comments, exaggeration or minimisation; wrong
  groupings; missing or wrong forced-compromise examples; coverage-matrix errors.
- **Step 2 criteria.** Compare `01-topics/*` with `02-requirements/*`. Check that every topic is
  accounted for; the problem statements are faithful to their topics; the requirements are
  written at requirement level; no requirement only serves this one spec; the justifications are
  present and sound; the spec-side notes trace correctly.

## Templates

### Topic file (`01-topics/T-xx-<slug>.md`)

```markdown
# T-xx <title>

- **Topic ID:** T-xx
- **Source IDs:** SRC-xx (Fn), SRC-yy (FI-n), SRC-zz (KD-n), SRC-ww (Sn), …
- **Framework area:** one of routing, response/headers, auth, errors/client, secrets,
  scheduling, domains/origin, shared code, testing/tooling, setup/CLI, docs/skill, hard rules
- **Related topics:** T-yy (why related, in a few words), …

## Merged content

What the member items say, in the sources' wording as far as possible, each point tagged with
its SRC ID. Primary sources first, then evidence, then advisory (spec feedback). Positive
remarks, uncertainty and suggestions are kept as the source states them. No elaboration,
judging or deciding.

## Forced compromise (illustrative example)

One or more concrete compromises the subject forced, quoted or closely paraphrased from the
sources (a KD row, a MODIFIED test result, an adaptation, a workaround), each with its SRC ID.
If the sources record none, say so ("none recorded in the sources").

## Questions and assumptions

Any question for the owner, with the assumption made (also commented on G1). "None" if empty.
```

### Pair file (`02-requirements/P-xx-<slug>.md`)

```markdown
# P-xx <title>

- **Pair ID:** P-xx
- **Trace:** T-xx, T-yy; SRC-xx, SRC-yy, …
- **Framework area:** …

## Problem statement

What is wrong today, faithful to the topics, stated for a class of apps.

## Requirement-level improvements

What the framework must allow or guarantee, not how (no API design). Each stated for a class of
apps, not for the conference planner.

## Justification

Why this pair exists, and why this problem and this requirement were chosen, against the goal
statement. Any conflict with a framework guarantee is stated here and left for G3.

## Questions and assumptions

…
```

### Review file (`<step dir>/reviews/cycle-N.md`)

```markdown
# Step <s> review, cycle N

- **Reviewer:** fresh subagent (sources, artifacts and criteria only)
- **Inputs:** list of files reviewed, with commit SHA
- **Result:** n MAJOR, m MINOR

## Findings

| ID | Severity | File / location | Finding | Source evidence (SRC / file:line) |
|---|---|---|---|---|
| R<s>.N-01 | MAJOR | T-03 merged content | … | … |

## Fixes (filled in by the fix task)

| ID | Fixed in (file @ sha) | How | Or: why not fixed |
|---|---|---|---|
```

## Bead graph

```
E1: 1.1 -> 1.2 -> 1.3 -> 1.4 -> 1.5 -> R1 -> F1 -> R2 -> F2 -> R3 -> F3 -> 1.P -> G1
E2: G1 -> 2.1 -> {2.2, 2.3} -> 2.4 -> R1 … F3 -> 2.P -> G2
E3: G2 -> 3.1 -> 3.2 -> 3.P -> G3 -> milestone "framework plan approved"
```

Topic beads (label `topic`) are blocked by G1 (`ca-qoi`); pair beads (label `pair`) by G2. After
G3 the pair beads stay open as the hand-over to this repo's own implementation, testing and
release process.
