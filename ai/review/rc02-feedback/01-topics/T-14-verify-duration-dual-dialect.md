# T-14 verify duration and dual-dialect runs

- **Topic ID:** T-14
- **Source IDs:** SRC-13 (F13), SRC-25 (F25), SRC-64 (FF retrospective item 10), SRC-110 (S17)
- **Framework area:** testing/tooling
- **Related topics:** T-13 (single-file runs), T-24 (stray wrangler banner in F13), T-28 (F13 positive), T-36 (red-first cost)

## Merged content

Primary:
- "Baseline verify works out of the box in this sandbox, ~44 s. Type check, portability rules,
  migration checker, zod version, 28 tests on SQLite + 28 on Postgres (PGlite), then 3 e2e-api
  specs. All green with no setup. Nice that Postgres runs in-process with no Docker." (SRC-13)
- "`verify` takes ~2.5 min with 172 tests, because every test runs twice (SQLite + PGlite).
  That's acceptable as a gate but slow for an edit-test loop. I'm iterating with
  `npx vitest run <file>` and running `verify` at milestones. The two-dialect run did its job,
  though: it exposed a tie-ordering bug in my test (random UUID tie-break), which showed up on one
  dialect and not the other." (SRC-25)
- Retrospective item 10, speed: "`verify` takes about 3 minutes because everything runs twice
  (SQLite and Postgres)." (SRC-64)

Advisory (spec feedback):
- S17: "For a spec this size, per-test red/green with a ~45 s `verify` cycle is a lot of
  overhead." (SRC-110)

## Forced compromise (illustrative example)

- The builder iterated with `npx vitest run <file>` and ran `verify` only at milestones (SRC-25).

## Questions and assumptions

None. (The sources give ~2.5 min in F25 and "about 3 minutes" in the retrospective; both are
kept as stated.)
