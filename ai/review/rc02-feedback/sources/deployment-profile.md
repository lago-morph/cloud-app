# Deployment profile: what the tester must know about this build

This file describes the deployment under test and **how it differs from `ai/spec/`**. Read it before translating any scenario (holdout or public). Everything here was verified against the live deployment on 2026-11-29 with public access only.

The builder's own detailed notes are in `ai/feedback/spec-feedback.md` (S1–S26 and the retrospective) and `ai/feedback/framework-feedback.md` (F1–F46 and the retrospective). You do not need them to test, but cite their IDs in the report when a finding matches one.

## 1. The deployment

| Item | Value |
|---|---|
| Canonical URL | `https://cloud-app-test.shareplay.com` (custom domain; TLS by Cloudflare) |
| Platform | Cloudflare Workers + D1, built on the `@lago-morph/prototype-framework` 0.2.0-rc02 framework |
| Second hostname | `https://cloudapptest-prod.cloud-app-asdf.workers.dev` serves the same app, but **only the canonical URL may write** (POSTs from the workers.dev origin get 403 `{"error":"forbidden"}`). Always test the canonical URL. |
| Feeds | the **live** Sessionize API (`https://sessionize.com/api/v2`). Not the frozen feeds. |
| Server clock | the **real** time. Test hooks are **off** (there is no way to set or step server time). |
| Admin users | **none configured** (`PLANNER_ADMIN_USERS` empty). Every signed-in user is a non-admin. |
| Notices | the reference set (`download-link`, `since 2026-11-12T23:50:00Z`). |
| Store | shared, persistent production data. Other people's users and marks exist; nothing can be reset or deleted. |

## 2. Route mapping (the framework only lets the app answer under `/api`)

When a scenario names a spec path, use the deployed path instead:

| Spec (§7) | Deployed | Notes |
|---|---|---|
| `POST /auth/signin` | `POST /api/signin` | same bodies and statuses |
| `POST /auth/register` | `POST /api/register` | same |
| `GET\|POST /auth/logout` → 302 `/` | `POST /api/logout` → **204**, cookie cleared | `GET /api/logout` → 404. The header link `Sign out` does the POST, then shows the sign-in screen at `/`. |
| `GET /admin` (server-rendered page; 200 / 403) | `/admin` is a **client-rendered page** (HTTP 200 always), backed by `GET /api/admin/stats` → 200 `{registered, engaged, asOf}` / 401 / 403 | The page shows the spec's copy (`Sign in required`, `Admin access required`, `Usage`). Check the **403 on the network request** to `/api/admin/stats`, not on the page. |
| `GET /export/{token}` | `GET /api/export/{token}` | the link the UI produces already has this form; same 200 / 404 / 410 / 502 rules |
| `GET /healthz` | `GET /api/healthz` → 200 `{"status":"ok"}` | |
| `/api/*` | unchanged | |
| (not in spec) | `GET /api/import/last-error` → `{"error": string\|null}` | used by the client to show feed error text (see KD-6) |

**Spec paths outside `/api` do not 404.** `/healthz`, `/export/<anything>`, `/auth/logout`, `/admin/x`, and unknown files such as `/nonexistent.png` all return the **HTML app shell with 200**. That is the framework's single-page fallback (KD-1).

The session cookie is `kp_session` (HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age=604800).

## 3. Known deviations (not new bugs: replace the step with its deployed equivalent and report it as `MODIFIED-PASS` / `MODIFIED-FAIL`, citing the KD id; use `KNOWN-DEVIATION` only when no replacement check is possible; see start.md §3 item 2)

