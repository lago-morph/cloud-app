# Local development

Read this when you start a new app (also on a release candidate) or work on a fresh checkout of one, upgrade one, run an app on your machine, reset local data, set a local secret, or look at local logs. Nothing here needs a cloud account or network access to a cloud.

## Starting a new app

You need Node 22: 22.22.0 or a newer 22.x (`engines`: `>=22.22.0 <23`, PAR-111); `npm run version-check` says when the Node in use is outside that range. Create the app from the published template into an empty directory:

```sh
npm create @lago-morph/prototype-app@latest my-app
cd my-app
```

If you are evaluating a development release (release candidate), use `@next` instead of `@latest`: see [Release candidates](#release-candidates-next).

This copies the template, names the app after the directory (`name` in `package.json` and `src/app.ts`, and the page title; `-- --name <name>` chooses another name for all three), pins the framework at the matching release, copies this skill into `.claude/skills/prototype-framework/`, and runs `npm install`.

From a checkout of the framework repository (to try an unreleased framework), use the scaffolder instead:

```sh
skill/scripts/scaffold ../my-app
cd ../my-app
```

The scaffolder copies `apps/template`, installs the framework at the template's exact version from an `npm pack` tarball, and runs `npm install`. It keeps the template's app name, so do step 1 below. Both stop and change nothing if the directory already has files; pass `--force` only if you really mean to overwrite them.

An app inside the framework repository (a folder already listed in the root `package.json` `workspaces`, such as `apps/demo`) is not supported by the scaffolder (DEC-0276); do not run it there. Instead copy `apps/template` to that folder without anything `apps/template/.gitignore` lists (`node_modules`, `dist`, `.framework`, `.wrangler`, `.logs`, `.dev.vars` and the Playwright output `test-results`, `playwright-report`, `blob-report`). Set `package.json` `name` to the folder name (every workspace needs its own name, and the root `package-lock.json` already lists it), and keep the template's exact pin of `@lago-morph/prototype-framework` (no `file:vendor` rewrite). Then run `npm ci` and `npm run build -w packages/framework` at the repository root. The steps below still apply, step 1 included.

Then:

1. Check the app's name in `src/app.ts` (`name: "myapp"`): lowercase letters and digits only, no hyphens, at most 20 characters (PAR-290). It is used in resource and log names: cloud resources are named `<app>-<stage>` and stage names may contain hyphens, so a hyphen in the app name could give two apps the same resource names. The starter refuses such a name and says so.
2. Replace the template's notes, status and files code with your own, keeping the layout (`src/app.ts`, `src/server/`, `src/client/`, `src/shared/`, `tests/`, `tests/smoke/`, `config/`, `migrations/`).
3. Never change the versions of `@lago-morph/prototype-framework`, `hono`, `zod`, `typescript`, `vite` or `vitest` in `package.json`. `verify` checks the installed `zod` against the framework's pin.

## A fresh checkout: readiness and setup

`npm run doctor` (readiness) checks whether this checkout can support work and itself changes nothing (npm's own cache and log files in `~/.npm` aside; it does run the app's `src/app.ts` top level and its `doctor:app` script, so those must not write either): Node in range, dependencies installed, a local value for each declared secret, the e2e-ui browser (or the `APP_E2E_BROWSER` override, which it names), where the cloud credentials come from (never their values), whether a proxy is declared, and the app's own checks. Each line is `ok`, `missing` (with a `fix:` line), `unchecked` or `note`; it ends with `Ready` or `Not ready`. Relay each miss with its fix and ask the user before running any fix.

- **Setup** is one request, only when the user asks: `npm run setup` installs missing dependencies, sets a random local value in `.dev.vars` for each secret without one, and runs the app's own setup steps. It writes only inside the app (npm's own cache and logs aside), does only what is missing, and ends with the readiness report; run it again whenever asked. For a real key of an outside service, the user sets it with `npm run secrets -- set <name> --target local --stage local`.
- **Before `npm install`** (no `node_modules`), `doctor` cannot run: tell the user the checkout is not set up, and that the setup request is `npm install`, then `npm run setup`.
- **Outside the app** needs its own yes: the pinned Chromium for e2e-ui is installed only by `npm run setup -- --install-browser` (it writes the machine's browser cache); otherwise set `APP_E2E_BROWSER` to a Chromium-based browser already on the machine. A Node outside the range is the user's to change.
- **Cloud credentials** missing are only a note (local work does not need them); they come from the owner's Cloudflare setup ([owner-tasks.md](owner-tasks.md) §2), not from `setup`.
- **The app's own checks and steps:** an app that needs more (a local service that must start, a fixture download) adds a `doctor:app` script to `package.json`, a read-only check that exits non-zero with a message when something is missing (run with a 60-second limit), and a `setup:app` script that fixes it and is safe to repeat. Keep `doctor:app` read-only; it never prints a secret.

## Release candidates (`next`)

Framework releases come first as release candidates `X.Y.Z-rcNN` on npm's dist-tag `next`; `latest` keeps the last final release. When the user says they are evaluating a development release or a release candidate:

- **New app:** `npm create @lago-morph/prototype-app@next my-app`. The app pins that candidate's exact version.
- **App on a final release:** `npm run upgrade -- --next` (or an exact version, `npm run upgrade -- 0.2.0-rc02`).
- **App already on a candidate:** `npm run upgrade` follows `next` by itself: it moves to the newer of `latest` and `next`, so to the final release once that is out. `npm run version-check` compares such an app with both, and names `npm run upgrade -- --next` for a newer candidate.
- **The scaffolder** has no channel: it installs the framework of the checkout it runs from.

Never edit the version pins by hand (hard rule 5); `upgrade` moves them together.

## Commands

Run them in the app directory, as `npm run <command>` (flags after `--`) or `npm exec --no -- prototype-framework <command>` (never plain `npx`: before `npm install` it would fetch an unrelated package of that name from the registry):

| Command | Does |
| --- | --- |
| `doctor` | The readiness check: what this checkout lacks and the fix for each; changes nothing ([above](#a-fresh-checkout-readiness-and-setup)) |
| `setup [--install-browser]` | Dependencies, missing local secrets, the app's `setup:app`; the browser only with the flag and the user's yes |
| `dev` | Applies pending migrations to the local database, generates missing local framework keys into `.dev.vars`, and serves the app at the printed `http://localhost:<port>/` |
| `verify` | Type checks, portability rules, migration checker, then your tests on SQLite and on Postgres. Must pass before you call work done |
| `test [files…] [-t <name>] [--dialect sqlite\|postgres\|both]` | Runs only those test files (or `tests/` folders) and tests, as `verify` runs them, on SQLite unless `--dialect` says otherwise: `npm test -- tests/notes.test.ts`. For the edit-test loop; never replaces `verify` ([testing.md](testing.md)) |
| `generate-migration` | Writes the next migration pair from your tables ([sql-and-migrations.md](sql-and-migrations.md)) |
| `run-schedule <name>` | Runs one scheduled job now in the running `dev` server ([schedules.md](schedules.md)); locally jobs never run on their cron |
| `smoke --target local` | Runs `tests/smoke/**` against the running `dev` server ([testing.md](testing.md)) |
| `secrets set <name> --target local --stage local` | Sets a local secret from standard input ([secrets.md](secrets.md)) |
| `secrets list --target local --stage local` | Shows which secrets are set or missing in `.dev.vars`, never values ([secrets.md](secrets.md)) |
| `reset-local` | Deletes local data: `.wrangler/` (database, KV, files) and `.logs/`. Sources, `config/`, `migrations/` and `.dev.vars` stay |

`dev` does not rebuild while it runs: stop it with Ctrl-C and start it again after changing server code, configuration, secrets or migrations. A failing migration makes `dev` exit with an error naming the file, before anything is served; fix the schema, delete the undeployed migration pair, generate it again, and restart.

## What runs locally

| Capability | Local form |
| --- | --- |
| SQL and KV | Local D1 (SQLite) under Wrangler, kept in `.wrangler/` between runs |
| Files | Local R2 emulation; tickets point to a same-origin framework route |
| Secrets | `.dev.vars` (git-ignored, owner-only permissions) |
| Configuration | `config/local.json` |
| Log | `.logs/<yyyy-mm-dd>.log` ([log.md](log.md)) |
| Login | The authentication mock |

- Open the app only as `http://localhost:<port>/` exactly as printed: requests with another host name (including `127.0.0.1`) are refused with 403.
- The app sees that same origin: `c.req.url` and `c.var.deployment.publicOrigin` name `http://localhost:<port>`, the origin the browser sends, so an `Origin` check that is right on a stage is right locally too. Page routes outside `/api` and the 404 for unknown files behave as on a stage ([pages-and-headers.md](pages-and-headers.md)).
- The login button logs you in as the default mock user (level `user`). To try admin pages in your browser, run this once in the browser's developer console on the app's page, then reload:
  `await fetch("/api/auth/mock-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ level: "admin" }) })`
  This is a development aid only; app code never does this, and production stages have no mock.
- Postgres is checked by `verify` (an in-process PGlite database), not by `dev`.
- `.wrangler/`, `.logs/`, `.dev.vars` and `.framework/` (build output) are git-ignored; never commit them.

## Examples

- [examples/endpoint-and-page.md](../examples/endpoint-and-page.md): the app definition, `index.html` and the browser entry the dev server serves.
- [examples/configuration.md](../examples/configuration.md): `config/local.json`.

## Stopping condition

Stop reading when `npm run dev` serves your app at `http://localhost:<port>/`, you can log in with the mock, and `npm run verify` passes. For deploying to a cloud, read [deploying.md](deploying.md).
