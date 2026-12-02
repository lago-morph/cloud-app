/**
 * CLI-AC-015: `describe` on a built reference app (PL-31; cli.md `describe`; DEC-0966…DEC-0969).
 * Locally: the package binary on a scratch copy of apps/reference, with the real app loader (esbuild), the
 * real values files, real `.dev.vars` and real deploy records (written as `deploy` writes them).
 * The routes and headers are checked against the reference app's own route list (ROUTES.md), not
 * against the implementation. On a cloud: `describe` in apps/reference, which the harness deployed
 * the run's test stage from, against that stage.
 *
 * Edge cases (resources/edge-cases.md): local with no dev server; a `test-` stage with a recorded
 * deploy; a production stage with no record; a production stage declaring custom domains and no
 * record; sign-in mode `none` (a copy with `auth-mode.ts` replaced); a secret set locally with a
 * value that must never be printed; an app the build refuses (exit 1); a missing values file.
 * Not applicable: concurrency, paging, time.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cli, scratchCopy, type CommandResult, type ScratchApp } from "../core/support/processes.js";
import { isLocal, REFERENCE_DIR, runDeployment, uniqueValue } from "../core/support/repo.js";
import { tag, target } from "../../harness/index.js";
import { recordDeployOutput } from "../../../../packages/framework/src/cli/commands/smoke.js";
import { DESCRIBE_SCHEMA } from "../../../../packages/framework/src/cli/describe-schema.js";
import { validateAgainstSchema } from "../../../../packages/framework/src/evidence/schema.js";
import type { StageDescription } from "../../../../packages/framework/src/cli/commands/describe.js";

const MS = 180_000;
/** No Cloudflare settings from the operator's environment or home; a made-up account ID for the storage origin. */
const ENV = { CLOUDFLARE_API_TOKEN: "", CLOUDFLARE_ACCOUNT_ID: "0123abcd", CLOUDFLARE_SECRETS_FILE: "/nonexistent/describe-integration/cloudflare" };

interface Outcome {
  readonly status: string;
  readonly exitCode: number;
  readonly reason?: string;
  readonly message?: string;
  readonly description?: StageDescription;
}

/** The one outcome line `--json` prints on stdout (the helper interleaves stdout and stderr). */
function outcomeOf(r: CommandResult): Outcome {
  const lines = r.output.split("\n").filter((l) => l.startsWith('{"schema":"prototype-framework/command-outcome/1"'));
  expect(lines, r.output).toHaveLength(1);
  const value = JSON.parse(lines[0]!) as Outcome;
  expect(validateAgainstSchema(DESCRIBE_SCHEMA, value), lines[0]).toEqual([]);
  return value;
}

const describeJson = (dir: string, args: readonly string[]): Promise<CommandResult> => cli(["describe", ...args, "--json"], { cwd: dir, timeoutMs: MS, env: ENV });

/** ROUTES.md's concrete routes (`METHOD /path`, no placeholder), as mounted: API tables under /api, the page table as written. */
function documentedRoutes(): { method: string; path: string }[] {
  const text = readFileSync(join(REFERENCE_DIR, "ROUTES.md"), "utf8");
  const out: { method: string; path: string }[] = [];
  let pages = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) pages = /outside `\/api`/.test(line);
    const m = /^\| `(GET|POST|PUT|PATCH|DELETE) (\/[^`?<\s]*)(\?[^`]*)?` \|/.exec(line);
    if (m === null) continue;
    out.push({ method: m[1]!, path: pages ? m[2]! : `/api${m[2]!}` });
  }
  return out;
}

