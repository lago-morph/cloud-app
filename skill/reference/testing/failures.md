# Diagnosing a failure

Read this when a test, `verify`, an e2e run, a build, a deploy or a smoke test fails, other than a test that is red on purpose during red/green, or when you are asked to diagnose, review or fix such a failure.

"Probably", "flaky" and "timing" are not causes without evidence. Never change a test or the code to make the failure go away before its cause is reviewed.

## Choose the lane

- **Light lane**, only when all of these hold: one quoted line of the failure's output shows the cause (a test asserting an order or a value the code never promised, a typo in test data); the fix changes only the test or its data, and no app code; the fix keeps every check (no skip, no removed assertion, no wider tolerance or timeout); and this test has not failed before in this work.
- **Full lane** for every other failure, and whenever the light lane's reviewer rejects.

Neither lane lets the author of the failing code diagnose it, and the reviewer never reviews a cause it found itself.

## Who does what

Each role is its own subagent. None of them wrote the code that failed. The main session briefs them with file paths, not file contents, and they answer with short summaries; the details go in the record.

- Full lane: a diagnoser, a reviewer, a fixer and a re-checker.
- Light lane: a diagnoser who also fixes, and a reviewer who also re-checks.

## The record

One record per failure, in the app's repository: `test-records/root-causes/<yyyy-mm-dd>-<slug>.md`, copied from [templates/ROOT-CAUSE.md](../../templates/ROOT-CAUSE.md). The full record's sections, in this order:

1. **Symptom**: the exact command and output.
2. **Evidence**: logs (`.logs/`, or the stage's log entry for the `requestId`, [troubleshooting.md](../troubleshooting.md)), requests and responses, state, variations of the test that confirm or rule out each hypothesis, and a minimal reproduction.
3. **Causal chain**, with the evidence for each link.
4. **Alternatives ruled out.**
5. **Proposed fix.**
6. **Verification plan.**
7. **Review**, which the reviewer writes. Until then the record says `Status: awaiting review`.

The light lane's short record has: **Lane** (`light`, and why each condition holds), **Symptom**, **Evidence** (the one quoted line and what it shows), **Fix**, and **Review**.

An unproven link means more evidence, never a guess.

## Steps, full lane

1. **Diagnose.** The diagnoser reproduces the failure, gathers the evidence and writes the record.
2. **Review.** The reviewer checks that the evidence supports every link, that the alternatives are ruled out, and that the fix addresses the cause, not the symptom. Its verdict is `accepted` or `rejected`, with reasons. A rejected record goes back to step 1.
3. **Fix, red then green.** A fixer adds the reproduction test, sees it fail, then fixes the code as the accepted record says, and sees it pass. Where the same defect is plainly in other code it is changing, it fixes and tests that too.
4. **Re-check.** A subagent that changed nothing re-runs the affected tests and `npm run verify`, and checks that no test was skipped or weakened. Its verdict is the only pass.

## Steps, light lane

1. **Diagnose and fix.** The diagnoser reproduces the failure, writes the short record, fixes the test, and sees it pass.
2. **Review and re-check.** The reviewer checks that the quoted line shows the cause, that every light-lane condition holds, and that the fix keeps every check; then it re-runs the test and `npm run verify`. Its verdict, `accepted` or `rejected`, is the only pass. Rejected: the failure goes to the full lane, starting at step 1 with a new diagnoser.

The changed test is a change to a once-green test with reason `test-was-wrong`, citing the record ([test-changes.md](test-changes.md)).

## Limits

- At most **3 attempts** per failure; one attempt is one pass through a lane's steps.
- Still open after 3 attempts: stop and tell the user, in plain words, what fails, what was tried, and the record's path.
- A suspected framework defect goes to `FRAMEWORK-ISSUE.md` (`SKILL.md` hard rules 6 and 7), with the record as its evidence.

## Examples

- [examples/tests.md](../../examples/tests.md): the tests a reproduction test is added beside.

## Stopping condition

Stop reading when the failure has an accepted record and its fix passed the re-check (in the light lane, the reviewer's), or when it stopped at the limits and you told the user.
