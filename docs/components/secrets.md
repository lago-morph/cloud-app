# SEC — Secrets

Secret values read by logical name: storage on each target, setting values without exposing them, and the framework's own internal secrets.

Contracts: [secrets.d.ts](../contracts/ts/secrets.d.ts), [errors.d.ts](../contracts/ts/errors.d.ts) (`SEC.*`).

## 1. Requirements

#### SEC-REQ-001 — Declared names only
Origin: owner-approved · Derives from: SYS-REQ-015

App code MUST read only secrets declared in its app definition; other names fail with `SEC.UNDECLARED`. A declared secret with no value in the stage fails with `SEC.MISSING`.

#### SEC-REQ-002 — Values stay secret
Origin: owner-approved · Derives from: SYS-REQ-015

Secret values MUST NOT appear in the repository, configuration files, build output, browser bundles, log entries, or error responses.

#### SEC-REQ-003 — Storage per target
Origin: owner-approved (storage); ai-proposed (locations) · Derives from: SYS-REQ-015

Secret values MUST be stored as follows (DEC-0012):

| Target | Storage | Location of secret `<name>` |
| --- | --- | --- |
| Local | Git-ignored `.dev.vars` file | `SECRET_<NAME>` |
| Cloudflare | Worker secrets | `SECRET_<NAME>` |
| AWS — deferred (branch `aws`) | SSM Parameter Store SecureString | `/<app>/<stage>/secrets/<name>` |

#### SEC-REQ-004 — Setting values
Origin: provenance-unclear · Derives from: SYS-REQ-015

The CLI MUST let the owner set a secret for a target and stage with the value read from standard input, never from command-line arguments or files in the repository.

#### SEC-REQ-005 — Availability
Origin: provenance-unclear · Derives from: SYS-REQ-010

An unreachable secret store MUST surface as `SEC.UNAVAILABLE`. Values MUST NOT be cached across requests. A value MAY be reused within one request.

#### SEC-REQ-006 — Generated secrets
Origin: owner (G3, plan PL-11; pair P-05 r1) · Derives from: SYS-REQ-015 · Decision: DEC-0854

An app MUST be able to declare a secret that the framework generates, with a stated length in random bytes. Wherever the app runs (every cloud stage and the local target), the framework MUST write a value for it when the stage has none, MUST NOT replace a value that is set, and MUST NOT print or log the value.

#### SEC-REQ-007 — Secret status without values
Origin: owner (G3, plan PL-12; pair P-05 r2) · Derives from: SYS-REQ-015 · Decision: DEC-0855

The CLI MUST report, for a target and stage, whether each declared secret and each secret the framework generates is set, without revealing any value.

## 2. Design

**Names.** Logical names are lowerCamelCase in code. `<NAME>` is the upper snake case form (an underscore before each capital: `apiKey` → `API_KEY`); CFG computes the locations with the same function (`config/secret-locations.ts`). The build checks the app's declared names: lowerCamelCase, no duplicates, not starting with `framework`; a violation is `CORE.MISCONFIGURED` listing every problem (DEC-0156).

**Generated secrets** (SEC-REQ-006, DEC-0854). An entry of the app's `secrets` is either a name or `{ name, generate: { bytes } }`; `SecretNames<typeof secrets>` gives the names for `AppEnv`. `bytes` is a whole number from PAR-504 to PAR-505; the build reports any other length, and an entry of neither form, with the name problems. The value is `bytes` random bytes, base64url without padding. It is written, when the stage has no value (absent or empty), by `deploy` right after step 5 (PROV §2), before the first deploy's check of the owner's secrets, so a generated secret is never a missing prerequisite; by `dev` on every start, into `.dev.vars`; and by the project's local setup. `createTestApp` gives each one a fresh value unless its `secrets` option sets one. A value that is set is never replaced, whoever set it; `secrets set` replaces it (rotation). Output names the secret and its length only. A generated secret is read like any other.

**Status** (SEC-REQ-007, DEC-0855, DEC-0971). `secrets list --target <t> --stage <s>` prints one line per declared secret and per framework secret the CLI generates for the app on that target (locally `dev`'s: `frameworkSessionKey` and `frameworkLocalTicketKey`; on a cloud `deploy`'s: `frameworkSessionKey`, except for an app with `auth: "none"`, which gets none, DEC-0937): `set` or `missing`, and whether it is an app secret the owner sets, a generated app secret with its length, or a framework secret, with what writes a missing one (`secrets set`, the next `deploy`, the next `dev`). Locally it reads which `.dev.vars` assignments are non-empty; on Cloudflare the stage's Worker secret names (the platform lists names only). A stage that was never deployed has every secret missing. The R2 signing credential, which deploy copies from the account on every deploy or binds from Secrets Store, is not listed. Exit status 0 whatever is missing; no value is read.

**Reading values.** The target runtime creates one `SecretsService` per request over a reader of the target's store (local and Cloudflare: the Worker env binding `SECRET_<NAME>`). A name the app did not declare, or any `framework…` name, fails with `SEC.UNDECLARED`; an absent or empty value fails with `SEC.MISSING`. A value found is reused for the rest of that request only; a missing value is not remembered. A store failure becomes `SEC.UNAVAILABLE`, logged once through LOG's `logFailure`; the store's own error text is not carried into the message (DEC-0157). Framework code reads its internal secrets through a separate reader that accepts only the names below.

