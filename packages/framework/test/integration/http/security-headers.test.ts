/**
 * HTTP-AC-010 on real local runtimes (HTTP-REQ-009; DEC-0926..DEC-0929): every response the app
 * serves carries the default security headers, with the policy report-only in this release, and the
 * app's `headers` option adjusts them by path.
 *
 * - workerd: a `build --target cloudflare` bundle with the Worker settings, a built client directory
 *   and the `_headers` file the deploy writes (`writeHeadersFile`), under Wrangler's local runtime:
 *   an API route, a page route, the shell (`/`, from the assets layer), a static file (assets layer,
 *   no Worker), the client page for a deep link (Worker through the `ASSETS` binding) and a 404.
 * - dev: the package's `dev` (Vite + Wrangler): the same kinds of response, the shell and a client
 *   file from Vite, the client page that replaces the Worker's marker (WP-02 evaluation N-5).
 *
 * Edge cases: a route that set a default header itself (route wins), a route that set its own policy
 * (no second policy added), an option pattern that overrides, removes and adds headers on some paths
 * only, an error response (404), HEAD.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_startWorker } from "wrangler";
import { tag } from "../../../../../tests/support/tags.js";
import { buildApp, writeHeadersFile } from "../../../src/build/build.js";
import { DEFAULT_CONTENT_SECURITY_POLICY } from "../../../src/http/headers.js";
import { cloudflareWorkerSettings, wranglerWorkerConfig } from "../../../src/targets/cloudflare/settings.js";
import { CLIENT_MARKER, devFixtureFiles, makeTempApp, startDev, type DevServer, type TempApp } from "../core/harness/harness.js";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "src");

/** The option both runtimes use. */
const OPTION_SOURCE = `{
    "/embed/*": { "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": null, "Permissions-Policy": "camera=()" },
    "/assets/*": { "Cross-Origin-Resource-Policy": "same-origin" },
  }`;

/** Page routes both runtimes register: one sets a default header, one its own policy. */
const PAGES_SOURCE = `
    app.get("/own-referrer", (c) => c.text("own", 200, { "Referrer-Policy": "no-referrer" }));
    app.get("/own-policy", (c) => c.text("policy", 200, { "Content-Security-Policy": "sandbox" }));
    app.get("/embed/widget", (c) => c.text("widget"));
    app.get("/moved", (c) => c.redirect("/healthz", 301));`;

const REPORT_ONLY = {
  "content-security-policy-report-only": DEFAULT_CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};

function security(res: Response): Record<string, string | null> {
  const names = ["content-security-policy-report-only", "content-security-policy", "x-frame-options", "x-content-type-options", "referrer-policy", "permissions-policy", "cross-origin-resource-policy"];
  return Object.fromEntries(names.filter((n) => res.headers.has(n)).map((n) => [n, res.headers.get(n)]));
}

const NAVIGATE = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };

type Fetch = (path: string, init?: RequestInit) => Promise<Response>;

