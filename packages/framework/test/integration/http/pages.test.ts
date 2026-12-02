/**
 * Page routes outside `/api`, the client-page fallback and `c.var.deployment.publicOrigin`,
 * in-process through `createTestApp` (real auth, error handler, redaction and log; HTTP-REQ-001 as
 * amended by DEC-0831, CORE-REQ-003 as amended by DEC-0830, pair P-01 r1–r4, P-08 r1). Written by
 * the WP-02 evaluator from the requirements, not from the implementation. Only tests whose
 * assertions are in a criterion's text carry its tag (HTTP-AC-001, CORE-AC-003); the rest check
 * HTTP-REQ-001's amendment and P-01 r4 without a criterion of their own.
 *
 * Edge cases (testing-standards `edge-cases.md`):
 * - Access: anonymous and signed-in requests to a page `POST`; the forgery check refuses a foreign
 *   `Origin` with a session and passes the public origin (P-01 r4).
 * - Failures: a thrown error in a page route is the JSON error envelope; a secret value in its
 *   message is redacted from the response and the log; the log entry's path is the route pattern,
 *   never the concrete path or query (DEC-0124); its request ID is the one in the response.
 * - Text: a Unicode page path reached percent-encoded; `%2E` hiding a file extension; a prefix
 *   pattern that is a prefix of another name (`/docs/*` vs `/docsx`); `/apix` vs `/api`.
 * - Methods: HEAD on a GET page route; POST to an unclaimed path (404, never the client page).
 * - Fallback: default, `false`, `include` with an extension and without `Accept: text/html`,
 *   `exclude` winning over `include`.
 * - Reserved paths: an API route in `/api/auth/` and a page route under `/api` make every request
 *   answer `CORE.MISCONFIGURED` in tests (skill `pages-and-headers.md`).
 * - publicOrigin: the test app's origin, not changed by forged `Host` / `X-Forwarded-Host`;
 *   an absolute redirect built from `c.req.url` names it.
 * - Not applicable: boundaries and paging (no sizes or lists here); expiry (no time); concurrency
 *   (routing is stateless); local-vs-cloud differences are covered on workerd
 *   (`settings.workerd.unit.test.ts`) and `dev` (`dev-paths.test.ts`).
 */
import { afterEach, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import { defineApp, FrameworkError } from "../../../src/index.js";
import { createTestApp, type TestApp } from "../../../src/testing/index.js";
import { TEST_APP_ORIGIN, TEST_CLIENT_PAGE } from "../../../src/testing/test-app.js";

const SECRET = "page-secret-value-7f3a9c";
const NAVIGATE = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };

let apps: TestApp[] = [];
afterEach(async () => {
  for (const app of apps) await app.dispose();
  apps = [];
});

type Pages = NonNullable<Parameters<typeof defineApp>[0]["pages"]>;
type Fallback = Parameters<typeof defineApp>[0]["fallback"];

async function testApp(pages: Pages, options: { fallback?: Fallback; routes?: Parameters<typeof defineApp>[0]["routes"]; user?: boolean } = {}): Promise<TestApp> {
  const app = defineApp({
    name: "pagesapp",
    config: {},
    secrets: ["apiKey"],
    tables: {},
    routes: options.routes ?? ((api) => api.get("/hello", (c) => c.json({ hello: true }))),
    pages,
    ...(options.fallback === undefined ? {} : { fallback: options.fallback }),
  });
  const t = await createTestApp(app, { secrets: { apiKey: SECRET }, ...(options.user ? { user: { level: "user", id: "page-user", displayName: null } } : {}) });
  apps.push(t);
  return t;
}

