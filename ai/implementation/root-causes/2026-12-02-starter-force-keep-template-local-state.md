# Root cause: SKILL-AC-009 counts `apps/template/.dev.vars` as a template file

Status: rejected by review (2026-12-02); back to diagnosis for the corrections in the Review section

## Symptom

CI run 46842993414 (PR #233, WP-16, head 85dd7e15), job `compliance`, vitest phase:

```
FAIL tests/compliance/criteria/skill/starter-force-keep.test.ts > … > [SKILL-AC-009] starter --force leaves every existing file byte for byte as it was …
AssertionError: .dev.vars: expected [ '.claude/settings.json', …(130) ] to include '.dev.vars'
```

## Evidence

1. The test lists every file on disk under `apps/template` (`files(TEMPLATE)`) and expects the new app to have each (line 110 before the fix).
2. Earlier in the same job (08:44 in the log), "[SKILL-AC-004] apps/template's verify … passes" ran in `apps/template` in place. Since WP-05 (DEC-0854, on main), `dev` writes the generated framework secrets into `.dev.vars` on every start, so after that test `apps/template/.dev.vars` exists (git-ignored).
3. The starter never copies `.dev.vars`, by design: `SKIP` in `packages/create-prototype-app/lib/create.mjs` lists it with the other local-state names.
4. Local reproduction (2026-12-02): with `apps/template/.dev.vars` present (left by an earlier local run), the unchanged test fails with the same message; with the fix it passes. Deterministic.
5. WP-16 changes neither the starter, the template nor `dev`; it touches `skill/**`, which made CI select both SKILL suites in this run.

## Causal chain

1. WP-05 made `dev` (and so the template's `verify`, which starts it) write `.dev.vars` in the app directory.
2. SKILL-AC-004's in-place `verify` of `apps/template` runs before SKILL-AC-009 in the same compliance run.
3. SKILL-AC-009 takes every file on disk under `apps/template` for template content, including the git-ignored `.dev.vars`, which the starter deliberately skips, so the assertion fails.

## Alternatives ruled out

- **A WP-16 change in the starter or the template:** none (evidence 5).
- **The starter now dropping a committed file:** the only missing path is `.dev.vars`, which is git-ignored and not committed.
- **Flakiness or timing:** deterministic once the file exists (evidence 4).

## Proposed fix

The test compares against the template's files without the local-state names the starter never copies (`node_modules`, `dist`, `.framework`, `.wrangler`, `.logs`, `.dev.vars`, `test-results`, `playwright-report`, `blob-report`). The criterion speaks of the template files a new app gets; git-ignored local state is not one of them. The assertion is otherwise unchanged.

## Verification plan

1. Red: the unchanged test with `apps/template/.dev.vars` present fails (done locally, evidence 4).
2. Green: the fixed test passes in the same state (done locally, 6 of 6).
3. CI: PR #233's `compliance` job passes SKILL-AC-009.

## Review

Reviewer: the independent WP-16 evaluator (2026-12-02), who neither diagnosed this failure nor wrote the code or the fix.

Verdict: rejected

Reasons:

1. **Causal link 1 is not supported; the evidence contradicts it.** `dev` wrote `.dev.vars` long before WP-05: `ensureDevSecrets` has written it whenever a development secret was missing since the first service components (`6c7aed67`), and before WP-05 (`de0622e3^`) `DEV_GENERATED_SECRETS` already held `sessionKey` and `frameworkAuthSecret`. The template's `verify` has run `playwright test --project e2e-api`, whose `webServer` is `npm run dev`, since `560e9aff` (2026-10-31). WP-05 only added the app's generated secrets to the same file. So a run of SKILL-AC-004's template `verify` has left `apps/template/.dev.vars` behind since SKILL-AC-009's test was written (`0581d5e6`, 2026-11-29), not "since WP-05"; evidence 2 and link 1 need correcting.
2. **The record does not explain why the test passed before, so an alternative is not ruled out.** With the cause in place since 2026-11-29, the open question is why earlier runs passed. The CI logs answer it, and the record should say so: the failure depends on file order in the compliance job. In run 46842993414 (this PR, 85dd7e15), `tests/skill/examples.test.ts` (SKILL-AC-004's in-place `verify`) finished at 08:44:00 and `starter-force-keep.test.ts` ran after it (08:48:54, failed). In run 46845221804 (WP-10, d95f72ca, already containing WP-05), `starter-force-keep.test.ts` ran first (08:55:37, passed) and `examples.test.ts` after (09:08:09). The trigger is the order vitest gives the selected files, which changes with the selection; it is not WP-05 and not WP-16's skill change as such.
3. **What is right, and stays:** the mechanism (the test takes git-ignored local state under `apps/template` for template content, and the starter deliberately skips it), the deterministic reproduction, and the fix. Re-checked here in `node:22.22.0-bookworm` with `apps/template/.dev.vars` present: the test as on `14b9881d^` fails at line 110 with the same message, and the fixed test passes (6 of 6). `LOCAL_STATE` equals the starter's `SKIP` exactly, so the fix addresses the cause, not the symptom. Suggested, not required: import `SKIP` from `packages/create-prototype-app/lib/create.mjs` instead of copying it, so the two lists cannot drift.

To be accepted: correct evidence 2 and causal link 1 as in reason 1, add the order dependence with the two runs as evidence (reason 2) and the "why it passed before" alternative, and keep the fix. The rule 8 reason `test-was-wrong` stands once the record is accepted; the PR's rule 8 list must also name this change.
