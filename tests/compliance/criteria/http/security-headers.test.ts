/**
 * HTTP-AC-011 (Cloud): the shell and a static file, which the assets layer serves without the
 * Worker (CF-AC-001: the Worker runs first only for `/api`), carry the default security headers and
 * the reference app's `headers` values from the generated `_headers` file; an API route and a deep
 * link carry the same headers from the Worker (docs/components/http.md §4; HTTP-REQ-009, DEC-0928).
 * Reference app option: `/*` adds `X-Robots-Tag: noindex`, `/status` replaces the referrer policy
 * (apps/reference/ROUTES.md "Headers").
 *
 * Edge cases: the first script the shell loads (a hashed file under `/assets/` on Cloudflare);
 * `HEAD` on the shell; the exact-path pattern `/status` vs the default on `/`.
 */
import { describe, expect, it } from "vitest";
import { client, tag } from "../../harness/index.js";

const NAVIGATE = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };

const EXPECTED = {
  "content-security-policy-report-only": expect.stringContaining("frame-ancestors 'none'") as unknown,
  "content-security-policy": null,
  "x-frame-options": null,
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-robots-tag": "noindex",
};

function security(headers: { get(name: string): string | null }): Record<string, unknown> {
  return Object.fromEntries(Object.keys(EXPECTED).map((name) => [name, headers.get(name)]));
}

describe("HTTP: security headers on the shell, static files and Worker responses", () => {
  it(tag("HTTP-AC-011", "the shell and a static file get the defaults and the app's headers from _headers; Worker responses get the same"), async () => {
    const c = client();
    const shell = c.expectStatus(await c.get("/", { headers: NAVIGATE }), 200);
    expect(security(shell.headers), "/").toEqual(EXPECTED);
    const head = await c.request("HEAD", "/", { headers: NAVIGATE });
    expect(security(head.headers), "HEAD /").toEqual(EXPECTED);
    const script = /<script[^>]+src="([^"]+)"/.exec(shell.text)?.[1];
    expect(script, "the shell loads a script").toBeDefined();
    const asset = c.expectStatus(await c.get(script ?? "/"), 200);
    expect(security(asset.headers), script).toEqual(EXPECTED);
    const api = c.expectStatus(await c.get("/api/ref/request-id"), 200);
    expect(security(api.headers), "API route").toEqual(EXPECTED);
    const deep = c.expectStatus(await c.get("/http-ac-010/deep/link", { headers: NAVIGATE }), 200);
    expect(security(deep.headers), "deep link").toEqual(EXPECTED);
    // The client page for a deep link under `/reports/*` gets that pattern's headers, not the shell's (WP-14 evaluation B-2).
    const report = c.expectStatus(await c.get("/reports/http-ac-011", { headers: NAVIGATE }), 200);
    expect(security(report.headers), "deep link under /reports/*").toEqual({ ...EXPECTED, "referrer-policy": "same-origin", "x-content-type-options": null });
    const status = c.expectStatus(await c.get("/status", { headers: NAVIGATE }), 200);
    expect(security(status.headers), "/status").toEqual({ ...EXPECTED, "referrer-policy": "no-referrer" });
  });
});
