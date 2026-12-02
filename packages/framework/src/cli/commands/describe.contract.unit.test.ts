/**
 * Evaluator's tests for `describe` (WP-19, PL-31), written from the contract
 * (`docs/contracts/schemas/stage-description.schema.json`, cli.md `describe`, DEC-0966…DEC-0969),
 * not from the implementation (testing-standards rule 1).
 *
 * The framework-route list in `describe.ts` is kept by hand, so these tests compare it, and the
 * app-route list, with the routes the real stage runtimes register: the Hono router that
 * `createLocalWorker` and `createCloudflareWorker` assemble, read with Hono's own route inspection.
 * A framework route added to (or removed from) a runtime without the same change in `describe`
 * fails here, offline, for every target, stage kind and sign-in mode.
 *
 * Edge cases (resources/edge-cases.md):
 * - stage kinds: local, a `test-` stage, a production stage; sign-in modes cloudflare, app, none;
 * - routes: GET/POST/PUT/DELETE/PATCH, `all()`, `on([...])`, a sub-router mounted with `route()`,
 *   a `:param`, a trailing `*`, a page route, a route with its own middleware;
 * - reserved prefixes: every framework route lies inside one, and every route the runtime has inside
 *   one is listed;
 * - secrets: a cloud stage of an app with no sign-in needs no session key (DEC-0937);
 * - schema: every exit path of the command, human and `--json`.
 * Not applicable: paging, time, concurrency, access levels (describe makes no request).
 */
import type { Hono } from "hono";
import { inspectRoutes } from "hono/dev";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineApp } from "../../index.js";
import { createDeployment, type Target } from "../../core/identity.js";
import type { ResolvedConfig } from "../../config/resolve.js";
import { validateAgainstSchema } from "../../evidence/schema.js";
import { DESCRIBE_SCHEMA } from "../describe-schema.js";
import { captureIo } from "../io.test-support.js";
import { describeCommand, stageDescription, type DescribeDeps, type DescribedApp } from "./describe.js";

/** Every Hono router a stage runtime assembles, in creation order. */
const assembled: Hono[] = [];
vi.mock("../../targets/stage.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../targets/stage.js")>();
  return {
    ...original,
    assembleStage: (...args: Parameters<typeof original.assembleStage>) => {
      const hono = original.assembleStage(...args);
      assembled.push(hono as unknown as Hono);
      return hono;
    },
  };
});

const { createLocalWorker } = await import("../../targets/local/public.js");
const { createCloudflareWorker, createAuthMock } = await import("../../targets/cloudflare/public.js");

const ok = () => new Response("ok");
type Mode = "cloudflare" | "app" | "none";

function app(mode: Mode) {
  return defineApp({
    name: "drift",
    config: {},
    secrets: [],
    tables: {},
    auth: mode,
    routes: (api) => {
      api.get("/notes", ok);
      api.post("/notes", ok);
      api.put("/notes/:id", ok);
      api.patch("/notes/:id", ok);
      api.delete("/notes/:id", ok);
      api.all("/any", ok);
      api.on(["GET", "POST"], "/both", ok);
      api.get(
        "/guarded",
        async (_c, next) => {
          await next();
        },
        ok,
      );
      api.get("/files/*", ok);
    },
    pages: (pages) => {
      pages.get("/status", ok);
      pages.get("/reports/:id", ok);
    },
  });
}

const resolved = (target: Target, stage: string): ResolvedConfig => ({ deployment: createDeployment({ app: "drift", stage, target }), values: {}, secrets: [] });

/** The routes (not middleware) of the router the stage runtime builds for this app, target and stage. */
function servedRoutes(mode: Mode, target: Target, stage: string): string[] {
  const before = assembled.length;
  const defined = app(mode);
  if (target === "local") createLocalWorker(defined, resolved(target, stage));
  else createCloudflareWorker(defined, resolved(target, stage), stage.startsWith("test-") ? { mock: createAuthMock } : {});
  expect(assembled.length, "the runtime assembled one router").toBe(before + 1);
  const hono = assembled[assembled.length - 1]!;
  // `ALL /api` and `ALL /api/*` are the router's own catch-alls that answer HTTP.NOT_FOUND for an
  // unclaimed API path (core/assemble.ts), not routes.
  return [...new Set(inspectRoutes(hono).filter((r) => !r.isMiddleware).map((r) => `${r.method} ${r.path}`))].filter((r) => r !== "ALL /api" && r !== "ALL /api/*").sort();
}

