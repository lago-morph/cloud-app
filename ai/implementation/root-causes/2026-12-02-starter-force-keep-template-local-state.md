# Root cause: SKILL-AC-009 counts `apps/template/.dev.vars` as a template file

Status: accepted (second review, 2026-12-02)

## Symptom

CI run 46842993414 (PR #233, WP-16, head 85dd7e15), job `compliance`, vitest phase:

```
FAIL tests/compliance/criteria/skill/starter-force-keep.test.ts > … > [SKILL-AC-009] starter --force leaves every existing file byte for byte as it was …
AssertionError: .dev.vars: expected [ '.claude/settings.json', …(130) ] to include '.dev.vars'
```

## Evidence

1. The test lists every file on disk under `apps/template` (`files(TEMPLATE)`) and expects the new app to have each (line 110 before the fix).
2. `dev` writes `.dev.vars` in the app directory whenever a development secret is missing (`ensureDevSecrets`, since the first service components, `6c7aed67`; before WP-05 it already generated `sessionKey` and `frameworkAuthSecret`). The template's `verify` runs `playwright test --project e2e-api`, whose `webServer` is `npm run dev`, since `560e9aff` (2026-10-31). So any run of SKILL-AC-004's in-place template `verify` (`tests/skill/examples.test.ts`) leaves `apps/template/.dev.vars` behind (git-ignored), and has done so since SKILL-AC-009's test was written (`0581d5e6`, 2026-11-29). WP-05 only added the app's generated secrets to the same file.
3. The starter never copies `.dev.vars`, by design: `SKIP` in `packages/create-prototype-app/lib/create.mjs` lists it with the other local-state names.
4. Order in CI, from the job logs: in run 46842993414 (this PR, 85dd7e15) `tests/skill/examples.test.ts` finished at 08:44:00 and `starter-force-keep.test.ts` ran after it (08:48:54) and failed. In run 46845221804 (WP-10, d95f72ca, already containing WP-05) `starter-force-keep.test.ts` ran first (08:55:37) and passed, and `examples.test.ts` ran after (09:08:09).
5. Local reproduction (2026-12-02, and re-checked by the reviewer in `node:22.22.0-bookworm`): with `apps/template/.dev.vars` present, the unchanged test fails at line 110 with the same message; the fixed test passes (6 of 6). Deterministic.
6. WP-16 changes neither the starter, the template nor `dev`.

## Causal chain

1. A run of the template's `verify` in place (SKILL-AC-004, `tests/skill/examples.test.ts`) starts `dev`, which writes `apps/template/.dev.vars` (evidence 2). This has been so since SKILL-AC-009's test exists.
2. When vitest happens to run `examples.test.ts` before `starter-force-keep.test.ts` in the same compliance job, the file is present when SKILL-AC-009 runs (evidence 4). The order depends on the files CI selects for the change, so it differs between PRs.
3. SKILL-AC-009 takes every file on disk under `apps/template` for template content, including the git-ignored `.dev.vars`, which the starter deliberately skips, so the assertion fails (evidence 1, 3, 5).

## Alternatives ruled out

- **WP-05 introduced the file:** no; `dev` wrote `.dev.vars` and the template's `verify` ran `dev` long before (evidence 2).
- **Why it passed before:** in the earlier runs that selected both files, `starter-force-keep.test.ts` ran before `examples.test.ts` (evidence 4, run 46845221804), or the in-place `verify` was not selected; the defect was latent, order-dependent.
- **A WP-16 change in the starter, the template or `dev`:** none (evidence 6); WP-16's change set only changed which files CI selected and so the order.
- **The starter now dropping a committed file:** the only missing path is `.dev.vars`, which is git-ignored and not committed.
- **Flakiness or timing:** deterministic once the file exists (evidence 5).

## Proposed fix

The test compares against the template's files without the local-state names the starter never copies, exactly the starter's `SKIP` in `packages/create-prototype-app/lib/create.mjs` (copied: the compliance harness's typecheck cannot import the untyped `.mjs`). The criterion speaks of the template files a new app gets; git-ignored local state is not one of them. The assertion is otherwise unchanged, and the result no longer depends on test order.

## Verification plan

1. Red: the unchanged test with `apps/template/.dev.vars` present fails (evidence 5).
2. Green: the fixed test passes in the same state, and without the file.
3. CI: PR #233's `compliance` job passes SKILL-AC-009.

## Review

Verdict: accepted

Second review (2026-12-02), by the same independent WP-16 evaluator (not the diagnoser, the code's author or the fixer). Every link now has evidence that supports it. Link 1 rests on the code history (`6c7aed67`, `de0622e3^`, `560e9aff`, `0581d5e6`). Link 2 rests on the two CI logs, which the reviewer read himself. Link 3 rests on the test and the starter's `SKIP`, plus the reproduction the reviewer re-ran. The record now rules out the alternatives: WP-05, why it passed before (test order), a WP-16 change, a dropped committed file, and flakiness. The fix addresses the cause: the comparison leaves out exactly the starter's `SKIP`, so the result no longer depends on test order. The reason given for copying `SKIP` (the harness typecheck refuses the untyped `.mjs`) is acceptable; the copy needs to be kept in step with `create.mjs`. The rule 8 reason `test-was-wrong` stands, and the PR lists it.

Second review requested: the corrections asked for by the first review are made above: evidence 2 and link 1 corrected, the order dependence and the "why it passed before" alternative added; the fix keeps its copy of the starter's `SKIP`, since the harness typecheck refuses the untyped `.mjs` import.

### First review (2026-12-02)

Reviewer: the independent WP-16 evaluator (2026-12-02), who neither diagnosed this failure nor wrote the code or the fix.

Outcome of the first review: rejected

Reasons:

1. **Causal link 1 is not supported; the evidence contradicts it.** `dev` wrote `.dev.vars` long before WP-05: `ensureDevSecrets` has written it whenever a development secret was missing since the first service components (`6c7aed67`), and before WP-05 (`de0622e3^`) `DEV_GENERATED_SECRETS` already held `sessionKey` and `frameworkAuthSecret`. The template's `verify` has run `playwright test --project e2e-api`, whose `webServer` is `npm run dev`, since `560e9aff` (2026-10-31). WP-05 only added the app's generated secrets to the same file. So a run of SKILL-AC-004's template `verify` has left `apps/template/.dev.vars` behind since SKILL-AC-009's test was written (`0581d5e6`, 2026-11-29), not "since WP-05"; evidence 2 and link 1 need correcting.
2. **The record does not explain why the test passed before, so an alternative is not ruled out.** With the cause in place since 2026-11-29, the open question is why earlier runs passed. The CI logs answer it, and the record should say so: the failure depends on file order in the compliance job. In run 46842993414 (this PR, 85dd7e15), `tests/skill/examples.test.ts` (SKILL-AC-004's in-place `verify`) finished at 08:44:00 and `starter-force-keep.test.ts` ran after it (08:48:54, failed). In run 46845221804 (WP-10, d95f72ca, already containing WP-05), `starter-force-keep.test.ts` ran first (08:55:37, passed) and `examples.test.ts` after (09:08:09). The trigger is the order vitest gives the selected files, which changes with the selection; it is not WP-05 and not WP-16's skill change as such.
3. **What is right, and stays:** the mechanism (the test takes git-ignored local state under `apps/template` for template content, and the starter deliberately skips it), the deterministic reproduction, and the fix. Re-checked here in `node:22.22.0-bookworm` with `apps/template/.dev.vars` present: the test as on `14b9881d^` fails at line 110 with the same message, and the fixed test passes (6 of 6). `LOCAL_STATE` equals the starter's `SKIP` exactly, so the fix addresses the cause, not the symptom. Suggested, not required: import `SKIP` from `packages/create-prototype-app/lib/create.mjs` instead of copying it, so the two lists cannot drift.

To be accepted: correct evidence 2 and causal link 1 as in reason 1, add the order dependence with the two runs as evidence (reason 2) and the "why it passed before" alternative, and keep the fix. The rule 8 reason `test-was-wrong` stands once the record is accepted; the PR's rule 8 list must also name this change.