describe.runIf(isLocal())("CLI: describe, locally on a copy of the reference app (PL-31)", () => {
  let copy: ScratchApp;
  const secretValue = uniqueValue("describeSecret");

  beforeAll(async () => {
    copy = await scratchCopy(REFERENCE_DIR, "describe");
    const set = await cli(["secrets", "set", "apiKey", "--target", "local", "--stage", "local"], { cwd: copy.dir, stdin: `${secretValue}\n`, timeoutMs: MS, env: ENV });
    expect(set.status, set.output).toBe(0);
  }, MS);

  afterAll(async () => {
    await copy.remove();
  });

  it(tag("CLI-AC-015", "local, no dev server: every documented route, the documented headers, jobs on demand, secrets by state, never a value"), async () => {
    const r = await describeJson(copy.dir, ["--target", "local"]);
    expect(r.status, r.output).toBe(0);
    expect(r.output).not.toContain(secretValue);
    const d = outcomeOf(r).description!;
    expect(d).toMatchObject({ app: "reference", target: "local", stage: "local", stageKind: "local", auth: "cloudflare" });
    expect(d.publicOrigin).toBeUndefined();
    const listed = d.routes.map((x) => `${x.method} ${x.path}`);
    const documented = documentedRoutes();
    expect(documented.length).toBeGreaterThan(20);
    for (const x of documented) expect(listed, `${x.method} ${x.path} (ROUTES.md)`).toContain(`${x.method} ${x.path}`);
    expect(d.routes.find((x) => x.path === "/status")?.kind).toBe("page");
    expect(d.headers.app).toEqual([
      { pattern: "/*", set: [{ name: "X-Robots-Tag", value: "noindex" }], removed: [] },
      { pattern: "/status", set: [{ name: "Referrer-Policy", value: "no-referrer" }], removed: [] },
      { pattern: "/reports/*", set: [{ name: "Referrer-Policy", value: "same-origin" }], removed: ["X-Content-Type-Options"] },
    ]);
    expect(d.headers.csp).toBe("report-only");
    expect(d.schedules.map((s) => `${s.name} ${s.state}`)).toEqual(["heartbeat on-demand", "refFail on-demand"]);
    expect(d.secrets.find((s) => s.name === "apiKey")).toEqual({ name: "apiKey", kind: "app", state: "set" });
    expect(d.secrets.find((s) => s.name === "signingKey")).toEqual({ name: "signingKey", kind: "generated", state: "missing" });
    expect(d.frameworkRoutes.map((x) => `${x.method} ${x.path}`)).toContain("POST /api/__framework/test/reset");
  });

  it(tag("CLI-AC-015", "a test stage with a recorded deploy: its origin, the mock sign-in, the values file's crons, the account's storage origin"), async () => {
    recordDeployOutput(copy.dir, "cloudflare", "test-desc", "https://reference-test-desc.example-sub.workers.dev");
    const d = outcomeOf(await describeJson(copy.dir, ["--target", "cloudflare", "--stage", "test-desc"])).description!;
    expect(d).toMatchObject({ stageKind: "test", publicOrigin: "https://reference-test-desc.example-sub.workers.dev", originSource: "deploy-record" });
    expect(d.frameworkRoutes.map((x) => `${x.method} ${x.path}`)).toContain("POST /api/auth/mock-login");
    expect(d.frameworkRoutes.map((x) => x.path)).not.toContain("/api/__framework/test/reset");
    expect(d.schedules).toEqual([
      { name: "heartbeat", cron: "* * * * *", state: "on" },
      { name: "refFail", cron: "0 0 1 1 *", state: "off" },
    ]);
    expect(d.headers.defaults[0]?.value).toContain("https://0123abcd.r2.cloudflarestorage.com");
    expect(d.secrets.every((s) => s.state === "not-checked")).toBe(true);
  });

  it("a production stage with no record: origin unknown, no mock sign-in; with custom domains, the canonical one", async () => {
    const plain = outcomeOf(await describeJson(copy.dir, ["--target", "cloudflare", "--stage", "prodcheck"])).description!;
    expect(plain.stageKind).toBe("production");
    expect(plain.publicOrigin).toBeUndefined();
    expect(plain.frameworkRoutes.map((x) => x.path)).not.toContain("/api/auth/mock-login");
    expect(plain.notes.join("\n")).toContain("no recorded deploy of stage prodcheck");

    const values = JSON.parse(await copy.read("config/cloudflare/prodcheck.json")) as { values: unknown; framework?: Record<string, unknown> };
    await copy.write("config/cloudflare/proddom.json", JSON.stringify({ ...values, framework: { ...(values.framework ?? {}), domains: { hostnames: ["app.example.com", "www.example.com"], canonical: "app.example.com" } } }));
    const withDomains = outcomeOf(await describeJson(copy.dir, ["--target", "cloudflare", "--stage", "proddom"])).description!;
    expect(withDomains).toMatchObject({ publicOrigin: "https://app.example.com", originSource: "values-file", domains: { hostnames: ["app.example.com", "www.example.com"], canonical: "app.example.com" } });
  });

  it("sign-in mode none: only /api/__framework/* is reserved and no sign-in route is listed", async () => {
    const none = await scratchCopy(REFERENCE_DIR, "describe-none");
    try {
      const mode = await none.read("src/server/auth-mode.ts");
      await none.write("src/server/auth-mode.ts", mode.replace('AUTH_MODE: AuthMode = "cloudflare"', 'AUTH_MODE: AuthMode = "none"'));
      const d = outcomeOf(await describeJson(none.dir, ["--target", "local"])).description!;
      expect(d.auth).toBe("none");
      expect(d.reservedPaths).toEqual(["/api/__framework/*"]);
      expect(d.frameworkRoutes.filter((x) => x.path.startsWith("/api/auth/"))).toEqual([]);
    } finally {
      await none.remove();
    }
  });

  it("an app the build refuses and a missing values file exit 1 with build-failed", async () => {
    const missing = await describeJson(copy.dir, ["--target", "cloudflare", "--stage", "nosuchstage"]);
    expect(missing.status).toBe(1);
    expect(outcomeOf(missing)).toMatchObject({ status: "failed", reason: "build-failed" });
    expect(missing.output).toContain("config/cloudflare/nosuchstage.json is missing");

    const bad = await scratchCopy(REFERENCE_DIR, "describe-bad");
    try {
      const app = await bad.read("src/app.ts");
      await bad.write("src/app.ts", app.replace("refRoutes(api);", 'refRoutes(api);\n    api.get("/__framework/mine", (c) => c.text("x"));'));
      const r = await describeJson(bad.dir, ["--target", "local"]);
      expect(r.status, r.output).toBe(1);
      expect(outcomeOf(r)).toMatchObject({ status: "failed", reason: "build-failed" });
      expect(r.output).toContain("/api/__framework/");
    } finally {
      await bad.remove();
    }
  });
});

