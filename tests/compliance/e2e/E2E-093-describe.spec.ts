/**
 * E2E-093 — Describe a stage's contract with `describe` (docs/acceptance/e2e-scenarios.md; Where:
 * Local, cloud; PL-31, DEC-0966…DEC-0969). API-first: the CLI and HTTP requests, no browser.
 *
 * The operator flow: someone who does not read the source runs `describe --json` and checks the
 * running stage against what it says. Local part, on a copy of the reference app under `dev`:
 * 1. the description's public origin is the dev server's, every framework route it lists exists on
 *    the server (no request is the router's `HTTP.NOT_FOUND`), a reserved path it does not list is
 *    `HTTP.NOT_FOUND`, a listed page route answers, and the headers of real responses at several
 *    paths are exactly what the description's defaults and patterns give for those paths;
 * 2. with `dev` stopped, `describe` still describes the stage, its origin unknown, and says to start `dev`.
 * Expected errors: `--target local --stage prod` is a usage error (exit 2, a `usage-error` outcome);
 * a production stage with no values file exits 1 with `build-failed`.
 *
 * Cloud part, on the run's reference test stage (deployed by the harness from apps/reference): the
 * description's public origin is the stage's, its health route answers 204, the mock sign-in it
 * lists exists, and the headers of `/status` and `/reports/…` match it.
 *
 * Edge cases (resources/edge-cases.md): pattern order and removal (`/reports/*` removes a default),
 * an exact pattern (`/status`), a path no pattern matches (`/api/ref/config`); a reserved prefix with
 * an unlisted path; the dev server running and stopped. Access: every request is signed out and
 * sends no `Origin`, so no listed `POST` changes anything (the forgery check refuses it). Not
 * applicable: sizes, paging, time.
 */
import { tag, target } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { DESCRIBE_SCHEMA } from "../../../packages/framework/src/cli/describe-schema.js";
import type { StageDescription } from "../../../packages/framework/src/cli/commands/describe.js";
import { validateAgainstSchema } from "../../../packages/framework/src/evidence/schema.js";
import { copyApp, removeDir } from "./support/apps.js";
import { frameworkCli, REFERENCE_DIR, startDev, tail, type DevServer, type RunResult } from "./support/process.js";

const CLI_MS = 180_000;

interface Outcome {
  readonly status: string;
  readonly exitCode: number;
  readonly reason?: string;
  readonly description?: StageDescription;
}

/** The one outcome line `--json` prints on stdout (the runner interleaves stdout and stderr). */
function outcomeOf(r: RunResult): Outcome {
  const lines = r.output.split("\n").filter((l) => l.startsWith('{"schema":"prototype-framework/command-outcome/1"'));
  expect(lines, tail(r.output)).toHaveLength(1);
  const value = JSON.parse(lines[0] ?? "{}") as Outcome;
  expect(validateAgainstSchema(DESCRIBE_SCHEMA, value), lines[0]).toEqual([]);
  return value;
}

const describeJson = (dir: string, args: readonly string[]): Promise<RunResult> => frameworkCli(dir, ["describe", ...args, "--json"], { timeoutMs: CLI_MS });

/** The headers the description says a response at `path` carries (lower-case names): defaults, then matching patterns in order. */
function expectedHeaders(d: StageDescription, path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of d.headers.defaults) out[h.name.toLowerCase()] = h.value;
  for (const p of d.headers.app) {
    const matches = p.pattern.endsWith("/*") ? path.startsWith(p.pattern.slice(0, -1)) : path === p.pattern;
    if (!matches) continue;
    for (const h of p.set) out[h.name.toLowerCase()] = h.value;
    for (const name of p.removed) delete out[name.toLowerCase()];
  }
  return out;
}

/** Every header the description covers (defaults and the app's), lower-case. */
function coveredNames(d: StageDescription): string[] {
  return [...new Set([...d.headers.defaults.map((h) => h.name), ...d.headers.app.flatMap((p) => [...p.set.map((h) => h.name), ...p.removed])].map((n) => n.toLowerCase()))];
}

function checkHeaders(d: StageDescription, path: string, headers: Headers): void {
  const expected = expectedHeaders(d, path);
  const placeholder = Object.values(expected).some((v) => v.includes("<account-id>"));
  for (const name of coveredNames(d)) {
    const got = headers.get(name);
    if (expected[name] === undefined) expect(got, `${path}: ${name} is not sent`).toBeNull();
    else if (placeholder && expected[name].includes("<account-id>")) expect(got, `${path}: ${name}`).not.toBeNull();
    else expect(got, `${path}: ${name}`).toBe(expected[name]);
  }
}

