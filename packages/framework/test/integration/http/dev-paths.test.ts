/**
 * HTTP-AC-001 on the real local target: `dev` (Wrangler/workerd + Vite) serving one
 * `http://localhost:<port>` origin. Criteria: docs/components/http.md §4. Since DEC-0831 paths
 * outside `/api` that Vite does not serve reach the Worker: page routes answer, navigations to
 * unclaimed paths get the entry page, unknown files get 404. DEC-0830: the Worker sees the
 * browser's origin.
 *
 * Edge cases: `/` and a deep link with and without `Accept: text/html`; HEAD; a trailing slash;
 * an unknown file (`.js`, `.png`); a page route with a redirect, a 403 and a POST; GET on the
 * POST-only page route (405); an existing client file (`/src/client/main.ts`) served by Vite.
 */
import { afterAll, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import {
  CLIENT_MARKER,
  devFixtureFiles,
  errorResponseViolations,
  makeTempApp,
  startDev,
  type DevServer,
  type TempApp,
} from "../core/harness/harness.js";

let app: TempApp | undefined;
let devStart: Promise<DevServer> | undefined;

/** Starts `dev` on first use, so a failing start fails each test rather than skipping them. */
function server(): Promise<DevServer> {
  devStart ??= makeTempApp(devFixtureFiles()).then((a) => {
    app = a;
    return startDev(a.dir);
  });
  return devStart;
}

afterAll(async () => {
  await devStart?.then((d) => d.stop(), () => undefined);
  await app?.remove();
}, 60_000);

/** What a browser sends on a navigation. */
const NAVIGATE = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };

describe("HTTP-AC-001 on dev", { timeout: 240_000 }, () => {
  it(tag("HTTP-AC-001", "GET /api/does-not-exist returns 404 HTTP.NOT_FOUND JSON, never the client page"), async () => {
    const dev = await server();
    const res = await fetch(`${dev.baseUrl}/api/does-not-exist`, { headers: NAVIGATE });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type") ?? "").toMatch(/^application\/json/);
    const raw = await res.text();
    expect(raw).not.toContain(CLIENT_MARKER);
    const body = JSON.parse(raw) as { error: { code: string } };
    expect(errorResponseViolations(body)).toEqual([]);
    expect(body.error.code).toBe("HTTP.NOT_FOUND");
  });

  it(tag("HTTP-AC-001", "a navigation to /some/deep/link returns the client entry page"), async () => {
    const dev = await server();
    const entry = await fetch(`${dev.baseUrl}/`, { headers: NAVIGATE });
    expect(entry.status).toBe(200);
    const entryHtml = await entry.text();
    expect(entryHtml).toContain(CLIENT_MARKER);

    for (const path of ["/some/deep/link", "/some/deep/link/", "/another/page?x=1"]) {
      const deep = await fetch(`${dev.baseUrl}${path}`, { headers: NAVIGATE });
      expect(deep.status, path).toBe(200);
      expect(deep.headers.get("content-type") ?? "", path).toMatch(/text\/html/);
      const deepHtml = await deep.text();
      expect(deepHtml, path).toContain(CLIENT_MARKER);
      expect(deepHtml, path).toBe(entryHtml);
    }
    const head = await fetch(`${dev.baseUrl}/some/deep/link`, { method: "HEAD", headers: NAVIGATE });
    expect(head.status).toBe(200);
  });

  it(tag("HTTP-AC-001", "unknown file paths and requests that do not ask for HTML get 404, never the client page"), async () => {
    const dev = await server();
    for (const [path, headers] of [
      ["/missing.js", NAVIGATE],
      ["/img/logo.png", NAVIGATE],
      ["/some/deep/link", { accept: "*/*" }],
    ] as const) {
      const res = await fetch(`${dev.baseUrl}${path}`, { headers });
      expect(res.status, path).toBe(404);
      expect(await res.text(), path).not.toContain(CLIENT_MARKER);
    }
    // A client file that exists is served by Vite, not the Worker.
    const script = await fetch(`${dev.baseUrl}/src/client/main.ts`);
    expect(script.status).toBe(200);
  });

  it(tag("HTTP-AC-001", "page routes outside /api answer with their own status, redirect and body, behind the forgery check"), async () => {
    const dev = await server();
    const health = await fetch(`${dev.baseUrl}/healthz`, { headers: NAVIGATE });
    expect([health.status, await health.text()]).toEqual([200, "page ok"]);
    const old = await fetch(`${dev.baseUrl}/old-page`, { headers: NAVIGATE, redirect: "manual" });
    expect(old.status).toBe(301);
    expect(old.headers.get("location")).toBe("/healthz");
    const forbidden = await fetch(`${dev.baseUrl}/forbidden-page`, { headers: NAVIGATE });
    expect([forbidden.status, await forbidden.text()]).toEqual([403, "<p>forbidden page</p>"]);
    const posted = await fetch(`${dev.baseUrl}/form`, { method: "POST", headers: { origin: dev.baseUrl }, redirect: "manual" });
    expect(posted.status).toBe(303);
    const wrongMethod = await fetch(`${dev.baseUrl}/form`, { headers: NAVIGATE });
    expect(wrongMethod.status).toBe(405);
  });

  it(tag("CORE-AC-003", "the Worker sees the browser's origin: c.var.deployment.publicOrigin and the request URL both name the dev origin (DEC-0830)"), async () => {
    const dev = await server();
    const res = await fetch(`${dev.baseUrl}/where?q=1`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ publicOrigin: dev.baseUrl, url: `${dev.baseUrl}/where?q=1` });
  });
});
