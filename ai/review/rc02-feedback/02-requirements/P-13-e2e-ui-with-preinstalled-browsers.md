# P-13 e2e-ui runs with preinstalled browsers

- **Pair ID:** P-13
- **Trace:** T-16; SRC-30 (F30), SRC-45 (F45), SRC-48 (F48), SRC-52 (F52 step 3), SRC-53 (F53), SRC-64 (FF retro 10)
- **Framework area:** testing/tooling

## Problem statement

The template pins a Playwright version that needs a specific browser build; environments with
preinstalled browsers often have a different build, and the browser launch fails (SRC-30, SRC-48,
SRC-52). The skill's only remedy is to install browsers, "once, when the user agrees", which
shared or sandboxed environments discourage (SRC-30, SRC-52). Told not to install, the builder
added an executable override to the app's Playwright config, a gate file (SRC-30). `verify` itself
needs no browser, so only the e2e-ui step is affected (SRC-52). The owner's readiness design (F53)
includes checking for a browser the pinned Playwright can launch, and forbids changing shared
browser installs without a separate yes (SRC-53). A pinned version matching the preinstalled build
works (SRC-48).

## Requirement-level improvements

1. An app's e2e-ui tests can run in an environment that provides a compatible browser other than
   the exact build the pinned Playwright expects, without editing gate files and without
   installing browsers.
2. When no usable browser is available, the framework says so clearly and names the options, and
   never changes a shared browser install without the user's explicit, separate approval.

## Justification

Developing in containers, CI images and agent sandboxes with preinstalled browsers is common, and
pinned test tools will often disagree with them (SRC-30, SRC-48). Today the choice is between a
gate-file edit and a shared-environment change, both of which the framework's own rules
discourage. Requirement 2 follows the owner's chosen scope discipline for setup (SRC-53; see P-22).

**Conflict with a framework guarantee (for G3, not settled here).** Hard rule 5 pins
`@playwright/test` so every app tests against a known version, and gate files guarantee that
`verify` and e2e runs are what the framework defined. Running against a browser build the pin
doesn't name weakens the "known browser" guarantee, and an override in a gate file weakens the
gate. G3 decides which (if either) to relax, for example a framework-supported override versus
aligning the pin to common preinstalled builds.

## Questions and assumptions

None.
