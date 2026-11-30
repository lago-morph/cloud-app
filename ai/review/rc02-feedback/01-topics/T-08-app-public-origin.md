# T-08 The app's knowledge of its public origin

- **Topic ID:** T-08
- **Source IDs:** SRC-17 (F17), SRC-28 (F28), SRC-40 (F40), SRC-60 (FF retrospective item 6), SRC-61 (FF retrospective item 7), SRC-67 (FF retrospective "Suggested priorities" (b)), SRC-75 (FI-7), SRC-76 (DP §1), SRC-85 (KD-7)
- **Framework area:** domains/origin
- **Related topics:** T-07 (custom domain), T-03 (framework's own Origin check on `/api/auth/*`), T-27 (`publicOrigin` config key)

## Merged content

Primary:
- The public origin is hard-wired to workers.dev and the framework's forgery check compares
  `Origin` with that `FRAMEWORK_PUBLIC_ORIGIN` (SRC-17).
- "App code can't learn its own public origin." The framework computes `FRAMEWORK_PUBLIC_ORIGIN`
  (dev: `--var FRAMEWORK_PUBLIC_ORIGIN:…` in `cli/dev/plan.js`; cloud: the workers.dev URL) for its
  own forgery check, "but `c.env` is banned and nothing on `c.var` exposes it (`c.var.deployment`
  is only `{app, stage}`)". Locally the Vite proxy runs with `changeOrigin: true`, so `c.req.url`
  is the Wrangler loopback port while the browser's `Origin` is the random Vite port. "Result: my
  first local `POST /api/register` with a correct browser Origin got `403 {"error":"forbidden"}`."
  Workaround inside the rules: accept a loopback `Origin` when no `publicOrigin` is configured and
  the request URL is loopback. "Suggest exposing `c.var.deployment.publicOrigin`; any app that
  builds absolute links (share links, exports) needs it." (SRC-28)
- "The framework's public origin for prod is still the workers.dev URL." With the app's
  `publicOrigin` config, the workers.dev address "can *read* but not *write* (403 on POST). That's
  what I want for one canonical origin, but anyone using the printed `public origin:` line would
  be confused." (SRC-40)
- Retrospective item 6: "*Origin knowledge:* the framework still believes the public origin is
  workers.dev." (SRC-60)
- Retrospective item 7: `c.var.deployment` is `{app, stage}` only and `c.env` is banned; locally
  the Vite proxy rewrites Host and the browser port is random. "My spec-mandated Origin check
  returned 403 for a legitimate local request." Fix: a `publicOrigin` config for prod plus a
  loopback-only relaxation for dev. "That relaxation is security logic I would rather not have had
  to write." (SRC-61)
- Suggested priority (b): "expose `publicOrigin` …" (SRC-67).
- FI-7 (open, adapted): task §6.9 Origin check and §6.13 export URLs; configuration.md says
  "`c.var.deployment` gives only `{ app, stage }`"; expected `c.var.deployment.publicOrigin`;
  workaround not taken: reading `FRAMEWORK_PUBLIC_ORIGIN` from `c.env` (SRC-75).

Evidence of the consequences:
- DP §1: POSTs from the workers.dev origin get 403 `{"error":"forbidden"}`; "Always test the
  canonical URL" (SRC-76).
- KD-7: "The app's Origin check uses the configured public origin; requests from the workers.dev
  hostname cannot write." Affects §6.9 "(intended)". (SRC-85)

## Forced compromise (illustrative example)

- The app added its own `publicOrigin` config and a loopback-only Origin relaxation for local dev
  (SRC-61, SRC-75).

## Questions and assumptions

None.