/** A concrete path for a route pattern (`*` and `:param` filled in). */
const concrete = (pattern: string): string => pattern.replace(/\*$/, "x").replace(/:[A-Za-z]+/g, "heartbeat");

async function errorCode(response: Response): Promise<string | undefined> {
  const text = await response.text();
  try {
    return (JSON.parse(text) as { error?: { code?: string } }).error?.code;
  } catch {
    return undefined;
  }
}

if (target().target === "local") {
  test(tag("E2E-093", "describe on the local dev server: origin, framework routes, a page route and real headers match the description; dev stopped; usage and values-file errors"), async () => {
    test.setTimeout(20 * 60_000);
    const copy = copyApp(REFERENCE_DIR, "e2e093");
    let dev: DevServer | undefined;
    try {
      dev = await startDev(copy);
      const origin = dev.origin;

      // 1. The description of the running stage.
      const r = await describeJson(copy, ["--target", "local"]);
      expect(r.status, tail(r.output)).toBe(0);
      const d = outcomeOf(r).description;
      if (d === undefined) throw new Error("no description");
      expect(d.publicOrigin).toBe(origin);
      expect(d.originSource).toBe("dev-server");

      for (const route of d.frameworkRoutes) {
        const response = await fetch(`${origin}${concrete(route.path)}`, { method: route.method, redirect: "manual" });
        expect(await errorCode(response), `${route.method} ${route.path} exists (answered ${String(response.status)})`).not.toBe("HTTP.NOT_FOUND");
      }
      for (const reserved of d.reservedPaths) {
        const unlisted = await fetch(`${origin}${reserved.replace(/\*$/, "not-a-framework-route")}`);
        expect(await errorCode(unlisted), `${reserved}: an unlisted path`).toBe("HTTP.NOT_FOUND");
      }
      const statusPage = { method: "GET", path: "/status", kind: "page" };
      expect(d.routes).toContainEqual(statusPage);
      const status = await fetch(`${origin}/status`);
      expect(status.status).toBe(200);

      for (const path of ["/status", "/api/ref/config", "/reports/q3"]) {
        const response = await fetch(`${origin}${path}`, { headers: { accept: "text/html" } });
        await response.arrayBuffer();
        checkHeaders(d, path, response.headers);
      }

      // Expected errors.
      const usage = await describeJson(copy, ["--target", "local", "--stage", "prod"]);
      expect(usage.status).toBe(2);
      expect(outcomeOf(usage)).toMatchObject({ status: "usage-error", reason: "usage" });
      const missing = await describeJson(copy, ["--target", "cloudflare", "--stage", "nosuchstage"]);
      expect(missing.status).toBe(1);
      expect(outcomeOf(missing)).toMatchObject({ status: "failed", reason: "build-failed" });

      // 2. dev stopped.
      await dev.stop();
      dev = undefined;
      const stopped = await describeJson(copy, ["--target", "local"]);
      expect(stopped.status, tail(stopped.output)).toBe(0);
      const after = outcomeOf(stopped).description;
      expect(after?.publicOrigin).toBeUndefined();
      expect(after?.notes.join("\n")).toContain("npm run dev");
    } finally {
      if (dev !== undefined) await dev.stop();
      removeDir(copy);
    }
  });
} else {
  test(tag("E2E-093", "describe on the run's test stage: its origin, health, mock sign-in and headers match the description"), async () => {
    test.setTimeout(10 * 60_000);
    const t = target();
    const stage = t.stage ?? "";
    const r = await describeJson(REFERENCE_DIR, ["--target", t.target, "--stage", stage]);
    expect(r.status, tail(r.output)).toBe(0);
    const d = outcomeOf(r).description;
    if (d === undefined) throw new Error("no description");
    const origin = t.baseUrl.replace(/\/$/, "");
    expect(d.publicOrigin).toBe(origin);
    expect(d.stageKind).toBe("test");
    const health = await fetch(`${origin}/api/__framework/health`);
    expect(health.status).toBe(204);
    expect(d.frameworkRoutes).toContainEqual({ method: "POST", path: "/api/auth/mock-login" });
    const mock = await fetch(`${origin}/api/auth/mock-login`, { method: "POST" });
    expect(await errorCode(mock), "the listed mock sign-in exists").not.toBe("HTTP.NOT_FOUND");
    for (const path of ["/status", "/reports/q3"]) {
      const response = await fetch(`${origin}${path}`, { headers: { accept: "text/html" } });
      await response.arrayBuffer();
      checkHeaders(d, path, response.headers);
    }
  });
}
