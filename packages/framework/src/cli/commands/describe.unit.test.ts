/**
 * `describe --target <t> --stage <s> [--json]` (PL-31; cli.md `describe`; DEC-0966…DEC-0969): a
 * stage's contract from the app's code, its values file and this checkout's records, with no
 * request sent.
 *
 * Edge cases (resources/edge-cases.md), listed before writing:
 * - options: no target, an unknown target, no stage on a cloud, `local` with and without
 *   `--stage local`, `local` with another stage, a stage name breaking the rule, an extra argument,
 *   `--json` with a usage mistake;
 * - stage kinds: local, a `test-` stage, a production stage; every sign-in mode on each;
 * - origin: dev server running or not; a deploy record or none; custom domains declared with and
 *   without a record, and a record naming another origin than the declared canonical one;
 * - headers: defaults only; app patterns that set, remove and replace the policy; the storage
 *   origin with and without an account ID;
 * - schedules: none, local (on demand), a stage override, a job turned off;
 * - secrets: app, generated and framework kinds; local set and missing; a cloud stage (not checked,
 *   no live call); never a value;
 * - fallback: default, `false`, include/exclude lists;
 * - failures: the app does not load, the values file is missing; `--json` on each exit path.
 * Not applicable: paging, time, concurrency (one read of local files).
 */
import { readFileSync } from "node:fs";
import type { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import { createDeployment } from "../../core/identity.js";
import { FrameworkError } from "../../core/errors.js";
import { validateAgainstSchema } from "../../evidence/schema.js";
import { DESCRIBE_SCHEMA } from "../describe-schema.js";
import { captureIo } from "../io.test-support.js";
import { describeCommand, frameworkRoutes, stageDescription, type DescribeDeps, type DescribedApp } from "./describe.js";

const ok = () => new Response("ok");

const APP: DescribedApp = {
  name: "notes",
  config: {},
  secrets: ["apiKey", { name: "webhookKey", generate: { bytes: 32 } }],
  tables: {},
  routes: (api: Hono) => {
    api.get("/notes", ok);
    api.post("/notes", ok);
  },
  pages: (app: Hono) => {
    app.get("/help", ok);
  },
  headers: { "/*": { "X-Robots-Tag": "noindex" }, "/reports/*": { "Referrer-Policy": "same-origin", "X-Content-Type-Options": null } },
  schedules: { cleanup: { cron: "0 3 * * mon", run: () => undefined }, report: { cron: "*/5 * * * *", run: () => undefined } },
} as unknown as DescribedApp;

const VALUES = (framework: Record<string, unknown> = {}) => JSON.stringify({ values: {}, framework });

function deps(over: Partial<DescribeDeps> & { files?: Record<string, string> } = {}): DescribeDeps {
  const files = over.files ?? { "config/local.json": VALUES(), "config/cloudflare/prod.json": VALUES(), "config/cloudflare/test.json": VALUES() };
  return {
    loadApp: async () => APP,
    readFile: () => (path) => files[path],
    devServer: () => undefined,
    deployedOrigin: () => undefined,
    localSecrets: async () => new Set(),
    accountId: undefined,
    ...over,
  };
}

const describeFor = (target: "local" | "cloudflare", stage: string, over: Partial<Parameters<typeof stageDescription>[0]> = {}) =>
  stageDescription({ definition: APP, deployment: createDeployment({ app: "notes", target, stage }), framework: {}, ...over });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PL-31: the framework's own routes and reserved paths (DEC-0967)", () => {
  const paths = (mode: "cloudflare" | "app" | "none", target: "local" | "cloudflare", stage: string) =>
    frameworkRoutes(mode, createDeployment({ app: "notes", target, stage })).map((r) => `${r.method} ${r.path}`);

  it("a production stage: health, and the sign-in routes of its mode only", () => {
    expect(paths("cloudflare", "cloudflare", "prod")).toEqual(["GET /api/__framework/health", "GET /api/auth/login", "GET /api/auth/callback", "POST /api/auth/logout", "GET /api/auth/me"]);
    expect(paths("app", "cloudflare", "prod")).toEqual(["GET /api/__framework/health", "POST /api/auth/logout", "GET /api/auth/me"]);
    expect(paths("none", "cloudflare", "prod")).toEqual(["GET /api/__framework/health"]);
  });

  it("a test stage adds the mock sign-in, except with no sign-in", () => {
    expect(paths("cloudflare", "cloudflare", "test-a")).toContain("POST /api/auth/mock-login");
    expect(paths("app", "cloudflare", "test-a")).toContain("POST /api/auth/mock-login");
    expect(paths("none", "cloudflare", "test-a")).toEqual(["GET /api/__framework/health"]);
  });

  it("locally: the mock, file transfers, test controls and the schedule trigger", () => {
    expect(paths("cloudflare", "local", "local")).toEqual([
      "GET /api/__framework/health",
      "GET /api/auth/login",
      "GET /api/auth/callback",
      "POST /api/auth/logout",
      "POST /api/auth/mock-login",
      "GET /api/auth/me",
      "PUT /api/__framework/files/:token",
      "GET /api/__framework/files/:token",
      "GET /api/__framework/test/clock",
      "POST /api/__framework/test/clock",
      "POST /api/__framework/test/reset",
      "POST /api/__framework/schedules/:name",
    ]);
    expect(paths("none", "local", "local")).not.toContain("POST /api/auth/mock-login");
  });

  it("reserved paths follow the sign-in mode", () => {
    expect(describeFor("cloudflare", "prod").reservedPaths).toEqual(["/api/auth/*", "/api/__framework/*"]);
    expect(describeFor("cloudflare", "prod", { definition: { ...APP, auth: "app" } as DescribedApp }).reservedPaths).toEqual(["/api/auth/*", "/api/__framework/*"]);
    expect(describeFor("cloudflare", "prod", { definition: { ...APP, auth: "none" } as DescribedApp }).reservedPaths).toEqual(["/api/__framework/*"]);
  });
});

