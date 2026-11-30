# T-13 Plain vitest runs: default timeout and buried failures

- **Topic ID:** T-13
- **Source IDs:** SRC-22 (F22)
- **Framework area:** testing/tooling
- **Related topics:** T-14 (`verify` and its timeouts)

## Merged content

Primary:
- "A test that times out under plain `vitest run` buries the real failure under dozens of stack
  traces." Running one file with `npx vitest run tests/probe.test.ts` (outside `verify`, which
  sets 60 s timeouts), vitest's default 5 s timeout hit during an 857-session import. "The disposal
  then fired while requests were in flight, and every pending call logged a full JSON stack:
  `Attempted to use poisoned stub. Stubs to runtime objects must be re-created after calling
  Miniflare#setOptions() or Miniflare#dispose()`, 12+ times. The actual cause (`Test timed out in
  5000ms`) was at the bottom. Suggest shipping a `vitest.config.ts` in the template with the same
  60 s timeouts `verify` uses, so running a single file behaves the same." (SRC-22)

## Forced compromise (illustrative example)

None recorded in the sources beyond the buried failure itself (SRC-22).

## Questions and assumptions

None.
