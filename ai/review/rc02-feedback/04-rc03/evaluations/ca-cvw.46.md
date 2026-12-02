# ca-cvw.46 evaluation (PR #237, branch `rc03/scaffold-dist-race`)

- **Evaluator:** an independent subagent (testing-standards rule 1). It did not write the code or the tests.
- **Commits evaluated:** `b076c904` (red), `80abb5c9` (green), `ebb8cdae` (red), `cd4578c0` (green).
- **Sources:** root-cause record `ai/review/rc02-feedback/04-rc03/diagnoses/cli-ac-001-bundleworker.md` (Proposed fix, Verification plan, Review); testing-standards rules 1, 3, 6, 8, 12 and `resources/failure-diagnosis.md`.

## Verdict: PASS (no blocking findings; three non-blocking)

The fix removes the writer from the shared `packages/framework/dist`, as the accepted record and its
Review direct. It does not guard one reader, retry, or widen a timeout. Both red tests are
deterministic and real. SKILL-AC-005 still checks everything its criterion requires. The real
`prepack` build that the test no longer runs is still run in CI by a step that nothing else shares.

## Checks

### (a) The red tests are real

All runs were on this host (Node 22.22.1, `npm ci`, `npm run build -w packages/framework`), one file at a time.

| Commit | Test | Result |
|---|---|---|
| `b076c904` (main's scaffold + the new assertion) | `tests/compliance/criteria/skill/scaffold.test.ts` (`COMPLIANCE_TARGET=local`) | 2/2 fail: "packages/framework (dist/ included) was rewritten by the scaffold step" (1386 entries, mtimes differ) |
| `cd4578c0` (head) | same | 2/2 pass |
| `ebb8cdae` (old in-place starter pack + the new assertion) | `packages/create-prototype-app/test/create.offline.test.ts` | fails: "packing the starter wrote into packages/create-prototype-app" |
| `cd4578c0` (head) | same | passes (full offline create, build, verify); `git status` clean afterwards |

The assertion compares path, inode, size and mtime, so a rebuild that rewrites a file with the same
bytes is still caught. It does not depend on timing, as the Review asked.

### (b) SKILL-AC-005 coverage and the prepack build

- The criterion ("Scaffolding into a directory with existing files stops without changing them") is
  still checked in full. The test still runs a separate process with the real argv parsing, the
  version check against the real `apps/template` pin, the refusal message, exit 1, a byte-identical
  target, and no `vendor/`, `package.json` or `node_modules`. Both targets (a clashing file, and
  only non-clashing files) are kept. No assertion is weakened, and none is removed.
- The old test never checked anything the `prepack` build produced. The refusal comes after the
  pack, and the tarball is not used. The only `prepack` coverage it gave was that the build
  succeeded.
- **The real `prepack` is still covered elsewhere.** The CI step "Package contents"
  (`.github/workflows/ci.yml:97-99`) runs `npm pack --dry-run` for the framework, the starter and the
  skill package. npm's `libnpmpack` runs `prepack` whenever `ignoreScripts` is unset, including on a
  dry run (checked in the `node:22.22.0-bookworm` image's npm, `libnpmpack/lib/index.js:19-28`). So
  this step runs `npm run build && node scripts/bundle-skill.mjs` for the framework and `bundle.mjs`
  for the starter. It is the last step of the `checks` job, after the unit tests, so nothing reads
  `dist/` at the same time. The path map selects it for `packages/**`, `skill/**`, `apps/template/**`
  and `package-lock.json` (`scripts/ci/path-map.json:127`). `release.yml:106` runs it again, and
  then the real packs, before publishing. This is not a coverage gap.

### (c) `support/scaffold-prebuilt.mjs` calls the scaffolder faithfully

- It imports `main` from `skill/scripts/scaffold.mjs` and calls `main(process.argv.slice(2), { pack })`.
  These are the arguments `skill/scripts/scaffold` passes. It sets `process.exitCode` to the returned
  status, as the real wrapper does. The only injected step is `pack`, through the documented
  injection point. The template dir, install, log and warn are the defaults.
- Its `pack` returns `{ tarball, version }` from `npm pack --json` of `packages/framework`, the same
  shape and version. So the version check against the template pin is the real one.
- Nothing hides a failure. A pack error throws inside `main`'s `try`, so `main` returns 1 with the
  message, as before. A throw from `main` itself still rejects the top-level await (`finally` only
  removes the temp folder), so the process exits non-zero.
- Checked by hand: no arguments gives exit 2 (usage); two positionals gives exit 2; an unknown flag
  gives exit 2; a non-empty target gives exit 1 with the refusal message.
- One harmless difference: the real `packFramework` leaves its `framework-pack-*` temp folder behind;
  this one removes it.

### (d) The starter pack (`create.offline.test.ts`) and other repo writers

- The fix is correct. It copies `package.json`, `bin`, `lib`, `README.md` and `LICENSE` to a temp
  stage. Those, with `template` and `skill`, are everything npm packs from this package (`files`:
  bin, lib, template, skill, plus the files npm always includes). It then calls the starter's own
  `bundle(stage)`, which is what `prepack` runs (template, skill, pinned README, and the version pin
  check), and packs with `--ignore-scripts`. `bundle()` reads `package.json` from the real folder
  and writes only under `out`. The test's assertions are unchanged.
- A sweep of the other files in the parallel integration run (`vitest.integration.config.ts`
  include globs) found no other writer of `packages/*/dist`, the starter's folder, `skill/` or
  `docs/`. The other packs use `--ignore-scripts`, the type checks force `noEmit`, and esbuild runs
  with `write: false`. See N-1 for one pre-existing in-repo writer of a different kind.

### (e) Rule 8

- Both once-green files are listed. `scaffold.test.ts` is filed as `test-was-wrong` and cites the
  accepted record, which named this exact test as the writer. That is right. The new
  unchanged-package assertions are listed as `strengthened`, which is also right.
- `create.offline.test.ts` is filed as `test-was-wrong` with the same record. See N-2.

## Findings

### Blocking

None.

### Non-blocking

- **N-1 (follow-up, pre-existing, not in this PR's diff).** `tests/skill/examples.test.ts:23` runs
  `npm --workspace apps/template run verify` (and the same for `apps/reference`) in place, during the
  parallel run. This writes gitignored state inside the repo: `apps/<app>/.framework/test-logs`,
  `.framework/local`, `.wrangler/state`, `test-results/`, and possibly `.logs/` and `.mail/`. The
  copy helpers that other parallel tests use skip most of these folders. `.mail` is in none of their
  skip lists, and `playwright-report` is not skipped by `scratchCopy` or `example-pages`.
  `secrets/no-leak.test.ts:113-115` switches branch on whether `apps/reference/.framework` exists,
  but only under a compliance target. No failure is attributed to this. Suggest a bead to check it:
  this is the same class of hazard, a shared folder written while other tests read it.
- **N-2 (rule 8 citation).** The `create.offline.test.ts` change has a red test, but no failure
  record. The cited record covers `packages/framework/dist`, not the starter's README, `template/` or
  `skill/`. The reason code is defensible as the "same class" of hazard. Better: add one line to the
  record's Review or a short addendum that names the starter writer, so the `test-was-wrong`
  citation points at evidence for this file too.
- **N-3 (minor coverage note).** The CI pack step is selected by `packages/**`, `skill/**`,
  `apps/template/**` and the lockfile. It is not selected by the root `tsconfig.node.json`, which
  `packages/framework/tsconfig.build.json` extends through `tsconfig.json`. The typecheck linter
  covers that file, and the release run packs for real, so this is only a note.

## CI

Implementer head `cd4578c0`: run 46901491647. `classify`, `checks` (22.22.0 and 22.x), `compliance`
and `verify` passed. The evaluator's commit only adds this file. CI for that commit is recorded in
the PR comment.