describe("PL-31: the stage description (DEC-0966)", () => {
  it(tag("CLI-AC-016", "lists the app's API and page routes, its sign-in mode and the stage kind"), () => {
    const d = describeFor("cloudflare", "prod");
    expect(d.routes).toEqual([
      { method: "GET", path: "/api/notes", kind: "api" },
      { method: "POST", path: "/api/notes", kind: "api" },
      { method: "GET", path: "/help", kind: "page" },
    ]);
    expect(d.auth).toBe("cloudflare");
    expect(d.stageKind).toBe("production");
    expect(describeFor("cloudflare", "test-a").stageKind).toBe("test");
    expect(describeFor("local", "local").stageKind).toBe("local");
  });

  it("headers: the report-only default policy, the other defaults, and the app's patterns in order", () => {
    const d = describeFor("local", "local");
    expect(d.headers.csp).toBe("report-only");
    expect(d.headers.defaults.map((h) => h.name)).toEqual(["Content-Security-Policy-Report-Only", "X-Content-Type-Options", "Referrer-Policy"]);
    expect(d.headers.defaults[0]?.value).toContain("frame-ancestors 'none'");
    expect(d.headers.defaults[0]?.value).not.toContain("r2.cloudflarestorage.com");
    expect(d.headers.app).toEqual([
      { pattern: "/*", set: [{ name: "X-Robots-Tag", value: "noindex" }], removed: [] },
      { pattern: "/reports/*", set: [{ name: "Referrer-Policy", value: "same-origin" }], removed: ["X-Content-Type-Options"] },
    ]);
  });

  it("headers on a cloud stage name its storage origin, or a placeholder without the account ID", () => {
    const withAccount = describeFor("cloudflare", "prod", { storage: "https://abc123.r2.cloudflarestorage.com" });
    expect(withAccount.headers.defaults[0]?.value).toContain("https://abc123.r2.cloudflarestorage.com");
    const without = describeFor("cloudflare", "prod");
    expect(without.headers.defaults[0]?.value).toContain("https://<account-id>.r2.cloudflarestorage.com");
    expect(without.notes.join("\n")).toContain("CLOUDFLARE_ACCOUNT_ID");
  });

  it("an app with no headers option lists the defaults only", () => {
    expect(describeFor("local", "local", { definition: { ...APP, headers: undefined } as unknown as DescribedApp }).headers.app).toEqual([]);
  });

  it("public origin: the dev server's locally, otherwise unknown with what to do", () => {
    const running = describeFor("local", "local", { origin: { value: "http://localhost:5179", source: "dev-server" } });
    expect(running.publicOrigin).toBe("http://localhost:5179");
    expect(running.originSource).toBe("dev-server");
    const stopped = describeFor("local", "local");
    expect(stopped.publicOrigin).toBeUndefined();
    expect(stopped.notes.join("\n")).toContain("npm run dev");
  });

  it("public origin on a cloud: the deploy record; with no record, the declared canonical domain; with neither, unknown", () => {
    expect(describeFor("cloudflare", "prod", { origin: { value: "https://notes-prod.sub.workers.dev", source: "deploy-record" } }).publicOrigin).toBe("https://notes-prod.sub.workers.dev");
    const domains = { hostnames: ["notes.example.com", "www.notes.example.com"], canonical: "notes.example.com" };
    const declared = describeFor("cloudflare", "prod", { framework: { domains } });
    expect(declared.publicOrigin).toBe("https://notes.example.com");
    expect(declared.originSource).toBe("values-file");
    expect(declared.domains).toEqual(domains);
    expect(declared.notes.join("\n")).toContain("no recorded deploy");
    const none = describeFor("cloudflare", "prod");
    expect(none.publicOrigin).toBeUndefined();
    expect(none.notes.join("\n")).toContain("npm run deploy -- --target cloudflare --stage prod");
  });

  it("notes a recorded origin that differs from the declared canonical domain", () => {
    const d = describeFor("cloudflare", "prod", {
      framework: { domains: { hostnames: ["notes.example.com"], canonical: "notes.example.com" } },
      origin: { value: "https://notes-prod.sub.workers.dev", source: "deploy-record" },
    });
    expect(d.publicOrigin).toBe("https://notes-prod.sub.workers.dev");
    expect(d.notes.join("\n")).toContain("https://notes.example.com");
  });

  it("schedules: on demand locally; on a cloud the stage's cron, or off", () => {
    expect(describeFor("local", "local").schedules).toEqual([
      { name: "cleanup", cron: "0 3 * * MON", state: "on-demand" },
      { name: "report", cron: "*/5 * * * *", state: "on-demand" },
    ]);
    expect(describeFor("cloudflare", "prod", { framework: { schedules: { cleanup: "0 4 * * *", report: "off" } } }).schedules).toEqual([
      { name: "cleanup", cron: "0 4 * * *", state: "on" },
      { name: "report", cron: "*/5 * * * *", state: "off" },
    ]);
    expect(describeFor("cloudflare", "prod", { definition: { ...APP, schedules: undefined } as unknown as DescribedApp }).schedules).toEqual([]);
  });

  it("secrets: names, kinds and states; locally from .dev.vars, on a cloud not checked", () => {
    const local = describeFor("local", "local", { secretsSet: new Set(["apiKey", "frameworkSessionKey"]) });
    expect(local.secrets).toEqual([
      { name: "apiKey", kind: "app", state: "set" },
      { name: "webhookKey", kind: "generated", state: "missing" },
      { name: "frameworkSessionKey", kind: "framework", state: "set" },
      { name: "frameworkLocalTicketKey", kind: "framework", state: "missing" },
    ]);
    const cloud = describeFor("cloudflare", "prod");
    expect(cloud.secrets).toEqual([
      { name: "apiKey", kind: "app", state: "not-checked" },
      { name: "webhookKey", kind: "generated", state: "not-checked" },
      { name: "frameworkSessionKey", kind: "framework", state: "not-checked" },
    ]);
    expect(cloud.notes.join("\n")).toContain("npm run secrets -- list --target cloudflare --stage prod");
  });

  it("fallback: the default rule, the app's lists, or none", () => {
    expect(describeFor("local", "local").fallback).toEqual({ mode: "navigations", include: [], exclude: [] });
    expect(describeFor("local", "local", { definition: { ...APP, fallback: { include: ["/docs/*"], exclude: ["/raw/*"] } } as DescribedApp }).fallback).toEqual({ mode: "navigations", include: ["/docs/*"], exclude: ["/raw/*"] });
    expect(describeFor("local", "local", { definition: { ...APP, fallback: false } as DescribedApp }).fallback).toEqual({ mode: "off", include: [], exclude: [] });
  });

  it("embeds exactly the contract file docs/contracts/schemas/stage-description.schema.json", () => {
    expect(DESCRIBE_SCHEMA).toEqual(JSON.parse(readFileSync(new URL("../../../../../docs/contracts/schemas/stage-description.schema.json", import.meta.url), "utf8")));
  });

  it("validates against the stage description schema", () => {
    const d = describeFor("cloudflare", "test-a", { framework: { domains: { hostnames: ["a.example.com"], canonical: "a.example.com" } } });
    const outcome = { schema: "prototype-framework/command-outcome/1", command: "describe", status: "ok", exitCode: 0, target: "cloudflare", stage: "test-a", description: d };
    expect(validateAgainstSchema(DESCRIBE_SCHEMA, outcome)).toEqual([]);
  });
});

