# P-14 e2e-ui defaults for the app's device class and test mix

- **Pair ID:** P-14
- **Trace:** T-17; SRC-31 (F31), SRC-33 (F33), SRC-64 (FF retro 10)
- **Framework area:** testing/tooling

## Problem statement

The template's e2e-ui project is desktop Chromium, and the skill's model is mostly API end-to-end
tests with "a few" UI tests per flow (SRC-31, SRC-64). A phone-first app with a browser-heavy
acceptance suite had to switch the project to a phone device profile and go against the guidance
(SRC-31). Once running, the e2e-ui layer worked well, with no flakiness, and its web-server port
discovery coped with a second server (SRC-33).

## Requirement-level improvements

1. An app can say which device classes its UI targets (phone, desktop, or both), and its e2e-ui
   tests run against those, as a supported choice rather than an edit to the template's default.
2. The testing guidance accommodates apps whose acceptance is mostly browser-level, without
   treating a UI-heavy suite as a departure from the skill.

## Justification

Phone-first apps and apps whose behaviour is mostly visible in the UI are common classes; a
desktop-only default and an API-heavy test model fit neither (SRC-31, SRC-64). What works today
(stable, fast e2e-ui runs, SRC-33) is kept; only the defaults and guidance broaden.

No conflict with a framework guarantee.

## Questions and assumptions

None.