function described(mode: Mode, target: Target, stage: string) {
  return stageDescription({ definition: app(mode).definition as unknown as DescribedApp, deployment: createDeployment({ app: "drift", target, stage }), framework: {} });
}

const STAGES: readonly (readonly [Target, string])[] = [
  ["local", "local"],
  ["cloudflare", "test-drift"],
  ["cloudflare", "prod"],
];

describe("PL-31 evaluation: the described routes are the routes the stage runtime serves (DEC-0966, DEC-0967)", () => {
  for (const mode of ["cloudflare", "app", "none"] as const) {
    for (const [target, stage] of STAGES) {
      it(`${mode} sign-in, ${target}/${stage}: framework routes and app routes together are exactly the runtime's routes`, () => {
        const d = described(mode, target, stage);
        const listed = [...d.frameworkRoutes.map((r) => `${r.method} ${r.path}`), ...d.routes.map((r) => `${r.method} ${r.path}`)];
        expect(new Set(listed).size, "no route is listed twice").toBe(listed.length);
        expect([...listed].sort()).toEqual(servedRoutes(mode, target, stage));
      });

      it(`${mode} sign-in, ${target}/${stage}: every framework route lies in a reserved prefix, and no app route does`, () => {
        const d = described(mode, target, stage);
        const prefixes = d.reservedPaths.map((p) => {
          expect(p.endsWith("/*"), p).toBe(true);
          return p.slice(0, -1);
        });
        const inReserved = (path: string) => prefixes.some((p) => path.startsWith(p));
        for (const r of d.frameworkRoutes) expect(inReserved(r.path), `${r.method} ${r.path}`).toBe(true);
        for (const r of d.routes) expect(inReserved(r.path), `${r.method} ${r.path}`).toBe(false);
        // The runtime serves nothing else inside a reserved prefix.
        const framework = new Set(d.frameworkRoutes.map((r) => `${r.method} ${r.path}`));
        for (const served of servedRoutes(mode, target, stage)) {
          const path = served.slice(served.indexOf(" ") + 1);
          if (inReserved(path)) expect(framework.has(served), `${served} is served but not described`).toBe(true);
        }
      });
    }
  }
});

describe("PL-31 evaluation: secrets the stage needs (DEC-0937, DEC-0966)", () => {
  it("a cloud stage of an app with no sign-in lists no session key: deploy generates none and the runtime reads none", () => {
    for (const stage of ["prod", "test-drift"]) {
      const d = described("none", "cloudflare", stage);
      expect(d.secrets.map((s) => s.name), stage).not.toContain("frameworkSessionKey");
    }
  });

  it("a cloud stage of an app with sign-in lists the session key, not checked", () => {
    for (const mode of ["cloudflare", "app"] as const) {
      expect(described(mode, "cloudflare", "prod").secrets).toContainEqual({ name: "frameworkSessionKey", kind: "framework", state: "not-checked" });
    }
  });
});

const VALUES = JSON.stringify({ values: {}, framework: {} });
const PROXY_PASSWORD = "pr0xyPassw0rd-describe-eval";
const DEV_VALUE = "devVarsValue-describe-eval-0123456789";

