# T-29 Spec editorial errors

- **Topic ID:** T-29
- **Source IDs:** SRC-94 (S1), SRC-95 (S2), SRC-96 (S3)
- **Framework area:** none: spec content (assumed, see Questions)
- **Related topics:** T-30

## Merged content

Advisory only (spec feedback):
- S1: "`layout-reference.json` points to the wrong section. Its `description` says 'see spec
  section 7.4', but the layout algorithm is §9.6 (and §6.14). §7 is the HTTP API. Minor … Fix:
  change to '§9.6'." (SRC-94)
- S2: "ui-spec has no §U13. Sections jump from U12 to U14, and there is a doubled `---` separator
  after U3. Not sure whether a section … was deleted by accident. I'm treating it as a numbering
  gap only." (SRC-95)
- S3: "IT-INT-07 and IT-INT-08 are listed inside the `IT-KEY` table (§18 of integration-tests.md)
  instead of §17 `IT-INT`. Looks like an append in the wrong place. I'll implement them under their
  IDs anyway." (SRC-96)

## Forced compromise (illustrative example)

None recorded in the sources.

## Questions and assumptions

- Spec content with no framework subject; framework area assumed "none: spec content" and the
  topic kept so step 2 can route it (topic-list.md Q1, Q2; commented on G1 `ca-qoi`).
