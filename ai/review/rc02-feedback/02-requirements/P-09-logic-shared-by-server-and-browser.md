# P-09 Logic shared by server and browser

- **Pair ID:** P-09
- **Trace:** T-09; SRC-32 (F32), SRC-62 (FF retro 8), SRC-67 (FF priorities (f))
- **Framework area:** shared code

## Problem statement

Browser code may import from `src/shared` only as types; a value import fails `verify`
(`allowed-imports`) (SRC-32). Logic both sides need at runtime (constants, a validation rule,
formatting) must therefore exist twice, held together by a drift test (SRC-32, SRC-62). The skill
lists the rule but gives no reason for it, and a folder named `shared` that can't be shared at
runtime is "the opposite of what the name says" (SRC-32, SRC-62).

## Requirement-level improvements

1. Logic and constants needed by both server and browser code can be written once and used by both
   at runtime, under whatever limits keep the framework's guarantees (for example: only code with
   no server-only dependencies).
2. Whatever the import rule is, its reason is stated where the rule is documented and in the
   diagnostic, and the names of the folders match what they allow.

## Justification

Validation rules, display formatting and domain constants that must agree on both sides are
common to almost every app with a browser client; duplicating them invites drift, which the
builder had to guard with a test (SRC-32). Requirement 2 is chosen because the source could not
tell whether the rule protects anything (SRC-32), which leaves builders unable to judge.

**Conflict with a framework guarantee (for G3, not settled here).** The `allowed-imports` check
enforces a boundary on what browser code may load; the sources don't say what it protects (the
builder guesses bundle contents). Requirement 1 asks to relax it. Step 3 must establish what the
type-only rule guarantees, and G3 decides whether and how far to relax it.

## Questions and assumptions

None.
