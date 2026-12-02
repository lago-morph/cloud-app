# Troubleshooting

Read this when a request failed and you have its `requestId`, a deploy or `remove` failed, a login failed, or a `verify` diagnostic pointed you here.

Commands run in the app directory. `<stage>` is the stage name, for example `test-abc` or `prod`. `<app>` is the app's name (the template's is `template`). This command prints it and keeps it in `APP`:

```sh
APP=$(npm run --silent build -- --target local --stage local | sed -n 's/^built \([^ ]*\) for .*/\1/p'); echo "$APP"
```

## 1. Find the log entry for a request

Every error response carries a `requestId`, and the browser helpers put it on `ApiError.requestId`. A failed login redirects to `/?authError=login_failed&requestId=<id>`. Look the entry up by that ID.

### Local

Entries are JSON lines in `.logs/<yyyy-mm-dd>.log`. The date is the entry's UTC day.

```sh
grep '<requestId>' .logs/$(date -u +%F).log
grep '"severity":"error"' .logs/$(date -u +%F).log
```

In tests, `createTestApp` keeps entries in memory (`testApp.logs()`) and prints each `error` entry to stderr.

### Cloudflare

Entries are objects in the account's shared R2 bucket `prototype-logs`, one per entry, under this key:

```
<app>/<stage>/<yyyy>/<mm>/<dd>/<hhmmss.sss>-<severity>-<requestId>.json
```

The date and time are UTC. `smoke` prints today's prefix.

**Dashboard (no setup; these menu names are not yet verified).** Open Storage & databases → R2 → `prototype-logs`. Then open the folders `<app>` / `<stage>` / year / month / day. The file name ends in the request ID. Open the file and choose Download to read it.

