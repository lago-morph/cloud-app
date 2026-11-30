#!/usr/bin/env bash
# Creates the rc02 feedback-ingestion program (framework variant) in beads.
# Run ONCE from the repo root. Adapted from ai/misc/beads-plan-spec.sh in
# lago-morph/cloud-app-test (which built the spec program cat-63h), following the
# "Bead graph" section of ai/misc/feedback-ingestion.md in that repo.
# Graph:
#   E1: 1.1 -> 1.2 -> 1.3 -> 1.4 -> 1.5 -> R1 -> F1 -> R2 -> F2 -> R3 -> F3 -> 1.P -> G1
#   E2: G1 -> 2.1 -> {2.2, 2.3} -> 2.4 -> R1 ... F3 -> 2.P -> G2
#   E3: G2 -> 3.1 -> 3.2 -> 3.P -> G3 -> milestone "framework plan approved"
set -euo pipefail
PARENT=ca-qsy                      # existing epic "rc02 feedback (cloud-app-test build)"
RB=ai/review/rc02-feedback         # ${REVIEW_BASE}, chosen by the owner
PROC='ai/misc/feedback-ingestion.md in lago-morph/cloud-app-test (main @ d24debf2e3f77ebfcfe4588b289ecfec70c4389e)'
GOAL='the framework should be able to host apps built to a wide range of specs, including externally fixed ones (fixed paths, headers, auth, error bodies, schedules), without forcing deviations, while keeping the guarantees it exists to provide.'

c() { bd create --silent "$@"; }            # prints the new id
dep() { bd dep add "$1" "$2" >/dev/null; }   # $1 depends on $2
gate() { # gate <blocks-id> <title> <reason> -> gate id (any ca- id in the output other than the blocked one)
  local out
  out=$(bd gate create --type=human --blocks "$1" --title "$2" --reason "$3" 2>&1 | grep -v '^Warning:'); printf 'gate create output: %s\n' "$out" >&2
  local id; id=$(printf '%s\n' "$out" | grep -oE '\bca-[a-z0-9]+(\.[0-9]+)*' | grep -vxF "$1" | head -1 || true)
  [ -n "$id" ] || id=$(bd gate list "$1" --json 2>/dev/null | jq -r 'if type=="array" then .[0].id else .id end // empty' 2>/dev/null || true)
  echo "$id"; }
checkgate() { # checkgate <id> <expected title>
  [ -n "$1" ] || { echo "gate id empty (title: $2)" >&2; exit 1; }
  local t; t=$(bd show "$1" --json 2>/dev/null | jq -r '.[0].title')
  [ "$t" = "$2" ] || { echo "gate $1 has title '$t', expected '$2'" >&2; exit 1; }; }

[ -n "$(bd show "$PARENT" --json 2>/dev/null | jq -r '.[0].id // empty')" ] || { echo "parent $PARENT not found" >&2; exit 1; }

