# CORE — App contract

Defines what app code is given and how an app is defined: the services and named context shapes, the app definition, deployment identity, the structure of the error catalogue, and the package's public export list.

Contracts: [core.d.ts](../contracts/ts/core.d.ts), [errors.d.ts](../contracts/ts/errors.d.ts), [index.d.ts](../contracts/ts/index.d.ts), [testing.d.ts](../contracts/ts/testing.d.ts).

## 1. Requirements

#### CORE-REQ-001 — Capabilities only through named contexts
Origin: owner-approved · Derives from: SYS-REQ-004, SYS-REQ-009

Server-side app code MUST obtain capabilities only through the named context shapes `Services` and `RequestVars` (`c.var` in HTTP handlers). The SQL write handle `WriteDb` is the only other context shape and is defined by SQL.

#### CORE-REQ-002 — One app definition, generated entry points
Origin: ai-proposed · Derives from: SYS-REQ-001, SYS-REQ-004

An app MUST be defined by one `defineApp` call in its entry module. Target entry points MUST be generated from that module; app code MUST NOT construct adapters or select a target.

#### CORE-REQ-003 — Deployment identity is fixed
Origin: provenance-unclear · Derives from: SYS-REQ-002, SYS-REQ-020

App name, stage, target, and the test-stage flag MUST be fixed when a deployment is built. They MUST NOT be derived from request data such as the Host header. App code MUST see only the app name and stage. The target and the test-stage flag stay framework-internal, so app code cannot behave differently per cloud or under test.

#### CORE-REQ-004 — Single error catalogue
Origin: owner-approved · Derives from: SYS-REQ-010

`errors.d.ts` MUST be the single source of error codes. Every framework failure surfaced to app code, browser helpers, or HTTP MUST carry a catalogue code. Uncaught errors that are not `FrameworkError` MUST surface as `CORE.INTERNAL`, with details only in the log.

#### CORE-REQ-005 — Public export list
Origin: owner-approved · Derives from: SYS-REQ-004, SYS-REQ-006

The package MUST expose exactly the subpaths below, and the portability rules MUST reject imports outside each subpath's allowed importers.

| Subpath | Contents | Importable by |
| --- | --- | --- |
| `.` | Server-side app API ([index.d.ts](../contracts/ts/index.d.ts)) | App server code, app tests |
| `./client` | Browser helpers ([client.d.ts](../contracts/ts/client.d.ts)) | App browser code |
| `./testing` | Test helpers ([testing.d.ts](../contracts/ts/testing.d.ts)) | App test files |
| `./targets/<target>`, one subpath per supported target (`./targets/local`, `./targets/cloudflare`, `./targets/aws`) — release 1: `./targets/local` and `./targets/cloudflare` only; `./targets/aws` is deferred (branch `aws`, DEC-0508) | Target runtimes | Generated entry points only |
| `./provision` | Provisioning | CLI only |
| `./check` | Portability rules and migration checker | CLI and lint configuration only |

#### CORE-REQ-006 — Clean runtime bundles
Origin: provenance-unclear · Derives from: SYS-REQ-001, SYS-REQ-004, SYS-REQ-020

Each target's runtime bundle MUST exclude other targets' adapters, provisioning and tooling code. Cloud bundles MUST also exclude the test-only stub login provider, the local file-transfer route (`/api/__framework/files/*`), and that route's ticket key. Production deployments MUST also exclude the authentication mock.

#### CORE-REQ-007 — Codes for app-reported failures
Origin: ai-proposed · Derives from: SYS-REQ-010

When app code rejects a request for one of the reasons below, it MUST throw `FrameworkError` with the listed code.

| Reason | Code |
| --- | --- |
| The resource does not exist, or is private and the caller may not see it | `HTTP.NOT_FOUND` |
| The caller may see the resource but not change it | `AUTH.FORBIDDEN` |
| The input is invalid | `HTTP.INVALID_INPUT` |
| The current state or a limit does not allow the request | `HTTP.CONFLICT` |

App code MUST NOT throw codes owned by capability components (`SQL.*`, `KV.*`, `FILES.*`, `SEC.*`, `CFG.*`).

#### CORE-REQ-008 — Scheduled jobs
Origin: owner-approved (G3, plan PL-14, pair P-06) · Derives from: SYS-REQ-031 · Decision: DEC-0886, DEC-0887, DEC-0888, DEC-0889

An app MUST be able to declare named jobs, each with a cron expression, in its definition (`schedules`), with no platform configuration of its own. Every deployed stage MUST run each job on its cron unless the stage's values file replaces that cron or turns the job off. A job MUST get the same services as a request handler (SQL, KV, files, configuration, secrets, log) and no current user; every log entry of a run MUST carry the run's ID, and a job that fails MUST be logged as an `error` entry naming the job. A job MUST be runnable locally and in `createTestApp` without waiting for its cron.

