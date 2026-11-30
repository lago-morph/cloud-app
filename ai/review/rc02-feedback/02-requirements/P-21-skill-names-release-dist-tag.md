# P-21 Skill names the release's own dist-tag

- **Pair ID:** P-21
- **Trace:** T-25; SRC-07 (F7)
- **Framework area:** docs/skill

## Problem statement

The skill and a reference tell readers to create a new app with the starter's `@latest` tag, while
the release being read was published under `@next`; `latest` pointed to an older version with a
different auth model. Someone following the skill's own instruction for a second app would silently
get the older framework (SRC-07).

## Requirement-level improvements

1. Instructions shipped with a framework release for creating a new app lead to that same release
   (or say plainly which tag to use), whether the release is a candidate or final.

## Justification

Every app created from a release candidate is exposed, and the failure is silent: a different
framework version with a different model (SRC-07). The requirement is about the outcome
(following the skill yields the same release), so step 3 can check how much of it the current
wording already meets.

No conflict with a framework guarantee.

## Questions and assumptions

None.
