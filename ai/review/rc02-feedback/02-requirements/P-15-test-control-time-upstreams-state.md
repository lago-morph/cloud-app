# P-15 Test control of time, upstreams and state

- **Pair ID:** P-15
- **Trace:** T-18, T-27; SRC-20 (F20), SRC-24 (F24), SRC-64 (FF retro 10), SRC-86 (KD-8); supporting (advisory): SRC-97 (S4), SRC-108 (S15), SRC-113 (S20), SRC-117 (S24), SRC-142 (SF retro 8)
- **Framework area:** testing/tooling (T-27: setup/CLI)

## Problem statement

The framework's test clock drives only authentication; app time is the real clock, and the docs
don't say so (SRC-20). A browser-level suite that needs a steppable server clock, a fake upstream
server with failure switches, and store resets finds none of them in the framework, so the builder
built all of them as app-level test hooks, available only in local mode (SRC-64, SRC-86). In-process
test apps were fast, and stubbing global `fetch` worked as an upstream fake there (SRC-24); the gap
is at the browser and end-to-end level. Spec feedback adds supporting detail: configuration is
fixed per deploy, so values a test needs to vary (the clock, notices) needed hooks (S4, S15, S20);
and "after a restart, data is intact" has no in-process equivalent, since each test app has fresh
storage (S24, SF retro 8).

## Requirement-level improvements

1. Tests at every level the framework supports (in-process and end-to-end against a local app) can
   control the time app code sees, including stepping it.
2. Tests can stand in for the app's outbound HTTP dependencies, including making them fail, at
   every such level.
3. Tests can reset or seed the app's stored state between tests at every such level.
4. These test controls are never reachable in a production stage, and the documentation of each
   test tool states what it controls (for example, which code the test clock affects).

## Justification

Time-dependent behaviour, upstream dependencies and stateful flows are common to most apps, and
every such app testing through the browser will need the same controls this builder wrote by hand
(SRC-64). Providing them in the framework keeps them consistent and safe. Requirement 4 keeps the
property the builder relied on, that test hooks are off in production (KD-8), and fixes the
misreading of the test clock (SRC-20). What already works is kept: in-process
test apps stay fast, and stubbing global `fetch` keeps working as an upstream fake there (SRC-24);
the new controls extend to the browser and end-to-end level rather than replace it. T-27 is merged
here as support only: its source is spec feedback (S4, S15, S20). Its framework consequence, that
tests need values to vary without a redeploy, is covered for the clock by requirement 1; its
per-test configuration values (the notices override, S20) are not adopted as a requirement,
because only spec feedback asks for them (Q2-c). Checking that state survives a restart (S24, SF retro
8) rests on spec feedback alone, so it is not a requirement here (Q2-c); it only illustrates that
test tools shaped around a long-running process don't fit this platform.

No conflict with a framework guarantee.

## Questions and assumptions

- Config that can change without a redeploy is not adopted as a requirement, because only spec
  feedback asks for it (Q2-c in `dispositions.md`, commented on `ca-wu5`).