## 2. Design

**Hono.** An app is a Hono application (DEC-0023). `defineApp` returns a definition, not a running app; each target runtime builds the Hono app, mounts `routes` under `/api`, and installs framework middleware in this order: request ID → log writer → error handler → deployment and services → current user → request forgery check → app routes. The log writer is created right after the request ID, before any other service, so every later failure can be logged. Adapters defer binding and environment-variable checks to the first request and raise `CORE.MISCONFIGURED` there, instead of throwing at module load.

**Runtime assembly.** The target runtimes share one framework-internal assembler (`src/core/assemble.ts`). It takes the app definition and the target's runtime parts: the embedded deployment, a log-writer factory (LOG), the `createServices` factory, the current-user middleware and the request forgery check (AUTH), and optionally the error handler, the not-found handler (HTTP) and the framework's own `/api` routes, which are registered after the framework middleware and before app routes. The request ID is a fresh random UUID per request, never read from request headers. When no error handler is supplied, a core default maps `FrameworkError` codes through the catalogue and turns anything else, including thrown non-`Error` values, into `CORE.INTERNAL`; it writes one `error` entry for each response of status 500 or above, with the method, path without query string, code, and the error's name, message and stack (DEC-0119). The assembler itself re-checks the embedded identity against the name rules and the app definition's name on the first request, not at assembly, and answers `CORE.MISCONFIGURED` there; adapters use the same deferred-check helper (DEC-0120).

**Services per request.** Each target exports a `createServices(env, deployment, log)` factory used by its runtime; it receives the request's log writer, which already exists, and returns the other services. Cheap, binding-backed objects are created per request on Cloudflare and locally. On AWS, SDK clients are created once per cold start and reused, but nothing request-specific is cached across requests.

**Deployment identity** is embedded by the build (CLI) from the app definition and the stage configuration. App names use lowercase letters and digits only, with no hyphens, up to PAR-290 characters, so a `<app>-<stage>-` prefix belongs to exactly one app; the build rejects any other app name. Stage names use lowercase letters, digits, and hyphens, up to PAR-291 characters. The test-stage flag is true exactly when the stage name starts with `test-` (PROV-REQ-005); it is computed by the build, not read from configuration or a command-line flag. A name that breaks a rule fails with `CORE.MISCONFIGURED` and a message naming the app-name or stage-name rule (DEC-0118).

**Errors.** `FrameworkError` carries a code; the HTTP error handler (HTTP) maps the code to its catalogue status. Any other thrown value becomes `CORE.INTERNAL`; the original error is written to the log with the request ID and never returned.

**Scheduled jobs** (CORE-REQ-008, DEC-0886…DEC-0889). `defineApp({ schedules })` maps job names (lowerCamelCase, at most PAR-520 characters) to `{ cron, run }`. A cron is five fields in UTC with Cloudflare Cron Triggers' ranges and extensions (day of week 1–7, 1 = Sunday); the build and `createTestApp` reject a bad name or cron with `CORE.MISCONFIGURED` naming the job and the field (`src/core/schedules.ts`). A stage's values file may list `framework.schedules.<name>` as a cron or `"off"` (CFG schema); a name the app does not declare fails the build. The build resolves the stage's crons and `deploy` declares one Cron Trigger per distinct cron on the stage's Worker (cloudflare.md §2); locally no job runs on its cron. The stage runtime (`src/targets/stage.ts`, `createStageScheduler`) runs a job with the services of `createServices`, built over the platform's bindings with a log writer whose request ID is a fresh run ID (no user, no request); the generated Worker exports `scheduled` beside `fetch`, which runs, one after the other, every job whose stage cron equals the cron that fired, at the platform's scheduled time. A job that throws is logged through `logFailure` as `schedule <name> failed with <code>` and its stack, under the code's component, and never rejects the event, so the platform retries nothing; a run that succeeds writes no framework entry. A scheduled event whose cron matches no job is one `error` entry. Locally, the local runtime registers `POST /api/__framework/schedules/<name>`, which needs the header `X-Framework-Run-Schedule: 1` (a cross-site page cannot send it without a preflight, which is never answered) and answers the run's outcome; `run-schedule <name>` (CLI) is its client. `TestApp.runSchedule(name)` runs a job in the test app. No deployed stage has a trigger.

