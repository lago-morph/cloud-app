# CFG — Configuration

Non-secret configuration: keys declared by the app, per-stage values committed to the repository, and the framework setting that lives with them (the sender's display name for the framework's email). Values are fixed at deploy time. Admins and users are not configuration: admins hold a role in the stage's database, and anyone who signs up is a user (DEC-0521, DEC-0522).

Contracts: [config.d.ts](../contracts/ts/config.d.ts), [stage-config.schema.json](../contracts/schemas/stage-config.schema.json), [errors.d.ts](../contracts/ts/errors.d.ts) (`CFG.*`).

## 1. Requirements

#### CFG-REQ-001 — Declared keys
Origin: owner · Derives from: SYS-REQ-016

An app MUST declare each configuration key it reads, with its type (string, integer, boolean, or string list) and an optional default. Reading an undeclared key MUST fail with `CFG.UNDECLARED_KEY`.

#### CFG-REQ-002 — Committed per-stage values
Origin: owner · Derives from: SYS-REQ-016 · Decision: DEC-0081

Each target and stage MUST have a committed values file conforming to the stage configuration schema. The exception is test stages (stages whose names start with `test-`, PROV-REQ-005), which use the committed `config/<target>/test.json`; every other stage is a production stage and needs its own committed file. Building a deployment MUST fail when a value is missing, has the wrong type, or names an undeclared key.

#### CFG-REQ-003 — Fixed at deploy time
Origin: owner · Derives from: SYS-REQ-016

Configuration MUST be read-only at runtime and MUST change only by deploying again.

#### CFG-REQ-004 — Secret names and locations
Origin: owner · Derives from: SYS-REQ-016

The configuration resolved for a deployment MUST record each declared secret's logical name and its location on that target.

#### CFG-REQ-005 — No admin list or users list (amended; formerly admin list and users list)
Origin: owner · Derives from: SYS-REQ-018 · Decision: DEC-0080 (superseded), DEC-0521, DEC-0522

The admin list MUST be the user IDs in `framework.admins`. The optional users list MUST be the user IDs in `framework.users`; when it is absent, there is no users list (AUTH-REQ-003).

Amendment (Origin: owner · Decision: DEC-0521, DEC-0522): the paragraph above is replaced by the following. Configuration MUST NOT designate admins or users. The stage configuration schema has no `framework.admins` and no `framework.users`, and a values file that holds either MUST fail the build like any unknown field, naming it. Admins are the `admin` role of AUTH-REQ-003, granted with `admins` (CLI-REQ-005).

#### CFG-REQ-006 — No secret values
Origin: owner · Derives from: SYS-REQ-015

Configuration files MUST NOT contain secret values; the schema provides no place for them.

## 2. Design

**Files.** Values live in `config/<target>/<stage>.json`; local development uses `config/local.json` (for every local stage, DEC-0151); every test stage (`test-*`) of a cloud target shares `config/<target>/test.json`. A build for a stage not named `test-*` reads only that stage's own file and never falls back to `test.json`.

**Declared keys.** Key names are lowerCamelCase (`^[a-z][a-zA-Z0-9]*$`). A default must have the key's type. Integers are JSON numbers without a fractional part.

**Build failures.** Every problem in a values file (schema violation, missing file, missing value, wrong type, undeclared key, bad declared key or default) fails the build with one `CORE.MISCONFIGURED` error that names the file and lists every offending field or key (DEC-0152). `framework.email` is optional: it holds only `senderName`, the display name of the framework's email sender (MAIL), defaulting to the app name. It holds no address or domain; the email domain is an account setting (MAIL-REQ-003, DEC-0514). `framework.google` is no longer part of the schema (DEC-0513). `framework.schedules` is optional (CORE-REQ-010, DEC-0887): for each job the app declares in `schedules`, a cron that replaces the declared one on this stage, or `"off"`; a cron must be valid (core.md §2 "Scheduled jobs") and a name the app does not declare fails the build.

