# P-06 Scheduled jobs

- **Pair ID:** P-06
- **Trace:** T-06; SRC-11 (F11), SRC-16 (F16), SRC-60 (FF retro 6), SRC-67 (FF priorities (d)), SRC-71 (FI-3), SRC-83 (KD-5), SRC-87 (DP §4); supporting (advisory): SRC-105 (S12), SRC-133 (SF preamble), SRC-138 (SF retro 4)
- **Framework area:** scheduling

## Problem statement

The framework has no scheduled entry point: the deployed Worker exports only `fetch`, and there is
no way to declare a cron trigger (SRC-16, SRC-71). Periodic work an app must do on its own
("refresh every day at 06:00") has no home; the app can only offer a manual trigger, which here
was admin-only with no admin configured, so the automatic refresh never runs and a public tester
can't run it either (SRC-60, SRC-83, SRC-87). The references don't mention scheduling (SRC-11).

## Requirement-level improvements

1. An app can declare work that runs on a schedule in each deployed stage, without hand-written
   platform configuration.
2. Scheduled work runs with the same capabilities and guarantees as request handling (data,
   configuration, secrets, logging), and its failures are logged and visible.
3. Scheduled work can be triggered and tested locally and with the framework's test tools, without
   waiting for the schedule.

## Justification

Schedules are named in the goal statement. Periodic refreshes, clean-ups, reminders and digests
are common to many apps; without a scheduler such work either doesn't run (KD-5) or needs a
workaround the hard rules forbid (FI-3, "workaround not taken"). Requirement 2 keeps scheduled code
inside the framework's guarantees; requirement 3 is chosen because scheduled work must be reachable
without the schedule: the builder could only offer the refresh function and a manual admin
trigger (SRC-71), and work that only the schedule can start can't be checked with the
framework's own test tools either. SRC-87 (a public tester could not run the scheduled refresh on
the live stage) shows the cost in production; requirement 3 doesn't address it, since production
stays closed to test-only access (P-15 requirement 4, P-16 requirement 1). S12
(the scheduler test is "trivially true") supports this only.

No conflict with a framework guarantee.

## Questions and assumptions

None.