describe("PL-31: the describe command (DEC-0966, DEC-0968)", () => {
  it("usage mistakes exit 2", async () => {
    for (const args of [[], ["--target", "aws", "--stage", "prod"], ["--target", "cloudflare"], ["--target", "local", "--stage", "prod"], ["--target", "cloudflare", "--stage", "Prod!"], ["extra", "--target", "local"]]) {
      const io = captureIo();
      expect(await describeCommand(deps())(args, io), args.join(" ")).toBe(2);
      expect(io.out).toBe("");
      expect(io.err).toMatch(/^describe: /);
    }
  });

  it("with --json, a usage mistake is one usage-error outcome on stdout", async () => {
    const io = captureIo();
    expect(await describeCommand(deps())(["--json", "--target", "cloudflare"], io)).toBe(2);
    const outcome = JSON.parse(io.out) as Record<string, unknown>;
    expect(outcome).toMatchObject({ command: "describe", status: "usage-error", exitCode: 2, reason: "usage" });
    expect(validateAgainstSchema(DESCRIBE_SCHEMA, outcome)).toEqual([]);
  });

  it(tag("CLI-AC-016", "describes a local stage: target local alone or with --stage local, with no dev server running"), async () => {
    for (const args of [["--target", "local"], ["--target", "local", "--stage", "local"]]) {
      const io = captureIo();
      expect(await describeCommand(deps())(args, io)).toBe(0);
      expect(io.out).toContain("describe: app notes, target local, stage local (local stage)");
      expect(io.out).toContain("public origin: unknown");
      expect(io.out).toContain("GET    /api/notes");
      expect(io.out).toContain("GET    /help  (page)");
      expect(io.out).toContain("POST   /api/__framework/test/reset");
    }
  });

  it("describes a production stage from its deploy record, sending no request", async () => {
    const fetch = vi.fn(async () => new Response(""));
    vi.stubGlobal("fetch", fetch);
    const io = captureIo();
    const asked: string[] = [];
    const code = await describeCommand(
      deps({
        deployedOrigin: (_dir, target, stage) => {
          asked.push(`${target}/${stage}`);
          return "https://notes-prod.sub.workers.dev";
        },
        accountId: "abc123",
      }),
    )(["--target", "cloudflare", "--stage", "prod"], io);
    expect(code).toBe(0);
    expect(asked).toEqual(["cloudflare/prod"]);
    expect(fetch).not.toHaveBeenCalled();
    expect(io.out).toContain("public origin: https://notes-prod.sub.workers.dev (from the last deploy from this checkout)");
    expect(io.out).toContain("sign-in: cloudflare");
    expect(io.out).toContain("reserved paths: /api/auth/*, /api/__framework/*");
    expect(io.out).toContain("Content-Security-Policy-Report-Only: default-src 'self'; connect-src 'self' https://abc123.r2.cloudflarestorage.com");
    expect(io.out).toContain("/reports/*: Referrer-Policy: same-origin; X-Content-Type-Options removed");
    expect(io.out).toContain("cleanup  0 3 * * MON  on");
    expect(io.out).toContain("apiKey");
    expect(io.out).not.toContain("POST   /api/auth/mock-login");
  });

  it(tag("CLI-AC-016", "--json prints one outcome object with the description, the human text going to stderr"), async () => {
    const io = captureIo();
    const code = await describeCommand(deps({ files: { "config/cloudflare/test.json": VALUES({ domains: { hostnames: ["t.example.com"], canonical: "t.example.com" } }) } }))(["--target", "cloudflare", "--stage", "test-a", "--json"], io);
    expect(code).toBe(0);
    const lines = io.out.split("\n").filter((l) => l !== "");
    expect(lines).toHaveLength(1);
    const outcome = JSON.parse(lines[0]!) as { description: { publicOrigin: string; frameworkRoutes: { path: string }[] } };
    expect(validateAgainstSchema(DESCRIBE_SCHEMA, outcome)).toEqual([]);
    expect(outcome).toMatchObject({ schema: "prototype-framework/command-outcome/1", command: "describe", status: "ok", exitCode: 0, target: "cloudflare", stage: "test-a" });
    expect(outcome.description.publicOrigin).toBe("https://t.example.com");
    expect(outcome.description.frameworkRoutes.map((r) => r.path)).toContain("/api/auth/mock-login");
    expect(io.err).toContain("describe: app notes, target cloudflare, stage test-a (test stage)");
  });

  it("an app that does not load exits 1; with --json the outcome says build-failed", async () => {
    const failing = deps({
      loadApp: async () => {
        throw new FrameworkError("CORE.MISCONFIGURED", "the app's entry module src/app.ts was not found in /app");
      },
    });
    const io = captureIo();
    expect(await describeCommand(failing)(["--target", "local"], io)).toBe(1);
    expect(io.err).toContain("describe failed: the app's entry module src/app.ts was not found");
    const json = captureIo();
    expect(await describeCommand(failing)(["--target", "local", "--json"], json)).toBe(1);
    const outcome = JSON.parse(json.out) as Record<string, unknown>;
    expect(outcome).toMatchObject({ command: "describe", status: "failed", exitCode: 1, reason: "build-failed" });
    expect(validateAgainstSchema(DESCRIBE_SCHEMA, outcome)).toEqual([]);
  });

  it("a production stage without its values file exits 1, naming the file", async () => {
    const io = captureIo();
    expect(await describeCommand(deps({ files: {} }))(["--target", "cloudflare", "--stage", "prod"], io)).toBe(1);
    expect(io.err).toContain("config/cloudflare/prod.json is missing");
  });

  it("an app route inside a reserved prefix exits 1, as the build would", async () => {
    const bad = { ...APP, routes: (api: Hono) => api.get("/auth/extra", ok) } as unknown as DescribedApp;
    const io = captureIo();
    expect(await describeCommand(deps({ loadApp: async () => bad }))(["--target", "local"], io)).toBe(1);
    expect(io.err).toContain("/api/auth/");
  });

  it("prints secret names and states, never a value", async () => {
    const io = captureIo();
    // The dependency yields the .dev.vars locations holding a value, never the values.
    expect(await describeCommand(deps({ localSecrets: async () => new Set(["SECRET_API_KEY"]) }))(["--target", "local", "--json"], io)).toBe(0);
    const outcome = JSON.parse(io.out) as { description: { secrets: { name: string; state: string }[] } };
    expect(outcome.description.secrets.find((s) => s.name === "apiKey")?.state).toBe("set");
    for (const s of outcome.description.secrets) expect(Object.keys(s).sort()).toEqual(["kind", "name", "state"]);
  });
});