**Custom domains** (Amendment, Origin: owner, G3 Q3-12 (a) · Decision: DEC-0942; reverses DEC-0073). `framework.domains` is optional: `{ "hostnames": [...], "canonical": "<one of them>" }`, at most PAR-548 lower-case hostnames, each once, none a `workers.dev` address, and `canonical` one of them (stage-config.schema.json; the last two checks are the framework's). It belongs to a cloud stage's values file; in `config/local.json` it fails the build like any other schema problem. It is not part of `ResolvedConfig` and never reaches the bundle: provisioning reads it from the stage's values file (cloudflare.md §2 "Custom domains"), and the stage's public origin, a provisioning-derived value, becomes `https://<canonical>`. In `config/<target>/test.json` it applies to every test stage, so only a test that gives its own stage a copy of the file uses it.

**No admin or users lists** (DEC-0521, DEC-0522). `framework.admins` and `framework.users` are no longer part of the schema. A values file still holding one fails the build with the unknown-field message, and the build's message adds that admins are now granted with `admins grant` (CLI-REQ-005). The level of a logged-in person comes from their account (AUTH-REQ-003), so changing who is an admin needs no commit and no deploy.

**Resolution.** At deploy time, the resolved configuration combines:
- the committed values;
- the app's defaults;
- the deployment identity;
- values known only once resources exist, such as the database, bucket and log bucket identifiers, and the stage's generated public origin;
- secret locations, derived by SEC's naming convention.

The build-time result (`ResolvedConfig`, framework-internal) holds the deployment, every declared key's value, `email` (only when present), `schedules` (only when present), and each declared secret as `{ name, location }`. Provisioning-derived values are not part of it; the adapters that need them read them from the target's deployment-time settings (DEC-0153).

**Delivery.** Committed values are embedded in the build as a generated module (DEC-0063): a JavaScript module with no imports whose default export is the resolved configuration as JSON data. The runtime `ConfigService` is built over its `values`; reading any other key throws `CFG.UNDECLARED_KEY` naming the key. Provisioning-derived values reach the runtime through the platform's deployment-time settings (Worker variables on Cloudflare, Lambda environment variables on AWS). Only framework adapters read those settings; app code reads configuration through `c.var.config` only.

### Local
`config/local.json`, with local fixed values in place of provisioning outputs.

### Cloudflare
Embedded module plus Worker variables.

### AWS — deferred (branch `aws`)

Deferred to a later release (DEC-0508): this section describes the AWS target, which is not part of release 1. Its code is on the branch `aws`.
Embedded module plus Lambda environment variables. Provisioning-derived values are small identifiers, well within Lambda's environment size limit.

## 3. Uses

CORE (deployment identity), SEC (secret location convention), PROV (provisioning-derived values).

## 4. Acceptance criteria

| ID | Criterion | Verifies | Where |
| --- | --- | --- | --- |
| CFG-AC-001 | Declared keys read with their typed values and defaults; reading an undeclared key fails with `CFG.UNDECLARED_KEY`. | CFG-REQ-001 | Local |
| CFG-AC-002 | Builds fail, naming the key, for a missing value, a wrong type, and an undeclared key in the values file. A build for a stage named `test-<id>` uses `config/<target>/test.json`; a build for a stage not named `test-*` that has no committed values file of its own fails, naming the missing file, even when `test.json` exists. | CFG-REQ-002 | Local |
| CFG-AC-003 | Locally, changing a value in the committed file has no effect on a running build and takes effect only after the next build. On cloud, a deployed stage reports exactly its committed values. | CFG-REQ-003 | Local, cloud |
| CFG-AC-004 | The resolved configuration of a deployment lists every declared secret with its target location. | CFG-REQ-004 | Local, cloud |
| CFG-AC-005 | A build of a values file holding `framework.admins` (even an empty list) fails with `CORE.MISCONFIGURED`, naming the file and the unknown field `framework.admins`; likewise for `framework.users`. `createTestApp` with `config: { framework: { admins: [] } }` or `{ users: [] }` throws. The stage configuration schema's `framework` properties are exactly `email`, `domains` (added by DEC-0942) and `schedules` (DEC-0887). The committed values files of the template, the reference app and the demo, and `skill/templates/production-stage.json`, hold neither field. | CFG-REQ-005 | Local |
| CFG-AC-006 | A values file containing an unknown field is rejected by schema validation. | CFG-REQ-006 | Local |

## 5. Portability note

Configuration is files plus a resolved, embedded result. A new target needs only a way to pass provisioning-derived identifiers to its runtime.