**Command line or an S3-compatible CLI:** [log.md](log.md), "Reading a cloud stage's entries", gives the commands (the `curl` ones are verified on Cloudflare); they need `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the shell's environment.

### When there is no log entry

- An entry is written after the response is sent. Wait a few seconds and list again.
- Check the day: keys use **UTC** dates. Near midnight, also list the previous or next day.
- Some failures happen before the app writes anything: a Worker that does not start, a misconfigured binding, a platform error page. For these, watch the Worker's own output while you reproduce the request:
  ```sh
  npm exec --no -- wrangler tail "$APP-$STAGE" --format pretty
  ```
  Wrangler comes with the framework (the app does not declare it): `npm exec --no --` runs that installed copy and never fetches one from the registry, as plain `npx` might. It needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the shell's environment, as the log commands do; with the token only in `~/.secrets/cloudflare`, use the dashboard instead (Workers & Pages → `<app>-<stage>` → Logs, menu names not yet verified). Not yet verified on Cloudflare in this phase.
- If entries are printed as lines starting `[prototype-framework:log]` in `wrangler tail`, the Worker has no `LOGS` binding. Run `deploy` again.
- Locally, entries reach `.logs/` only while `npm run dev` runs. In-process tests write no files.

## 2. What an error code means

Each code's meaning, HTTP status and whether it is retryable are in the framework's error catalogue, `errors.d.ts` (`ERROR_CATALOGUE`). Common cases:

| Code | Usual cause | What to do |
| --- | --- | --- |
| `CORE.INTERNAL` | An uncaught error in app code | Find the log entry. It has the error's name, message and stack. |
| `CORE.MISCONFIGURED` | Invalid configuration or wiring, for example a values file that still holds `framework.admins` | Fix `config/<target>/<stage>.json`, then deploy again. |
| `SEC.MISSING` | A declared secret has no value in this stage | Set it (see [owner-tasks.md](owner-tasks.md) §4). On Cloudflare, the next request sees it (not yet verified). |
| `SEC.UNDECLARED`, `CFG.UNDECLARED_KEY` | The code reads a name that `src/server/env.ts` does not declare | Declare it, or fix the name. |
| `SQL.UNAVAILABLE`, `KV.UNAVAILABLE`, `FILES.UNAVAILABLE`, `SEC.UNAVAILABLE` | Storage was not reachable in time. On Cloudflare's free plan, the D1 daily limit may be used up | Retry later. Check D1 usage in the dashboard. |
| `SQL.RESULT_TOO_LARGE` | A query returns too much | Paginate the query. |
| `AUTH.UNAUTHENTICATED` / `AUTH.FORBIDDEN` | Not logged in / not admin or not allowed | See §3 and the admin steps in [owner-tasks.md](owner-tasks.md) §7. |
| `AUTH.REQUEST_FORGERY` | A POST/PUT/PATCH/DELETE with a session came from another origin | Use the stage's own URL, not a copy behind another host. |
| `HTTP.NETWORK_ERROR` | The browser got no response from the app | Check that the stage is started and the URL is right. |
| `HTTP.APP_ERROR` | An error status without the framework envelope: the app's `AppError`, or a page from the platform in front of it | Read `status` and `body` of the `ApiError`. |
| `FILES.TRANSFER_FAILED` | A direct upload or download failed or its ticket expired | Request a new ticket and retry. An expired upload ticket is refused before sending (`rejected before sending: ticket expired`, status null) on every target. |

## 3. Login failures

Production stages sign people in with Cloudflare, through the account's auth app. A failed sign-in returns to `/?authError=login_failed&requestId=<id>` and writes one `warn` entry from `AUTH`, `login failed: <reason>`, never an address or code (§1):

- `transaction missing or expired`: the sign-in took too long, or cookies are blocked. Sign in again.
- `state mismatch`: two sign-ins ran at once in one browser. Sign in again.
- `provider refused`: Cloudflare or the auth app refused. Most often the person is not a member of the owner's Cloudflare account: invite them (Manage Account → Members, [owner-tasks.md](owner-tasks.md) §6).
- `code refused`: the one-time code was used, expired, or issued to another app or stage. Sign in again; if it repeats, deploy the stage again so the auth app knows its address.
- `auth app unavailable`: the auth app or its database was not reachable; retry. If it repeats, check on the admin app's Status page that the auth app is set up.

Signed out after a while, with a `warn` entry `role refresh failed (<code>)`: the app could not confirm the person's role with the auth app, so it ended the session. Sign in again once the auth app answers.

Signed in, but not admin (or still admin): the level comes from the person's role in the Cloudflare account ([owner-tasks.md](owner-tasks.md) §7), recorded when they last signed in. Log out and sign in again after the role changes.

## 4. Deploy, remove and setup failures

`deploy` prints the failed step, the stage's state and the next action. Follow the next action. Common messages:

- `run npm run cloudflare-setup first` (older releases: `run setup-account … first`), or the account's auth app is missing: run `npm run cloudflare-setup` ([owner-tasks.md](owner-tasks.md) §2). It names what is missing and sets the account up.
- A missing `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_ACCOUNT_ID`, a missing permission, or "R2 signing credential … missing": run `npm run cloudflare-setup`, which says what to fix ([owner-tasks.md](owner-tasks.md) §2). Setup names each permission the token lacks; add it to the token in the dashboard, or make a new token from setup's link.
- "requests from this process would bypass the proxy": a command uses a declared proxy (`HTTPS_PROXY`) by itself, so this means it was started some other way than its npm script (`npm run <command>`). Run it that way. `NO_PROXY` hosts and `localhost` always go direct.
- `required secrets are not set: …`: this happens on the first deploy of a stage. Set each named secret with `--target cloudflare`, then run `deploy` again.
- An error about the number of D1 databases: an account holds at most 10, and a schema-changing deploy briefly holds two per stage. Remove unused test stages ([deploying.md](deploying.md)).
- A failure at the migration step: the previous version is restarted on the unchanged database. Fix the migration and deploy again.
- `remove` lists leftovers and exits non-zero: run the same `remove` again. If a leftover stays, delete it in the dashboard by the exact name printed.
- Lines starting `[sst]` (in a deploy failure) or `[wrangler]` (under `dev`) are those tools' own output, not an error in the app's code; read the framework's line around them for the step and the next action.

**Scripting with `--json`.** Add `--json` to `deploy`, `smoke`, `remove` or `secrets` (`npm run <command> --silent -- … --json`; for `verify` run `npm exec --no -- prototype-framework verify --json`, since the `verify` script also runs Playwright): standard output is then exactly one JSON object (`status` `ok`, `failed` or `usage-error`, `exitCode`, and on failure `reason` and `step`), and the human text goes to standard error. Act on `reason`, never on the text: `missing-secrets` comes with `missingSecrets` (the names to set), a successful deploy with `resources` and `publicOrigin`, `smoke` with `evidence` (absolute path) and `tests`.

```sh
npm run deploy --silent -- --target cloudflare --stage "$STAGE" --json > deploy.json
```

**Reason codes**: `usage` (fix the command line), `failed`, `proxy-bypass` (the proxy line above), `proxy-invalid` (`HTTPS_PROXY` is not a URL), `interrupted`; `deploy`: `build-failed`, `missing-secrets` (set the names in `missingSecrets`), `missing-prerequisites`, `migration-failed`, `health-check-failed`, `step-failed`; `remove`: `backup-failed`, `leftovers`, `step-failed`; `smoke`: `not-test-stage`, `no-repository`, `uncommitted-changes` (commit first), `no-dev-server`, `not-deployed`, `tests-failed`, `no-tests`, `evidence-failed`; `secrets`: `unavailable`; `verify`: `checks-failed` (`failedSteps` names them).

## Check rules that send you here

- `prototype-framework/no-suppression-comments`: a comment switched off a check (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`). Remove the comment and fix the code the hidden check reported.
- `@typescript-eslint/no-explicit-any`: the code wrote the type `any`. Give the value a real type, or `unknown` and then check it with Zod or narrow it with `if`.
- `@typescript-eslint/consistent-type-assertions`: the code used a type assertion (`value as T`, `as unknown as T`, `<T>value`). Check the value with a Zod schema, narrow it with `if`, or declare the variable with the type (`const body: T = await res.json()`). `as const` and `satisfies` are allowed.
- `@typescript-eslint/no-non-null-assertion`: the code used the non-null assertion `!`. Handle `undefined` or `null`: `if (x === undefined) throw new FrameworkError(...)`, `??` with a default, or a default in destructuring.
- Any other rule ID without its own reference: fix the reported code. If you think the framework is wrong rather than your code, follow the `FRAMEWORK-ISSUE.md` rule in `skill/SKILL.md`. Do not work around it.

## Examples

- [examples/tests.md](../examples/tests.md): app tests that read the log (`testApp.logs()`) and check error codes and statuses.

## Stopping condition

Stop reading when you have the log entry or error code that explains the failure and the next action to take. If none of the above fits, record a `FRAMEWORK-ISSUE.md` entry.