async function errorCode(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

describe("page routes outside /api keep the framework's protections (P-01 r4)", () => {
  it("in-process: a page POST with a session from another origin is refused with AUTH.REQUEST_FORGERY; the public origin passes", async () => {
    const t = await testApp((app) => app.post("/signout-form", (c) => c.redirect("/", 303)), { user: true });
    const forged = await t.request("/signout-form", { method: "POST", headers: { origin: "https://evil.example" }, redirect: "manual" });
    expect(forged.status).toBe(403);
    expect(await errorCode(forged)).toBe("AUTH.REQUEST_FORGERY");
    const ok = await t.request("/signout-form", { method: "POST", redirect: "manual" });
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe("/");
  });

  it("in-process: a page route's thrown error is the error envelope; secret values are redacted from the response and the log; the log names the route pattern and the response's request ID", async () => {
    const t = await testApp((app) =>
      app.get("/reports/:id", async (c) => {
        const value = await c.var.secrets.get("apiKey");
        throw new Error(`report failed with ${value}`);
      }),
    );
    const res = await t.request("/reports/r-123?token=tok-999", { headers: NAVIGATE });
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    const body = JSON.parse(text) as { error: { code: string; requestId: string } };
    expect(body.error.code).toBe("CORE.INTERNAL");
    const failures = t.logs().filter((e) => e.severity === "error");
    expect(failures).toHaveLength(1);
    const [entry] = failures;
    expect(entry?.requestId).toBe(body.error.requestId);
    expect(entry?.message).toContain("/reports/:id");
    expect(entry?.message).not.toContain("r-123");
    expect(entry?.message).not.toContain("tok-999");
    expect(JSON.stringify(t.logs())).not.toContain(SECRET);
  });

  it("in-process: a page route answers its own 4xx through FrameworkError with the message it chose", async () => {
    const t = await testApp((app) =>
      app.get("/notes/:id", () => {
        throw new FrameworkError("HTTP.NOT_FOUND", "no such note");
      }),
    );
    const res = await t.request("/notes/42", { headers: NAVIGATE });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "HTTP.NOT_FOUND", message: "no such note" } });
  });
});

describe("page routes: methods, paths and redirects (P-01 r1, r2)", () => {
  it("in-process: HEAD on a GET page route has the route's status and no body; a Unicode path matches percent-encoded", async () => {
    const t = await testApp((app) => {
      app.get("/status", (c) => c.text("degraded", 503));
      app.get("/café", (c) => c.text("menu"));
    });
    const head = await t.request("/status", { method: "HEAD" });
    expect(head.status).toBe(503);
    expect(await head.text()).toBe("");
    const cafe = await t.request("/caf%C3%A9", { headers: NAVIGATE });
    expect([cafe.status, await cafe.text()]).toEqual([200, "menu"]);
  });

  it(tag("CORE-AC-003", "in-process: publicOrigin is the test app's origin, unchanged by forged Host and X-Forwarded-Host; an absolute redirect built from c.req.url names it"), async () => {
    const t = await testApp((app) => {
      app.get("/whoami", (c) => c.json({ keys: Object.keys(c.var.deployment).sort(), publicOrigin: c.var.deployment.publicOrigin }));
      app.get("/to-status", (c) => c.redirect(new URL("/status", c.req.url).toString(), 302));
    });
    const res = await t.request("/whoami", { headers: { host: "evil.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" } });
    expect(await res.json()).toEqual({ keys: ["app", "publicOrigin", "stage"], publicOrigin: TEST_APP_ORIGIN });
    const redirect = await t.request("/to-status", { redirect: "manual" });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe(`${TEST_APP_ORIGIN}/status`);
  });
});