CONV="Program conventions (all steps; $RB/README.md is the full version once task 1.1 is done). Procedure: $PROC.
- REVIEW_BASE=$RB. Sources (unchanged copies, provenance in $RB/sources/README.md): $RB/sources/framework-feedback.md (primary), $RB/sources/FRAMEWORK-ISSUE.md (primary), $RB/sources/deployment-profile.md (evidence of the consequences), $RB/sources/spec-feedback.md (advisory only).
- Goal statement: $GOAL Reviews and dispositions judge against this sentence.
- Execution: one orchestrator session runs step 1 to G3 without handoffs; subagents draft, review and fix and return short results. Anything a later task needs goes into that task's bead (notes or comments), never into a cross-cutting handoff file.
- Working artifacts live under $RB/ (one Markdown file per bead; no file shared by several writers).
- Provenance: after committing a bead's file, append to that bead's notes: \"file: <path> @ <commit sha>\". Every later edit appends a new line. PRs merge with merge commits (never squash) so the SHAs survive.
- Stable IDs: source items SRC-xx (and their native F-n / S-n / KD-n, plus FI-n for FRAMEWORK-ISSUE entries), topics T-xx, problem/requirement pairs P-xx, review findings R<step>.<cycle>-xx, questions Q<gate>-xx. IDs are never reused or renumbered.
- Writing rules: framework feedback (and FRAMEWORK-ISSUE.md) is the primary source; spec feedback is advisory only. The output changes the framework, never the spec.
- Neutrality: the feedback comes from one spec. Don't tailor the framework to it: every change must be justified as useful to a class of apps, not to the conference planner in particular.
- Questions to the owner ONLY at human gates. Between gates: record the assumption in your file, add the question as a comment on the next gate bead (bd comments add <gate> \"Q: ... Assumed: ...\"), and carry on.
- Fresh reviewer = a new subagent given only the sources, the artifacts and the review criteria; never the drafter's reasoning.
- Severity: MAJOR = omission, misrepresentation, or added/distorted content (step 1); unaccounted topic, unfaithful problem statement, design-level requirement, a requirement that only serves this one spec, or missing/weak justification (step 2). MINOR = wording, grouping, clarity.
- Cycles: review N+1 runs only if review N had any MAJOR; otherwise close the remaining review/fix beads as \"not needed: cycle N had no MAJOR\". Max 3 cycles; residual findings go to the gate packet.
- Out of scope: the spec and test-kit/ in lago-morph/cloud-app-test (items that are really spec problems are passed back as spec-side notes in step 2, not acted on); implementation, testing and release of the framework changes, which follow this repo's own conventions after G3. Nothing in lago-morph/cloud-app-test is changed."

ROOT=$(c -t epic -p 1 --parent "$PARENT" "Program: rc02 feedback ingestion (framework variant, steps 1-3)" -d "REVIEW_BASE=$RB

Goal statement: $GOAL

Turn the feedback from the cloud-app-test build (0.2.0-rc02) into an approved framework change plan, following the gated procedure $PROC. Only steps 1-3 run here.
Steps: E1 consolidate feedback into topics -> G1 -> E2 problem/requirement pairs -> G2 -> E3 framework plan + decisions -> G3 -> milestone \"framework plan approved\". After G3 the pair beads stay open as the hand-over to this repo's own implementation, testing and release process.

$CONV")

# ---------------- E1 consolidate ----------------
E1=$(c -t epic -p 1 --parent "$ROOT" "E1 Step 1: consolidate feedback into topics" -d "Group all feedback by subject, one topic per subject (e.g. every mention of \"routes only under /api\" becomes ONE topic). Items mentioned once still get their own topic. Each topic carries an illustrative example of the compromise it forced, taken from the sources (a KD row, a MODIFIED test result, an adaptation). No judging validity, no deciding anything.
Sources (all four, in full): $RB/sources/framework-feedback.md, $RB/sources/FRAMEWORK-ISSUE.md, $RB/sources/deployment-profile.md (incl. KD table, adaptations, limits), $RB/sources/spec-feedback.md (advisory), plus the retrospectives in them.
Outputs: $RB/01-topics/sources-index.md, $RB/01-topics/topic-list.md, $RB/01-topics/T-xx-<slug>.md (one per topic), $RB/01-topics/coverage-matrix.md, $RB/01-topics/reviews/cycle-N.md.
Topic template adds one field: the framework area (routing, response/headers, auth, errors/client, secrets, scheduling, domains/origin, shared code, testing/tooling, setup/CLI, docs/skill, or hard rules).
Review criterion: topics faithfully represent sources and consequences, without elaboration, modification, derivative comments, exaggeration, minimisation or omission.
$CONV")
A1=$(c -p 1 --parent "$E1" "1.1 Write conventions file $RB/README.md" -d "Expand the program conventions (in the program epic) into $RB/README.md: directory layout, ID schemes, provenance rule, writing rules, goal statement, neutrality rule, topic-file template (ID, title, source IDs, framework area, merged content in source wording as far as possible, illustrative forced compromise with its source ID, related topics), pair-file template for step 2 (problem statement, requirement-level improvements, justification, trace to T-xx and SRC IDs), review-file template, severity and cycle rules, question rule. Commit; record path@sha on this bead.")
A2=$(c -p 1 --parent "$E1" "1.2 Source inventory with stable IDs" -d "Read all four sources in $RB/sources/ completely. List every feedback unit as SRC-xx with: native ID (F-n, FI-n, KD-n, S-n) or, for unnumbered material (retrospective paragraphs, deployment-profile adaptations and limits), file + heading + line range; a one-line neutral summary. Expected counts to reconcile: F1-F53, FI-1..FI-7, KD-1..KD-8, S1-S39, plus the retrospectives. Output $RB/01-topics/sources-index.md. Commit; record path@sha.")
A3=$(c -p 1 --parent "$E1" "1.3 Grouping plan: topic list" -d "From sources-index.md, define topics T-xx (title, one-line scope, member SRC IDs). One topic per subject; singletons allowed. Every SRC ID in at least one topic. Output $RB/01-topics/topic-list.md. Commit; record path@sha.")
A4=$(c -p 1 --parent "$E1" "1.4 Write topic files and topic beads" -d "For each T-xx in topic-list.md (parallel subagents fine, one file each): write $RB/01-topics/T-xx-<slug>.md per the template (merged content of all member items, the forced compromise example, source IDs, framework area). Create one bead per topic: type task, label topic, parent = this epic, title 'T-xx <title>', blocked by gate G1 (bd dep add <topic> <G1 gate id>; the id is in this bead's notes), notes 'file: <path> @ <sha>'. Topic beads are the work queue for step 2 and are closed there with their disposition.")
A5=$(c -p 1 --parent "$E1" "1.5 Coverage matrix" -d "$RB/01-topics/coverage-matrix.md: every SRC ID -> topic IDs, every topic -> SRC IDs; flag any SRC with no topic. Fix gaps before review. Commit; record path@sha.")
dep "$A2" "$A1"; dep "$A3" "$A2"; dep "$A4" "$A3"; dep "$A5" "$A4"

mkcycles() { # mkcycles <epic> <step> <step-dir> <prev-id> <criteria> -> prints last id
  local epic=$1 step=$2 dir=$3 prev=$4 crit=$5 r f n
  for n in 1 2 3; do
    r=$(c -p 1 --parent "$epic" -l review "$step.R$n Fresh review cycle $n" -d "Spawn a NEW reviewer subagent. Give it only: the sources, the artifacts and these criteria. $crit
Output $RB/$dir/reviews/cycle-$n.md with findings R$step.$n-xx (severity, artifact, source evidence, proposed fix). Commit; record path@sha.
Skip rule: if cycle $((n-1)) had no MAJOR findings, close this bead and the following review/fix beads as 'not needed'.")
    dep "$r" "$prev"
    f=$(c -p 1 --parent "$epic" -l review "$step.F$n Fix findings of cycle $n" -d "Address every MAJOR and as many MINOR findings of cycle $n as practical, editing the affected files (one file per bead, update each bead's provenance note). Record in the review file how each finding was resolved or why it was left. Commit.")
    dep "$f" "$r"; prev=$f
  done
  echo "$prev"
}

C1="Step 1 criteria: compare $RB/01-topics/* with all the files in $RB/sources/. Find omissions, elaboration, modification, derivative comments, exaggeration or minimisation; wrong groupings; missing or wrong forced-compromise examples; coverage-matrix errors."
L1=$(mkcycles "$E1" 1 01-topics "$A5" "$C1")
P1=$(c -p 1 --parent "$E1" -l gate-prep "1.P Prepare G1 packet" -d "Write $RB/gates/G1.md: what was produced (paths@sha), topic count, coverage result, review cycles run and residual findings, assumptions made, and every question from comments on the G1 gate bead (numbered Q1-xx; the gate id is in this bead's notes). Then notify the owner that G1 is ready.")
dep "$P1" "$L1"

# ---------------- E2 pairs ----------------
E2=$(c -t epic -p 1 --parent "$ROOT" "E2 Step 2: problem statements and requirement-level improvements" -d "Judge each topic against the goal statement. Reduce the valid ones to P-xx pairs: problem statement + requirement-level improvements (what the framework must allow or guarantee, not how; no API design yet) + justification (why the pair exists, why this problem and this requirement were chosen) + trace to T-xx and SRC IDs.
Extra rules: a requirement is stated for a class of apps ('an app can serve routes at any path'), not for the conference planner ('serve /healthz'). Where a feedback item asks to remove a framework guarantee (e.g. a hard rule), the pair states the conflict; it is NOT settled here but becomes a G3 decision. Spec feedback can only support or illustrate a framework pair, never be its sole source.
Outputs: $RB/02-requirements/dispositions.md (every T-xx: accepted -> P-xx / merged / rejected + reason), $RB/02-requirements/P-xx-<slug>.md (one per pair), $RB/02-requirements/spec-side-notes.md, $RB/02-requirements/reviews/cycle-N.md.
$CONV")
B1=$(c -p 1 --parent "$E2" "2.1 Dispositions for every topic" -d "Work through the topic beads (they become ready after G1). For each T-xx decide accepted / merged / rejected with a reason tied to the goal statement and the neutrality rule (rejections include 'a spec problem, not a framework problem'). Output $RB/02-requirements/dispositions.md. Commit; record path@sha.")
B2=$(c -p 1 --parent "$E2" "2.2 Write problem/requirement pairs and pair beads" -d "For each accepted group write $RB/02-requirements/P-xx-<slug>.md: problem statement, requirement(s) at requirement level and for a class of apps, justification (why it is there; why this problem and requirement were chosen), conflicts with framework guarantees stated (not settled), traced T-xx and SRC IDs. One bead per pair: label pair, parent = this epic, title 'P-xx <title>', blocked by gate G2 (bd dep add <pair> <G2 gate id>; the id is in this bead's notes), notes 'file: <path> @ <sha>'. Close each topic bead with its disposition (e.g. '-> P-03' or 'rejected: <reason>').")
B3=$(c -p 2 --parent "$E2" "2.3 Spec-side notes" -d "List the topics rejected as 'a spec problem, not a framework problem' in $RB/02-requirements/spec-side-notes.md, each with its trace (T-xx and SRC IDs) and a one-line note, for the owner to pass to the spec program in lago-morph/cloud-app-test. Nothing is done with them here. Commit; record path@sha.")
dep "$B2" "$B1"; dep "$B3" "$B1"
C2="Step 2 criteria: compare $RB/01-topics/* with $RB/02-requirements/*. Check that every topic is accounted for (accepted, merged or rejected with reason); problem statements are faithful to their topics; requirements are at requirement level, not design; no requirement only serves this one spec; justifications are present and sound; the spec-side notes trace correctly."
X2=$(c -p 1 --parent "$E2" "2.4 Coverage check before review" -d "Mechanical: every T-xx in dispositions.md; every accepted T-xx in some P-xx; every P-xx traces to existing T-xx/SRC IDs. Fix gaps. Commit.")
dep "$X2" "$B2"; dep "$X2" "$B3"
L2=$(mkcycles "$E2" 2 02-requirements "$X2" "$C2")
P2=$(c -p 1 --parent "$E2" -l gate-prep "2.P Prepare G2 packet" -d "Write $RB/gates/G2.md: outputs (paths@sha), counts (accepted/merged/rejected, pairs, spec-side notes), review cycles and residual findings, assumptions, conflicts with framework guarantees raised, questions from the G2 gate bead comments (Q2-xx; the gate id is in this bead's notes). Notify the owner.")
dep "$P2" "$L2"

# ---------------- E3 plan ----------------
E3=$(c -t epic -p 1 --parent "$ROOT" "E3 Step 3: plan the framework changes and collect decisions" -d "Plan how the P-xx pairs become framework changes (runtime and dist types, CLI, starter, hard rules) and changes to the framework's own agent skill and references. Every open question and decision for the owner, including every conflict with a framework guarantee raised in step 2, is collected into G3. Implementation, testing and release are out of scope; they follow this repo's own conventions after G3.
Outputs under $RB/03-plan/ and $RB/gates/G3.md.
$CONV")
D1=$(c -p 1 --parent "$E3" "3.1 Framework change plan" -d "For each P-xx: which parts of the framework change (runtime and dist types, the CLI, the starter, hard rules), the shape of the change, and its compatibility impact (breaking or not, migration path). Every change justified as useful to a class of apps. Include a P-xx -> plan-item matrix. Output $RB/03-plan/framework-plan.md. Commit; record path@sha.")
D2=$(c -p 1 --parent "$E3" "3.2 Docs and skill plan" -d "What changes in the framework's own agent skill and references so that agents building on it know the new options and their limits. Output $RB/03-plan/skill-plan.md. Commit; record path@sha.")
dep "$D2" "$D1"
P3=$(c -p 1 --parent "$E3" -l gate-prep "3.P Prepare G3 decision packet" -d "Write $RB/gates/G3.md: summary of the two plans (paths@sha), coverage P-xx -> plan items, and every question and decision for the owner (Q3-xx, including every conflict with a framework guarantee raised in step 2, and the questions from the G3 gate bead comments; the gate id is in this bead's notes), each with options and a recommendation. Notify the owner.")
dep "$P3" "$D2"

# ---------------- milestone and gates ----------------
FIN=$(c -t milestone -p 1 --parent "$ROOT" "framework plan approved" -d "Closed when G3 is resolved; ends the procedure. Before closing, add to each pair bead's notes: its plan items; the G3 decisions that affect it; the paths and SHAs of its pair file and of $RB/03-plan/framework-plan.md. The pair beads stay open as the hand-over: implementation, testing and release follow this repo's own conventions, which close the pair beads as the work lands.")

T1="G1 Human review: feedback topics"
G1=$(gate "$B1" "$T1" "Owner reviews $RB/gates/G1.md and the topic files; answers Q1-xx. Resolve with: bd gate resolve <id>"); checkgate "$G1" "$T1"
dep "$G1" "$P1"
T2="G2 Human review: problem/requirement pairs"
G2=$(gate "$D1" "$T2" "Owner reviews $RB/gates/G2.md and the pair files; answers Q2-xx."); checkgate "$G2" "$T2"
dep "$G2" "$P2"
T3="G3 Human decisions: framework plan approval"
G3=$(gate "$FIN" "$T3" "Owner answers Q3-xx in $RB/gates/G3.md, makes the decisions and approves the framework plan."); checkgate "$G3" "$T3"
dep "$G3" "$P3"

# record the gate ids on the tasks that need them
bd update "$A4" --append-notes "G1 gate id: $G1 (block every topic bead on it)" >/dev/null
bd update "$P1" --append-notes "G1 gate id: $G1" >/dev/null
bd update "$B2" --append-notes "G2 gate id: $G2 (block every pair bead on it)" >/dev/null
bd update "$P2" --append-notes "G2 gate id: $G2" >/dev/null
bd update "$P3" --append-notes "G3 gate id: $G3" >/dev/null

echo "ROOT=$ROOT E1=$E1 E2=$E2 E3=$E3 G1=$G1 G2=$G2 G3=$G3 FIN=$FIN A1=$A1"
