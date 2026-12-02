# End-to-end tests

Read this when you add or change a flow (something a person or an operator does from start to finish), after a framework upgrade, or when an e2e test fails or must change.

## What e2e covers

Every user-facing flow, on its **happy path**, its **expected errors** and its **edge cases**. A flow is not done until all three are covered end to end. When a flow changes, change its e2e tests in the same work; after `npm run upgrade`, run them and fix what the release changed. A change to an e2e test that passed before is listed with its reason like any other ([test-changes.md](test-changes.md)).

## API first; UI tests for what the UI does

The template's `playwright.config.ts` is one call, `defineE2eConfig({ uiDevices: ["desktop"] })` from `@lago-morph/prototype-framework/testing/playwright`. The framework builds two projects against a local `dev` server that Playwright starts and stops:

- **`e2e-api`** (`tests/e2e/api/*.spec.ts`): most e2e tests. They drive the app's HTTP API with Playwright's `request` fixture, which needs no browser. `npm run verify` runs this project after the unit tests; `npm run test:e2e:api` runs it alone.
- **`e2e-ui`** (`tests/e2e/ui/*.spec.ts`): what a browser shows: a page renders the data, the login button signs in, a file uploads or downloads from the page, a cookie is set. `npm run test:e2e:ui` runs it; only this project needs a browser.

**How many UI tests.** Where a flow's behaviour lives in the API, test its cases in `e2e-api` and add only a few UI tests for what the page shows. Where the behaviour lives in the UI (what appears, moves or is hidden on the page, a phone-first app whose acceptance is in the browser), a UI-heavy suite is fine: test each such case in `e2e-ui`. API behaviour (status codes, error codes, access, validation) stays in `e2e-api` either way.

**Device classes.** Set `uiDevices` to what the app's UI targets: `["desktop"]` (the default), `["phone"]` (Playwright's Pixel 7 preset: small touch screen) or `["phone", "desktop"]` (projects `e2e-ui-phone` and `e2e-ui-desktop`; `--project e2e-ui` runs both). Pick it from the app's requirements, not to make a test pass.

**When the browser is missing.** Before the UI tests, the run launches the browser once (project `e2e-ui-browser`) and prints which one it uses. If the pinned browser is not installed, it fails with the options and installs nothing:

- install it with `npm exec --no -- playwright install chromium`, only when the user says yes;
- or set `APP_E2E_BROWSER` to a Chromium-based browser already on the machine: its executable path (`APP_E2E_BROWSER=/usr/bin/chromium npm run test:e2e:ui`) or a channel (`chrome`, `msedge`). The pins stay as they are (hard rule 5); the run prints `e2e-ui browser: override APP_E2E_BROWSER, …`, and when you report the run, say it used that browser;
- or report the UI run as `not-run` with the reason (hard rule 8), and do not declare the page done.

Never edit `playwright.config.ts` to point at another browser.

The config hides the server's own log. If the server does not start (Playwright times out waiting for it), run `npm run dev` to see why.

Write a spec from the flow, not from the code:

- Requests go to paths (`/api/notes`); the config sets the base URL and the `Origin` header the framework's forgery check needs.
- Sign in as a test identity with the authentication mock, which every local server has: `` await request.post("/api/auth/mock-login", { data: { level: "user", id: `e2e-${crypto.randomUUID()}` } }) ``. Use a fresh ID per test: local data is kept between runs, so never assert totals.
- Check status codes and `(await res.json()).error.code`, never messages.
- In UI specs, find elements by role and visible text (`page.getByRole("button", { name: "Log in" })`).
- Never wait in real time: move the app's clock instead (below).
- `playwright.config.ts` is part of the gate: a change to the options it passes (`uiDevices`), or any other edit that could run fewer tests or pass more easily (projects, `testIgnore`, `retries`, timeouts), is listed like a change to a once-green test ([test-changes.md](test-changes.md)). An app with a hand-written config may replace it with the `defineE2eConfig` call; list that as well.

## Time and state

`localTestControls(baseURL)` from `./testing` drives the local `dev` server the e2e config starts. Use the test's `baseURL` fixture:

- `clock.advance(ms)`, `clock.set(time)`, `clock.useRealTime()`, `clock.now()` move or read the app's clock (`c.var.clock`; [../testing.md](../testing.md)). Sessions expire on it too, so expiry can be tested here: step to just before the limit and just past it. Return to real time at the end of the test.
- `resetState()` clears the app's tables, KV and files, as `reset-local` does, while `dev` keeps running. It also returns the clock to real time. `resetState({ seed: { notes: [{ id, title }] } })` then inserts rows by table key, referenced tables first. A bad seed is refused (400 `HTTP.INVALID_INPUT`) and clears nothing.
- The clock and the data belong to the whole server, so keep the config's single worker (`workers: 1`). A spec that resets may assert totals; one that does not still uses fresh IDs.
- They work only on the local server. The helper refuses any other URL, and a deployed stage answers 404. Never use them in the smoke test.

## Edge cases

Before writing a flow's tests, list its edge cases in the spec's header comment, and cover each that applies; for each prompt that does not apply, say why in a few words:

- **Boundaries:** empty, one, exactly at a documented limit, one past it. Locally only; on a cloud, keep data small.
- **Text:** Unicode, case and normalisation; `..`, `/` and percent-encoding in names; one name a prefix of another.
- **Order and time:** sort order and paging; expiry at and just past the limit (the app's clock, here or in-process).
- **Access:** anonymous, user, admin, and another user's data.
- **Repetition:** repeated and concurrent requests; reuse of one-time links or tickets.
- **Failures:** an unavailable capability (in-process with `setUnavailable`); local versus cloud differences.

## Examples

- [examples/tests.md](../../examples/tests.md): the template's tests, including its e2e specs.

## Stopping condition

Stop reading when every flow you added or changed has API tests for its happy path, expected errors and listed edge cases, UI tests for what the page shows (a few per flow, or each UI case where the behaviour is in the UI), and `npm run verify` (and `npm run test:e2e:ui` if you changed a page) passes.
