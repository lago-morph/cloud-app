# Current user

Read this when a route or page depends on who is logged in, you choose how people sign in (or that nobody does), you build a sign-in or sign-up form, you add an admin page, someone must become an admin, or you test logins and access levels.

## Choosing the sign-in model

`defineApp({ auth })` decides who can sign in, for every stage. Choose it before you build:

| `auth` | Who signs in | Reserved for the framework |
| --- | --- | --- |
| absent or `"cloudflare"` | members of the owner's Cloudflare account (the rest of this file until "App-verified sign-in") | `/api/auth/*`, `/api/__framework/*` |
| `"app"` | whoever your app lets in: your app checks the credentials, the framework keeps the session | `/api/auth/*` (only `me`, `logout`, and `mock-login` in tests), `/api/__framework/*` |
| `"none"` | nobody; every request is anonymous | `/api/__framework/*` only: `/api/auth/*` is yours |

A route inside a reserved prefix, or any other `auth` value, fails the build. Changing the mode signs everyone out once.

## What the app sees

`c.var.user` is a `CurrentUser`, and nothing else about the person reaches app code (no email, no provider, no tokens):

- `{ level: "anonymous" }`, or
- `{ level: "user" | "admin", id, displayName }`. `id` is a stable, opaque user ID (`u_…`), the same on every stage and cloud for the same login account. `displayName` may be `null`.

Store `c.var.user.id` in your rows to record ownership (an `ownerId: text()` column), and filter by it on every read and write of private data. Never trust a user ID sent by the browser.

## Levels (`"cloudflare"`)

- **Only members of the owner's Cloudflare account can sign in.** Level `user` means *any member of that account*, not a person this app trusts; an app that needs finer trust keeps its own records (for example a table of allowed user IDs).
- **Admins** are members whose account role is one of PAR-413's administrator roles ("Super Administrator - All Privileges", "Administrator"). There is no "user" role, and no list of allowed people.
- The auth app records the person's role at each sign-in, and the app re-reads that record every 5 minutes (PAR-425). So a role change in the dashboard shows after the person next signs in (to any app on the account), with no deploy; removing a member does not end a session they already have. If the role cannot be confirmed, the person is signed out: a protected route then answers 401.
- Configuration holds no admins or users: `framework.admins` and `framework.users` are rejected by the build.

How someone becomes an admin: [owner-tasks.md](owner-tasks.md) §7. In short: the owner gives them one of those roles in the Cloudflare dashboard (Manage Account → Members), and they sign in again; another role takes it away the same way. `/api/auth/me` shows a person's level and user ID.

## Protecting routes

Guard each route on the route itself: `requireUser()` (anonymous → 401) or `requireAdmin()` (anonymous → 401, user → 403 `AUTH.FORBIDDEN`). The handler then sees a `LoggedInUser`. With a guard applied by `api.use(…)`, call `requireCurrentUser(c)` inside the handler. Details: [http-and-validation.md](http-and-validation.md).

A user who may see a record but not change it gets `AUTH.FORBIDDEN`; a record the user may not see at all is `HTTP.NOT_FOUND`, so its existence is not revealed.

## Admin pages

1. Add the server routes with `requireAdmin()`.
2. In the browser, call `getCurrentUser()` and show the admin page only when `user.level === "admin"`. Hiding the page is only convenience: the server guard is the protection.

## Browser helpers

From `@lago-morph/prototype-framework/client`: `getCurrentUser()` (the user as the server sees it), `login(returnTo?)` (navigates to the login; returns to `returnTo`, a same-origin path, default the current page), `logout()` (ends the session, then resolves; reload or re-render afterwards).

A failed login returns to `/?authError=login_failed&requestId=<id>`. Show a message with the request ID; the reason is in the log ([troubleshooting.md](troubleshooting.md)).

Sessions last 12 hours (PAR-250). There is no server-side session list: logging out clears this browser's cookie only.

## Which login runs where

| Where | `"cloudflare"` | `"app"` | `"none"` |
| --- | --- | --- | --- |
| Local `dev` | The mock: the login button signs in a test user | Your sign-in route; the mock (`mock-login`) for tests | Nobody |
| Test stages (`test-*`) | The mock only (`mockUsers`, `connectTestStage`) | Your sign-in route, and the mock | Nobody |
| Production stages | Sign-in with Cloudflare ([owner-tasks.md](owner-tasks.md) §6) | Your sign-in route only | Nobody |

The mock chooses the level directly: it reads no roles. `login()` from the client needs `"cloudflare"`; with `"app"` link to your own sign-in page.

## App-verified sign-in (`auth: "app"`)

