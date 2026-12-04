# ca-cvw.48 evaluation (PR #243, branch `rc03/test-isolation-followups`)

- **Evaluator:** an independent subagent (testing-standards rule 1). It did not write the code or the tests.
- **Commit evaluated:** `550cf366` (five commits on `origin/main` 528e10d7; tests, CI path map and a diagnosis addendum only, no product code).
- **Sources:** bead ca-cvw.48 and its comment (ca-cvw.49 N-1, N-2); `evaluations/ca-cvw.46.md` N-1..N-3;
  `evaluations/ca-cvw.49.md`; `diagnoses/cli-ac-001-bundleworker.md`; testing-standards rules 1, 2, 6, 8, 12.

## Verdict: PASS (no blocking findings; three non-blocking)

Every follow-up is done. The apps' `verify` now runs in a scratch copy, and the in-repo snapshot
really catches an in-place run. The addenda match the code and a reproduction. The path map selects
Package contents for the whole extends chain. Every new test fails under a mutation of the
behaviour it guards. No once-green assertion is weakened.

## Checks

All runs on this host (Node 22.22.1, `npm ci`, framework built). No test touched here needs type
stripping, so the host's Node was enough. CI for `550cf366` (run 47430129424): `classify`, `checks`
(22.22.0 and 22.x), `compliance` and `verify` passed. In that run's parallel compliance job,
`tests/skill/examples.test.ts` (2 tests) and `tests/skill/example-pages.test.ts` (2 tests, the
Chromium one included) passed, so the new snapshot did not catch any other writer in the full run.

### (a) N-1: `examples.test.ts` and `example-pages.test.ts` no longer write into `apps/`

| Run | Result |
|---|---|
| head, `vitest.integration.config.ts tests/skill/examples.test.ts` | 2/2 pass (376 s); afterwards `git status --ignored apps/` is empty, so `apps/template` and `apps/reference` are untouched |
| mutation: `cwd: inRepo` (the old in-place run) and the positive control removed, so that only the snapshot is left to catch it | both tests fail on the snapshot only: `apps/template was written while verify ran … expected [ …(60) ]`, `apps/reference … [ '+ .framework/', …(9) ]`; left behind: `apps/template/{.dev.vars,.framework,.logs,.wrangler,test-results,node_modules/.vite}`, `apps/reference/{.framework,node_modules/.vite}` (removed by hand afterwards) |

The positive control (`.framework/` in the copy) fails under the same in-place mutation: the copy
never takes `.framework/` over, so it exists there only if `verify` ran there. I reasoned this from
the code and did not run it separately. So a copy that `verify` never used cannot pass. `example-pages.test.ts` uses the shared
`scratchAppCopy`, so it now also skips `dist`, `.env.cloudflare`, `.mail`, `playwright-report` and
`blob-report`. `APP_LOCAL_STATE` equals `apps/template/.gitignore` plus `validation`. After the run,
the root `node_modules/.vite` holds only the outer Vitest's `results.json`, so the copies' linked
`node_modules` did not move a cache into the repository.

### (b) N-2: the diagnosis addenda

- **Starter pack.** Reproduced at head: `npm pack --json --pack-destination <tmp>` in
  `packages/create-prototype-app` exited 0. The tarball has 83 `template/`/`skill/` entries, and
  `README.md` got a new inode and mtime with the same size, as the addendum says. Every cited line
  checks out: `scripts/bundle.mjs` `bundle()` 20–38 and `--clean` 41–46; `bin/create-prototype-app.js:48-49`;
  `tests/skill/cloudflare-setup.test.ts:177`; `create.registry.test.ts:40` (in-place pack);
  `release.yml:78`, where `vitest.registry.config.ts` includes only `*.registry.test.ts`.
- **Apps' verify.** The addendum's red-check numbers (54 and 4 paths) differ slightly from mine
  (60 and 10). A different first run (Vite cache, `.dev.vars` already present) would explain that.
  The folders left behind match exactly. The readers it names are right, and a cloud compliance run
  includes only `tests/compliance/criteria` (`harness/selection.ts:30`), so the cloud-only writers
  in `apps/reference` (`secrets/generated.test.ts:119` and others) never run alongside this file.

### (c) N-3: path map

The extends chain is `packages/framework/tsconfig.build.json` → `tsconfig.json` → `../../tsconfig.node.json`
→ `./tsconfig.app.json`. `pack` now lists both root files, and `ci.yml:97-99` gates "Package
contents" on `linters` containing `pack`. The new test walks the chain from the file rather than
from a hard-coded list. Removing `tsconfig.node.json` from `pack` fails it, and so does removing
`tsconfig.app.json`.

### (d) ca-cvw.49 N-1, N-2: mutations

The five new or extended test files are 73/73 green at head. Each mutation was run against
`names.unit`, `secrets-cloud.unit`, `cloud-framework-secrets.unit` and `secrets-wiring.unit`:

| Mutation | Fails |
|---|---|
| rule: `"app"` gets no key (`!== "cloudflare"`) | names "app", secrets-cloud "app", wiring "app" (3) |
| rule: `"none"` gets the key | names "none", secrets-cloud "none", wiring "none" (3) |
| `list-command.ts` drops the mode / inlines the rule | 4 (shared app/none, wiring, secrets-cloud) / 3 (shared, all modes) |
| `describe.ts` drops the mode / inlines the rule | 2 / 3 (shared) |
| `target.ts` (deploy step 5) drops the mode / inlines the rule | 2 / 3 (shared) |
| `wiring.ts` drops `loadAuthMode` / hard-codes `"cloudflare"` | wiring "none" (1) / (1) |
| `secrets.ts:67` ignores `loadAuthMode` | 4 |

The sentinel mock in `cloud-framework-secrets.unit.test.ts` is a sound way to prove that all three
consumers call the one function with the app's mode. The wiring test runs the real `secretsBinding`,
with only the loader, the cloud store and the settings replaced.

### (e) Rule 8, no weakening

The diff only adds lines to every once-green test except `examples.test.ts` and
`example-pages.test.ts`:

- **`examples.test.ts`** keeps the `verify` exit-0 assertion, the tag and the timeout. It adds the
  snapshot and the positive control. Running in a copy instead of in place is cited
  `test-was-wrong`, against the new addendum, and that is right.
- **`example-pages.test.ts`** changes its copy helper only. Filing that as `refactor-only` is right.

The PR lists both.

## Findings

### Blocking

None.

### Non-blocking

- **N-1** The snapshot records files only (inode, size, mtime), not directory mtimes. A writer that
  creates a file in `apps/<app>` and removes it before the test ends would not be caught. That is
  the same create-then-clean shape as the starter's prepack/postpack. Today's writer (`verify`)
  leaves state behind, so the guard catches it. Adding each directory's mtime would close the gap.
- **N-2** The snapshot failure message prints the changed paths only up to Vitest's truncation:
  for `apps/template` it showed `[ …(60) ]` and no path. A diagnoser would have to rerun. Putting
  the first few entries into the message (`changed.slice(0, 20).join("\n")`) would fix it.
- **N-3** There are still two copy skip lists: `APP_LOCAL_STATE` in `tests/skill/support.ts` and
  `NOT_COPIED` in `tests/compliance/criteria/core/support/processes.ts`. The second still lacks `dist`
  and `.env.cloudflare`, so `scratchCopy` would copy a developer's local Cloudflare token file into a
  temp dir if one exists in `apps/template`. This is not a regression; sharing one list would remove
  the drift.
