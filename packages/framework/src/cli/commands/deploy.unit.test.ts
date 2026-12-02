import { describe, expect, it } from "vitest";
import type { Migration } from "../../mig/history.js";
import { FakeTarget } from "../../provision/core/fake-target.js";
import type { TargetOperations } from "../../provision/core/operations.js";
import { UsageError } from "../args.js";
import { captureIo } from "../io.test-support.js";
import { jsonMode } from "../outcome.js";
import { parseOutcome } from "../outcome.test-support.js";
import { ABORT_AT_VARIABLE, deployCommand, type DeployDeps, type PreparedDeploy } from "./deploy.js";

const migration = (id: string): Migration => ({ id, name: id.split("/")[1] ?? id, file: `/apps/notes/migrations/sqlite/${id}.sql`, text: "", checksum: "0", statements: [] });

interface Harness {
  readonly deps: DeployDeps;
  readonly fake: FakeTarget;
  readonly recorded: [string, string, string, string][];
  readonly events: string[];
}

function harness(options: { env?: Record<string, string>; fake?: FakeTarget; prepared?: Partial<PreparedDeploy>; prepareError?: Error } = {}): Harness {
  const fake = options.fake ?? new FakeTarget();
  const recorded: [string, string, string, string][] = [];
  const events: string[] = [];
  const deps: DeployDeps = {
    env: options.env ?? {},
    prepare: async (appDir, target, stage) => {
      events.push(`prepare ${appDir} ${target} ${stage}`);
      if (options.prepareError) throw options.prepareError;
      return { app: "notes", migrations: { framework: [], app: [migration("app/0000_init")] }, requiredSecrets: [], code: { built: true }, ...options.prepared };
    },
    operations: (input) => {
      events.push(`operations ${input.target}`);
      return fake as TargetOperations;
    },
    recordDeployOutput: (appDir, target, stage, origin) => {
      recorded.push([appDir, target, stage, origin]);
    },
  };
  return { deps, fake, recorded, events };
}

const ARGS = ["--target", "cloudflare", "--stage", "test-abc"];

