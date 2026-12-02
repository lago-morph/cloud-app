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
