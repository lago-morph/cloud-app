# P-19 Starter naming

- **Pair ID:** P-19
- **Trace:** T-22; SRC-01 (F1), SRC-03 (F3), SRC-04 (F4), SRC-08 (F8)
- **Framework area:** setup/CLI

## Problem statement

The starter's app-name rule allows only lowercase letters and digits, so an app meant to live at a
hostname with dashes had to take a different name; the builder expected kebab-case since the
platform's service names allow it, and couldn't tell whether there is a reason (SRC-03). The
starter names `package.json` after the directory, not the `--name` given, while the docs read as if
both get the `--name` (SRC-08). The starter's git behaviour and `--help` worked well (SRC-01,
SRC-04).

## Requirement-level improvements

1. An app name can use the forms commonly used in hostnames and service names (including dashes),
   unless a target platform's resource naming forbids it, in which case the rule's reason is
   stated where the rule is shown.
2. The documentation and the starter agree on which names the `--name` option sets.
3. The starter's current behaviour in an existing git repository and its short `--help` are kept.

## Justification

Every new app goes through the starter, and kebab-case names are the common convention for
hostnames and services; an unexplained narrower rule forces a different name than the one wanted
(SRC-03). Requirement 1 is stated conditionally because the source doesn't know whether a resource
naming limit lies behind the rule (SRC-03); step 3 can find out. Requirement 2 removes a docs/tool
mismatch (SRC-08). Requirement 3 keeps the positives (SRC-01, SRC-04).

No conflict with a framework guarantee.

## Questions and assumptions

None.
