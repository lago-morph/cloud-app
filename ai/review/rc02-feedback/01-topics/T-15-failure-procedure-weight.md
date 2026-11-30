# T-15 Weight of the test-failure procedure

- **Topic ID:** T-15
- **Source IDs:** SRC-26 (F26), SRC-64 (FF retrospective item 10)
- **Framework area:** testing/tooling
- **Related topics:** T-14

## Merged content

Primary:
- "The failure procedure is heavy for trivial failures. testing/failures.md requires, for *every*
  failure, a diagnoser subagent, a separate reviewer subagent, a fixer, and a re-checker, plus a
  record in `test-records/root-causes/`. For a test that asserts an order the API never promised
  (cause visible from one line of code), I wrote the record but reviewed it myself. That deviates
  from the skill and I've marked it in the record. Suggest a 'trivial / self-evident' lane, e.g.
  when the record's evidence is a single quoted line." (SRC-26)
- Retrospective item 10, process: "the failure procedure (diagnoser, reviewer, fixer and
  re-checker subagents for every failure) is heavy for trivial test bugs." (SRC-64)

## Forced compromise (illustrative example)

- The builder reviewed a trivial root-cause record personally, deviating from the skill, and
  marked the deviation in the record (SRC-26).

## Questions and assumptions

None.
