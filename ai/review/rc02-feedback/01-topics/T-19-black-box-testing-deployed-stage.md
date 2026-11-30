# T-19 Black-box testing of a deployed production stage

- **Topic ID:** T-19
- **Source IDs:** SRC-45 (F45), SRC-46 (F46), SRC-76 (DP §1), SRC-87 (DP §4), SRC-91 (DP §6)
- **Framework area:** testing/tooling
- **Related topics:** T-16 (Playwright for testers), T-18 (test hooks local only), T-20 (`smoke`), T-35 (spec-side acceptance model)

## Merged content

Primary:
- The framework's testing story "(pinned Playwright, its own runner config) can't be reused by a
  black-box tester, so the kit ships its own small CommonJS harness." (SRC-45)
- "The framework offers nothing for black-box testing of a deployed production stage. `smoke` only
  targets `test-*` stages and logs in through the auth mock; there's no 'public smoke' mode.
  Everything the acceptance kit needs (route knowledge, headers, what's observable without admin)
  had to be written by hand from my own notes." (SRC-46)

Evidence of the consequences:
- DP §1: live feeds, real server clock, "Test hooks are **off** (there is no way to set or step
  server time)", no admin users configured, shared persistent production data that "nothing can
  be reset or deleted" (SRC-76).
- DP §4: a public tester can use the UI, create usernames, call `/api/*` with a cookie, fake the
  browser clock, make browser-side requests fail with `page.route`, read response headers, wait
  real time. Cannot (BLOCKED, "no admin / no test hooks"): set or step the server clock; change
  what the feeds serve; reset or seed the store; see admin statistics; run the scheduled refresh.
  (SRC-87)
- DP §6: per-scenario feasibility for a public tester; SE-12, SE-19, SE-23, SE-24 BLOCKED (feed
  control / admin), others feasible, adapted or partly feasible (SRC-91).

## Forced compromise (illustrative example)

- The acceptance kit's route knowledge, headers and observability notes were written by hand, and
  the kit ships its own harness (SRC-46, SRC-45); scenarios needing server time, feed control,
  store resets or admin are BLOCKED on the live deployment (SRC-87).

## Questions and assumptions

None.
