/**
 * E2E-025 — Pages, redirects and the client fallback outside `/api` (Where: Local, cloud;
 * docs/acceptance/e2e-scenarios.md; DEC-0831, DEC-0833). API part (project e2e-api, no browser);
 * the browser part is E2E-025-ui.spec.ts.
 *
 * Against the reference app's page routes (apps/reference/ROUTES.md "Page routes"):
 * - happy path: a fixed page path answers with the stage's public origin; a redirect; a form post;
 *   a deep link navigation gets the client page;
 * - expected errors: a page with its own 403; an unknown file path is 404; a deep link that does
 *   not ask for HTML is 404; an unknown `/api` path stays the API's JSON 404; a form post with a
 *   session from another origin is refused by the forgery check; GET on the POST-only page is 405;
 * - edge cases (resources/edge-cases.md): `/` and a trailing slash; HEAD; a query string; anonymous
 *   and signed-in requests; a file-like name under a page-like path (`/status.json`); a name that
 *   starts like `/api` (`/apix`). Not applicable: paging, time, sizes (no data is stored),
 *   concurrency (each request is independent and stateless).
 */
import { client, tag } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { randomSuffix } from "./support/apps.js";

const NAVIGATE = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };

test(tag("E2E-025", "page routes outside /api answer with their own status, redirect and body; publicOrigin is the stage's origin"), async () => {
  const c = client();
  const origin = new URL(c.baseUrl).origin;
  const status = c.expectStatus(await c.get("/status?from=e2e", { headers: NAVIGATE }), 200);
  expect(status.json()).toEqual({ status: "ok", publicOrigin: origin });
  const head = await c.request("HEAD", "/status", { headers: NAVIGATE });
  expect(head.status).toBe(200);
  const moved = c.expectStatus(await c.get("/old-status", { headers: NAVIGATE }), 301);
  expect(moved.headers.get("location")).toBe("/status");
  const forbidden = c.expectStatus(await c.get("/forbidden-page", { headers: NAVIGATE }), 403);
  expect(forbidden.headers.get("content-type") ?? "").toMatch(/^text\/html\b/);
  expect(forbidden.text).toContain("reference forbidden page");
});

test(tag("E2E-025", "a form post outside /api is behind the forgery check; GET on the POST-only page is 405"), async () => {
  const anonymous = client();
  const posted = anonymous.expectStatus(await anonymous.post("/signout-form", {}), 303);
  expect(posted.headers.get("location")).toBe("/");
  const user = await client().as("user", { id: `e2e025-${randomSuffix()}`, displayName: "E2E Twenty-five" });
  user.expectStatus(await user.post("/signout-form", {}), 303);
  user.expectError(await user.request("POST", "/signout-form", { json: {}, origin: "https://elsewhere.example" }), 403, "AUTH.REQUEST_FORGERY");
  const wrong = anonymous.expectError(await anonymous.get("/signout-form", { headers: NAVIGATE }), 405, "HTTP.METHOD_NOT_ALLOWED");
  expect(wrong.headers.get("allow")).toBe("POST");
});

test(tag("E2E-025", "navigations to unclaimed paths get the client page; unknown files and non-navigations get 404; /api keeps its JSON 404"), async () => {
  const c = client();
  const entry = c.expectStatus(await c.get("/", { headers: NAVIGATE }), 200);
  expect(entry.headers.get("content-type") ?? "").toMatch(/^text\/html\b/);
  for (const path of [`/e2e025/${randomSuffix()}`, `/e2e025/${randomSuffix()}/`, `/apix?x=${randomSuffix()}`]) {
    const deep = c.expectStatus(await c.get(path, { headers: NAVIGATE }), 200);
    expect(deep.text, `${path} is the client page`).toBe(entry.text);
  }
  for (const [path, headers] of [
    [`/e2e025-${randomSuffix()}.js`, NAVIGATE],
    [`/assets/e2e025-${randomSuffix()}.css`, {}],
    ["/status.json", NAVIGATE],
    [`/e2e025/${randomSuffix()}`, { accept: "*/*" }],
    [`/e2e025/${randomSuffix()}`, {}],
  ] as const) {
    const miss = await c.get(path, { headers });
    expect(miss.status, path).toBe(404);
    expect(miss.text, `${path} is not the client page`).not.toMatch(/<html/i);
  }
  const api = c.expectError(await c.get(`/api/e2e025-${randomSuffix()}`, { headers: NAVIGATE }), 404, "HTTP.NOT_FOUND");
  expect(api.headers.get("content-type") ?? "").toMatch(/^application\/json\b/);
});
