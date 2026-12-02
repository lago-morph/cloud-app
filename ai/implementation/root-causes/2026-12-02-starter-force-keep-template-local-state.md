# Root cause: SKILL-AC-009 counts `apps/template/.dev.vars` as a template file

Status: proposed (fix applied in PR #233; the independent WP-16 evaluator reviews it)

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

Status: awaiting review

The independent evaluator of WP-16 reviews this record (rule 8 reason `test-was-wrong`).
