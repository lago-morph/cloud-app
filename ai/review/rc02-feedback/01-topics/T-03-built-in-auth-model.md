# T-03 The built-in authentication model

- **Topic ID:** T-03
- **Source IDs:** SRC-11 (F11), SRC-17 (F17), SRC-39 (F39), SRC-57 (FF retrospective item 3), SRC-103 (S10)
- **Framework area:** auth
- **Related topics:** T-01 (auth routes moved), T-07 / T-08 (the `/api/auth/*` Origin check uses the workers.dev origin)

## Merged content

Primary:
- From the references: login is "members of the owner's Cloudflare account" via the account's
  auth app (prod) or a mock (test stages). The spec needs open username sign-in. (SRC-11)
- Adding a custom domain by hand "will likely make the framework's own `/api/auth/*` POSTs fail
  with `AUTH.REQUEST_FORGERY` from the custom host (unverified; inferred from
  `auth/runtime.js:154-167`)" (SRC-17).
- "The production stage's framework login (Cloudflare account members) is unused by this app;
  deploy still registered the stage with the auth app, harmless." (SRC-39)
- Retrospective item 3 "Authentication model baked in": the framework assumes "users" are members
  of the owner's Cloudflare account, admins are account Administrators, and test stages use a
  mock. Needed: the spec's open username sign-in. "Build my own cookie, token service, guard and
  admin list beside the framework's auth, and steer around the framework's `/api/auth/*` prefix.
  That prefix gets a forced no-store and an Origin check against the *workers.dev* origin
  (F17/F40), which would have broken sign-in on the custom domain." Effect: "the framework's auth
  helpers (`requireUser`, `requireAdmin`, `mockUsers`, `getCurrentUser`, `login`) were all
  unusable. A whole capability went unused, and its reserved paths only got in the way."
  (SRC-57)

Advisory (spec feedback):
- S10: sign-in and register are `POST /api/signin` / `POST /api/register`, "not `/api/auth/*`:
  the framework reserves that prefix and applies its own Origin check against the workers.dev
  origin, which would break on the custom domain" (SRC-103).

## Forced compromise (illustrative example)

- The app built its own cookie, token service, guard and admin list, and used `/api/signin`
  and `/api/register` rather than `/api/auth/*` (SRC-57, SRC-103).

## Questions and assumptions

None.
