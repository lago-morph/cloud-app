/**
 * The build pipeline (cli.md §2 "`build` generates the target entry points under `.framework/`";
 * core.md §2 "Deployment identity"; config.md §2 "Delivery"; CORE-REQ-006, CF-REQ-003,
 * PROV-REQ-005). Fixture apps import the framework's sources by absolute path (the package's
 * `dist/` is not built in the unit layer); the generated entry imports the target runtime from
 * the sources too (`runtimeImport`), so the bundle holds one copy of the framework.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { unstable_startWorker } from "wrangler";
import { tag } from "../../../../tests/support/tags.js";
import { FrameworkError } from "../core/errors.js";
import { buildApp, loadApp, type BuildOptions } from "./public.js";
import { writeHeadersFile } from "./build.js";
import { headersFile } from "../http/headers.js";
import { readDeployedOrigin, recordDeployOutput } from "../cli/commands/smoke.js";

const SRC = dirname(dirname(fileURLToPath(import.meta.url)));
const runtimeImport = (target: string) => join(SRC, "targets", target, "public.ts");

const APP_SOURCE = (name: string, extra = "") => `
import { configString, defineApp, defineTable, id, text } from ${JSON.stringify(join(SRC, "index.ts"))};
import { greet } from "./server/greet";
const notes = defineTable("notes", { id: id(), title: text() });
export const app = defineApp({
  name: ${JSON.stringify(name)},
  config: { greeting: configString() },
  secrets: ["apiKey"],
  tables: { notes },
  routes: (api) => {
    api.get("/hello", (c) => c.json({ greeting: greet(c.var.config.get("greeting")) }));
  },
});
${extra}
`;

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function fixture(files: Record<string, string>, name = "buildunit"): string {
  const dir = mkdtempSync(join(tmpdir(), "b16-build-"));
  dirs.push(dir);
  const all: Record<string, string> = {
    "src/app.ts": APP_SOURCE(name, "export default app;"),
    "src/server/greet.ts": "export function greet(g: string): string { return `${g}!`; }\n",
    "config/local.json": JSON.stringify({ values: { greeting: "marker-local-json" }, framework: {} }),
    "config/cloudflare/test.json": JSON.stringify({ values: { greeting: "marker-cf-test-json" }, framework: {} }),
    "config/cloudflare/prod.json": JSON.stringify({ values: { greeting: "marker-cf-prod-json" }, framework: {} }),
    ...files,
  };
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

function options(appDir: string, target: "local" | "cloudflare", stage: string): BuildOptions {
  return { appDir, target, stage, runtimeImport: runtimeImport(target) };
}

describe("loadApp", () => {
  it("loads the defineApp result exported by src/app.ts (default or named app)", async () => {
    const dir = fixture({});
    expect((await loadApp(dir)).definition.name).toBe("buildunit");
    const named = fixture({ "src/app.ts": APP_SOURCE("namedonly") });
    expect((await loadApp(named)).definition.name).toBe("namedonly");
    expect(existsSync(join(dir, ".framework", ".load"))).toBe(false);
  });

  it("fails with CORE.MISCONFIGURED when src/app.ts is missing or exports no app", async () => {
    const empty = mkdtempSync(join(tmpdir(), "b16-build-empty-"));
    dirs.push(empty);
    await expect(loadApp(empty)).rejects.toThrow(/src\/app\.ts/);
    const none = fixture({ "src/app.ts": "export const nothing = 1;\n" });
    await expect(loadApp(none)).rejects.toThrow(FrameworkError);
  });
});

describe("buildApp --target cloudflare", () => {
  // cli.md §2: `deploy` records each stage's origin in `.framework/<target>/stages/<stage>.json` for
  // `smoke` and `check-login`. A later build of the app (another stage's deploy) must keep them:
  // the compliance driver deploys the run stage, then prodcheck, then runs the tests (which deploy
  // further stages from the same app directory), then check-login on prodcheck.
  it("a build keeps the recorded deploy outputs of every stage under .framework/<target>/stages/", async () => {
    const dir = fixture({ "config/cloudflare/prodcheck.json": JSON.stringify({ values: { greeting: "p" }, framework: {} }) });
    await buildApp(options(dir, "cloudflare", "test-run1"));
    recordDeployOutput(dir, "cloudflare", "test-run1", "https://reference-test-run1.sub.workers.dev");
    await buildApp(options(dir, "cloudflare", "prodcheck"));
    recordDeployOutput(dir, "cloudflare", "prodcheck", "https://reference-prodcheck.sub.workers.dev");
    await buildApp(options(dir, "cloudflare", "test-other"));
    expect(readDeployedOrigin(dir, "cloudflare", "test-run1")).toBe("https://reference-test-run1.sub.workers.dev");
    expect(readDeployedOrigin(dir, "cloudflare", "prodcheck")).toBe("https://reference-prodcheck.sub.workers.dev");
  });

  it(tag("PROV-AC-005", "build part: a test-<id> stage reads config/cloudflare/test.json and includes the mock"), async () => {
    const dir = fixture({});
    const result = await buildApp(options(dir, "cloudflare", "test-b16"));
    expect(result.deployment).toMatchObject({ stage: "test-b16", target: "cloudflare", isTestStage: true });
    const bundle = readFileSync(result.bundle, "utf8");
    expect(result.bundle.startsWith(join(dir, ".framework"))).toBe(true);
    expect(bundle).toContain("__framework/health");
    expect(bundle).toContain("marker-cf-test-json");
    expect(bundle).not.toContain("marker-cf-prod-json");
    expect(bundle).toContain("mock-login");
  });

  it(tag("PROV-AC-005", "build part: a production stage reads its own file and has no mock or mock-login route"), async () => {
    const dir = fixture({});
    const result = await buildApp(options(dir, "cloudflare", "prod"));
    const bundle = readFileSync(result.bundle, "utf8");
    expect(bundle).toContain("marker-cf-prod-json");
    expect(bundle).not.toContain("marker-cf-test-json");
    expect(bundle).not.toContain("mock-login");
    expect(result.modules.some((m) => m.endsWith("auth/mock.ts"))).toBe(false);
  });

  it(tag("AUTH-AC-016", 'build part: a test stage of an app with auth "none" has no mock module and no mock-login route; "app" keeps the mock'), async () => {
    const withAuth = (auth: string) => fixture({ "src/app.ts": APP_SOURCE("buildunit", "export default app;").replace("tables: { notes },", `tables: { notes }, auth: ${JSON.stringify(auth)},`) });
    const none = await buildApp(options(withAuth("none"), "cloudflare", "test-b16"));
    expect(readFileSync(none.bundle, "utf8")).not.toContain("mock-login");
    expect(none.modules.some((m) => m.endsWith("auth/mock.ts"))).toBe(false);
    const app = await buildApp(options(withAuth("app"), "cloudflare", "test-b16"));
    expect(readFileSync(app.bundle, "utf8")).toContain("mock-login");
  });

  it(tag("AUTH-AC-016", "build part: an auth value other than cloudflare, app or none fails the build with CORE.MISCONFIGURED"), async () => {
    const dir = fixture({ "src/app.ts": APP_SOURCE("buildunit", "export default app;").replace("tables: { notes },", 'tables: { notes }, auth: "password" as never,') });
    await expect(buildApp(options(dir, "cloudflare", "test-b16"))).rejects.toThrow(/auth must be "cloudflare", "app" or "none"/);
  });

  it(tag("CFG-AC-002", "build part: a production stage without its own values file fails naming the file, even with test.json present"), async () => {
    const dir = fixture({});
    await expect(buildApp(options(dir, "cloudflare", "prodcheck"))).rejects.toThrow(/config\/cloudflare\/prodcheck\.json/);
  });

  it(tag("CFG-AC-002", "build part: a wrong value type fails naming the key"), async () => {
    const dir = fixture({ "config/cloudflare/test.json": JSON.stringify({ values: { greeting: 3 }, framework: {} }) });
    await expect(buildApp(options(dir, "cloudflare", "test-b16"))).rejects.toThrow(/greeting/);
  });

  it(tag("CORE-AC-007", "build part: an app name with a hyphen fails naming the app-name rule"), async () => {
    const dir = fixture({ "src/app.ts": APP_SOURCE("bad-name", "export default app;") });
    await expect(buildApp(options(dir, "cloudflare", "test-b16"))).rejects.toThrow(/app-name rule/);
  });

  it("refuses a page route under /api and an API route inside a reserved prefix, naming the route (DEC-0831)", async () => {
    const page = fixture({ "src/app.ts": APP_SOURCE("buildunit", "export default app;").replace("routes: (api) => {", 'pages: (p) => { p.get("/api/page", (c) => c.text("x")); },\n  routes: (api) => {') });
    await expect(buildApp(options(page, "cloudflare", "test-b16"))).rejects.toThrow(/page route GET \/api\/page is under \/api/);
    const reserved = fixture({ "src/app.ts": APP_SOURCE("buildunit", "export default app;").replace('api.get("/hello"', 'api.get("/auth/extra", (c) => c.text("x"));\n    api.get("/hello"') });
    await expect(buildApp(options(reserved, "local", "local"))).rejects.toThrow(/GET \/api\/auth\/extra is inside \/api\/auth\//);
  });

  it("refuses a forbidden or unknown header in the headers option, naming it, and returns a valid option (HTTP-REQ-009, DEC-0927)", async () => {
    const withHeaders = (headers: string) => fixture({ "src/app.ts": APP_SOURCE("buildunit", "export default app;").replace("routes: (api) => {", `headers: ${headers},\n  routes: (api) => {`) });
    const forbidden = withHeaders('{ "/*": { "Set-Cookie": "a=b" } }');
    await expect(buildApp(options(forbidden, "cloudflare", "test-b16"))).rejects.toThrow(/Set-Cookie \(for "\/\*"\) may not be set/);
    const unknown = withHeaders('{ "/x": { "X-Powered-By": "me" } }');
    await expect(buildApp(options(unknown, "local", "local"))).rejects.toThrow(/X-Powered-By .* is unknown/);
    const valid = withHeaders('{ "/embed/*": { "X-Frame-Options": "SAMEORIGIN" } }');
    expect((await buildApp(options(valid, "cloudflare", "test-b16"))).headers).toEqual({ "/embed/*": { "X-Frame-Options": "SAMEORIGIN" } });
    expect((await buildApp(options(fixture({}), "cloudflare", "test-b16"))).headers).toBeUndefined();
  });

  it("writeHeadersFile writes Cloudflare's _headers into the assets directory, and refuses one the app shipped (HTTP-REQ-009)", () => {
    const assets = mkdtempSync(join(tmpdir(), "b16-assets-"));
    dirs.push(assets);
    const option = { "/embed/*": { "X-Frame-Options": "SAMEORIGIN" } };
    writeHeadersFile(assets, option);
    expect(readFileSync(join(assets, "_headers"), "utf8")).toBe(headersFile(option));
    const withStorage = mkdtempSync(join(tmpdir(), "b16-assets-"));
    dirs.push(withStorage);
    writeHeadersFile(withStorage, option, "https://acc123.r2.cloudflarestorage.com");
    expect(readFileSync(join(withStorage, "_headers"), "utf8")).toBe(headersFile(option, undefined, "https://acc123.r2.cloudflarestorage.com"));
    const shipped = mkdtempSync(join(tmpdir(), "b16-assets-"));
    dirs.push(shipped);
    writeFileSync(join(shipped, "_headers"), "/*\n  X-Test: 1\n");
    expect(() => writeHeadersFile(shipped, undefined)).toThrow(/_headers.*headers option/);
    expect(readFileSync(join(shipped, "_headers"), "utf8")).toBe("/*\n  X-Test: 1\n");
  });

  it("fails when the app declares a reserved secret name", async () => {
    const dir = fixture({ "src/app.ts": APP_SOURCE("buildunit", "export default app;").replace('["apiKey"]', '["frameworkThing"]') });
    await expect(buildApp(options(dir, "cloudflare", "test-b16"))).rejects.toThrow(/reserved/);
  });

  for (const stage of ["test-b16", "prod"]) {
    it(tag("CORE-AC-006", `build part, stage ${stage}: the Cloudflare bundle bundles no Postgres harness, stub provider, local transfer route, test helpers, provisioning or tooling module`), async () => {
      const dir = fixture({});
      const result = await buildApp(options(dir, "cloudflare", stage));
      const excluded = [/@electric-sql\/pglite/, /drizzle-orm\/pglite/, /auth\/stub-provider/, /files\/local\//, /\/testing\//, /\/provision\//, /\/(wrangler|drizzle-kit|esbuild|vite|vitest|typescript|eslint|miniflare)\//];
      for (const module of result.modules) for (const pattern of excluded) expect(module).not.toMatch(pattern);
      const bundle = readFileSync(result.bundle, "utf8");
      expect(bundle).not.toMatch(/__framework\/files/);
      expect(bundle).not.toMatch(/stubLoginProvider|loginWithStub|stubFailure/);
    });
  }

  it(tag("CF-AC-003", "build part: the Worker bundle imports no Node.js module (no filesystem access)"), async () => {
    const dir = fixture({});
    const result = await buildApp(options(dir, "cloudflare", "prod"));
    const bundle = readFileSync(result.bundle, "utf8");
    expect(bundle).not.toMatch(/(?:from\s*|import\(\s*|require\(\s*)["'](?:node:)?(?:fs|fs\/promises|child_process|worker_threads|url|path|os)["']/);
  });

  it(tag("CF-AC-003", "build part: node:crypto and node:async_hooks stay external; any other Node.js module fails the build naming it"), async () => {
    const allowed = fixture({
      "src/server/greet.ts":
        'import { createHash } from "node:crypto";\nimport { AsyncLocalStorage } from "node:async_hooks";\nconst als = new AsyncLocalStorage();\nexport function greet(g: string): string { return als.run(1, () => `${g}!${createHash("sha256").update(g).digest("hex").length}`); }\n',
    });
    const result = await buildApp(options(allowed, "cloudflare", "prod"));
    const bundle = readFileSync(result.bundle, "utf8");
    expect(bundle).toMatch(/from\s*"node:crypto"/);
    expect(bundle).toMatch(/from\s*"node:async_hooks"/);

    const disallowed = fixture({ "src/server/greet.ts": 'import { sep } from "node:path";\nexport function greet(g: string): string { return g + sep; }\n' });
    await expect(buildApp(options(disallowed, "cloudflare", "prod"))).rejects.toThrow(/node:path/);
  });

  it(tag("CFG-AC-004", "build part: the embedded resolved configuration lists each declared secret with its location"), async () => {
    const dir = fixture({});
    const result = await buildApp(options(dir, "cloudflare", "test-b16"));
    const config = readFileSync(result.configModule, "utf8");
    expect(config).toContain('"apiKey"');
    expect(config).toContain('"SECRET_API_KEY"');
  });
});

describe("buildApp --target local", () => {
  it("writes the local Worker bundle and a wrangler.jsonc with the local D1 and R2 bindings", async () => {
    const dir = fixture({});
    const result = await buildApp(options(dir, "local", "local"));
    expect(result.wranglerConfig).toBeDefined();
    const config = JSON.parse(readFileSync(result.wranglerConfig ?? "", "utf8")) as { main: string; d1_databases: { binding: string }[]; r2_buckets: { binding: string }[] };
    expect(config.main).toBe("worker.js");
    expect(config.d1_databases[0]?.binding).toBe("DB");
    expect(config.r2_buckets[0]?.binding).toBe("FILES");
    expect((config as unknown as { compatibility_flags: string[] }).compatibility_flags).toEqual(["nodejs_compat"]);
    expect(config).not.toHaveProperty("send_email");
    const bundle = readFileSync(result.bundle, "utf8");
    expect(bundle).toContain("marker-local-json");
    expect(bundle).toContain("__framework/files");
  });

  it("the local bundle runs in workerd and answers app routes and JSON 404s", async () => {
    const dir = fixture({});
    const result = await buildApp(options(dir, "local", "local"));
    const worker = await unstable_startWorker({ config: result.wranglerConfig ?? "", dev: { server: { port: 0 }, inspector: false, persist: false } as never });
    try {
      const hello = await worker.fetch("http://localhost/api/hello");
      expect(await hello.json()).toEqual({ greeting: "marker-local-json!" });
      const missing = await worker.fetch("http://localhost/api/nope");
      expect(missing.status).toBe(404);
      expect(((await missing.json()) as { error: { code: string } }).error.code).toBe("HTTP.NOT_FOUND");
    } finally {
      await worker.dispose();
    }
  }, 120_000);
});
