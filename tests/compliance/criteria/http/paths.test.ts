/**
 * HTTP-AC-001: API, page and client paths on this run's target (docs/components/http.md §4;
 * DEC-0831).
 *
 * Edge cases: `/api` unknown at one and several levels; `/` and deep links (with a query, with a
 * trailing slash) as navigations; the same deep link without `Accept: text/html`; unknown file
 * paths at the root and below; the reference app's page routes with 200, 301 and 403.
 */
import { describe, expect, it } from "vitest";
import { client, tag } from "../../harness/index.js";
import { errorResponseViolations, UUID } from "../core/support/repo.js";

/** What a browser sends on a navigation. */
const NAVIGATE = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };

describe("HTTP: API, page and client paths", () => {
  it(tag("HTTP-AC-001", "an unknown /api path is 404 HTTP.NOT_FOUND JSON; a navigation to an unknown non-API deep link serves the client entry page"), async () => {
    const c = client();
    for (const path of ["/api/does-not-exist", "/api/does/not/exist/deeply"]) {
      const r = c.expectError(await c.get(path, { headers: NAVIGATE }), 404, "HTTP.NOT_FOUND");
      expect(r.headers.get("content-type") ?? "", path).toMatch(/^application\/json\b/);
      expect(errorResponseViolations(r.json()), path).toEqual([]);
      expect(r.requestId ?? "", path).toMatch(UUID);
      expect(r.text, `${path} must not be the client page`).not.toMatch(/<html/i);
    }

    const entry = c.expectStatus(await c.get("/", { headers: NAVIGATE }), 200);
    expect(entry.headers.get("content-type") ?? "").toMatch(/^text\/html\b/);
    for (const path of ["/some/deep/link", "/another/unknown/page?x=1", "/trailing/slash/"]) {
      const deep = c.expectStatus(await c.get(path, { headers: NAVIGATE }), 200);
      expect(deep.headers.get("content-type") ?? "", path).toMatch(/^text\/html\b/);
      expect(deep.text, `${path} serves the client entry page`).toBe(entry.text);
    }
  });

  it(tag("HTTP-AC-001", "an unknown file path, or a request that does not ask for HTML, is 404, never the client page"), async () => {
    const c = client();
    for (const [path, headers] of [
      ["/missing.js", NAVIGATE],
      ["/assets/missing-file.css", {}],
      ["/img/no-such-logo.png", NAVIGATE],
      ["/some/deep/link", { accept: "*/*" }],
    ] as const) {
      const r = await c.get(path, { headers });
      expect(r.status, path).toBe(404);
      expect(r.text, `${path} must not be the client page`).not.toMatch(/<html/i);
    }
  });

  it(tag("HTTP-AC-001", "the reference app's page routes outside /api answer with their own status, redirect and body"), async () => {
    const c = client();
    const status = c.expectStatus(await c.get("/status", { headers: NAVIGATE }), 200);
    expect(status.json()).toEqual({ status: "ok", publicOrigin: new URL(c.baseUrl).origin });
    const moved = c.expectStatus(await c.get("/old-status", { headers: NAVIGATE }), 301);
    expect(moved.headers.get("location")).toBe("/status");
    const forbidden = c.expectStatus(await c.get("/forbidden-page", { headers: NAVIGATE }), 403);
    expect(forbidden.text).toContain("reference forbidden page");
  });
});