describe("deploy (CLI-REQ-001, PROV-REQ-002, CLI-REQ-003)", () => {
  it("deploys through the PROV core, prints the public origin and records it for smoke (DEC-0272)", async () => {
    const h = harness();
    const io = captureIo("/apps/notes");
    expect(await deployCommand(h.deps)(ARGS, io)).toBe(0);
    expect(h.events).toEqual(["prepare /apps/notes cloudflare test-abc", "operations cloudflare"]);
    expect(io.out).toContain("public origin: https://notes-test-abc.fake.example");
    expect(h.recorded).toEqual([["/apps/notes", "cloudflare", "test-abc", "https://notes-test-abc.fake.example"]]);
    expect(h.fake.answering({ app: "notes", stage: "test-abc" })).toBe("notes-test-abc-db-1");
  });

  it("hands the prepared sign-in mode to the target's operations (DEC-0937)", async () => {
    const seen: unknown[] = [];
    const h = harness({ prepared: { authMode: "none" } });
    const operations = h.deps.operations;
    const deps: DeployDeps = { ...h.deps, operations: (input) => (seen.push(input.authMode), operations(input)) };
    expect(await deployCommand(deps)(ARGS, captureIo("/apps/notes"))).toBe(0);
    expect(seen).toEqual(["none"]);
  });

  it("WP-05 evaluator: hands the app's generated secrets to the PROV core, which writes them on the stage without printing them (SEC-REQ-006)", async () => {
    const h = harness({ prepared: { generatedSecrets: [{ name: "signingKey", bytes: 32 }] } });
    const io = captureIo("/apps/notes");
    expect(await deployCommand(h.deps)(ARGS, io)).toBe(0);
    expect(h.fake.calls).toContain("setSecret notes/test-abc signingKey");
    const value = h.fake.secretValues.get("notes/test-abc signingKey") ?? "";
    expect(Buffer.from(value, "base64url")).toHaveLength(32);
    expect(io.out + io.err).not.toContain(value);
  });

  it("is refused for target local (deploy is for clouds), before anything is built", async () => {
    const h = harness();
    await expect(deployCommand(h.deps)(["--target", "local", "--stage", "local"], captureIo())).rejects.toThrow(UsageError);
    expect(h.events).toEqual([]);
  });

  it("stops with status 1 before building when the process cannot use the proxy (NODE_USE_ENV_PROXY)", async () => {
    const h = harness({ env: { HTTPS_PROXY: "http://proxy:1" } });
    const io = captureIo();
    expect(await deployCommand(h.deps)(ARGS, io)).toBe(1);
    expect(io.err).toContain("NODE_USE_ENV_PROXY=1");
    expect(h.events).toEqual([]);
  });

  it("a build failure exits 1 before any cloud operation", async () => {
    const h = harness({ prepareError: new Error("src/app.ts: type error") });
    const io = captureIo();
    expect(await deployCommand(h.deps)(ARGS, io)).toBe(1);
    expect(io.err).toContain("src/app.ts: type error");
    expect(h.events).toEqual(["prepare /app cloudflare test-abc"]);
    expect(h.fake.calls).toEqual([]);
  });

  it("[CLI-AC-003] a failed deploy exits 1 and records no deploy output", async () => {
    const fake = new FakeTarget();
    fake.missingPrerequisites = ["CLOUDFLARE_API_TOKEN"];
    const h = harness({ fake });
    const io = captureIo();
    expect(await deployCommand(h.deps)(ARGS, io)).toBe(1);
    expect(io.err).toMatch(/deploy failed at step 1 \(preflight\)/);
    expect(io.err).toContain("CLOUDFLARE_API_TOKEN");
    expect(h.recorded).toEqual([]);
  });

  it("[CLI-AC-003] a failing migration whose cleanup also fails keeps the original failure and status 1", async () => {
    const fake = new FakeTarget();
    fake.failingMigrations.set("app/0000_init", new Error("near SELEC: syntax error"));
    fake.fail("dropDatabase", new Error("delete refused"));
    const h = harness({ fake });
    const io = captureIo();
    expect(await deployCommand(h.deps)(ARGS, io)).toBe(1);
    expect(io.err).toMatch(/deploy failed at step 4 \(migrate\): migration app\/0000_init failed/);
    expect(io.err).toContain("cleanup also failed: deleting new database notes-test-abc-db-1: delete refused");
  });

  it("never creates the account's shared resources: absent ones stop the deploy, naming setup-account", async () => {
    const fake = new FakeTarget({ sharedResources: { "R2 bucket prototype-logs": "absent" } });
    const h = harness({ fake });
    const io = captureIo();
    expect(await deployCommand(h.deps)(ARGS, io)).toBe(1);
    expect(io.err).toContain("run setup-account --target fake first");
    expect(fake.calls.some((c) => c.startsWith("createSharedResources"))).toBe(false);
  });

  it(`[COMPL-AC-008] the runner-only abort point comes from ${"PROTOTYPE_FRAMEWORK_ABORT_AT"} and stops the deploy with status 1`, async () => {
    expect(ABORT_AT_VARIABLE).toBe("PROTOTYPE_FRAMEWORK_ABORT_AT");
    const h = harness({ env: { PROTOTYPE_FRAMEWORK_ABORT_AT: "after-code" } });
    const io = captureIo();
    expect(await deployCommand(h.deps)(ARGS, io)).toBe(1);
    expect(io.err).toContain("runner abort point after the code deploy");
    expect(h.fake.calls.some((c) => c.startsWith("startApp"))).toBe(false);
    expect(h.recorded).toEqual([]);
  });

  it("an unknown abort point is a usage error naming the accepted values, before anything is built", async () => {
    const h = harness({ env: { PROTOTYPE_FRAMEWORK_ABORT_AT: "later" } });
    await expect(deployCommand(h.deps)(ARGS, captureIo())).rejects.toThrow(/after-copy, after-code/);
    expect(h.events).toEqual([]);
  });

  it("passes the app's declared secrets, so a missing one stops the stage's first deploy after step 5", async () => {
    const h = harness({ prepared: { requiredSecrets: ["apiKey"] } });
    const io = captureIo();
    expect(await deployCommand(h.deps)(ARGS, io)).toBe(1);
    expect(io.err).toContain("required secrets are not set: apiKey");
    expect(io.err).toContain("secrets set --target fake --stage test-abc");
  });

  it("for a production stage, prints its public origin only: no sign-in page, no sender address and nothing to register (provisioning.md §2, cli.md; DEC-0698)", async () => {
    const fake = new FakeTarget();
    const h = harness({ fake });
    const io = captureIo();
    expect(await deployCommand(h.deps)(["--target", "cloudflare", "--stage", "prod"], io)).toBe(0);
    expect(io.out).toContain("public origin: https://notes-prod.fake.example");
    expect(io.out).not.toMatch(/sign-in page|sender address|callback|google/i);
  });

  it("a production stage deploys with no email domain anywhere (an account set up by v0.2.0; DEC-0698, DEC-0732)", async () => {
    const fake = new FakeTarget();
    const io = captureIo();
    expect(await deployCommand(harness({ fake }).deps)(["--target", "cloudflare", "--stage", "prod"], io)).toBe(0);
    expect(io.err).not.toMatch(/email/i);
  });

  it("a test stage prints no sign-in page or sender", async () => {
    const h = harness();
    const io = captureIo();
    await deployCommand(h.deps)(ARGS, io);
    expect(io.out).not.toMatch(/callback|sign-in page|sender address/);
  });
});

