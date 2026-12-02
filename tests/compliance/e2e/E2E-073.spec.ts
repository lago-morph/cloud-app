/**
 * E2E-073 — Security headers on every response, adjustable by path (Where: Local, cloud;
 * docs/acceptance/e2e-scenarios.md; HTTP-REQ-009, DEC-0926..DEC-0931). API part (project e2e-api,
 * no browser); the browser part is E2E-073-ui.spec.ts.
 *
 * Against the reference app (apps/reference/ROUTES.md "Headers": `/*` adds `X-Robots-Tag: noindex`,
 * `/status` replaces the referrer policy):
 * - happy path: an API route, a page route, the shell (`/`), a static file the shell loads, and the
 *   client page for a deep link each carry the framework defaults (policy report-only in this
 *   release, no `X-Frame-Options`) plus the app's `/*` header;
 * - expected errors: a 403 page, an API 404, an unknown file's 404 and an API error carry them too;
 * - edge cases (resources/edge-cases.md): HEAD; a query string; the client page for a deep link under
 *   `/reports/*` (that pattern's replacement and removal, not the shell's headers); the `/status` pattern overriding a
 *   default on its exact path only (`/status/` and `/statusx` keep the default); the `/old-status`
 *   redirect. Not applicable: paging, time, sizes, concurrency (headers are per response, stateless).
 */
import { client, tag } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { randomSuffix } from "./support/apps.js";

const NAVIGATE = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };

/**
 * The framework's default policy in this release (packages/framework/src/http/headers.ts): on
 * Cloudflare it also allows the stage's own R2 account host (one host, no wildcard); locally none.
 */
const POLICY =
  /^default-src 'self'; connect-src 'self'(?<s1> https:\/\/[A-Za-z0-9]+\.r2\.cloudflarestorage\.com)?; img-src 'self' data:\k<s1>; media-src 'self'\k<s1>; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'$/;

const EXPECTED = {
  "content-security-policy-report-only": expect.stringMatching(POLICY) as unknown as string,
  "content-security-policy": null,
  "x-frame-options": null,
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-robots-tag": "noindex",
};

function security(headers: { get(name: string): string | null }): Record<string, string | null> {
  return Object.fromEntries(Object.keys(EXPECTED).map((name) => [name, headers.get(name)]));
}

test(tag("E2E-073", "API and page routes, the shell, a static file and the client page carry the defaults (policy report-only) and the app's /* header"), async () => {
  const c = client();
  const shell = c.expectStatus(await c.get("/", { headers: NAVIGATE }), 200);
  expect(security(shell.headers), "/").toEqual(EXPECTED);
  const script = /<script[^>]+src="([^"]+)"/.exec(shell.text)?.[1];
  expect(script, "the shell loads a script").toBeDefined();
  const asset = c.expectStatus(await c.get(script ?? "/"), 200);
  expect(security(asset.headers), script).toEqual(EXPECTED);
  for (const path of ["/api/ref/request-id", `/api/ref/request-id?x=${randomSuffix()}`, `/e2e073/${randomSuffix()}`]) {
    const res = c.expectStatus(await c.get(path, { headers: NAVIGATE }), 200);
    expect(security(res.headers), path).toEqual(EXPECTED);
  }
  const head = await c.request("HEAD", "/", { headers: NAVIGATE });
  expect(head.status).toBe(200);
  expect(security(head.headers), "HEAD /").toEqual(EXPECTED);
});

test(tag("E2E-073", "error responses carry the headers too: a 403 page, API and file 404s, an API error"), async () => {
  const c = client();
  for (const [path, status] of [
    ["/forbidden-page", 403],
    [`/api/e2e073-${randomSuffix()}`, 404],
    [`/e2e073-${randomSuffix()}.js`, 404],
    ["/api/ref/throw-plain", 500],
  ] as const) {
    const res = await c.get(path, { headers: NAVIGATE });
    expect(res.status, path).toBe(status);
    expect(security(res.headers), path).toEqual(EXPECTED);
  }
});

test(tag("E2E-073", "the client page for a deep link under a pattern gets that pattern's headers, removal included, not the shell's"), async () => {
  const c = client();
  const shell = c.expectStatus(await c.get("/", { headers: NAVIGATE }), 200);
  for (const path of [`/reports/${randomSuffix()}`, `/reports/${randomSuffix()}/deeper?x=1`]) {
    const deep = c.expectStatus(await c.get(path, { headers: NAVIGATE }), 200);
    expect(deep.text, `${path} is the client page`).toBe(shell.text);
    expect(security(deep.headers), path).toEqual({ ...EXPECTED, "referrer-policy": "same-origin", "x-content-type-options": null });
  }
  expect(security(shell.headers), "/").toEqual(EXPECTED);
});

test(tag("E2E-073", "the /status pattern replaces the referrer policy on its exact path only; a redirect keeps the defaults"), async () => {
  const c = client();
  const status = c.expectStatus(await c.get("/status", { headers: NAVIGATE }), 200);
  expect(security(status.headers)).toEqual({ ...EXPECTED, "referrer-policy": "no-referrer" });
  const moved = c.expectStatus(await c.get("/old-status", { headers: NAVIGATE }), 301);
  expect(security(moved.headers)).toEqual(EXPECTED);
  for (const path of ["/status/", "/statusx"]) {
    const res = await c.get(path, { headers: NAVIGATE });
    expect(res.headers.get("referrer-policy"), path).toBe("strict-origin-when-cross-origin");
  }
});
