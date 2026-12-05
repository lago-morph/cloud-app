# Test isolation: race patterns in the test suite, every current instance, and a class-level fix

Bead ca-e3r.2, step 1 (research). Owner decision 2026-12-05: fix the class of test races, not one
test at a time. This document changes no code or test.

- **Method.** Read-only: grep and read of `tests/`, `packages/*/test`, `packages/framework/src`
  (only where tests reach it), the Vitest and Playwright configs, the harness and the workflows;
  the precedent records; `gh` for CI logs. No suite, dev server or build was run.
- **Base.** origin/main `83b13061`. PR #246 (ca-cvw.50) is still open, and its diff is taken into account.
- **CI scan.** The failed jobs of the last 55 failed `ci.yml` runs and of the 3 failed release
  runs were grepped for race signatures: `does not provide an export`, `was written while`,
  `ECONNRESET`, `socket hang up`, `EADDRINUSE`, `ENOENT`, `EBUSY`, `index.lock`,
  `Unexpected end of JSON`, `fetch failed`. Only the two known races appear: run 42437101662
  (the ca-cvw.46 class, E7 there) and release run 47458304574 (ca-cvw.50). `--status failure`
  does not list a run whose rerun passed, so run 47447945054 (ca-e3r.1) is missing from the scan.
  The one `socket hang up` hit (46821474167) is a fixture string in a unit test, not a race.
- **Severity.** **High**: observed in CI, or a deterministic hazard in a full run. **Medium**: a
  concrete writer and reader (or a known mechanism) exist, but no failure has been seen.
  **Low**: latent or conditional.

## How the suite runs in parallel (the context every pattern depends on)

- The harness runs its runners **one after another**: Vitest integration, then Vitest unit (local
  only), then one Playwright invocation with three projects (`tests/compliance/harness/driver.ts:489-503`).
- **Within Vitest**, files run in parallel with `pool: "forks"` and Vitest's default isolation, one
  process per file (`vitest.integration.config.ts`, `vitest.unit.config.ts`).
- **Within Playwright**, files are spread over workers. A worker process is **reused across
  files**, and the tests of one file run serially (`fullyParallel` is not set). Six files force
  `mode: "serial"`.
- **Before the runners** start, the harness builds `packages/framework/dist` (`driver.ts:440`)
  and starts **`dev` in `apps/reference` in place** for the whole local run (`driver.ts:472`,
  `node-deps.ts:132-133`). The spec requires this (docs/components/compliance.md "Driver"). That
  `dev` keeps writing `apps/reference/{.wrangler,.logs,.mail}` and `.framework/vite` (its Vite
  cache, `packages/framework/src/cli/dev/plan.ts:19-26`) for the entire run.
- **Shared by all three runners:** one mock-oauth2-server container per runner invocation, or
  CI's one container (`MOCK_OAUTH2_URL`).
- **The common root cause.** Every precedent has the same shape: two things that run at the same
  time share something mutable that neither of them owns. The fix therefore has to remove the
  sharing, not guard each reader.

## Precedents (what has already happened)

| Item | Pattern | What was shared | Status |
|---|---|---|---|
| ca-cvw.46, PR #237 (`diagnoses/cli-ac-001-bundleworker.md`) | P1 in-place write | `packages/framework/dist`, rebuilt by `npm pack` → `prepack` in SKILL-AC-005 while other files ran the CLI from it | fixed (prebuilt pack) |
| same record, addendum | P1 | `packages/create-prototype-app/{template,skill,README.md}` (in-place starter pack) | fixed (staging dir) |
| SKILL-AC-009 (`root-causes/2026-12-02-starter-force-keep-template-local-state.md`) | P1 + P2 + P10 | `apps/template/.dev.vars` written by an in-place `verify`, read by a test that walked the on-disk template | fixed (skip list) |
| ca-cvw.48, PR #243 (`evaluations/ca-cvw.48.md`) | P1 | `apps/{template,reference}` written by SKILL-AC-004's in-place `verify` | fixed (scratch copy and snapshot guard) |
| ca-cvw.50, PR #246 (`root-causes/2026-12-04-ca-cvw.50-…`) | P3 | the snapshot guard from #243 saw the harness's own `dev` write `apps/reference/.wrangler` and `.logs` | PR open (guard narrowed) |
| ca-e3r.1 (comment on PR #245) | P9a | a keep-alive socket reused after a 5 s idle gap (lead only, not diagnosed) | open |
| `diagnoses/local-unit-timeouts.md` | not a race | host Node without type stripping; host load | environment |
| 2026-11-08 `rc01-mock-oauth2-classpath-race` | P1 | one `lib/` written by two Maven runs | fixed (Docker image) |
| 2026-10-20 `mig-ac-002-workerd-crash` | P6 port | picked-then-released ports | fixed (port 0) |
| 2026-10-20 `SEC-AC-002-depends-on-sec-ac-001` | P10 | state between tests of one file under `--only` | fixed |
| 2026-10-31 `native-copy-fetch-failed`, 2026-10-20 `CLI-AC-002-MIG-AC-001-offline-verify-fetch-failed` | P9a | a pooled keep-alive socket that workerd closed after 5 s idle | fixed in code |
| 2026-11-08 `rc01-role-refresh-pglite`, 2026-10-31 `C-mig-record-order-tie` | P9d | the real clock crossing a second boundary; a same-millisecond tie | fixed |
| D-01, D-03, B-05, data-api-fake, selection-e2e004 | P9c | deadlines under host load | handled by the 30 s unit limit |

---

## P1. In-place writes into `apps/*`, `packages/*` or another shared tree

**Why it races.**
- A test runs a command that writes where other parallel files read: build output, `.wrangler`,
  `.logs`, `.dev.vars`, `.framework`, `node_modules/.vite`, the lockfile, a package's `prepack` output.
- Most writers truncate and then write (`tsc` and `writeFileSync` do), so a reader can see an empty
  or half-written file. A reader that copies the folder can also take over another test's state.
- Whether a collision happens depends on scheduling, so a writer hides for weeks. ca-cvw.46 was
  first hit on 2026-11-08 and diagnosed on 2026-12-02.

**Current instances (open):**

| # | Where | What it writes | Severity |
|---|---|---|---|
| 1.1 | `tests/compliance/criteria/secrets/generated.test.ts:100`, `:104`, `:119` (cloud target) | `secrets list` and a **`deploy` in `apps/reference`** (`cwd: REFERENCE_DIR`): writes `apps/reference/.framework/<target>/…` and the build output while other cloud files copy or read that folder (`compl/prodcheck.test.ts:90`, `secrets/no-leak.test.ts:113`) | Medium (cloud runs only) |
| 1.2 | `tests/compliance/criteria/cli/describe.test.ts:224` (cloud) | `describe` in `apps/reference`. It reads records and may write nothing, but nothing makes sure of that | Low |
| 1.3 | `tests/compliance/criteria/cli/support/admins.ts:26` | `admins` defaults to `cwd: REFERENCE_DIR` (cloud) | Low |
| 1.4 | `packages/create-prototype-app/test/create.registry.test.ts:29`, `:40` | an in-place `npm pack` **with** scripts, which writes `template/`, `skill/` and `README.md` into the package. Today it runs only alone (`release.yml:78`), but a read-only tree (design §b) would refuse it | Low now; a blocker for §b |
| 1.5 | The copy helpers that **symlink the repository's `node_modules`** into a copy: `tests/compliance/criteria/core/support/processes.ts:114`, `tests/skill/support.ts:55`, `tests/compliance/criteria/mig/support/stage.ts:150`, `packages/framework/test/integration/sql/support/app-dir.ts:44`, `packages/framework/test/integration/core/harness/harness.ts:73`, `packages/framework/test/fixtures/support/app.ts:121`, `:136`, `tests/compliance/criteria/compl/support.ts:60` (per workspace) | When a copy runs Vitest (`verify` and `test` run the app's tests), the tool writes its cache under `<copy>/node_modules/.vite/…`. Through the symlink, that is the **repository's** `node_modules/.vite`, shared by every copy and by the outer Vitest. Unproven: the ca-cvw.48 evaluation found only one `results.json` there, but writes from several copies to the same path would look exactly like that | Low (unproven) |
| 1.6 | `tests/compliance/e2e/support/apps.ts:47` (`copyApp`) and `packages/framework/test/integration/testing/playwright-browser-check.test.ts:42` | copies under the repository's git-ignored `.framework/e2e/`. They are outside `apps/` and `packages/` and unique per copy, so nothing reads them; they are kept in the repository so that `@playwright/test` resolves to the workspace's copy | Low (an allowed scratch root) |

