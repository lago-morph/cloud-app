# P-12 A failure procedure proportionate to the failure

- **Pair ID:** P-12
- **Trace:** T-15; SRC-26 (F26), SRC-64 (FF retro 10)
- **Framework area:** testing/tooling

## Problem statement

The skill's failure procedure requires, for every test failure, a diagnoser subagent, a separate
reviewer subagent, a fixer and a re-checker, plus a written root-cause record (SRC-26, SRC-64).
For a test bug whose cause is visible from one line (a test asserting an order the API never
promised), the builder wrote the record but reviewed it personally, deviating from the skill and
marking the deviation (SRC-26).

## Requirement-level improvements

1. The failure procedure scales with the failure: a failure whose cause is self-evident, under
   stated criteria, can be handled with less ceremony than one that needs diagnosis.
2. The criteria for the lighter handling are stated, so following them is not a deviation, and
   the record still shows which handling was used and why.

## Justification

Trivial test bugs occur in every build; a procedure too heavy for them invites builders to deviate
(as here), which erodes the procedure for the failures that need it. Requirement 2 keeps every
failure recorded so the lighter path stays auditable. The criteria are left to the design; the
source's example is a failure whose record's evidence is a single quoted line (SRC-26).

**Conflict with a framework guarantee (for G3, not settled here).** The procedure guarantees that
every failure's diagnosis is reviewed by someone other than its author. A lighter lane removes
that independent review for the failures it covers. G3 decides whether to accept that, and on what
criteria.

## Questions and assumptions

None.
