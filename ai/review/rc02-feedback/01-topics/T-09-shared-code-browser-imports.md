# T-09 Value imports from src/shared in browser code

- **Topic ID:** T-09
- **Source IDs:** SRC-32 (F32), SRC-62 (FF retrospective item 8), SRC-67 (FF retrospective "Suggested priorities" (f))
- **Framework area:** shared code
- **Related topics:** none

## Merged content

Primary:
- "'Shared' code can't be shared with the browser at runtime." `verify` →
  `prototype-framework/allowed-imports`: `Import of "../shared/browse": browser code may import
  "../shared/browse" (shared code) only with a type-only import.` (6 errors). "It is in the table
  in http-and-validation.md ('shared code with `import type` only'), so it's my miss. But it
  surprised me: a folder called `shared` whose code the browser can't run means the conference
  profile, the username rule and the time formatting must exist twice (server and client)." The
  spec wants pure logic "shared by client and tests" and constants in "one conference profile".
  Workaround: client copies under `src/client/` plus a unit test that fails if they drift. "The
  skill gives no reason for the restriction. If it's about bundle contents, allowing value imports
  from `src/shared` (which may only import zod) seems safe. Otherwise the folder name is
  misleading." (SRC-32)
- Retrospective item 8: browser code may import `src/shared` for types only; "profile constants,
  time formatting and the username rule exist twice, held together by a drift test"; "the folder
  is named `shared` but can't be shared at runtime, which is the opposite of what the name says."
  (SRC-62)
- Suggested priority (f): "allow value imports from `src/shared` in the browser" (SRC-67).

## Forced compromise (illustrative example)

- Client copies of the conference profile, username rule and time formatting under `src/client/`,
  with a drift test against `src/shared` (SRC-32, SRC-62).

## Questions and assumptions

None.