describe.runIf(!isLocal())("CLI: describe, on the run's deployed reference test stage (PL-31)", () => {
  it(
    tag("CLI-AC-015", "on the cloud, describe in the app that deployed the run's test stage gives its public origin, the mock sign-in and the values file's crons, and the stage answers on that origin"),
    async () => {
      const run = runDeployment();
      // The harness deployed the reference app from apps/reference, so its deploy record is there.
      const r = await cli(["describe", "--target", run.target, "--stage", run.stage, "--json"], { cwd: REFERENCE_DIR, timeoutMs: MS });
      expect(r.status, r.output).toBe(0);
      const d = outcomeOf(r).description!;
      const origin = target().baseUrl.replace(/\/$/, "");
      expect(d).toMatchObject({ app: "reference", stageKind: "test", publicOrigin: origin, originSource: "deploy-record" });
      expect(d.frameworkRoutes.map((x) => `${x.method} ${x.path}`)).toContain("POST /api/auth/mock-login");
      expect(d.schedules).toEqual([
        { name: "heartbeat", cron: "* * * * *", state: "on" },
        { name: "refFail", cron: "0 0 1 1 *", state: "off" },
      ]);
      expect(d.secrets.every((s) => s.state === "not-checked")).toBe(true);
      const health = await fetch(`${origin}/api/__framework/health`);
      expect(health.status).toBe(204);
    },
    MS,
  );
});