| ID | Deviation | Spec refs it affects |
|---|---|---|
| KD-1 | Routes mapped under `/api` (§2 above). Spec paths outside `/api` serve the SPA shell with 200; unknown static paths return 200, not 404. | §6.8.2, §6.11, §6.13, §6.15, P1, A12 for non-/api paths, IT-AUTH-12/13 |
| KD-2 | No security headers on the HTML shell or static assets (`/`, `/admin`, `/assets/*`). `/api/*` responses do carry all four §11.2 headers exactly. Mitigations on the shell: `<meta http-equiv="Content-Security-Policy">` (same policy minus `frame-ancestors`), `<meta name="referrer" content="same-origin">`, and the page refuses to render inside a frame (shows `This page cannot be shown inside a frame.`). | §11.2, IT-HTTP-01, SE-21 step 2 (for `/`), step 3 (framing is refused by script, not by header) |
| KD-3 | Logout is `POST /api/logout` → 204, not a 302. Navigating to `/auth/logout` does **not** sign you out. The header `Sign out` is `<a href="/">` with a script handler that does the POST (ui-spec §U2 says it links to `/auth/logout`). | §6.8.6, ui-spec §U2 |
| KD-4 | The admin page's HTTP status is always 200; the 403 is on `GET /api/admin/stats`. | §6.11, SE-18 step 2 |
| KD-5 | No automatic daily refresh (the platform has no scheduler). The manual trigger is admin-only, and no admin exists. | §6.6, SE-23 |
| KD-6 | The client reads feed-error text from `GET /api/import/last-error`, not from the 502 body (the framework's browser helper discards it). If you fake a 502 with `page.route(...)`, the toast shows the server's *last real* import error, or `Refresh failed: HTTP 502` / `Could not load the schedule: HTTP 502` when there is none, rather than the text in your fake body. | §8.2, SE-11 step 4, SE-24 |
| KD-7 | The app's Origin check uses the configured public origin; requests from the workers.dev hostname cannot write. | §6.9 (intended) |
| KD-8 | A `test` stage concept, test hooks (`/api/__test/*`), and the frozen-feed server exist only in local mode; in production `/api/__test/*` → 404 `{"error":"not found"}` for everyone. | §12.2 item 4 |

## 4. What a public tester can and cannot do

**Can:** use the UI in a real browser; create any number of usernames; mark and unmark; press `Refresh schedule` (any signed-in user may trigger a live import); create and download export links; call every `/api/*` endpoint with a cookie obtained by signing in; fake the **browser** clock and time zone (`page.clock`, `timezoneId`); make **browser-side** requests fail or slow down with `page.route` (aborting, delaying, or fulfilling a request **before** it reaches the server); open second browser contexts; read response headers; wait real time (for example 5+ minutes for an export link to expire).

**Cannot (mark `BLOCKED`, reason `no admin / no test hooks`):**
- set or step the **server** clock (anything that depends on the server being at T0 or advancing: `Last updated Tue 10:00`, export expiry at "10:05", 7-day session expiry, visit gaps without waiting real time);
- change what the feeds serve (rename/drop/add a session, make a feed return 5xx or HTML) — so import diff counts other than "nothing changed", real feed-failure toasts, the HTML-in-feed XSS check, and "marks survive a schedule change" are blocked;
- reset or seed the store (no "fresh, empty store", no lazy-first-import observation, no user with `createdAt` in the past, no selection with an old `createdAt`);
- see admin statistics (`Registered users`, `Used the app 3 or more times`) — there is no admin user;
- run the scheduled refresh.

## 5. Data and time facts

- **Live data.** On 2026-11-29 the live feeds still matched the frozen data's golden numbers, with one known drift: session `1269417` gained a slides link, so **302** sessions have slides (golden: 301). Expect the golden counts (`ai/spec/testdata/expected/golden.json`) but **verify before failing**: if a count differs, fetch `GET /api/sessions` with a signed-in cookie, recount by `day` / `track` / search yourself, and report a **data-drift** note (not a bug) when the app's numbers match the live data.
- **Browser clock.** Install the browser clock at `2026-11-10T17:00:00Z` (Tue 10 Nov, 10:00 Salt Lake City) for scenarios that assume "today is Tuesday". The server still uses the real date, so anything the *server* stamps (lastImportAt, expiresAt, export `generatedAt` and file name date) is real time. The client formats `expiresAt` in conference time, so the expiry line shows the real time + 5 minutes in Salt Lake City time, not `10:05`.
- **Without a fixed browser clock**, today (after the conference) the default day is `Sun 8` (spec §9.5: not a profile day → first day).
- **Notices.** The reference notice's `since` (2026-11-12T23:50Z) is in the past. Any username you create now is "new" and must **not** see a notice. The returning-user case cannot be produced.
- **Conference date vs UTC date.** Salt Lake City is UTC−7 in November: between 00:00 and 07:00 UTC the conference-local date is the previous day. The default-day rule (§9.5) uses the conference-local date.
- **Injected analytics script (ledger B-4).** On the custom domain, Cloudflare injects a Web Analytics `<script src="https://static.cloudflareinsights.com/beacon.min.js…">` into HTML for browser user agents; the meta CSP blocks it and a CSP error appears in the console. This is a deployment defect, not a KD: report it if you check §11.6 (and say "already in ledger as B-4").
- **Export file name date** = the UTC date of `generatedAt` (download time), e.g. `kubecon-na-2026-my-sessions-<today>.json`.
- **Persistence.** Everything you create stays. Use unique usernames per run (the harness's `newUsername()` does this) and never real names or emails.

## 6. Synthetic scenario feasibility (for orientation; the holdout suite is "similar")

| SE | Public feasibility |
|---|---|
| SE-01 | Adapted: no fresh store (the schedule is already imported; feed requests can't be observed). `Last updated` shows the real last import time. |
| SE-02, SE-03, SE-04, SE-05, SE-07, SE-08 (steps 1–5), SE-09, SE-10, SE-15, SE-16, SE-17, SE-20, SE-22 | Feasible (browser clock at T0). |
| SE-06 | Feasible with `page.route` abort. |
| SE-08 step 6 | Feasible with `page.route` fulfilling 500 for `/api/sessions/<id>`. |
| SE-11 | Steps 1–3 partly: `Refresh schedule` works; expect `Updated: 0 added, 0 changed, 0 removed (<total> total)` unless the live feed changed. Step 4 (real feed 503) BLOCKED; a browser-faked 502 shows KD-6 behaviour. |
| SE-12, SE-23 | BLOCKED (feed control / admin). |
| SE-13 | Feasible except "advance the server clock": instead wait ≥ 301 s of real time and fetch again (expect 410). Expiry line shows real time + 5 min. |
| SE-14 | Only step 5 (a brand-new user sees no notice). Steps 1–4 BLOCKED (seeding). |
| SE-18 | Steps 1 (sign-in-required page, `next=/admin` round trip, then **Admin access required**, because no admin exists), 2, 4 feasible; 3 BLOCKED. |
| SE-19 | BLOCKED (admin stats). |
| SE-21 | Step 1 feasible from a `data:` / `about:blank` page; step 2 feasible (KD-2 for `/`); step 3 feasible (KD-2: refused by script); step 4 BLOCKED (feed injection). |
| SE-24 | BLOCKED (feed control). |
| SE-25 | Feasible (screenshots), with marks you set yourself. |

## 7. How to adapt a scenario (holdout or public) to this deployment

Apply these rules to every step, in order:

1. **Paths.** Replace spec paths with deployed ones (§2). The harness's `mapPath()` does it for HTTP calls. In the UI, links already point to the deployed paths.
2. **Statuses that changed shape.** Logout: expect `POST /api/logout` → 204 and the sign-in screen (KD-3). Admin page: expect page copy on `/admin` and the status on `GET /api/admin/stats` (KD-4). Unknown non-/api path: expect the SPA shell, 200 (KD-1).
3. **Headers.** Check §11.2 headers on `/api/*` responses (must match exactly). On `/` and other non-/api paths, record `KNOWN-DEVIATION KD-2` and check the meta CSP and frame refusal instead.
4. **Server-controlled preconditions.** If a step needs a fresh store, a seeded user, a server clock value, a feed change or an admin, mark that step `BLOCKED` with the reason; still run the other steps of the scenario where they make sense on their own (e.g. with a fresh username instead of a fresh store).
5. **Values derived from server time** (`Last updated …`, expiry `until HH:MM`, file-name date, `As of …`): assert the **format** and that the value matches the corresponding API field (`lastImportAt`, `expiresAt`, `generatedAt`) converted to conference time, instead of the spec's T0-based literal.
6. **Counts.** Expect golden counts; on a mismatch, recount from live `GET /api/sessions` and report data drift if the app agrees with its own data.
7. **Feed-error text via a browser-faked 502:** expect KD-6 behaviour (server's last real error text, or `HTTP 502`).
8. **Never** try to reach admin, Cloudflare, or test hooks; never brute-force or load-test; keep each scenario to a handful of users and marks.

### Per-scenario notes for `public-e2e.md`

| PE | Adaptation for this deployment |
|---|---|
| PE-01 | Step 1: `GET /api/healthz` → 200 JSON. Step 2, per path: `/` → shell 200, no headers (KD-2); `/api/me` → 401 with all four headers (PASS criterion); `/export/x` → test the mapped `/api/export/x` → **410** JSON with all four headers (410 is correct: `x` is a well-formed but invalid token); `/healthz` → test the mapped `/api/healthz` → 200 with headers (the unmapped `/healthz` is the shell, KD-1/KD-2); `/no-such-file.png` → shell 200, no headers (KD-1, KD-2). |
| PE-02 | As written. |
| PE-03 | Step 3: abort `**/api/signin`. Step 4: route `**/api/signin`. |
| PE-06 | As written. |
| PE-07 | Step 3: clearing cookies then tapping shows the sign-in screen (expected PASS). |
| PE-09 | Step 5: route `**/api/sessions/*` (only the detail call, not `/api/sessions` itself). Step 6: rewrite the `/api/sessions/<id>` response. |
| PE-12 | Step 1 (modified: live feeds and real server time): the toast must equal the counts in the `POST /api/import` response (`0 added, 0 changed, 0 removed (857 total)` if the live feeds are unchanged), and `Last updated` must equal the new `lastImportAt` in conference time. Step 2 (adapt, KD-6): expect the toast `Refresh failed: <the text of GET /api/import/last-error>` or, when that is null, `Refresh failed: HTTP 502`; record MODIFIED-PASS (KD-6) if so, MODIFIED-FAIL otherwise. Step 3 as written. |
| PE-13 | URL form `<origin>/api/export/<token>`. Close the export sheet (✕ or Escape) before step 6: its backdrop covers the header's `Sign out`. Step 7 paths: `/api/export/...`. Step 8: real wait of ≥ 301 s. |
| PE-15 | Step 1: "the old cookie jar" means the browser context after signing out: check that `kp_session` is gone from the context's cookies and `GET /api/me` → 401. Replaying the *old cookie value* by hand still returns 200 until it expires: the spec has no server-side session revocation, so that is expected, not a defect. Step 2: KD-3: expect `GET /api/logout` → 404 and `POST /api/logout` → 204 with `Max-Age=0` (read `Set-Cookie` from `page.request` / the harness `api()`, not from the in-page response); the `/auth/logout` page does not sign out. |
| PE-05 | Step 4: 32 track options and 13 event options including the "All …" option (golden lists the values only). |
| PE-16 | Step 2: KD-4: `/admin` page shows `Admin access required`; `GET /api/admin/stats` → 403 `{"error":"forbidden"}`. The page's own HTTP status is 200. |
| PE-18 | Step 1: a `data:`/`about:blank` page has an opaque origin; a stronger test serves a fake page with `page.route("https://evil.test/**", …)` and fetches from it. Step 2: KD-2 (refused by script: the frame shows `This page cannot be shown inside a frame.`). |
| PE-19 | Step 6: `/api/signin`, `/api/register`; `GET /api/signin` → 404. |
| PE-22 | Use the marks listed in the scenario. A rendering defect visible in a capture (an element present but misdrawn, e.g. ledger B-1) is reported as a defect and makes the scenario FAIL, even though the elements are present. Reference screenshots show an email in the header (`attendee@ex…`, invalid as a username here) and a different font (the brand wraps differently); neither is a defect. The Tracks FAB floats over mid-list cards by design (only the last card must stay clear). |
| others | As written. |
