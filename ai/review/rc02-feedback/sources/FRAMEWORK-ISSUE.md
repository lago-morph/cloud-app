# Framework issues

Suspected framework gaps found while building this app (spec in `../ai/spec/`). Each is reproducible. On the owner's instruction, the spec was **adapted** to the framework instead of stopping (HANDOFF.md §0); each entry says what was adapted, so the affected spec requirements are unmet as written. The raw running log is `../ai/feedback/framework-feedback.md`.

## 1. App routes can only be served under `/api`

- **Status:** open (spec adapted)
- **Task attempted:** spec §7 routes `POST /auth/signin`, `GET /export/{token}`, `GET /healthz`, `GET /admin` (server-rendered, status 403).
- **Contract or reference consulted:** `skill/reference/http-and-validation.md`, "Adding a route" step 4 ("the framework mounts every route under `/api`"); `dist/core/assemble.js` (`app.route("/api", api)`).
- **Minimal reproduction:** `api.get("/healthz", …)` in `routes`; `curl http://localhost:<port>/healthz` returns the SPA shell (200 HTML), not the route.
- **Observed code or diagnostic:** no API exists; `AppDefinition` has only `name, config, secrets, tables, routes`.
- **Expected:** a way to register routes at fixed non-`/api` paths, or to set the status of a page.
- **Workaround not taken:** a hand-written Worker entry or `wrangler` config.
- **Blocked requirements:** the exact paths of §6.8.2, §6.11 (admin page status), §6.13, §6.15 `/healthz` (all mapped under `/api`).

## 2. No security headers on the HTML shell and static assets

- **Status:** open (partially mitigated)
- **Task attempted:** spec §11.2 headers on every response.
- **Contract or reference consulted:** `skill/reference/http-and-validation.md`; `dist/targets/cloudflare/settings.js` (`RUN_WORKER_FIRST = ["/api","/api/*"]`).
- **Minimal reproduction:** `curl -sI https://cloud-app-test.shareplay.com/` shows no `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options` or `Referrer-Policy`.
- **Observed code or diagnostic:** static assets never reach the Worker; no `_headers` support.
- **Expected:** the framework sets (or lets the app set) headers on the shell.
- **Workaround not taken:** routing all paths through the Worker.
- **Blocked requirements:** §11.2 for `/` and assets (IT-HTTP-01, SE-21.2/3 for the shell). Mitigation: meta CSP, meta referrer, client-side frame refusal.

## 3. No scheduled jobs

- **Status:** open (spec adapted)
- **Task attempted:** spec §6.6 daily refresh.
- **Contract or reference consulted:** all references; `dist/targets/cloudflare/public.js` exports only `fetch`.
- **Minimal reproduction:** n/a: no API for cron triggers.
- **Observed code or diagnostic:** none.
- **Expected:** a declared schedule that calls an app function.
- **Workaround not taken:** a `scheduled` export or cron trigger in hand-written Wrangler config.
- **Blocked requirements:** §6.6 automatic daily refresh (the function and a manual admin trigger exist).

## 4. No custom domain support

- **Status:** open (done with Cloudflare directly)
- **Task attempted:** serve production at `https://cloud-app-test.shareplay.com`.
- **Contract or reference consulted:** `skill/reference/deploying.md` §1 ("The stage's address is `https://<app>-<stage>.<subdomain>.workers.dev`"); `dist/provision/cloudflare/names.js`.
- **Minimal reproduction:** n/a: no setting.
- **Observed code or diagnostic:** none.
- **Expected:** a custom domain option per stage, with the framework's public origin following it.
- **Workaround not taken:** n/a. The domain was attached with Cloudflare's own Workers custom-domain API (HANDOFF.md §1), outside framework code.
- **Blocked requirements:** none remaining.

## 5. App secrets cannot be generated (create-if-absent) by the app or the deploy

- **Status:** open (handled by a deploy wrapper)
- **Task attempted:** spec §12.3 token signing key created automatically.
- **Contract or reference consulted:** `skill/reference/secrets.md`; `dist/secrets/public.d.ts` (`get` only); `dist/cli/commands/secrets.js` (only `secrets set`).
- **Minimal reproduction:** first `npm run deploy -- --target cloudflare --stage test-x` → `required secrets are not set: plannerTokenSecret`.
- **Observed code or diagnostic:** as above.
- **Expected:** a way to declare a generated secret (the framework already does this for its own keys).
- **Workaround not taken:** storing the key in SQL/KV.
- **Blocked requirements:** none (`scripts/deploy-stage.sh` generates it on that message).

## 6. The browser helper drops non-framework error bodies; apps cannot send 5xx messages

- **Status:** open (spec adapted)
- **Task attempted:** spec §8.2: show `Could not load the schedule: <error>` and `Refresh failed: <error>` from a 502 body.
- **Contract or reference consulted:** `skill/reference/http-and-validation.md`, "Browser code"; `dist/http/client.js`.
- **Minimal reproduction:** a route returning `c.json({error:"x"}, 502)`; `api("/route")` throws `ApiError("response did not come from the app (status 502)")`, body lost; `fetch` is banned in browser code.
- **Observed code or diagnostic:** `HTTP.NETWORK_ERROR` with the status.
- **Expected:** access to the response body, or an app-usable 5xx code.
- **Workaround not taken:** using `fetch` directly.
- **Blocked requirements:** none remaining (adapted: `GET /api/import/last-error`).

## 7. App code cannot learn its public origin

- **Status:** open (adapted)
- **Task attempted:** spec §6.9 Origin check and §6.13 export URLs.
- **Contract or reference consulted:** `skill/reference/configuration.md` ("`c.var.deployment` gives only `{ app, stage }`").
- **Minimal reproduction:** under `npm run dev`, compare `new URL(c.req.url).origin` with the browser's `Origin`: they differ (Vite proxy `changeOrigin`, random port).
- **Observed code or diagnostic:** `403 {"error":"forbidden"}` for a same-origin POST in local dev.
- **Expected:** `c.var.deployment.publicOrigin`.
- **Workaround not taken:** reading `FRAMEWORK_PUBLIC_ORIGIN` from `c.env`.
- **Blocked requirements:** none (adapted: `publicOrigin` config; loopback Origin accepted only when the request itself is loopback).