/** `deploy --json` as the dispatch runs it: human text to stderr, one outcome object on stdout. */
async function deployJson(h: Harness, args: readonly string[] = ARGS): Promise<{ code: number; out: string; err: string; outcome: Record<string, unknown> }> {
  const io = captureIo("/apps/notes");
  const json = jsonMode(io);
  const code = await deployCommand(h.deps)(args, json.io);
  json.emit("deploy", code);
  return { code, out: io.out, err: io.err, outcome: parseOutcome(io.out) };
}

describe("deploy --json (CLI-REQ-009, PL-13; DEC-0950, DEC-0951)", () => {
  it("success: status ok with the target, stage, public origin and every resource; the human lines go to stderr", async () => {
    const r = await deployJson(harness());
    expect(r.code).toBe(0);
    expect(r.outcome).toEqual({
      schema: "prototype-framework/command-outcome/1",
      command: "deploy",
      status: "ok",
      exitCode: 0,
      target: "cloudflare",
      stage: "test-abc",
      publicOrigin: "https://notes-test-abc.fake.example",
      resources: [
        { kind: "runtime", name: "notes-test-abc" },
        { kind: "bucket", name: "notes-test-abc-files" },
        { kind: "database", name: "notes-test-abc-db-1" },
      ],
    });
    expect(r.err).toContain("public origin: https://notes-test-abc.fake.example");
  });

  it("a missing owner secret on a deployed stage: reason missing-secrets at step preflight, with the names", async () => {
    const fake = new FakeTarget();
    fake.stageState({ app: "notes", stage: "test-abc" }).secrets = new Set(["apiKey"]);
    const r = await deployJson(harness({ fake, prepared: { requiredSecrets: ["apiKey", "mailKey", "smsKey"] } }));
    expect(r.code).toBe(1);
    expect(r.outcome).toMatchObject({ status: "failed", exitCode: 1, step: "preflight", reason: "missing-secrets", missingSecrets: ["mailKey", "smsKey"] });
    expect(r.err).toContain("secret mailKey is not set");
  });

  it("a first deploy missing an owner secret: reason missing-secrets at step code, with the name", async () => {
    const r = await deployJson(harness({ prepared: { requiredSecrets: ["apiKey"] } }));
    expect(r.outcome).toMatchObject({ status: "failed", step: "code", reason: "missing-secrets", missingSecrets: ["apiKey"] });
  });

  it("a build failure: step build, reason build-failed, the message", async () => {
    const r = await deployJson(harness({ prepareError: new Error("src/app.ts: type error") }));
    expect(r.outcome).toMatchObject({ status: "failed", step: "build", reason: "build-failed", message: "src/app.ts: type error" });
  });

  it("a process that would bypass the declared proxy: reason proxy-bypass", async () => {
    const r = await deployJson(harness({ env: { HTTPS_PROXY: "http://proxy:1" } }));
    expect(r.outcome).toMatchObject({ status: "failed", reason: "proxy-bypass" });
  });

  it("a failing migration: step migrate, reason migration-failed", async () => {
    const fake = new FakeTarget();
    fake.failingMigrations.set("app/0000_init", new Error("near SELEC: syntax error"));
    const r = await deployJson(harness({ fake }));
    expect(r.outcome).toMatchObject({ status: "failed", step: "migrate", reason: "migration-failed", message: "migration app/0000_init failed" });
  });

  it("WP-17 evaluation B-3 (DEC-0974): a failure quoting a tool's lines puts only the framework's first line in the object, never the quoted lines", async () => {
    const fake = new FakeTarget().fail("deployCode", new Error("sst deploy --stage test-abc failed (exit 1):\n[sst] something the tool printed"));
    const r = await deployJson(harness({ fake }));
    expect(r.outcome).toMatchObject({ step: "code", reason: "step-failed", message: "sst deploy --stage test-abc failed (exit 1):" });
    expect(r.out).not.toContain("something the tool printed");
    expect(r.err).toContain("[sst] something the tool printed");
  });

  it("never prints a secret value: generated secrets by name only, in the object and the human text (CLI-REQ-004)", async () => {
    const h = harness({ prepared: { generatedSecrets: [{ name: "signingKey", bytes: 32 }] } });
    const r = await deployJson(h);
    const value = h.fake.secretValues.get("notes/test-abc signingKey") ?? "";
    expect(value).not.toBe("");
    expect(r.outcome.generatedSecrets).toEqual(["signingKey"]);
    expect(r.out + r.err).not.toContain(value);
  });
});
