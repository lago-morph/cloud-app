# P-11 A fast test loop consistent with the gate

- **Pair ID:** P-11
- **Trace:** T-14, T-13; SRC-13 (F13), SRC-25 (F25), SRC-64 (FF retro 10), SRC-22 (F22); supporting (advisory): SRC-110 (S17)
- **Framework area:** testing/tooling

## Problem statement

`verify` runs every test on both SQLite and PGlite; with 172 tests it took about 2.5 to 3 minutes,
acceptable as a gate but slow for an edit-test loop, so the builder iterated by running single
files with plain vitest and ran `verify` only at milestones (SRC-25, SRC-64). Run that way, a test
file behaves differently from `verify`: it uses vitest's default 5 s timeout instead of `verify`'s
60 s, and when it times out the real cause is buried at the bottom of a dozen disposal stack traces
(SRC-22). The dual-dialect run did its job: it exposed a tie-ordering bug that showed on one
dialect only (SRC-25), and baseline `verify` worked with no setup (SRC-13).

## Requirement-level improvements

1. There is a supported way to run a subset of the tests (one file, one test) quickly during
   development, and it uses the same test configuration as `verify` (timeouts included), so a
   result in the loop means the same as in the gate.
2. When a test fails or times out, the first thing reported is the cause, not the noise from
   tearing down the test environment.
3. `verify` remains the gate and keeps running every test on every supported database dialect,
   and it keeps working out of the box, with no setup and no external database.

## Justification

Every app with more than a handful of tests needs an inner loop; the builder built one outside the
supported path, and it misled (SRC-22, SRC-25). T-13 is merged here because its problem is exactly
the gap between that loop and the gate. Requirement 3 is stated because the source values the
dual-dialect gate (SRC-25); it is kept, not traded for speed, together with what works today:
`verify` runs with no setup, Postgres in-process (SRC-13, a positive in T-28). S17 (a ~45 s cycle is costly per
test) only supports the problem.

No conflict with a framework guarantee: the gate is unchanged.

## Questions and assumptions

None.