Your app checks the credentials; then `await c.var.session.signIn({ id, level, displayName })` starts the framework's session and returns the user, and `c.var.session.signOut()` ends it.

- **The framework still does:** the session cookie (HttpOnly, SameSite=Lax, 12 hours), `c.var.user`, `/api/auth/me`, `requireUser()`/`requireAdmin()`, the forgery check on the public origin, and `Cache-Control: no-store`. `signIn`/`signOut` work only in a POST, PUT, PATCH or DELETE from the app's own origin (another origin gets 403 `AUTH.REQUEST_FORGERY`, nothing is set).
- **Your app owns:** the accounts and their passwords, checking them, its admin list (`level: "admin"` when the person is on it), and limiting failed attempts. The framework stores and checks no password and throttles nothing.
- `id` is your own stable user ID, used as given: up to 128 letters, digits and `. _ : @ + -`, starting with a letter or digit (store it, not the username, if names can change). `displayName` is optional (at most 100 characters). Anything else is a 500 `CORE.MISCONFIGURED`: validate your input first.
- **Put `signInRoute()` on every route that receives credentials** (sign-in, sign-up, password change, sign-out) and on the sign-in page: a request from another site is refused before your code checks a password, and the answer is never cached.
- **Passwords:** never store them; store a salted slow hash: PBKDF2 with SHA-256 from `crypto.subtle`, a random salt per account, 100,000 iterations (the most the Workers runtime accepts; OWASP asks for 600,000, so never go lower). Compare without returning early. Answer a wrong password and an unknown name alike.
- **Lockout:** count failures in SQL, never KV (KV is eventually consistent, so parallel guesses slip past the limit), including for unknown names, and refuse for a while after a few (time from `c.var.clock`, so tests can move it). Answer `AppError(429, …)` while locked. A lock keyed by name alone lets anyone lock out a user whose name they know: key it by client address and name, or grow a delay instead of locking, when that matters.
- **Levels last the session:** a change to your admin list takes effect at the person's next sign-in, at most 12 hours. For an action that must stop at once, check your own records in that route too.
- **Testing:** `createTestApp` keeps the cookie your sign-in route sets, so call that route, then the rest; `t.clock.advance(…)` past 12 hours ends the session. `as()` and `mockUsers` still work.

Example: [examples/app-verified-sign-in.md](../examples/app-verified-sign-in.md).

## No sign-in (`auth: "none"`)

Nothing for sign-in is registered: no `/api/auth/*` routes (the prefix is yours), no mock, `c.var.user` is always anonymous, the guards answer 401, and `c.var.session` refuses. `createTestApp`'s `user` option and `as()` throw. If your app keeps a cookie of its own, put `requireSameOrigin()` on its state-changing routes, or `signInRoute()` where credentials arrive.

Sign-in and the request-forgery check use the stage's public origin. A stage on its own domain must declare it in its values file ([deploying.md](deploying.md) §7); a domain attached in the dashboard instead cannot sign anyone in.

## Testing

- Choose the identity per test app: `createTestApp(app, { user: mockUsers.user("alice") })`, or `t.as(mockUsers.admin())` for further requests with another identity (sharing the same storage). `mockUsers.user(id?)` and `mockUsers.admin(id?)` use the ID as given.
- To test the **real sign-in and role changes**, use `createTestApp(app, { authAppLoginProvider: true })`: `await t.loginWithAuthApp({ sub: "cf-1", email: "a@example.com", role: "user" })` signs in through a fake auth app. `t.authApp.setRole("cf-1", "admin")` changes the role the next refresh reads; move `t.clock.advance(…)` past PAR-425 to see it, with no new login. `t.authApp.setUnavailable(true)` makes the refresh fail, which signs the person out. `as()` is not available on such a test app.
- Assert 401 `AUTH.UNAUTHENTICATED` for anonymous and 403 `AUTH.FORBIDDEN` for a user on admin routes. See [testing.md](testing.md).

## Examples

- [examples/admin-and-current-user.md](../examples/admin-and-current-user.md): the account page with login and logout, an admin route and page, and the three guards.
- [examples/tests.md](../examples/tests.md): tests with `mockUsers`, `as()` and the `user` option.
- [examples/app-verified-sign-in.md](../examples/app-verified-sign-in.md): `auth: "app"` with accounts, a lockout and an admin list of the app's own, and its tests.

## Stopping condition

Stop reading when the app's `auth` mode is chosen, every private route has a guard and filters by `c.var.user.id`, admin routes use `requireAdmin()`, every credential route has `signInRoute()`, your tests cover anonymous, user and admin callers (and wrong credentials, with `"app"`), and `npm run verify` passes.
