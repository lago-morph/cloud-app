# T-06 Scheduled jobs

- **Topic ID:** T-06
- **Source IDs:** SRC-11 (F11), SRC-16 (F16), SRC-60 (FF retrospective item 6), SRC-67 (FF retrospective "Suggested priorities" (d)), SRC-71 (FI-3), SRC-83 (KD-5), SRC-87 (DP §4), SRC-105 (S12), SRC-133 (SF mapping preamble), SRC-138 (SF retrospective item 4)
- **Framework area:** scheduling
- **Related topics:** T-12 (overall measure)

## Merged content

Primary:
- The references have "no mention of cron/scheduled jobs"; the spec needs a daily refresh
  (SRC-11).
- "No scheduled jobs. No cron/scheduled support; the Worker exports only `fetch`. 'Refresh every
  day at 06:00' has no home." (SRC-16)
- Retrospective item 6: "Two common needs of a deployed app." Scheduled refresh: "the daily
  refresh is unmet; only a manual trigger exists." (SRC-60)
- Suggested priority (d): "declared cron" (SRC-67).
- FI-3 (open, spec adapted): `dist/targets/cloudflare/public.js` exports only `fetch`; "no API for
  cron triggers"; expected "a declared schedule that calls an app function"; workaround not
  taken: a `scheduled` export or cron trigger in hand-written Wrangler config; blocked: §6.6
  automatic daily refresh ("the function and a manual admin trigger exist") (SRC-71).

Evidence of the consequences:
- KD-5: "No automatic daily refresh (the platform has no scheduler). The manual trigger is
  admin-only, and no admin exists." Affects §6.6, SE-23. (SRC-83)
- DP §4: a public tester cannot "run the scheduled refresh" (SRC-87).

Advisory (spec feedback):
- The framework has no cron (SRC-133).
- S12: `scheduledRefresh(at)` exists and is tested, with an admin-only manual trigger
  `POST /api/admin/scheduled-refresh`, "but nothing runs it daily, because the framework can't
  register a cron trigger. IT-REF-04 … is trivially true." (SRC-105)
- SF retrospective item 4: §6.6 says the mechanism is "the implementation's choice", yet still
  requires a daily automatic refresh (SRC-138).

## Forced compromise (illustrative example)

- KD-5: the daily refresh does not run; only an admin-only manual trigger exists (SRC-83,
  SRC-105).

## Questions and assumptions

None.