function deps(over: Partial<DescribeDeps> & { files?: Record<string, string | undefined> } = {}): DescribeDeps {
  const files = over.files ?? { "config/local.json": VALUES, "config/cloudflare/prod.json": VALUES, "config/cloudflare/test.json": VALUES };
  return {
    loadApp: async () => app("cloudflare").definition as unknown as DescribedApp,
    readFile: () => (path) => files[path],
    devServer: () => undefined,
    deployedOrigin: () => undefined,
    localSecrets: async () => new Set(),
    accountId: undefined,
    ...over,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PL-31 evaluation: every exit path, human and --json (DEC-0968, CLI-REQ-003, CLI-REQ-004)", () => {
  const cases: readonly { name: string; args: string[]; deps: DescribeDeps; exit: number; status: string; reason?: string }[] = [
    { name: "local", args: ["--target", "local"], deps: deps(), exit: 0, status: "ok" },
    { name: "test stage", args: ["--target", "cloudflare", "--stage", "test-x"], deps: deps(), exit: 0, status: "ok" },
    { name: "production stage", args: ["--target", "cloudflare", "--stage", "prod"], deps: deps({ deployedOrigin: () => "https://drift-prod.sub.workers.dev" }), exit: 0, status: "ok" },
    { name: "no values file", args: ["--target", "cloudflare", "--stage", "other"], deps: deps(), exit: 1, status: "failed", reason: "build-failed" },
    { name: "values file not JSON", args: ["--target", "cloudflare", "--stage", "prod"], deps: deps({ files: { "config/cloudflare/prod.json": "{ values: " } }), exit: 1, status: "failed", reason: "build-failed" },
    { name: "values file with an undeclared key", args: ["--target", "cloudflare", "--stage", "prod"], deps: deps({ files: { "config/cloudflare/prod.json": JSON.stringify({ values: { nope: 1 }, framework: {} }) } }), exit: 1, status: "failed", reason: "build-failed" },
    { name: "local values file with domains", args: ["--target", "local"], deps: deps({ files: { "config/local.json": JSON.stringify({ values: {}, framework: { domains: { hostnames: ["a.example.com"], canonical: "a.example.com" } } }) } }), exit: 1, status: "failed", reason: "build-failed" },
    { name: "no target", args: [], deps: deps(), exit: 2, status: "usage-error", reason: "usage" },
    { name: "unknown option", args: ["--target", "local", "--verbose"], deps: deps(), exit: 2, status: "usage-error", reason: "usage" },
    { name: "bad stage name", args: ["--target", "cloudflare", "--stage", "../x"], deps: deps(), exit: 2, status: "usage-error", reason: "usage" },
  ];

  for (const c of cases) {
    it(`${c.name}: exit ${String(c.exit)}; --json prints one valid ${c.status} object and nothing else on stdout`, async () => {
      const human = captureIo();
      expect(await describeCommand(c.deps)(c.args, human)).toBe(c.exit);
      const json = captureIo();
      expect(await describeCommand(c.deps)([...c.args, "--json"], json)).toBe(c.exit);
      const lines = json.out.split("\n").filter((l) => l !== "");
      expect(lines, json.out).toHaveLength(1);
      const outcome = JSON.parse(lines[0]!) as Record<string, unknown>;
      expect(validateAgainstSchema(DESCRIBE_SCHEMA, outcome)).toEqual([]);
      expect(outcome).toMatchObject({ command: "describe", status: c.status, exitCode: c.exit, ...(c.reason === undefined ? {} : { reason: c.reason }) });
      if (c.exit === 0) expect(outcome.description).toBeDefined();
      else expect(outcome.description).toBeUndefined();
    });
  }

  it("never sends a request on any path: no fetch, whatever the stage", async () => {
    const fetch = vi.fn(async () => new Response(""));
    vi.stubGlobal("fetch", fetch);
    for (const c of cases) await describeCommand(c.deps)([...c.args, "--json"], captureIo());
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never prints a .dev.vars value or a proxy password it was not asked for, on any stream", async () => {
    // The local secrets dependency yields only names; a description built while the process holds a
    // proxy with credentials and secret-looking values prints none of them.
    vi.stubEnv("HTTPS_PROXY", `http://user:${PROXY_PASSWORD}@127.0.0.1:9`);
    vi.stubEnv("SECRET_API_KEY", DEV_VALUE);
    try {
      for (const args of [["--target", "local"], ["--target", "local", "--json"], ["--target", "cloudflare", "--stage", "prod", "--json"]]) {
        const io = captureIo();
        await describeCommand(deps({ localSecrets: async () => new Set(["SECRET_API_KEY"]) }))(args, io);
        for (const text of [io.out, io.err]) {
          expect(text).not.toContain(PROXY_PASSWORD);
          expect(text).not.toContain(DEV_VALUE);
        }
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
