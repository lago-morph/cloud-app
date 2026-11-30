# P-10 Stating the framework's limits up front, and a path when a requirement can't be met

- **Pair ID:** P-10
- **Trace:** T-11, T-12; SRC-11 (F11), SRC-12 (F12), SRC-145 (FF audit lead-in), SRC-55 (FF retro 1), SRC-65 (FF retro 11), SRC-67 (FF priorities (g)), SRC-68 (FI preamble), SRC-47 (F47), SRC-49 (F49), SRC-51 (F51), SRC-54 (FF retro intro); supporting (advisory): SRC-133 (SF preamble), SRC-134 (SF retro intro), SRC-144 (SF retro "Overall")
- **Framework area:** hard rules (T-12: cross-cutting)

## Problem statement

The framework's limits for a class of requirements (fixed non-`/api` URLs, own authentication,
headers on the page, cron, custom domains, app-generated secrets) are discovered during the build,
in this case from a subagent reading the compiled source (SRC-12, SRC-55, SRC-65, SRC-145). Hard
rules 6 and 7 then say: record an issue and stop the blocked requirement. That is sensible for a
greenfield app, but read literally it leaves an app with a fixed external contract unfinishable
(SRC-12, SRC-65). The app exists only because the builder stopped, asked, and the owner chose to
adapt the spec and record every deviation (SRC-65, SRC-68). Taken together the limits moved the
build far from its contract: about a third of design time went to finding legal ways around
framework rules (SRC-54); all five known deviations of the first public run, and the reasons for
all 9 MODIFIED-PASS results of the second, trace to the framework or to the live deployment
lacking admin and test hooks (SRC-47, SRC-49, SRC-51).

## Requirement-level improvements

1. Before a build starts, the framework's documentation states which kinds of requirements it
   cannot meet (or meets only with stated limits), so that someone with an external spec can
   decide quickly whether the framework fits.
2. The list stays current as the framework changes: a limit removed by P-01..P-09 leaves the list,
   and a new limit joins it.
3. When a requirement can't be met, the framework's process gives the builder a defined outcome
   that leaves the app finishable when the owner accepts it, with every deviation recorded, instead
   of only "stop".

## Justification

Requirement 1 is what the builder asked for directly ("decide in minutes instead of discovering it
halfway through", SRC-65; priority (g), SRC-67); it helps anyone evaluating the framework,
whatever their spec. Requirement 2 is chosen because a list that drifts from the framework would
mislead in the same way. T-12 is merged here because it is the measure of the combined effect, the
evidence that the limits need stating up front, not a separate problem; the individual limits are
P-01..P-09. Requirement 3 reflects that the only reason the app exists was an owner decision the
rules don't foresee (SRC-65, SRC-68).

**Conflict with a framework guarantee (for G3, not settled here).** Hard rules 6 and 7 guarantee
that a builder never works around the framework and never declares done an app with a blocked
requirement. The feedback doesn't ask to drop rule 6 (the builder kept to it), but requirement 3
changes rule 7 by allowing an owner-approved adaptation to count as an outcome. G3 decides whether
rule 7 gets such a path, and what "done" then means.

## Questions and assumptions

- The feedback calls rules 6/7 "in tension" with a fixed spec rather than asking to remove them.
  *Assumed:* requirement 3 still changes rule 7, so the conflict is flagged for G3 (commented on
  `ca-wu5`).
