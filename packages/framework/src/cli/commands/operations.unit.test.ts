/**
 * The CLI's Cloudflare operations record the release's account setup version (DEC-0577, DEC-0587):
 * with `ACCOUNT_SETUP_VERSION` raised, `setup-account` through `cloudflareOperations` writes it to
 * the setup record. No Cloudflare call: the API is a stubbed `fetch` over the fake account.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { API_BASE } from "../../provision/cloudflare/api.js";
import { ACCOUNT, FakeCloud } from "../../provision/cloudflare/fake-cloud.test-support.js";
import { readSetupRecord, SETUP_STEPS } from "../../provision/cloudflare/setup-record.js";
import { applySetupSteps } from "../../provision/cloudflare/setup-steps.js";
import { runSetupAccount } from "../../provision/core/setup-account.js";
import { captureIo } from "../io.test-support.js";
import { cloudflareOperations } from "./operations.js";

vi.mock("../../provision/cloudflare/permissions.js", async (original) => ({ ...(await original<typeof import("../../provision/cloudflare/permissions.js")>()), ACCOUNT_SETUP_VERSION: 7 }));

/** `fetch` answered by the fake account's API seam. */
function fetchOver(cloud: FakeCloud): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : init?.body;
    const reply = await cloud.api((init?.method ?? "GET") as "GET", url.slice(API_BASE.length), body);
    return new Response(reply.body === null || reply.body === undefined ? "" : JSON.stringify(reply.body), { status: reply.status });
  }) as typeof fetch;
}

describe("cloudflareOperations", () => {
  it("passes the release's ACCOUNT_SETUP_VERSION to the target, so setup-account records it", async () => {
    const cloud = new FakeCloud();
    cloud.subdomain = undefined;
    await applySetupSteps(cloud.api, ACCOUNT, { steps: SETUP_STEPS, setupVersion: 1, frameworkVersion: "0.0.0-test", now: () => new Date(), newSubdomain: () => "pf-test" });
    const env = { CLOUDFLARE_API_TOKEN: "fake-token", CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
    const ops = cloudflareOperations({ env, fetch: fetchOver(cloud), requireCredentials: true })({ appDir: mkdtempSync(join(tmpdir(), "ops-")), target: "cloudflare" });
    const io = captureIo();
    expect((await runSetupAccount(ops, io)).status).toBe(0);
    expect((await readSetupRecord(cloud.api, ACCOUNT))?.setupVersion).toBe(7);
  });

  it("reads the stage's custom domains from its values file (framework.domains, DEC-0942); a stage without them, or without the file, has none", async () => {
    const cloud = FakeCloud.withSharedResources();
    const appDir = mkdtempSync(join(tmpdir(), "ops-"));
    mkdirSync(join(appDir, "config", "cloudflare"), { recursive: true });
    writeFileSync(join(appDir, "config", "cloudflare", "prod.json"), JSON.stringify({ values: {}, framework: { domains: { hostnames: ["app.nozone.example"], canonical: "app.nozone.example" } } }));
    writeFileSync(join(appDir, "config", "cloudflare", "test.json"), JSON.stringify({ values: {}, framework: {} }));
    const env = { CLOUDFLARE_API_TOKEN: "fake-token", CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
    const ops = cloudflareOperations({ env, fetch: fetchOver(cloud), requireCredentials: true })({ appDir, target: "cloudflare" });
    expect((await ops.preflight({ app: "notes", stage: "prod" })).join("\n")).toContain("custom domain app.nozone.example: no zone of this Cloudflare account holds it");
    expect((await ops.preflight({ app: "notes", stage: "test-abc" })).join("\n")).not.toContain("custom domain");
    expect((await ops.preflight({ app: "notes", stage: "staging" })).join("\n")).not.toContain("custom domain");
    expect(cloud.requests.filter((r) => r.startsWith("GET /zones")).every((r) => r.includes("nozone.example"))).toBe(true);
  });
});