/** The checks both runtimes pass; `shellAsset` is a static client file that exists. */
function sharedChecks(fetchPath: () => Promise<Fetch>, shellAsset: string): void {
  it(tag("HTTP-AC-010", "an API route, a page route, a 404 and HEAD carry the defaults with the policy report-only and no X-Frame-Options"), async () => {
    const get = await fetchPath();
    for (const [path, init] of [
      ["/api/hello", {}],
      ["/healthz", { headers: NAVIGATE }],
      ["/api/nope", {}],
      ["/missing.js", { headers: NAVIGATE }],
      ["/healthz", { method: "HEAD", headers: NAVIGATE }],
    ] as const) {
      const res = await get(path, init);
      expect(security(res), path).toEqual(REPORT_ONLY);
    }
  });

  it(tag("HTTP-AC-010", "the shell, a static file and the client page for a deep link carry the defaults"), async () => {
    const get = await fetchPath();
    const shell = await get("/", { headers: NAVIGATE });
    expect(await shell.text()).toContain(CLIENT_MARKER);
    expect(security(shell)).toEqual(REPORT_ONLY);
    const deep = await get("/some/deep/link", { headers: NAVIGATE });
    expect(deep.status).toBe(200);
    expect(await deep.text()).toContain(CLIENT_MARKER);
    expect(security(deep)).toEqual(REPORT_ONLY);
    const asset = await get(shellAsset);
    expect(asset.status).toBe(200);
    expect(security(asset)).toMatchObject(REPORT_ONLY);
  });

  it(tag("HTTP-AC-010", "a header or policy the route set wins; the option overrides, removes and adds headers on its paths only"), async () => {
    const get = await fetchPath();
    expect(security(await get("/own-referrer"))).toEqual({ ...REPORT_ONLY, "referrer-policy": "no-referrer" });
    expect(security(await get("/own-policy"))).toEqual({ "content-security-policy": "sandbox", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" });
    const embed = await get("/embed/widget");
    expect(security(embed)).toEqual({
      "content-security-policy-report-only": DEFAULT_CONTENT_SECURITY_POLICY,
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
      "permissions-policy": "camera=()",
    });
    const embedPage = await get("/embed/elsewhere", { headers: NAVIGATE });
    expect(await embedPage.text()).toContain(CLIENT_MARKER);
    expect(security(embedPage)["x-frame-options"]).toBe("SAMEORIGIN");
    expect(security(await get("/healthz"))["x-frame-options"]).toBeUndefined();
  });

  // Evaluator edge cases (WP-14 evaluation, rule 1): the client page for a deep link under an option
  // pattern gets that pattern's whole set, removal and addition included, exactly like a route on the
  // same path (HTTP-REQ-009: one computation per path); redirects from a page route and from the
  // assets layer's HTML handling carry the defaults.
  it(tag("HTTP-AC-010", "evaluator: the client page for a deep link under an option pattern gets that pattern's full set (removal included)"), async () => {
    const get = await fetchPath();
    const embedPage = await get("/embed/elsewhere", { headers: NAVIGATE });
    expect(await embedPage.text()).toContain(CLIENT_MARKER);
    expect(security(embedPage)).toEqual(security(await get("/embed/widget")));
  });

  it(tag("HTTP-AC-010", "evaluator: a page route's redirect and the shell's /index.html answer carry the defaults"), async () => {
    const get = await fetchPath();
    const moved = await get("/moved", { redirect: "manual" });
    expect(moved.status).toBe(301);
    expect(security(moved)).toEqual(REPORT_ONLY);
    const index = await get("/index.html", { redirect: "manual", headers: NAVIGATE });
    expect([200, 307, 308]).toContain(index.status);
    expect(security(index)).toEqual(REPORT_ONLY);
  });
}

describe("security headers under workerd (Cloudflare bundle, assets and _headers)", { timeout: 120_000 }, () => {
  type Worker = Awaited<ReturnType<typeof unstable_startWorker>>;
  let worker: Worker | undefined;
  let dir: string | undefined;
  let started: Promise<Fetch> | undefined;

  const APP = `
import { defineApp } from ${JSON.stringify(join(SRC, "index.ts"))};
export default defineApp({
  name: "cfheaders",
  config: {},
  secrets: [],
  tables: {},
  headers: ${OPTION_SOURCE},
  routes: (api) => {
    api.get("/hello", (c) => c.json({ from: "worker" }));
  },
  pages: (app) => {
    app.get("/healthz", (c) => c.text("page ok"));${PAGES_SOURCE}
  },
});
`;

  beforeAll(() => {
    started = (async () => {
      dir = mkdtempSync(join(tmpdir(), "wp14-headers-"));
      const files: Record<string, string> = {
        "src/app.ts": APP,
        "config/cloudflare/test.json": JSON.stringify({ values: {}, framework: {} }),
        "dist/client/index.html": `<!doctype html><title>${CLIENT_MARKER}</title>`,
        "dist/client/assets/app.js": "console.log('client asset');\n",
      };
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), content);
      }
      const result = await buildApp({ appDir: dir, target: "cloudflare", stage: "test-x", runtimeImport: join(SRC, "targets", "cloudflare", "public.ts") });
      writeHeadersFile(join(dir, "dist", "client"), result.headers);
      const settings = cloudflareWorkerSettings({
        workerName: "cfheaders-test-x",
        bundle: result.bundle,
        assetsDirectory: join(dir, "dist", "client"),
        publicOrigin: "https://cfheaders-test-x.example.workers.dev",
        database: { id: "00000000-0000-0000-0000-000000000000", name: "cfheaders-test-x-db-1" },
        filesBucket: "cfheaders-test-x-files",
      });
      const configPath = join(dir, "wrangler.json");
      writeFileSync(configPath, JSON.stringify(wranglerWorkerConfig(settings)));
      const w = await unstable_startWorker({ config: configPath, dev: { server: { port: 0 }, inspector: false, persist: join(dir, "state") } as never });
      worker = w;
      return (path: string, init?: RequestInit) => w.fetch(`http://localhost${path}`, init as never) as unknown as Promise<Response>;
    })();
    started.catch(() => undefined);
  });

  afterAll(async () => {
    await worker?.dispose();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  });

  sharedChecks(() => started ?? Promise.reject(new Error("not started")), "/assets/app.js");

  it(tag("HTTP-AC-010", "local workerd: the static file gets the option's /assets/* header from _headers (assets layer, no Worker)"), async () => {
    const get = await (started ?? Promise.reject(new Error("not started")));
    const asset = await get("/assets/app.js");
    expect(await asset.text()).toContain("client asset");
    expect(asset.headers.get("cross-origin-resource-policy")).toBe("same-origin");
  });
});

describe("security headers on dev (Vite + Wrangler)", { timeout: 240_000 }, () => {
  let app: TempApp | undefined;
  let devStart: Promise<DevServer> | undefined;

  function server(): Promise<Fetch> {
    devStart ??= (async () => {
      const files = devFixtureFiles({ name: "wp14devheaders" });
      const source = files["src/app.ts"] ?? "";
      files["src/app.ts"] = source
        .replace("  routes: (api) => {", `  headers: ${OPTION_SOURCE},\n  routes: (api) => {\n    api.get("/hello", (c) => c.json({ ok: true }));`)
        .replace("  pages: (app) => {", `  pages: (app) => {${PAGES_SOURCE}`);
      app = await makeTempApp(files);
      return startDev(app.dir);
    })();
    return devStart.then((d) => (path: string, init?: RequestInit) => fetch(`${d.baseUrl}${path}`, init));
  }

  afterAll(async () => {
    await devStart?.then((d) => d.stop(), () => undefined);
    await app?.remove();
  }, 60_000);

  sharedChecks(server, "/src/client/main.ts");
});
