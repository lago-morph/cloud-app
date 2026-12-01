# <one-line summary of the failure>

Copy to `test-records/root-causes/<yyyy-mm-dd>-<slug>.md`, one file per failure, and keep the form of the lane you use ([failures.md](../reference/testing/failures.md)); delete the other form.

## Full lane

- **Status:** awaiting review

### Symptom

<the exact command, and its output as printed>

### Evidence

<logs, requests and responses, state, the test variations that confirm or rule out each hypothesis, and a minimal reproduction>

### Causal chain

<each link from the trigger to the failure, with the evidence for that link>

### Alternatives ruled out

<each other cause considered, and the evidence that rules it out>

### Proposed fix

<what changes, and why it addresses the cause, not the symptom>

### Verification plan

<the reproduction test that fails before the fix, and the tests and `npm run verify` that must pass after it>

### Review

<written by the reviewer, who did not find this cause: `accepted` or `rejected`, with reasons>

## Light lane

- **Status:** awaiting review
- **Lane:** light. <why each condition holds: one quoted line shows the cause; the fix changes only the test or its data; every check is kept; this test has not failed before in this work>
- **Symptom:** <the exact command, and the failing test's name>
- **Evidence:** `<the one quoted line of output>`. <what it shows>
- **Fix:** <the change to the test or its data>
- **Review:** <written by the reviewer, who did not diagnose it: `accepted` or `rejected`, with reasons, and the result of re-running the test and `npm run verify`>