**Testing.** `createTestApp` runs app code in the test runner's Node process against fresh local storage (Miniflare-backed D1 and R2, or PGlite for the Postgres dialect; SQL §2), with migrations applied and the authentication mock installed. Because it shares the runner's process, the runner's fake timers also govern framework time checks such as session and ticket expiry. A test app does not join Wrangler's local dev registry, so test apps in different processes never interact. It echoes every framework `error` log entry to stderr as it is written, and `logs()` returns the entries written so far. The `unavailable` option makes the named capabilities fail with their `*.UNAVAILABLE` codes, and `TestApp.setUnavailable` replaces that set mid-test, from the next operation on, for the test app and every one made from it with `as` (DEC-0537), so a test can store a file and then make a later files operation fail. The dialect is fixed per test process: `verify` runs the suite once per supported dialect, each in its own process (CLI), so dialect-specific tables built at import are never shared between dialects. `connectTestStage` gives the same `TestApp` shape for the deployed test stage that `smoke` (CLI) runs against.

## 3. Uses

AUTH (current user middleware), HTTP (error handler), all capability adapters (via target runtimes), CFG (deployment identity values).

## 4. Acceptance criteria

| ID | Criterion | Verifies | Where |
| --- | --- | --- | --- |
| CORE-AC-001 | A fixture app using only `.` exports type-checks, and `c.var` has exactly the `RequestVars` members. A second fixture with routes in a separate file type-checks config value types (a wrong value type fails type checking). Every framework type appearing in a public signature can be imported from the subpath whose signatures use it. | CORE-REQ-001, CORE-REQ-005 | Local |
| CORE-AC-002 | One unmodified app module builds and starts on local, Cloudflare, and AWS. (AWS part: deferred, branch `aws`.) | CORE-REQ-002 | Local, cloud |
| CORE-AC-003 | Requests with forged Host or forwarding headers do not change `c.var.deployment`; `c.var.deployment` has exactly the members `app` and `stage`. | CORE-REQ-003 | Local, cloud |
| CORE-AC-004 | Every code thrown by framework source appears in the catalogue; an app throwing a plain `Error` yields 500 `CORE.INTERNAL` with no stack trace or message details in the response. | CORE-REQ-004 | Local |
| CORE-AC-005 | The package's exports map equals the subpath table; a fixture importing `./targets/aws` from app code fails the verification command. (Release 1 has no `./targets/aws` subpath, DEC-0508; the fixture still fails.) | CORE-REQ-005 | Local |
| CORE-AC-006 | Bundle inspection: the Cloudflare bundle contains no AWS SDK, provisioning, or Postgres harness modules; the AWS bundle contains no Cloudflare-only modules; no cloud bundle contains the stub login provider, the local file-transfer route, or its ticket key; production bundles contain no mock. (AWS bundle clause: deferred, branch `aws`.) | CORE-REQ-006 | Local |
| CORE-AC-007 | Building a fixture app whose name contains a hyphen fails with a message naming the app-name rule. | CORE-REQ-003 | Local |
| CORE-AC-008 | Fixture routes throwing each code in the CORE-REQ-007 table return that code with its catalogue status; a fixture app that throws a capability-owned code (for example `SQL.CONFLICT`) from its own code fails `verify`. | CORE-REQ-007 | Local |
| CORE-AC-009 | The build and `createTestApp` reject a job name breaking the name rule, a cron with a value out of range (day of week 0 included) or the wrong number of fields, a job without a handler, and a `framework.schedules` entry for an undeclared job, each with `CORE.MISCONFIGURED` naming the job; a stage's override and `"off"` decide that stage's crons. | CORE-REQ-008 | Local |
| CORE-AC-010 | A run gets SQL, KV, files, configuration and secrets and no user, on both dialects; its writes are visible to requests; every log entry of the run carries its run ID; a failing job (a thrown error, a SQL constraint, an unavailable capability) leaves one `error` entry naming the job and does not stop another job of the same cron; the Worker's `scheduled` export runs the jobs of the cron that fired. | CORE-REQ-008 | Local |
| CORE-AC-011 | Locally, `run-schedule <name>` runs one job in the running `dev` server and its effect is visible through the API; a failing job exits 1, an undeclared name exits 2 listing the declared jobs, no `dev` server exits 1; the trigger without its header is refused. `TestApp.runSchedule` runs a job in-process and rejects an undeclared name. | CORE-REQ-008 | Local |
| CORE-AC-012 | On a `test-` stage, `deploy` creates the stage's Cron Triggers and a job fires on its own; a deploy with the job turned off, and `remove`, delete the trigger. | CORE-REQ-008 | Cloud (milestone) |

## 5. Portability note

`Services` and `RequestVars` contain no target concepts. A new target adds one adapter per capability, a `./targets/<target>` subpath (CORE-REQ-005), and its identifier to the target enumerations listed in the component map (§1). Those additions are contract changes; the app-facing contracts in this component do not change.