describe("unclaimed paths outside /api (P-01 r3, Q3-01 (a))", () => {
  it(tag("HTTP-AC-001", "in-process default: navigations get the client page; files (also %2E-encoded), non-HTML requests and POST get 404; /api keeps its JSON 404"), async () => {
    const t = await testApp((app) => app.get("/healthz", (c) => c.text("ok")));
    for (const path of ["/", "/some/deep/link", "/some/deep/link/", "/apix", "/x?y=1.js"]) {
      const res = await t.request(path, { headers: NAVIGATE });
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type") ?? "", path).toMatch(/^text\/html/);
      expect(await res.text(), path).toBe(TEST_CLIENT_PAGE);
    }
    const head = await t.request("/some/deep/link", { method: "HEAD", headers: NAVIGATE });
    expect(head.status).toBe(200);
    for (const [path, init] of [
      ["/logo.png", { headers: NAVIGATE }],
      ["/logo%2Epng", { headers: NAVIGATE }],
      ["/some/deep/link", { headers: { accept: "*/*" } }],
      ["/some/deep/link", {}],
      ["/some/deep/link", { method: "POST", headers: NAVIGATE }],
      ["/api/nope", { headers: NAVIGATE }],
      ["/api", { headers: NAVIGATE }],
    ] as const) {
      const res = await t.request(path, init);
      expect(res.status, `${init && "method" in init ? init.method : "GET"} ${path}`).toBe(404);
      expect(await errorCode(res), path).toBe("HTTP.NOT_FOUND");
    }
  });

  it("in-process: fallback false gives every unclaimed path 404, page routes still answer", async () => {
    const t = await testApp((app) => app.get("/healthz", (c) => c.text("ok")), { fallback: false });
    expect((await t.request("/healthz")).status).toBe(200);
    for (const path of ["/", "/some/deep/link"]) {
      const res = await t.request(path, { headers: NAVIGATE });
      expect(res.status, path).toBe(404);
      expect(await errorCode(res), path).toBe("HTTP.NOT_FOUND");
    }
  });

  it("in-process: include widens (extensions, no Accept), exclude narrows and wins; /docs/* does not cover /docsx", async () => {
    const t = await testApp(() => {}, { fallback: { include: ["/docs/*", "/report.pdf", "/both/*"], exclude: ["/admin/*", "/both/secret"] } });
    for (const path of ["/docs/guide.md", "/docs/", "/report.pdf", "/both/open"]) {
      const res = await t.request(path);
      expect(res.status, path).toBe(200);
      expect(await res.text(), path).toBe(TEST_CLIENT_PAGE);
    }
    for (const [path, headers] of [
      ["/admin/users", NAVIGATE],
      ["/both/secret", NAVIGATE],
      ["/docsx.md", {}],
      ["/docs", {}],
      ["/report.pdf.bak", {}],
    ] as const) {
      const res = await t.request(path, { headers });
      expect(res.status, path).toBe(404);
    }
    // POST is never a navigation, include or not.
    expect((await t.request("/docs/x", { method: "POST" })).status).toBe(404);
  });
});

describe("reserved paths (HTTP-REQ-001 amendment, DEC-0831)", () => {
  it("in-process: an API route inside /api/auth/ or /api/__framework/, or a page route under /api, makes every request answer CORE.MISCONFIGURED", async () => {
    const cases: { name: string; routes?: Parameters<typeof defineApp>[0]["routes"]; pages: Pages }[] = [
      { name: "api in /api/auth", routes: (api) => api.get("/auth/extra", (c) => c.text("x")), pages: () => {} },
      { name: "api in /api/__framework", routes: (api) => api.post("/__framework/hook", (c) => c.text("x")), pages: () => {} },
      { name: "page under /api", pages: (app) => app.get("/api/page", (c) => c.text("x")) },
      { name: "page at /api", pages: (app) => app.get("/api", (c) => c.text("x")) },
    ];
    for (const c of cases) {
      let res: Response;
      try {
        const t = await testApp(c.pages, c.routes ? { routes: c.routes } : {});
        res = await t.request("/anything", { headers: NAVIGATE });
      } catch (thrown) {
        // Refusing at createTestApp (the in-process build) also satisfies "refused at build".
        expect((thrown as { code?: string }).code, c.name).toBe("CORE.MISCONFIGURED");
        continue;
      }
      expect(res.status, c.name).toBe(500);
      expect(await errorCode(res), c.name).toBe("CORE.MISCONFIGURED");
    }
  });

  it("in-process: /api/authors and /api/__frameworkx are not reserved", async () => {
    const t = await testApp(() => {}, {
      routes: (api) => {
        api.get("/authors", (c) => c.text("authors"));
        api.get("/__frameworkx", (c) => c.text("fx"));
      },
    });
    expect(await (await t.request("/api/authors")).text()).toBe("authors");
    expect(await (await t.request("/api/__frameworkx")).text()).toBe("fx");
  });
});
