# P-22 Fresh-checkout readiness and explicit setup

- **Pair ID:** P-22
- **Trace:** T-26; SRC-06 (F6), SRC-52 (F52), SRC-53 (F53)
- **Framework area:** setup/CLI

## Problem statement

A fresh checkout of a framework app is not runnable, and nothing says what to run (SRC-52). The
repository ships no hooks or agent instructions that cover it; the skill's first-session step is
skipped when the app is not installed, and never says how to get from a bare checkout to a working
one (SRC-52). A developer or agent must know, unprompted, to install dependencies, recreate
git-ignored local secrets (app-declared ones are not generated), get a browser the pinned
Playwright accepts, set cloud credentials and the proxy variable, and start any app-specific local
services; what is documented is scattered, and the builder "learned each of these by failing"
(SRC-52). Platform tooling is installed as a framework dependency, not declared by the app, while
troubleshooting tells people to run it directly (SRC-52). Whether `.dev.vars` is git-ignored had
to be checked by hand (SRC-06). The owner has chosen the shape of the fix: a read-only readiness
check at session start, and setup only on an explicit request, with writes confined to the app and
no shared-environment change without a separate yes (SRC-53).

## Requirement-level improvements

1. When work starts on a checkout, the developer or agent is told whether the environment can
   support development and, if not, exactly what is missing and how to ask for setup; this check
   changes nothing.
2. Setting up a checkout for development is available as one explicit request, is safe to repeat,
   and covers everything the framework knows the app needs (dependencies, every declared local
   secret, a usable browser, cloud access prerequisites).
3. Setup is never started without the user's explicit request; it writes only inside the app; any
   change outside the app (global tools, shared browser installs, user-level settings) is named
   individually and needs its own approval.
4. Local secret files and other per-machine files the framework creates are kept out of version
   control by default.
5. Tools the developer is told to run directly are either declared by the app or documented as
   coming through the framework.
6. An app can add its own readiness checks and setup steps (for example, that an app-specific
   local service can start) to the framework's check and setup, under the same rules as
   requirements 1 and 3: its checks change nothing, and its steps run only on explicit request.

## Justification

Every app worked on from more than one machine, session or agent hits this (SRC-52). Requirements
1–3 and 6 state the owner's chosen design (SRC-53) at requirement level: assessment without side effects,
setup on explicit request only, and scope discipline, because in a shared environment setup can
disturb other projects' state (SRC-53). Requirement 4 answers the builder's open check (SRC-06).
Requirement 5 answers F52 (d). Requirement 6 covers the app-specific part of the owner's design:
F53's readiness check includes "for this app's local mode, whether the feed server can start", and
F52's step 5 is an app-specific local service (SRC-52, SRC-53); the framework can't know such
steps, so the app must be able to add them. The pieces that have their own pairs are cross-referenced, not
repeated: local app secrets (P-05), the browser (P-13), the proxy (P-18), the Node version (P-20).

No conflict with a framework guarantee.

## Questions and assumptions

None.
