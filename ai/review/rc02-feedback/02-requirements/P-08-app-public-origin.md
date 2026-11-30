# P-08 The app's public origin

- **Pair ID:** P-08
- **Trace:** T-08; SRC-17 (F17), SRC-28 (F28), SRC-40 (F40), SRC-60 (FF retro 6), SRC-61 (FF retro 7), SRC-67 (FF priorities (b)), SRC-75 (FI-7), SRC-76 (DP §1), SRC-85 (KD-7)
- **Framework area:** domains/origin

## Problem statement

The framework computes a public origin for its own forgery check, but app code can't read it: the
platform environment is banned and the deployment information offered to the app holds only the
app and stage names (SRC-28, SRC-75). Locally, the dev proxy rewrites the request URL to a loopback
port while the browser's Origin is another, random port, so a correct app-level Origin check
rejected a legitimate local request (SRC-28, SRC-61). The builder added its own public-origin
setting and a loopback-only relaxation, "security logic I would rather not have had to write"
(SRC-61). In production the framework still treats the workers.dev address as the public origin
and prints it as such, while the app accepts writes only from its custom domain (SRC-40, SRC-60,
SRC-76, SRC-85).

## Requirement-level improvements

1. App code can read the public origin of the stage it runs in, in every stage, local included,
   and it is the same origin the framework's own checks use.
2. Locally, the origin the browser sends and the origin the app sees agree, so an origin check
   that is correct in production is correct in development without app-written exceptions.
3. Where a stage has a canonical origin other than the default (P-07), every framework output
   that names the public origin names the canonical one.

## Justification

Any app that builds absolute links (share links, exports, emails, callbacks) or checks the Origin
header needs its public origin (SRC-28). The framework already computes it, so exposing it removes
duplicated configuration, and requirement 2 removes the need for app-written security relaxations
(SRC-61). Requirement 3 answers the confusion of a printed origin that can't write (SRC-40).

No conflict with a framework guarantee: the platform environment stays closed to app code; only
the computed origin is exposed.

## Questions and assumptions

None.
