# P-20 Node engine range

- **Pair ID:** P-20
- **Trace:** T-23; SRC-02 (F2), SRC-52 (F52 step 1), SRC-53 (F53)
- **Framework area:** setup/CLI

## Problem statement

The framework's package requires one exact Node patch version, so every install on any newer patch
of the same major version prints an `EBADENGINE` warning, which a fresh checkout must be told to
expect (SRC-02, SRC-52). The owner's readiness design checks whether the Node version is
compatible (SRC-53), which presumes a notion of a compatible range.

## Requirement-level improvements

1. The framework declares the range of Node versions it supports, and installing on any version in
   that range produces no engine warning.
2. A version outside the supported range is reported clearly, before it causes a failure.

## Justification

Every app installs the framework, and environments rarely have one exact patch version; a warning
that appears on every install teaches users to ignore warnings (SRC-02, SRC-52). Requirement 2
keeps the protection the pin is there for. The source suggests a range ("`>=22.22.0 <23` or
`^22.22.0` unless something really breaks"); the range itself is for step 3.

**Conflict with a framework guarantee (for G3, not settled here).** If the exact pin is how the
framework guarantees that apps run on the one runtime it was tested on, widening it trades that
guarantee for fewer warnings. G3 decides the supported range and how it is tested.

## Questions and assumptions

None.