**Allowed in-place writers (by spec):**
- `tests/compliance/harness/node-deps.ts:132-133`: the harness's local `dev` in `apps/reference`.
- `node-deps.ts:224-231`: the harness's cloud deploys from `apps/reference`.
- The CI and release steps that set `apps/reference/.dev.vars` before the run (`ci.yml:143`,
  `release.yml:100`). These run before the runners or outside them.

**Fixed:** `scaffold.test.ts` (#237), `create.offline.test.ts` (#237), `tests/skill/examples.test.ts` (#243).

**Class-level remedy:**
- A test never runs a writing command in the repository. It runs the command in a copy made by
  the one scratch helper (design §a).
- The source tree is read-only for the length of a run, so that a new writer fails at once, in the
  test that wrote (design §b).
- Each copy gets its own `node_modules` directory: per-entry links, not one link to the whole
  folder. Tool caches then stay in the copy.

## P2. Reading the working tree (on-disk, ignored local state included) instead of committed content; diverging skip lists

**Why it races.**
- `apps/*` on disk holds more than the source. It also holds the developer's own `dev` state, the
  harness `dev`'s state, which changes during the run, and whatever an earlier in-place run left.
- A test that walks or copies the folder and filters it with a hand-written skip list can do any
  of three things:
  - take over state, as SKILL-AC-009 did with `.dev.vars`;
  - read a file while it is being replaced (ENOENT, or a partial copy);
  - pass or fail depending on what the developer ran earlier.
- Six skip lists exist, and they disagree.

**Current instances:**

| # | Where | Issue | Severity |
|---|---|---|---|
| 2.1 | `tests/compliance/criteria/core/support/processes.ts:104` (`scratchCopy`, 27 files and 40 calls) | the list lacks `dist` and `.env.cloudflare` | Medium |
| 2.2 | `tests/skill/support.ts:44` (`APP_LOCAL_STATE`, `scratchAppCopy`) | complete today, but a separate copy of the list | Low |
| 2.3 | `tests/compliance/e2e/support/apps.ts:39` (`copyApp`, 15 files and 19 calls) | the list lacks `.mail`, `.env.cloudflare` and `validation` | Medium |
| 2.4 | `tests/compliance/criteria/mig/support/stage.ts:141` (`copyReferenceApp`) | the list lacks `.mail`, `test-results`, `playwright-report`, `blob-report`, `.env.cloudflare` and `validation`. The harness `dev` writes `apps/reference/.mail` during a run, and this helper copies it while it is being written | Medium |
| 2.5 | `packages/framework/test/integration/sql/support/app-dir.ts:27` (`createAppDir`, 5 files) | copies the on-disk `apps/template`. The list lacks `.mail`, `test-results`, `playwright-report`, `blob-report`, `.env.cloudflare` and `validation` | Low |
| 2.6 | `tests/compliance/criteria/skill/starter-force-keep.test.ts:71-72` | `files(TEMPLATE)` filtered by its own list, which lacks `.mail`, `.env.cloudflare` and `validation` | Medium (it has already failed once, as SKILL-AC-009) |
| 2.7 | `tests/skill/cloudflare-setup.test.ts:174` | `filesUnder(apps/template)` reads every file except `node_modules`: `.wrangler`, `.logs`, `.framework` and binary state, if present | Low |
| 2.8 | `tests/skill/example-copies.test.ts:87` | `filesUnder(apps/demo)` reads the same kind of state | Low |
| 2.9 | `tests/compliance/e2e/support/packs.ts:55` (`packStarter`) | `cpSync(packages/create-prototype-app)` skips only `node_modules`, so a `template/`, `skill/` or `.README.repo.md` left behind by an interrupted pack goes into the starter under test | Low |
| 2.10 | `tests/compliance/criteria/secrets/no-leak.test.ts:113-114` (local) | `filesContaining(apps/reference/.framework)` walks the **live** build output of the harness `dev`, including `.framework/vite`, which Vite rewrites (renaming `deps_temp_*` to `deps`) when it finds a dependency late. A file renamed during the walk fails the test with ENOENT | Medium-low (unproven) |

**Class-level remedy:**
- One definition of "app content": **`git ls-files -co --exclude-standard -- <dir>`**, meaning
  tracked files plus untracked files that are not ignored, so a developer's edits in progress are
  included.
- The scratch helper copies exactly that set. Static checks read exactly that set. No skip list
  exists any more, and ignored state cannot leak in by construction.
- A check that must look at the harness deployment's own output (2.10) reads a snapshot taken
  before the runners start, or builds its own copy (the `else` branch of 2.10 already does this).

## P3. Snapshot or guard checks that observe directories other writers legitimately touch

**Why it races.**
- A before/after snapshot of a folder fails if anything at all writes there during its window.
  That includes legitimate writers, such as the harness `dev` (ca-cvw.50).
- In a parallel run, the snapshot also cannot tell which test wrote.
- A narrowed snapshot (#246) depends on knowing every legitimate writer's paths.

**Current instances:**

| # | Where | Observed folder | Severity |
|---|---|---|---|
| 3.1 | `tests/skill/examples.test.ts` (`tree(apps/reference)`; #246 leaves out `.wrangler`, `.logs` and `.mail`) | still includes `apps/reference/.framework/`, where the harness `dev` writes `.framework/vite` (its Vite cache) and `.framework/local/dev-server.json`. If a browser-asset request during the window makes Vite re-optimize (SEC-AC-002 fetches the assets, `no-leak.test.ts:128`), the guard fails again. This is a residual risk, unproven; #246's evidence found only `.wrangler` and `.logs` changes | High (observed in release run 47458304574; residual after #246) |
| 3.2 | `tests/skill/examples.test.ts` (`tree(apps/template)`) | nothing writes there during a run today | Low |
| 3.3 | `packages/create-prototype-app/test/create.offline.test.ts:36-44,58` (`packageFiles` snapshot) | nothing else writes there today | Low |
| 3.4 | `tests/compliance/e2e/E2E-002.spec.ts:41` (`git status apps/demo` must be clean) | sees only files that are not ignored | Low |
| 3.5 | `tests/compliance/criteria/core/deployment.test.ts:17` (`git status apps/reference/src`) | the same | Low |
| 3.6 | `tests/compliance/criteria/secrets/no-leak.test.ts:109` (`git grep --untracked` of the whole working tree) | any untracked, non-ignored file that any parallel test creates anywhere in the repository | Low |

**Class-level remedy:**
- One run-wide guard on the **protected set** replaces the per-test snapshots.
  - The protected set is the source tree plus named build outputs, never ignored local state.
  - The guard is enforced by permissions, so the offending write itself fails (design §b).
- Per-test snapshots are then redundant. Whether to keep them as belt and braces, or drop them
  under rule 8, is decision D5.
- Positive controls stay: SKILL-AC-004's check that the copy has its own `.framework/` really
  ran `verify`.

## P4. A shared long-lived server that some tests read and others mutate

**Why it races.**
- The harness's reference `dev` serves every local criterion that uses `client()` or
  `COMPLIANCE_BASE_URL`, which is about 40 criteria and e2e files.
- A test that changes global state on it would break every parallel reader:
  - the clock (`/api/__framework/test/clock`);
  - `resetState`;
  - configuration;
  - secrets;
  - roles.

**Current instances:**
- **Global mutators: none.** E2E-049 runs the test controls on its own copy
  (`tests/compliance/e2e/E2E-049-test-controls.spec.ts:44-48`). Config, mode and secret changes
  all run on copies (E2E-014, E2E-077/078, values.test.ts, generated.test.ts).
- **Namespaced writers (the right pattern):**
  - KV under a random namespace (`criteria/kv/suite.ts:8`);
  - SQL under `newNamespace()` (`criteria/sql/suite.ts:38`);
  - a unique user ID per test (for example `c-t3-*`, `e2e012-user`).
- **Whole-store readers:**
  - `stores.ts:144` reads the whole `.logs` folder but filters by request ID;
  - `no-leak.test.ts:133` reads all entries, but only looks for this run's secret. Benign.
- **Severity:** Low today.
- **Remedy:** a rule. On the shared server, a test only reads and writes under its own
  namespace or ID. Anything global (clock, reset, config, secrets, roles, mode) uses its own copy
  and its own `dev`.

## P5. Fixed `/tmp` names, host-wide locks and fixed names that couple runs on one host

**Why it races.**
- `os.tmpdir()` and the Docker daemon are shared by every worktree on the ai-sandbox host. A fixed
  name couples two runs: they serialise each other, one removes the other's object, or one judges
  the other's lock stale.
- This also explains part of the "overloaded machine" effect. A test that waits up to 15 min for a
  host-wide lock changes its own timing, and other tests' timing.

**Current instances:**

| # | Where | Severity |
|---|---|---|
| 5.1 | `packages/framework/test/integration/core/harness/harness.ts:223` (`/tmp/bt1-dev-server.lock`). It serialises `dev` across all worktrees. Its reason ("the dev port is not contracted") went away when `dev` started binding port 0 (`plan.ts:28-35`) | Medium |
| 5.2 | `tests/compliance/criteria/core/support/processes.ts:209-210`, `:240` (lock `c-t1-dev` in `os.tmpdir()`, 15 min). It serialises scratch `dev` sessions across all runs on the host. The e2e `startDev` (`e2e/support/process.ts:84`) takes no lock at all, so the policy is not even consistent | Medium |
| 5.3 | `processes.ts:209` lock `further-stage` (`prov/support/stage.ts:245`, `prov/deploy-sequence.test.ts:108`). This one is intended: the cloud D1 limits apply to the account | keep |
| 5.4 | `tests/support/mock-oauth2/launcher.ts:35` (`mock-oauth2-local`, the fixed container name of `npm run docker:start`). Every worktree that uses it shares one container, and one worktree's `docker:stop` removes it under another's run | Low-medium |
| 5.5 | `tests/compliance/criteria/cli/git-warnings.test.ts:68`, `:112`: fixed paths that are never created | Low |
| 5.6 | CI's `docker run --name mock-oauth2 -p 8080:8080` (`ci.yml:149`, `release.yml:85`). These run on ephemeral runners with one job each | Low |

**Class-level remedy:**
- Every name a test creates includes the run ID (or comes from `mkdtemp`). That covers temp
  directories, locks, containers and stages.
- No host-wide lock remains, except the cloud-account guard.
- Remove 5.1 and 5.2 (decision D4). Concurrency inside one run is then Vitest's and Playwright's
  worker count, not a hidden lock.

## P6. Fixed or reused ports

- **Open instances: none.**
  - Every listening socket a test or `dev` opens binds port 0: `plan.ts:46`, `--inspector-port 0`,
    and the 22 `listen(0, …)` calls found.
  - Vite's client port uses "pick, then bind", with three retries on its own structured
    `EADDRINUSE` (`packages/framework/src/cli/commands/dev.ts:58-90`).
  - Docker publishes with `127.0.0.1::8080` (`launcher.ts:122`).
  - The unit tests contain port strings such as `localhost:5173` only as data.
- **Remedy:** keep the rule (port 0, read the bound port back) in the standards, so the class
  stays closed.

## P7. Shared Docker containers and their state

- **Instances:** the one mock-oauth2-server container per runner invocation
  (`tests/support/mock-oauth2/global-setup.ts`, `launcher.ts`), or CI's single container, is
  shared by:
  - `packages/framework/test/integration/auth-app/sign-in-flow.test.ts:24`;
  - `admin-app/admin-app-flow.test.ts:49`;
  - `admin-app/setup-page-subrequests.test.ts`;
  - `tests/compliance/e2e/support/signin-stack.ts:96`;
  - `E2E-017-setup.spec.ts:242`.
- **Why the state does not matter:** all of them use issuer `cf`. Its state is per authorization
  code and per token, each random, and no test uses the server's enqueue or debugger API.
- **Severity:** Low.
- **Remedy:** a rule. Containers are per run (as DEC-0814 has it), and any server-side state a
  test sets is keyed by a unique ID (issuer, client or subject). This holds for every new stand-in.

## P8. Process-global state across tests in one worker

**Why it races.**
- Playwright reuses a worker process across files. Vitest isolates files, but not the tests or
  the parallel `async` work inside one file.
- Changing `cwd`, `process.env`, timers or module state around an `await` leaks the change into
  anything else that runs in that process in the meantime: a hook, a child spawn, a second test.

**Current instances:**
- **`process.chdir` around `await createTestApp(...)`:**
  - `tests/compliance/e2e/support/demo.ts:104-110` (Playwright);
  - `tests/compliance/e2e/support/in-process.ts:32-38` (Playwright);
  - `packages/framework/test/integration/sql/support/suite-app.ts:43-47`;
  - `packages/framework/src/testing/test-app.unit.test.ts:88-92`.

  `createTestApp` only reads `<cwd>/migrations` (`packages/framework/src/testing/test-app.ts:206`),
  and it writes in `os.tmpdir()`, so no write lands in the app folder. **Low.**
- **`process.env` changes** (37 assignments in tests and support):
  - `cli/git-warnings.test.ts:67-73` swaps `PATH` around an `async` function. Any child process
    started meanwhile in that process gets no `git`.
  - `connect-dev.test.ts:34-43,102-104`, `probe-dev.test.ts:37-46,114-116`,
    `create.unit.test.ts:601-607`, `version-check.unit.test.ts:237-277`,
    `evidence/writer.unit.test.ts:21-29`, `sql/dialect.unit.test.ts:33-38` and
    `testing/connect.unit.test.ts:45-49` restore the old value in `finally` or `afterEach`.
  - `sql.pglite.test.ts:9`, `sql.d1.test.ts:9`, `kv.d1.test.ts:9`, `kv.pglite.test.ts:9` and
    `integration/sql/support/dialect.ts:26` set it at module level, which relies on Vitest's
    per-file process.

  **Low.**
- **Fake timers:** 13 files, each paired with `useRealTimers` in `afterEach`. **Clean.**
- **Module caches:** `test-app.ts:177-195` (`proxyConfig`, per process) and
  `e2e/support/in-process.ts` (`loaded`). **Low.**
- **Remedy:** a rule.
  - Use `vi.stubEnv` with `unstubEnvs` (or pass `env` to the child) instead of assigning
    `process.env`.
  - Pass a directory explicitly instead of calling `process.chdir`. A small follow-up would let
    `createTestApp` take an `appDir` option; that is a framework API change, so it is the
    owner's call and out of scope here.
  - Never assume the isolation that a module-level side effect relies on.

## P9. Timing assumptions

### P9a. An idle gap of about the server's keep-alive timeout before a reused connection

**Why it races.**
- Node's HTTP server, and workerd, close an idle keep-alive socket after 5 s.
- A client that reuses a pooled socket after an idle gap of about 5 s can write to a socket the
  server is closing at that moment. The result is ECONNRESET or `socket hang up`.
- The repository has two accepted root causes of this mechanism (native-copy, CLI-AC-002).

**Current instances:**

| # | Where | Severity |
|---|---|---|
| 9a.1 | `tests/compliance/e2e/demo-criteria.spec.ts:598`, `:611`, `:616`: `GAP_MS = 5_000` between page actions whose API calls go through `route.fetch()` (`e2e/support/demo.ts:315`), Playwright's own pooled client. This is ca-e3r.1: one ECONNRESET under load, with the lead not yet diagnosed | High (observed once; cause unproven) |
| 9a.2 | Fixed in code with comments: `packages/framework/src/check/migrations/checker.ts:38-41` and `provision/cloudflare/d1/fake-d1-api.ts:28-36` | done |

**Remedy:**
- First diagnose 9a.1, per testing-standards rule 7. Do not fix it on the lead alone.
- If confirmed, the rule is: no idle gap of 4–6 s on a reused connection. Make the gap clearly
  shorter or clearly longer than 5 s, or use a fresh connection.
- A static check is hard here, so this pattern is covered by the rule and by review only.

### P9b. Fixed sleeps used as synchronisation, and negative waits

- **`tests/compliance/e2e/demo-criteria.spec.ts:390`: Medium.** After `selectOption`, the test
  waits 1 s for a save request, then reads what was recorded. Under load the save can arrive
  later. It should poll for the request.
- **Negative waits ("does not change within N s"): Low.** These can only false-pass under load,
  never false-fail:
  - `packages/framework/test/integration/config/dev.test.ts:32-34`;
  - `tests/compliance/criteria/config/values.test.ts:39-41`;
  - `tests/compliance/e2e/E2E-014.spec.ts:134-136`;
  - `tests/compliance/criteria/prov/deploy-sequence.test.ts:242-244` (cloud).
- **Polling loops with a fixed step: fine.** Examples are `processes.ts:271`, `harness.ts:249`
  and `:300`, and `launcher.ts:111`.

### P9c. Deadlines that depend on load

- **Examples:**
  - `tests/compliance/e2e/E2E-011.spec.ts:83` (15 s for log entries);
  - `tests/compliance/harness/node-deps.ts:128` and `e2e/support/process.ts:80` (`dev` start, 180 s);
  - `tests/support/mock-oauth2/launcher.ts:37` (60 s ready);
  - the 30 s unit limit and the 60 s integration limit.
- **History:** five accepted root causes were load, not defects (D-01, D-03, B-05, data-api-fake,
  selection-e2e004).
- **Severity:** Medium.
- **Remedy:**
  - Each deadline comes from a named constant that states what it bounds, like `CLOUD_WAITS`
    in `harness/wait.ts`. No literal is buried in a test.
  - A failure only under load is re-run alone first; rule 7 already says so.
  - No stress runs (owner).

### P9d. Wall-clock boundaries

- **Why it races.** The test computes `utcDay(new Date())` after the action. A run that crosses
  00:00 UTC then looks for the wrong day.
- **Instances:**
  - `tests/compliance/criteria/cli/smoke.test.ts:55`, `:74`;
  - `cli/probe.test.ts:60`, `:79`;
  - `secrets/further-stage.test.ts:191`;
  - `cf/stage-resources.test.ts:55`;
  - `prov/removal.test.ts:65`.
- **The correct pattern already exists:** `E2E-011.spec.ts:87` (both days) and `stores.ts`
  `recentDays()`.
- **Severity:** Low.
- **Remedy:** a rule. A time-dependent expectation uses the action's own window, with both days
  around midnight.

## P10. Test-order dependence

- **Mechanisms:**
  - across files, through shared on-disk state. SKILL-AC-009 is the example; P1 and P2 remove
    the mechanism;
  - within a file, under the harness's `-t` selection. SEC-AC-002 (2026-10) is the example.
- **Current instances: none found.** A grep for module-level `let` that one `it` assigns and
  another reads finds no new case, and the 2026-10-20 scan of the 20 stateful files found none.
  The grep cannot prove absence.
- **Severity:** Low.
- **Remedy:**
  - The rule: each test sets up what it reads.
  - The read-only tree (§b) removes the cross-file path entirely.

## P11. Duplicated launchers and helpers (contributing factor)

- **Why it matters.** Each copy of a helper fixes the class in one place only. ca-cvw.48 had to
  patch three skip lists.
- **Instances:**
  - six `dev` launchers:
    - `core/harness/harness.ts:271` (with the bt1 lock);
    - `criteria/core/support/processes.ts:238` (with the c-t1 lock);
    - `e2e/support/process.ts:84` (no lock);
    - `e2e/support/template-pages.ts:30`;
    - `fixtures/support/dev.ts`;
    - `harness/node-deps.ts:132`;
  - seven copy helpers: `scratchCopy`, `scratchAppCopy`, `copyApp`, `copyReferenceApp`,
    `createAppDir`, `makeTempApp`, `FixtureApp`;
  - two staging copies of packages: `starter-offline.test.ts:67`, `create.offline.test.ts:61`;
    plus `packStarter`.
- **Severity:** Medium (maintenance).
- **Remedy:** one helper module (§a).

### Summary of counts

| Pattern | Open instances | Highest severity |
|---|---|---|
| P1 in-place writes | 4 writers (3 cloud-only, 1 registry pack) + 7 helpers that route copy caches into the root `node_modules` | Medium |
| P2 working-tree reads, skip lists | 10 | Medium |
| P3 guards on shared folders | 6 | High |
| P4 shared server mutators | 0 global mutators (about 40 reader files, namespaced) | Low |
| P5 fixed names, host-wide locks | 5 (+1 intended) | Medium |
| P6 ports | 0 | — |
| P7 Docker state | 1 shared container, stateless use | Low |
| P8 process-global state | 4 chdir sites, 37 env assignments (about 16 files), 0 timer leaks | Low |
| P9 timing | 9a: 1; 9b: 1 + 4 negative waits; 9c: about 6 deadline sites; 9d: 7 | High (9a.1) |
| P10 order dependence | 0 found | Low |
| P11 duplicate helpers | 6 launchers, 7 copy helpers | Medium |

---

## Proposed design

### (a) One scratch helper

**Module:** `tests/support/scratch.ts`, shared by the compliance criteria, the e2e specs,
`tests/skill` and the framework's own integration suites. Its API:

```ts
scratchApp(source: string | { layers: string[] } | null, options?: {
  label: string;               // part of the directory name; the run ID is added
  inRepo?: boolean;            // under <repo>/.framework/scratch/<runId>/ instead of os.tmpdir()
  git?: boolean;               // git init + one commit (smoke, probe)
  files?: Record<string, string | null>;  // overlay: write or delete
  overlay?: string;            // a directory copied over the app (migration versions, ROUTES.md overlays)
}): Promise<ScratchApp>        // { dir, read, write, remove, cli(args, opts), startDev(opts) }
scratchPackage(pkgDir: string, options): Promise<string>   // the staging copy of a package for npm pack --ignore-scripts
```

**What it copies:**
- `git ls-files -co --exclude-standard -- <source>`: tracked files plus untracked files that are
  not ignored. The developer's edits in progress are included; ignored state never is. **No skip
  lists** (this closes P2).
- Copied files and directories are made writable with `u+w`. That matters because `fs.cpSync`
  keeps the source's mode, and under §b the source is read-only.
- Fixture layers (`FixtureApp`) and empty apps (`makeTempApp`) are the `{ layers }` and `null`
  sources.

**Where it puts the copy:**
- The default is `os.tmpdir()/pf-scratch-<runId>/<label>-<random>/app`, so `git` in the copy
  does not see the repository.
- `inRepo` puts it under the repository's git-ignored `.framework/scratch/<runId>/`, for copies
  whose Playwright or framework code must resolve the workspace's `@playwright/test`. The current
  users are `copyApp` and `playwright-browser-check`. That folder is outside the protected set (§b).

**`node_modules`:**
- A real directory whose entries are symlinks to the repository's `node_modules/*` (scoped folders
  as a whole, and `.bin`), leaving out `.vite` and `.cache`.
- Vite, Vitest and other tool caches then land in the copy (this closes P1.5), while module
  resolution stays the same. Packages already resolve through their real paths today.

**One `startDev`:**
- Port 0, the origin read from the output, the process group stopped with SIGINT and then
  SIGKILL, and a bounded start. **No host-wide lock** (D4).
- It replaces the six launchers (P11). The harness's own `startReferenceDev` keeps its specified
  role but reuses the same process code.

**Cleanup:**
- `remove()`, plus an exit and signal hook (the same pattern as `mock-oauth2/global-setup.ts`).
- The harness deletes leftover `pf-scratch-*` directories of dead runs at start, which the run ID
  identifies.

**Who moves (assertions unchanged; rule 8 reason `refactor-only` unless noted):**

| Today | Files | Note |
|---|---|---|
| `scratchCopy` (`criteria/core/support/processes.ts:111`) | 27 files, 40 calls | becomes a re-export, then is removed |
| `scratchAppCopy` (`tests/skill/support.ts:51`) | `examples.test.ts`, `example-pages.test.ts` | |
| `copyApp` and `copyWithMode` (`e2e/support/apps.ts:46`, E2E-077) | 15 files, 23 calls | `inRepo: true` |
| `copyReferenceApp` and `applyVersion` (`criteria/mig/support/stage.ts:144-160`) | mig criteria | `overlay` |
| `copyOverlay` and `restoreCommitted` (`criteria/prov/support/stage.ts:195-207`) | prov criteria | `overlay` |
| `createAppDir` (`framework/test/integration/sql/support/app-dir.ts:30`) | 5 files | |
| `makeTempApp` (`core/harness/harness.ts:71`) | 15 files | `null` source |
| `FixtureApp.create` (`fixtures/support/app.ts`) | 8 files | `{ layers }` source; generate-migration stays in `FixtureApp` |
| `cloneAtHead` per-workspace link (`compl/support.ts:56-60`) | COMPL criteria | node_modules per §a |
| starter and framework staging (`starter-offline.test.ts:67`, `create.offline.test.ts:61`, `create.registry.test.ts:29`, `e2e/support/packs.ts:55`) | 4 | `scratchPackage`; the registry pack moves to staging (P1.4; the reason is `test-was-wrong` only if the evaluator says so, otherwise `refactor-only`) |
| In-place cloud writers (`generated.test.ts:100-119`, `describe.test.ts:224`, `admins.ts:26`) | 3 | run in a copy of `apps/reference` with the run stage's records copied in. On the cloud, they use the stage that the harness deployed |
| On-disk walkers (`cloudflare-setup.test.ts:174`, `example-copies.test.ts:87`, `starter-force-keep.test.ts:72`) | 3 | read `git ls-files` instead of the disk |

### (b) The source tree is read-only during tests, with an enforced check that fails at the offending test

**Mechanism: permissions, applied by one module** (`tests/support/isolation/tree-lock.ts`).

**The protected set:**
- every directory and file under `apps/`, `packages/`, `skill/`, `tests/`, `scripts/` and `docs/`,
  `node_modules` folders nested in them included, plus the root's tracked files;
- the named build outputs inside those folders: `packages/framework/dist`,
  `packages/create-prototype-app/{template,skill}`.

**Left out:**
- `.git`, the root `node_modules`, `test-results`, `playwright-report` and `blob-report`;
- the root `.framework/`, which is the scratch root;
- `validation/`, the harness output;
- `.beads`, `.claude`, `ai/` and `retrospective/`.

  The root directory itself and `.claude/` are never locked. That matters because a run in the
  main checkout must not lock the worktrees under `.claude/worktrees/`.

**Carve-outs for the specified harness `dev`.** On the local target only, while the harness's
reference `dev` runs, `apps/reference/{.wrangler,.logs,.mail,.framework}` stay writable. This is
docs/components/compliance.md "Driver", unchanged. `apps/reference/.dev.vars` is set before the
run, and the `dev` start writes the generated keys, so the file is locked afterwards: a test that
changes the deployment's secrets in place then fails. Any new carve-out needs a decision-log entry.

**Lock:**
- For every path in the set, the module records the mode in
  `os.tmpdir()/pf-tree-lock-<sha(repoRoot)>.json`, then removes all write bits (`a-w`).
- A write, create, delete or rename by any process of the run then fails with **EACCES at the
  system call, inside the test that made it**. The error names the path, so the failure points at
  the offending test, deterministically, on every run, not only when timing collides. ca-cvw.46's
  `tsc` re-emit would have failed SKILL-AC-005 itself at the first file.
- git stores only the executable bit, so `git status` stays clean.
- For about 10 000 entries, the lock takes about 0.1–0.3 s.

**Unlock:**
- It restores the recorded modes in the runner's teardown, on `exit`, and on SIGINT, SIGTERM
  and SIGHUP.
- After a `kill -9`, the next run (or `npm run test:unlock`) restores from the state file before
  anything else, as the harness already does for leftover stages.

**Backstop:**
- At lock time, the module takes a manifest of `(ino, size, mtime, mode)` for the protected set.
  At unlock it compares again, and any difference fails the run with the paths: a non-zero exit
  and a run error in the harness record.
- This is what catches writers that permissions do not stop. That mainly means **root**:
  `process.getuid() === 0` in some containers, where the module logs that it is check-only.
  GitHub's `ubuntu-24.04` runner and the ai-sandbox host both run as non-root.

**Wiring (one module, three entry points; "who locks" is decided by `PF_TREE_LOCKED` in the environment):**
1. **The harness driver** (`tests/compliance/harness/driver.ts`): build, typecheck,
   `startLocal`, or the cloud deploy and the prodcheck redeploy, then lock. Set
   `PF_TREE_LOCKED=1` for the runners, run the runners and `check-login`, then unlock and
   compare. The specified "refuses to start from a working tree whose tracked files differ from
   HEAD" (compliance.md) is then enforced for the length of the run too.
2. **`globalSetup` in `vitest.integration.config.ts`, `vitest.unit.config.ts` and
   `playwright.config.ts`**, beside the existing mock-oauth2 setup: lock if `PF_TREE_LOCKED` is
   not set. Bare runs (`npm run test:unit`, CI's direct integration step, a developer's
   `npx vitest run <file>`) then get the same protection. If the harness already holds the lock,
   they do nothing.
3. **`npm run test:unlock`**, for a run that was killed hard.

**Local and CI:**
- The behaviour is identical in both. No root, no install and no namespace are needed.
- Each worktree locks only its own tree, so parallel worktrees do not affect each other.
- While a run is going, editors cannot save into the locked folders of that worktree (decision D2).
- `registry` (`vitest.registry.config.ts`) needs P1.4 fixed first.
- The release workflow's "Package contents" step (`npm pack --dry-run`) runs after the harness has
  unlocked.

**Alternatives considered:**
- **Rejected: a read-only bind mount in a user and mount namespace** (`unshare -rm`, or
  bubblewrap). It is kernel-enforced (EROFS) and needs no restore. But:
  - under `unshare -r`, processes run as mapped root, and Chromium refuses to run as root without
    `--no-sandbox`;
  - mapping the user's own uid needs bubblewrap, which is not installed on this host or by
    default on the runner (an install needs approval);
  - the offline tests already nest `unshare -rn`;
  - Docker access from inside the namespace needs a spike.

  It could be revisited if D1 prefers it.
- **Rejected: snapshot checks only** (status quo, #243 and #246). They cannot attribute a write in
  a parallel run, they see legitimate writers (ca-cvw.50), and a new writer is found only when a
  collision happens.
- **Rejected: fanotify or inotify attribution.** fanotify needs `CAP_SYS_ADMIN`, and inotify
  gives no process ID.

**Red test (deterministic, no repeats):** a unit test of `tree-lock.ts`, plus one integration
test in which a fixture command writes into a locked `apps/`-like folder. Both must fail with
EACCES naming the path, and the backstop must report a root-style write made with the lock
bypassed. No stress or repeat runs are needed: the lock turns a race into a deterministic failure.

### (c) Rules to add to the testing standards (draft text)

**In `.claude/skills/testing-standards/SKILL.md`, a new rule 13:**

> 13. **Tests are isolated by construction.** A test shares nothing mutable with another test that may run at the same time. Follow `resources/test-isolation.md`.
>    - It never writes inside the repository. Every command that writes (`dev`, `verify`, `test`, `build`, `generate-migration`, `secrets set`, `npm pack`, a deploy) runs in a copy made by `scratchApp` (`tests/support/scratch.ts`). A run locks the source tree read-only. A write fails the test that made it (EACCES). Never unlock, chmod or exempt a path to get a pass: a new writable path is a decision-log entry.
>    - It reads app content as `git ls-files` gives it, or from its copy. It never reads the on-disk `apps/*` tree, which holds the developer's and the harness's local state.
>    - Everything it creates is its own: `mkdtemp` folders, port 0, names carrying the run ID, data under its own namespace or ID on a shared server. It never sets a host-wide lock or a fixed name, except the cloud stage guard.
>    - It changes no process-global state (`process.env`, the working directory, timers, module state) beyond what it restores in the same test (`vi.stubEnv`, `useRealTimers`). It never calls `process.chdir` in a Playwright file.
>    - It waits for conditions, never for time, and every bound is a named constant.

**In the table "When to read a resource", a new row:** "You write or change a test that starts a
process, copies an app, writes a file, uses a server, port, container, timer, environment
variable or the working directory, or a test fails only in a parallel run" →
`resources/test-isolation.md`.

**A new file, `resources/test-isolation.md` (outline, for progressive disclosure):**

> Read this when you write or change a test that starts a process, copies an app, writes files, uses a shared server, a port, a container, timers, environment variables or the working directory, or when a test fails only alongside others.
>
> **Why.** The suites run files in parallel: Vitest forks, Playwright workers that are reused across files, and several worktrees on one host. Each race so far was two things sharing something mutable that neither owned (ai/review/test-isolation/race-patterns.md).
>
> **Copies.** `scratchApp(source, { label, git, files, overlay, inRepo })`. It copies `git ls-files -co --exclude-standard`, never a hand-written skip list. It gives each copy its own `node_modules` folder of links, so tool caches stay in the copy. Use `inRepo` only when the copy must resolve the workspace's `@playwright/test`. `scratchPackage` is for `npm pack`, always with `--ignore-scripts`, in a staging copy.
>
> **The locked tree.** During every run, `apps/`, `packages/`, `skill/`, `tests/`, `scripts/` and `docs/` are read-only, and so are `packages/framework/dist` and the starter's bundle. The only writable paths are the run's scratch root, the runner outputs, and the harness `dev`'s state in `apps/reference/{.wrangler,.logs,.mail,.framework}` (compliance.md "Driver"). An EACCES under the repository is the test's defect: move the command into a copy. After a hard kill, run `npm run test:unlock`.
>
> **The shared harness server.** Read it, and write only under your own namespace or ID (KV namespace, SQL `newNamespace()`, a unique user ID). Clock control, `resetState`, configuration, secrets, roles and sign-in mode need your own copy and your own `dev`.
>
> **Ports, names, containers.** Bind port 0 and read the port back. Every temp folder comes from `mkdtemp`. Every lock, container or stage name carries the run ID. Containers are one per run (DEC-0814), and any state you set in one is keyed by a unique ID.
>
> **Process-global state.** Use `vi.stubEnv` with `unstubEnvs`, or pass `env` to the child. Pass a directory instead of calling `process.chdir`. Pair fake timers with `useRealTimers` in `afterEach`. Never rely on module-level side effects being per file.
>
> **Time.** Poll for the condition with a named bound (`harness/wait.ts`). Never sleep to synchronise. A negative check ("does not change within N s") is allowed, but never as the only evidence. Keep an idle gap on a reused HTTP connection clearly under 4 s or over 6 s (servers close idle sockets at 5 s), or use a fresh connection. Day-based expectations use the action's own window, both days around 00:00 UTC.
>
> **Guards.** A check that nothing was written looks at the protected set only, never at ignored local state. The run-wide lock already enforces this, so do not add per-test snapshots of shared folders.
>
> **Evaluator checklist.** Flag any new command run with `cwd` in the repository, any `cpSync` from `apps/*` or `packages/*`, any fixed temp name or host-wide lock, any `process.env` assignment or `process.chdir`, any `setTimeout` or `waitForTimeout` used to wait for an effect, and any write to the shared server outside the test's namespace.
>
> You can stop reading when your test uses `scratchApp` for every writing command, creates only uniquely named things, restores any global state it changes, and waits only for conditions.

**One line added to `resources/failure-diagnosis.md`, under Scope:**

> An EACCES under the repository during a test run is a test-isolation defect of the writing test (`resources/test-isolation.md`). Fix the writer; never the lock.

**Rule 1's evaluator duty** gains "isolation violations (rule 13)". Rule 10's quality and
progressive-disclosure check applies to this change itself.

### (d) Ordered implementation plan (small PRs)

Each PR follows testing-standards rules 1–8. The only verification in CI is the path-map
selection as today. There are no stress, repeat or scheduled runs (owner). The one full local run
at release is the safety net. Developers do not run full suites locally.

1. **Rules (docs-only).** Rule 13, `resources/test-isolation.md`, and the failure-diagnosis line.
   Helper and lock names are marked "lands in PR 2" and "PR 6" until then. This stops new
   instances now. Docs-only, so it merges without waiting for CI.
2. **The helper.** `tests/support/scratch.ts`, with unit tests:
   - content from `git ls-files`;
   - the mode fix;
   - per-entry `node_modules` links;
   - exit and signal cleanup and the leftover sweep;
   - one `startDev`.

   No user migrates yet. The path map gets the new support file (rule 12).
3. **Migrate the compliance criteria.** `scratchCopy`'s 27 files, `copyReferenceApp`,
   `copyOverlay` and `restoreCommitted`, `cloneAtHead`'s links. Rule 8 reason `refactor-only`.
4. **Migrate the e2e specs and `tests/skill`.** `copyApp` and `copyWithMode` (`inRepo`),
   `demo.ts`, `signin-stack.ts`, `playwright-browser-check`, `scratchAppCopy`.
5. **Migrate the framework integration suites and launchers.**
   - `createAppDir`, `makeTempApp` and `FixtureApp` move onto the helper.
   - The six `dev` launchers become one.
   - The `bt1-dev-server` and `c-t1-dev` locks are removed (D4).
6. **The remaining writers and readers.**
   - P1.1–1.4 move into copies or staging.
   - P2.6–2.10 read `git ls-files`, or a snapshot taken before the run.
   - P8: `git-warnings`' `PATH` swap becomes an `env` argument.

   After this PR, nothing in the suite writes the protected set.
7. **The tree lock.**
   - `tests/support/isolation/tree-lock.ts`, with its red tests.
   - Wiring in the driver, the three runner configs' `globalSetup` and `npm run test:unlock`.
   - The `apps/reference` carve-outs.

   The first full run happens at the next release, per the owner. Locally, only the selected IDs
   run. D5 decides whether `examples.test.ts`' and `create.offline.test.ts`' snapshots stay.
8. **Timing.**
   - ca-e3r.1 (9a.1) is diagnosed per rule 7 first; its fix lands only on an accepted record.
   - `demo-criteria.spec.ts:390` polls for the save.
   - Midnight-safe day windows for the seven 9d sites.
   - Named deadline constants for the 9c sites.

   Each fix in this PR is red-green where a deterministic red test is possible (9d: a fixed clock
   just before midnight).
9. **Clean-up.** Delete the old helpers and their skip lists, and update rule 13 and the resource
   file to name the shipped helpers.

PRs 3, 4 and 5 touch disjoint files and can run in parallel worktrees. PR 7 depends on 3–6,
because the lock would fail every unmigrated writer, which is in fact a quick way to find any
writer this catalogue missed.

## Decisions for the owner

- **D1. The lock mechanism.**
  - Proposed: permission bits plus a manifest backstop. This works the same locally and in CI,
    needs no install, and needs no root.
  - Alternative: a read-only mount namespace. It is stronger, but it needs bubblewrap (an
    install) and conflicts with Chromium as root.
  - Alternative: checks only, which is the status quo and is not recommended.
- **D2. The lock on local bare runs.** Should a developer's `npx vitest run` or `playwright test`
  lock the worktree by default, so that editors cannot save into it during the run? Or should the
  lock apply only in the harness and CI, with an opt-in locally? The proposal is on everywhere,
  with no opt-out other than `npm run test:unlock` after a crash.
- **D3. The harness reference `dev` in place.** The proposal keeps the spec (compliance.md
  "Driver") and carves out `apps/reference/{.wrangler,.logs,.mail,.framework}`. The alternative
  is to change the spec so the harness `dev` serves from a scratch copy. That is a spec and harness
  change, and its readers are `stores.ts:71` and `:144`, `no-leak.test.ts:113`,
  `prodcheck.test.ts:90` and `E2E-011.spec.ts:80`.
- **D4. Remove the host-wide `dev` locks** (`bt1-dev-server.lock`, `c-t1-dev`). They are obsolete
  since port 0, and they couple parallel worktrees. `further-stage` stays.
- **D5. Per-test snapshot guards after the lock.** Keep them as belt and braces, or remove them
  under rule 8. That covers `examples.test.ts`' tree snapshots and `create.offline.test.ts`'
  `packageFiles`; their positive controls stay either way.
- **D6. PR #246.** Merge it as the interim fix once its root-cause review accepts it. Note its
  residual risk (3.1: `.framework/vite` is still inside the snapshot), which PR 7 removes.
