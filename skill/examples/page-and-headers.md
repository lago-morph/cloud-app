# Example: page routes and headers

Every file below is copied unchanged from the framework's compliance reference app (`apps/reference`). The framework's CI type-checks and tests it (`npm run verify` runs the reference app's `verify`) and runs its page routes and headers in the compliance suite (E2E-025, E2E-073), so this code compiles and works as shown. Do not copy code from any other app.

What it shows:

- `src/app.ts`: `pages` beside `routes`, registering routes outside `/api`; `headers` adding `X-Robots-Tag: noindex` on every path (`/*`), replacing the default referrer policy on `/status` only; and on `/reports/*`, client-routed deep links, replacing one default and removing another (`null`). Every response also carries the framework's default security headers ([pages-and-headers.md](../reference/pages-and-headers.md)).
- `src/server/routes/pages.ts`: a fixed path that returns the stage's public origin, a redirect, an HTML page with its own status, and a form post (behind the forgery check, like any route).

## `apps/reference/src/app.ts`

<!-- example-source: apps/reference/src/app.ts -->
```ts
import { defineApp } from "@lago-morph/prototype-framework";
import { AUTH_MODE } from "./server/auth-mode";
import { config, secrets } from "./server/env";
import { children, parents } from "./server/evolution";
import { caseRoutes } from "./server/routes/cases";
import { errorRoutes } from "./server/routes/errors";
import { fileRoutes } from "./server/routes/files";
import { fixtureRoutes } from "./server/routes/fixture";
import { kvRoutes } from "./server/routes/kv";
import { levelRoutes } from "./server/routes/levels";
import { pageRoutes } from "./server/routes/pages";
import { refRoutes } from "./server/routes/ref";
import { signInPages, signInRoutes } from "./server/routes/sign-in";
import { authors, blobs, posts, signinAccounts, signinAttempts, tags } from "./server/schema";
import { schedules } from "./server/schedules";

/** The compliance reference app (COMPL §2). Its routes are listed in ROUTES.md. */
export const app = defineApp({
  name: "reference",
  config,
  secrets,
  tables: { authors, posts, tags, blobs, parents, children, signinAccounts, signinAttempts },
  auth: AUTH_MODE,
  routes: (api) => {
    refRoutes(api);
    levelRoutes(api);
    errorRoutes(api);
    kvRoutes(api);
    fileRoutes(api);
    fixtureRoutes(api);
    caseRoutes(api);
    signInRoutes(api);
  },
  pages: (app) => {
    pageRoutes(app);
    signInPages(app);
  },
  // Headers on every response by path, the shell and static files included (ROUTES.md "Headers").
  headers: {
    "/*": { "X-Robots-Tag": "noindex" },
    "/status": { "Referrer-Policy": "no-referrer" },
    "/reports/*": { "Referrer-Policy": "same-origin", "X-Content-Type-Options": null },
  },
  schedules,
});

export default app;
```

## `apps/reference/src/server/routes/pages.ts`

<!-- example-source: apps/reference/src/server/routes/pages.ts -->
```ts
import type { Api } from "../env";

/**
 * Page routes outside `/api` (ROUTES.md "Page routes"): a fixed path with the stage's public
 * origin, a redirect, a page with its own error status, and a form post behind the forgery check.
 * `pages` receives the same router type as `routes`.
 */
export function pageRoutes(app: Api): void {
  app.get("/status", (c) => c.json({ status: "ok", publicOrigin: c.var.deployment.publicOrigin }));

  app.get("/old-status", (c) => c.redirect("/status", 301));

  app.get("/forbidden-page", (c) => c.html("<!doctype html><title>forbidden</title><p>reference forbidden page</p>", 403));

  app.post("/signout-form", (c) => c.redirect("/", 303));
}
```
