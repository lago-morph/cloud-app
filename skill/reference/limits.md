# What the framework does not do

Read this when you plan an app, before you build it, especially one built to an existing specification (fixed URLs, its own sign-in, set response headers, timed jobs, its own domain), or when a requirement seems to need something the references do not describe. Each entry says what the framework cannot do, what to do instead, and whether that will change.

**When a requirement hits a limit**, tell the user before you build it, so they can decide early. If you are already building, it is a blocked requirement: add an entry to `FRAMEWORK-ISSUE.md` naming the limit's ID, then follow hard rules 6 and 7 in `SKILL.md`. Only the owner may approve an adapted outcome (the app does something close to the requirement instead); never adapt a requirement yourself.

## LIM-01 App routes only under `/api`

<!-- limit: LIM-01 · removed-by: WP-02 · decisions: DEC-0830..DEC-0837 -->

- **Cannot:** answer a path outside `/api` from app code (a fixed page URL, a redirect, a status other than 200). Every path outside `/api` returns the app's page ([pages-and-headers.md](pages-and-headers.md)).
- **Instead:** put endpoints under `/api` and let the client route other paths; a fixed external URL outside `/api` is a blocked requirement.
- **Status:** planned for 0.2.0.

## LIM-02 No security headers on the page; app cannot set page headers

<!-- limit: LIM-02 · removed-by: WP-14 · decisions: DEC-0926..DEC-0933 -->

- **Cannot:** set headers (content security policy, framing, caching) on the page or its static files; the framework adds none there.
- **Instead:** set headers on your own `/api` responses only; a required page header is a blocked requirement.
- **Status:** planned for 0.2.0.

## LIM-03 Only Cloudflare-account members sign in; sign-in cannot be turned off

<!-- limit: LIM-03 · removed-by: WP-15 · decisions: DEC-0934..DEC-0941 -->

- **Cannot:** let people outside the owner's Cloudflare account sign in, use another sign-in method, or run an app with no sign-in ([current-user.md](current-user.md)).
- **Instead:** leave routes open where no sign-in is needed (no guard); public sign-up or another provider is a blocked requirement.
- **Status:** planned for 0.2.0 (an app-verified sign-in and a no-sign-in mode); other providers are not planned.

## LIM-04 Four error codes for app errors; the browser reads only the error envelope

<!-- limit: LIM-04 · removed-by: WP-04 · decisions: DEC-0846..DEC-0853 -->

- **Cannot:** throw an error with another status or a body of your own; `api()` in the browser cannot read a body that is not the framework's error envelope ([http-and-validation.md](http-and-validation.md)).
- **Instead:** throw one of the four codes, or return the response you need from the handler yourself.
- **Status:** planned for 0.2.0.

## LIM-05 No generated app secrets; no list of which secrets are set

<!-- limit: LIM-05 · removed-by: WP-05 · decisions: DEC-0854..DEC-0861 -->

- **Cannot:** have the framework generate a random secret for the app, or show which declared secrets a stage has ([secrets.md](secrets.md)).
- **Instead:** the owner sets each secret with `secrets set`; the first `deploy` names the missing ones.
- **Status:** planned for 0.2.0.

## LIM-06 No scheduled jobs

<!-- limit: LIM-06 · removed-by: WP-09 · decisions: DEC-0886..DEC-0893 -->

- **Cannot:** run app code on a timer (cron); code runs only when a request arrives.
- **Instead:** do the work when a request arrives; work that must run with no request is a blocked requirement.
- **Status:** planned for 0.2.0.

## LIM-07 No custom domains

<!-- limit: LIM-07 · removed-by: WP-16 · decisions: DEC-0942..DEC-0949 -->

- **Cannot:** serve a stage on your own domain; a stage's address is `https://<app>-<stage>.<subdomain>.workers.dev` ([deploying.md](deploying.md)).
- **Instead:** use the stage's `workers.dev` address; a required domain is a blocked requirement.
- **Status:** planned (after the routes and headers work).

## LIM-08 App code cannot read its public address

<!-- limit: LIM-08 · removed-by: WP-02 · decisions: DEC-0830..DEC-0837 -->

- **Cannot:** read the address people use to reach the app (for links in messages, for example) from the framework.
- **Instead:** build links relative to the page in browser code, or keep the address in a per-stage setting ([configuration.md](configuration.md)).
- **Status:** planned for 0.2.0.

## LIM-09 Browser code imports shared code for types only

<!-- limit: LIM-09 · removed-by: WP-03 · decisions: DEC-0838..DEC-0845 -->

- **Cannot:** run shared code (a Zod schema, a helper in `src/shared`) in the browser: browser code imports it with `import type` only.
- **Instead:** repeat small checks in browser code; the server's validation is the one that counts.
- **Status:** planned for 0.2.0.

## LIM-10 No app clock or test-state control in e2e tests

<!-- limit: LIM-10 · removed-by: WP-08 · decisions: DEC-0878..DEC-0885 -->

- **Cannot:** set the app's time, or reset or seed its data, from an e2e test.
- **Instead:** test time-dependent behaviour in-process with fake timers ([testing.md](testing.md)); e2e tests create the data they need through the API.
- **Status:** planned.

## LIM-11 No fakes for outside services

<!-- limit: LIM-11 · later: ca-cbp.11 -->

- **Cannot:** replace a service the app calls (an outside API) with a fake the framework provides.
- **Instead:** keep calls to outside services behind a small function of your own and test the rest; a test that needs the real service runs only where it is reachable.
- **Status:** not planned for 0.2.0.

## LIM-12 No production check from outside

<!-- limit: LIM-12 · removed-by: WP-12 · decisions: DEC-0910..DEC-0917 -->

- **Cannot:** check a production stage with the framework: `smoke` runs only against `test-` stages.
- **Instead:** smoke-test a `test-` stage; the owner checks production by hand.
- **Status:** planned.

## LIM-13 No description of a stage's contract

<!-- limit: LIM-13 · removed-by: WP-19 · decisions: DEC-0966..DEC-0973 -->

- **Cannot:** print what a deployed stage offers (its address, routes, reserved paths, sign-in mode) in one command.
- **Instead:** read `deploy`'s output and the app's code.
- **Status:** planned.

## LIM-14 App names have no dashes

<!-- limit: LIM-14 · permanent -->

- **Cannot:** use a dash in the app's name: lowercase letters and digits only, at most 20 characters ([local-development.md](local-development.md)).
- **Instead:** choose a name without dashes; the page title the user sees can say anything.
- **Status:** permanent. Cloud resources are named `<app>-<stage>`, and stage names may contain dashes, so a dash in the app name would make two apps' names collide.

## LIM-15 Portable SQL only

<!-- limit: LIM-15 · permanent -->

- **Cannot:** use transactions, dialect-specific SQL or your own ID scheme ([sql-and-migrations.md](sql-and-migrations.md)).
- **Instead:** follow the patterns in `sql-and-migrations.md`; `verify` reports what is not allowed.
- **Status:** permanent. The same code runs unchanged on every supported database.

## Examples

- [examples/endpoint-and-page.md](../examples/endpoint-and-page.md): an app within these limits, with its endpoints under `/api` and one page.

## Stopping condition

Stop reading when you know which of your requirements hit a limit, and for each one you have told the user, or recorded it in `FRAMEWORK-ISSUE.md` as hard rules 6 and 7 say.
