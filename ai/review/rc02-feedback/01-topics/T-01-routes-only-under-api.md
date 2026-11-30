# T-01 App routes only under /api and the SPA fallback

- **Topic ID:** T-01
- **Source IDs:** SRC-11 (F11), SRC-145 (FF audit lead-in), SRC-14 (F14), SRC-29 (F29), SRC-55 (FF retrospective item 1), SRC-67 (FF retrospective "Suggested priorities" (a)), SRC-69 (FI-1), SRC-77 (DP §2), SRC-79 (KD-1), SRC-81 (KD-3), SRC-82 (KD-4), SRC-103 (S10), SRC-111 (S18), SRC-122 (S29), SRC-130 (S37), SRC-133 (SF mapping preamble), SRC-135 (SF retrospective item 1)
- **Framework area:** routing
- **Related topics:** T-02 (same `RUN_WORKER_FIRST` boundary keeps the shell from the Worker), T-03 (auth paths moved, `/api/auth/*` reserved), T-11 (hard rules when a fixed path can't be served), T-12 (overall measure), T-34 / T-35 (spec-side view of fixed paths)

## Merged content

Primary:
- "Every route is mounted under `/api`; any other path returns `index.html`." The spec needs
  `/auth/*`, `/admin` (server-rendered, 403), `/export/{token}`, `/healthz`. At first the builder
  was "not sure yet whether these are framework gaps or just my unfamiliarity" (SRC-11).
- After the audit: "A subagent read `dist/` of 0.2.0-rc02. F11 turned out to be real, not just
  my unfamiliarity." (SRC-145)
- "App code can only answer under `/api`." `AppDefinition` has only `name, config, secrets,
  tables, routes`, and `core/assemble.js` does `app.route("/api", api)`. On Cloudflare
  `RUN_WORKER_FIRST = ["/api","/api/*"]` with `notFoundHandling: "single-page-application"`, so
  every other path is a static asset or `index.html`. "You can't have `/healthz`,
  `/export/<token>`, `/auth/logout`, or a server-rendered `/admin` with status 403. For any app
  with an externally fixed URL contract, this is a blocker." (SRC-14)
- Under `npm run dev`, unknown static paths (`/nonexistent.png`) answer 200 with the SPA shell,
  not 404 (spec P1 wants 404). "That's what `appType: "spa"` does; it also means a typo'd asset
  URL silently returns HTML." (SRC-29)
- Retrospective: `defineApp` takes only `routes: (api) => …` and mounts them at `/api`; the
  fallback returns 200 even for unknown files. Wanted: `/auth/*`, `/export/{token}`, `/healthz`
  and a server-rendered `/admin` that can answer 403. "Five spec routes had to move. This was not
  a stylistic choice: the HTTP contract the evaluator tests against is now different." Hard to
  discover: "nothing in the skill says up front 'your app cannot own any URL outside `/api`'. I
  learned it from a subagent reading `dist/core/assemble.js`." (SRC-55)
- Suggested priority (a): "let an app own routes outside `/api` and set headers on the shell"
  (SRC-67).
- FI-1 "App routes can only be served under `/api`" (status: open, spec adapted). Reference:
  http-and-validation.md "Adding a route" step 4 ("the framework mounts every route under
  `/api`"). Reproduction: `api.get("/healthz", …)`; `curl …/healthz` returns the SPA shell (200
  HTML). Expected: "a way to register routes at fixed non-`/api` paths, or to set the status of a
  page." Workaround not taken: a hand-written Worker entry or `wrangler` config. Blocked: the
  exact paths of §6.8.2, §6.11 (admin page status), §6.13, §6.15 `/healthz` (all mapped under
  `/api`). (SRC-69)

Evidence of the consequences:
- DP §2 route mapping: `/auth/signin` → `/api/signin`, `/auth/register` → `/api/register`,
  `GET|POST /auth/logout` → 302 became `POST /api/logout` → 204 (`GET /api/logout` → 404),
  server-rendered `/admin` became a client-rendered page (HTTP 200 always) backed by
  `GET /api/admin/stats`, `/export/{token}` → `/api/export/{token}`, `/healthz` →
  `/api/healthz`, plus a non-spec `GET /api/import/last-error`. "Spec paths outside `/api` do not
  404": they and unknown files return the shell with 200, "the framework's single-page fallback
  (KD-1)". (SRC-77)
- KD-1: routes mapped under `/api`; non-`/api` spec paths serve the shell with 200; unknown
  static paths 200, not 404. Affects §6.8.2, §6.11, §6.13, §6.15, P1, A12 for non-/api paths,
  IT-AUTH-12/13. (SRC-79)
- KD-3: logout is `POST /api/logout` → 204, not a 302; navigating to `/auth/logout` does not sign
  out. Affects §6.8.6, ui-spec §U2. (SRC-81)
- KD-4: the admin page's HTTP status is always 200; the 403 is on `GET /api/admin/stats`.
  Affects §6.11, SE-18 step 2. (SRC-82)

Advisory (spec feedback):
- The framework only serves app code under `/api`; the owner chose "adapt the spec to the
  framework"; these are deliberate deviations the holdout suite will fail as written (SRC-133).
- S10 route-mapping table; auth routes not put under `/api/auth/*` because "the framework
  reserves that prefix and applies its own Origin check against the workers.dev origin"; logout
  GET not offered ("the framework says never change state in GET; and a 302 from a JSON helper
  isn't useful"); "The *page* can't return HTTP 403; only the API call does"; the framework also
  has `/api/__framework/health` → 204. (SRC-103)
- S18: IT-AUTH-12 `GET /auth/whatever → 404` has no equivalent after the mapping; the test's
  third case changed. "This is a direct cost of the deviation, not a spec bug." (SRC-111)
- S29: scenarios against the original spec restate paths the deployment doesn't serve; the
  translation lives in a per-deployment profile (SRC-122).
- S37: almost every API or auth scenario becomes MODIFIED because a path mapping counts as a
  modification; "it shows again how much of the spec's acceptance surface is URL and status
  mechanics" (SRC-130).
- SF retrospective item 1: URL paths fixed outside the API namespace (§6.8.2, §6.11, §6.13,
  §6.15) and asserted by tests; the spec allows renaming configuration but "offers no such escape
  for routes"; suggests "the evaluator reads the route mapping from HANDOFF.md" (SRC-135).

## Forced compromise (illustrative example)

- KD-1 / DP §2: `GET /healthz` is served as `GET /api/healthz`, and `/healthz` itself returns the
  HTML shell with 200 (SRC-77, SRC-79).
- KD-3: logout became `POST /api/logout` → 204 instead of `GET|POST /auth/logout` → 302 (SRC-81).
- KD-4: the admin page always returns 200; the 403 moved to `GET /api/admin/stats` (SRC-82).
- F47 counts KD-1, KD-3 and KD-4 among the five framework-driven known deviations of the first
  run; F51 among the causes of the 9 MODIFIED-PASS results of the second run (see T-12).

## Questions and assumptions

None.
