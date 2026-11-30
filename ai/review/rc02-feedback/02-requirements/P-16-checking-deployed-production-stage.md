# P-16 Checking a deployed production stage from outside

- **Pair ID:** P-16
- **Trace:** T-19; SRC-45 (F45), SRC-46 (F46), SRC-76 (DP §1), SRC-87 (DP §4), SRC-91 (DP §6)
- **Framework area:** testing/tooling

## Problem statement

The framework offers nothing for checking a deployed production stage from outside: `smoke` only
targets test stages and signs in through the auth mock, and there is no public mode (SRC-46). The
framework's test setup (pinned Playwright, its own runner config) can't be reused by an outside
tester, so the acceptance kit shipped its own harness; the source calls this "not the framework's
fault" (SRC-45), and no requirement here asks to make the test setup reusable. Everything a black-box tester needs
to know about the deployment (its routes, the headers it sends, what is observable without admin
access) had to be written by hand from the builder's notes (SRC-46). On the live stage, test hooks
are off, no admin exists and data can't be reset, so several scenarios are blocked for a public
tester (SRC-76, SRC-87, SRC-91).

## Requirement-level improvements

1. An operator can run a check against a deployed production stage that only observes (makes no
   change to the stage's data and needs no test-only access), and gets a clear pass/fail result
   with evidence.
2. The framework can describe a deployed stage's externally observable contract that it knows
   about (its routes and the paths it reserves, the headers it sets, the public origin), so an
   outside tester doesn't have to reconstruct it by hand.

## Justification

Every deployed app needs a way to confirm production is up and behaving, and outside acceptance or
monitoring of a live app is common; today the framework stops at test stages (SRC-46).
Requirement 1 says "only observes" because production data is shared and can't be reset (SRC-76),
which keeps the reason `smoke` avoids production. Requirement 2 serves apps whose deployed behaviour is checked by
someone who doesn't have, or doesn't read, the source: outside acceptance testers (as here,
SRC-46), and equally security reviewers and API consumers. They need the stage's observable
contract, and the part the framework adds to every deployed stage (reserved paths, default
headers, public origin) is known only to the framework. It was the bulk of the hand-written kit
(SRC-46).

No conflict with a framework guarantee: test hooks stay off in production (P-15).

## Questions and assumptions

None.