**Writing values.** `secrets set` and deploy write values with `setSecret` (per-target operations: PROV §2). `secrets set` accepts exactly `<name> --target <t> --stage <s>`; any further positional argument, `--value`, or unknown option is refused, and no error message repeats an argument. The value is standard input, with one trailing line ending removed; empty input is refused. The name must be a declared app secret or a framework-internal secret (DEC-0158).

**Framework-internal secrets** use the reserved prefix `framework`, which app declarations cannot use. They are:
- `frameworkSessionKey`: the session signing key, generated by the CLI per stage when absent (AUTH);
- `frameworkAuthSecret`: the password provider's signing secret (PWD; the credential library's `secret`, which signs verification tokens), 32 random bytes (PAR-253) generated by the CLI per stage when absent, like `frameworkSessionKey`, and stored as the Worker secret `SECRET_FRAMEWORK_AUTH_SECRET` (DEC-0509); retired in v0.2.0 with the password provider (DEC-0698): nothing reads it, neither `deploy` nor `dev` nor the local setup generates it (implemented by DEC-0856), and an existing Worker secret or `.dev.vars` line is left in place;
- `frameworkR2AccessKeyId`, `frameworkR2SecretAccessKey`: the R2 signing credentials, created by provisioning (FILES);
- `frameworkLocalTicketKey`: the local file-transfer route's ticket key, local only (FILES; never in a cloud bundle, CORE-REQ-006).

`frameworkGoogleClientSecret`, the Google client secret, is retired with GOOGLE (DEC-0513): it is no longer accepted by `secrets set`, read, or checked, once implementation item I-G lands.

The Data API's database credentials are the one exception to SEC-REQ-003's AWS row. The Data API requires them to be in AWS Secrets Manager, so provisioning creates them there. Neither app code nor SEC reads them (DEC-0061). Deferred (branch `aws`).

**Local.** Missing framework-internal development secrets are generated into `.dev.vars` by `dev`; existing values are never overwritten. These are `frameworkSessionKey` and `frameworkLocalTicketKey`, each 32 random bytes (PAR-253) in base64url (no `frameworkAuthSecret` since v0.2.0, DEC-0698, DEC-0856), followed by the app's generated secrets; an assignment with an empty value counts as missing. `.dev.vars` is written with owner-only permissions. Values are written in the form Wrangler reads back unchanged (its dotenv parse and `$` expansion): `$` is escaped and the value is quoted with the first of `'`, `"`, `` ` `` that reads back exactly; a value with a line break, or one no quoting can represent, is refused. Setting a name replaces its existing assignment in place and keeps other lines (DEC-0159).

**Propagation on Cloudflare.** A Worker secret is part of the Worker's version: setting or deleting one rolls out a new version, and requests reach it a few seconds later (DEC-0092). The framework reads the binding on every request and never caches across requests (SEC-REQ-005), so the delay is the platform's alone. SEC-AC-005 therefore allows PAR-310 for the change to reach requests, and samples 5 requests once PAR-310 has elapsed (DEC-0540, DEC-0562).

**AWS.** `GetParameter` with decryption, using the Lambda role. The role is granted read access to the stage's `/<app>/<stage>/secrets/` path only. Deferred (branch `aws`).

## 3. Uses

CFG (declared names and resolved locations), CLI (setting and listing values), PROV (IAM permissions, Worker secret bindings, writing generated secrets).

## 4. Acceptance criteria

| ID | Criterion | Verifies | Where |
| --- | --- | --- | --- |
| SEC-AC-001 | A declared secret with a value is returned; an undeclared name fails with `SEC.UNDECLARED`; a declared name without a value fails with `SEC.MISSING`. | SEC-REQ-001 | Local, cloud |
| SEC-AC-002 | A scan of the repository, the build output, the deployed browser assets, the stored log entries, and error responses from a test run finds no test secret value. The stored log entries also contain no test session cookie value and no issued ticket URL; locally, they also contain no stub login provider authorization code, and no test password, verification token or reset token of the password provider. | SEC-REQ-002 | Local, cloud |
| SEC-AC-003 | After a secret is set with the CLI, it exists at the specified location on each target. IAM policy simulation against the stage role shows the AWS Lambda role cannot read another stage's secrets. (IAM simulation clause: deferred, branch `aws`.) | SEC-REQ-003 | Local, cloud |
| SEC-AC-004 | The CLI rejects a secret value supplied as a command-line argument. | SEC-REQ-004 | Local |
| SEC-AC-005 | After `secrets set`, a request sees the new value within PAR-310 of the command returning, and 5 consecutive requests sent once PAR-310 has elapsed all see it; after the test deletes the secret directly through the target's store (a test hook), a request fails with `SEC.MISSING` within PAR-310, and 5 consecutive requests sent once PAR-310 has elapsed all fail with it (amended by DEC-0562, owner decision 1A) | SEC-REQ-005 | Cloud |
| SEC-AC-006 | A secret declared with `generate: { bytes: n }` has a value of exactly n random bytes after the first `deploy` of a stage and after `dev` starts with no value for it; a later `deploy` or `dev` start leaves the value unchanged; no command's output contains the value. | SEC-REQ-006 | Local, cloud |
| SEC-AC-007 | `secrets list` names each declared secret and each generated framework secret as set or missing, matching the stage's store, and its output contains no secret value. | SEC-REQ-007 | Local, cloud |

## 5. Portability note

The contract is "read string by name". A new target needs only a store addressable by name and a convention for that name.
