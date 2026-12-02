import { describe, expect, it } from "vitest";
import { FakeTarget } from "../../provision/core/fake-target.js";
import { UsageError } from "../args.js";
import { captureIo } from "../io.test-support.js";
import { jsonMode } from "../outcome.js";
import { parseOutcome } from "../outcome.test-support.js";
import { removeCommand, type RemoveDeps } from "./remove.js";

const STAGE = { app: "notes", stage: "test-abc" };

/** A fake account holding one deployed test stage and one other stage. */
function deployed(): FakeTarget {
  const fake = new FakeTarget({ databases: [{ name: "notes-test-abc-db-1" }, { name: "notes-test-other-db-1" }] });
  fake.stageState(STAGE).resources.push({ kind: "Worker", id: "notes-test-abc" });
  fake.stageState({ app: "notes", stage: "test-other" }).resources.push({ kind: "Worker", id: "notes-test-other" });
  return fake;
}

function harness(fake: FakeTarget = deployed(), env: Record<string, string> = {}) {
  const events: string[] = [];
  const deps: RemoveDeps = {
    env,
    appName: async (appDir) => (events.push(`appName ${appDir}`), "notes"),
    operations: (input) => (events.push(`operations ${input.target}`), fake),
    forgetDeployOutput: (appDir, target, stage) => void events.push(`forget ${appDir} ${target} ${stage}`),
  };
  return { deps, events, fake };
}

describe("remove (CLI-REQ-001, PROV-REQ-003, CLI-REQ-003)", () => {
  it("removes the named test stage through the PROV core and forgets its recorded deploy output", async () => {
    const h = harness();
    const io = captureIo("/apps/notes");
    expect(await removeCommand(h.deps)(["--target", "cloudflare", "--stage", "test-abc"], io)).toBe(0);
    expect(io.out).toContain("deleted database notes-test-abc-db-1");
    expect(io.out).toContain("removed stage test-abc");
    expect(h.fake.databaseNames(STAGE)).toEqual([]);
    expect(h.fake.databaseNames({ app: "notes", stage: "test-other" })).toEqual(["notes-test-other-db-1"]);
    expect(h.fake.stageState({ app: "notes", stage: "test-other" }).resources).toEqual([{ kind: "Worker", id: "notes-test-other" }]);
    expect(h.events).toContain("forget /apps/notes cloudflare test-abc");
  });

  it("[CLI-AC-003] leftovers exit 1, are printed by name, and keep the recorded deploy output", async () => {
    const fake = deployed();
    fake.undeletable.add("notes-test-abc");
    const h = harness(fake);
    const io = captureIo();
    expect(await removeCommand(h.deps)(["--target", "cloudflare", "--stage", "test-abc"], io)).toBe(1);
    expect(io.err).toContain("leftover: Worker notes-test-abc");
    expect(h.events.some((e) => e.startsWith("forget"))).toBe(false);
  });

  it("refuses a production stage unless --confirm-production repeats its name, before anything is touched", async () => {
    const h = harness();
    await expect(removeCommand(h.deps)(["--target", "cloudflare", "--stage", "prod"], captureIo())).rejects.toThrow(/only test stages.*--confirm-production prod/);
    await expect(removeCommand(h.deps)(["--target", "cloudflare", "--stage", "prod", "--confirm-production", "prodx"], captureIo())).rejects.toThrow(UsageError);
    expect(h.events).toEqual([]);
    expect(h.fake.calls).toEqual([]);
  });

  it("removes a production stage when --confirm-production names it", async () => {
    const h = harness();
    const io = captureIo();
    expect(await removeCommand(h.deps)(["--target", "cloudflare", "--stage", "prod", "--confirm-production", "prod"], io)).toBe(0);
    expect(h.fake.calls).toContain("removeStage notes/prod");
  });

  it("--confirm-production is refused for a test stage (it is never needed there)", async () => {
    await expect(removeCommand(harness().deps)(["--target", "cloudflare", "--stage", "test-abc", "--confirm-production", "test-abc"], captureIo())).rejects.toThrow(UsageError);
  });

  it("is refused for target local, and for an invalid stage name, before anything is touched", async () => {
    const h = harness();
    await expect(removeCommand(h.deps)(["--target", "local", "--stage", "local"], captureIo())).rejects.toThrow(UsageError);
    await expect(removeCommand(h.deps)(["--target", "cloudflare", "--stage", "test-ABC"], captureIo())).rejects.toThrow(UsageError);
    expect(h.events).toEqual([]);
  });

  it("stops with status 1 when the process cannot use the proxy", async () => {
    const h = harness(deployed(), { HTTPS_PROXY: "http://proxy:1" });
    const io = captureIo();
    expect(await removeCommand(h.deps)(["--target", "cloudflare", "--stage", "test-abc"], io)).toBe(1);
    expect(io.err).toContain("NODE_USE_ENV_PROXY=1");
    expect(h.fake.calls).toEqual([]);
  });
});

async function removeJson(h: ReturnType<typeof harness>, args: readonly string[]): Promise<{ code: number; err: string; outcome: Record<string, unknown> }> {
  const io = captureIo("/apps/notes");
  const json = jsonMode(io);
  const code = await removeCommand(h.deps)(args, json.io);
  json.emit("remove", code);
  return { code, err: io.err, outcome: parseOutcome(io.out) };
}

describe("remove --json (CLI-REQ-009, PL-13; DEC-0950, DEC-0951)", () => {
  it("success: status ok with the target and stage; the human lines go to stderr", async () => {
    const r = await removeJson(harness(), ["--target", "cloudflare", "--stage", "test-abc"]);
    expect(r.code).toBe(0);
    expect(r.outcome).toEqual({ schema: "prototype-framework/command-outcome/1", command: "remove", status: "ok", exitCode: 0, target: "cloudflare", stage: "test-abc" });
    expect(r.err).toContain("removed stage test-abc");
  });

  it("leftovers: reason leftovers with each leftover by kind and name", async () => {
    const fake = deployed();
    fake.undeletable.add("notes-test-abc");
    const r = await removeJson(harness(fake), ["--target", "cloudflare", "--stage", "test-abc"]);
    expect(r.outcome).toMatchObject({ status: "failed", reason: "leftovers", leftovers: ["Worker notes-test-abc"] });
  });

  it("a production stage: the backup location; a failed backup: reason backup-failed and nothing deleted", async () => {
    const ok = await removeJson(harness(), ["--target", "cloudflare", "--stage", "prod", "--confirm-production", "prod"]);
    expect(ok.outcome).toMatchObject({ status: "ok", stage: "prod" });
    expect(typeof ok.outcome.backup).toBe("string");
    expect(ok.err).toContain(`backed up stage prod to ${String(ok.outcome.backup)}`);

    const fake = deployed().fail("backupStage", new Error("the R2 bucket prototype-backups is missing"));
    const failed = await removeJson(harness(fake), ["--target", "cloudflare", "--stage", "prod", "--confirm-production", "prod"]);
    expect(failed.outcome).toMatchObject({ status: "failed", reason: "backup-failed", message: "the R2 bucket prototype-backups is missing" });
  });

  it("a failed step without leftovers: reason step-failed", async () => {
    const fake = deployed().fail("listStageResources", new Error("API down"));
    const r = await removeJson(harness(fake), ["--target", "cloudflare", "--stage", "test-abc"]);
    expect(r.outcome).toMatchObject({ status: "failed", reason: "step-failed" });
  });

  it("a process that would bypass the declared proxy: reason proxy-bypass", async () => {
    const r = await removeJson(harness(deployed(), { HTTPS_PROXY: "http://proxy:1" }), ["--target", "cloudflare", "--stage", "test-abc"]);
    expect(r.outcome).toMatchObject({ status: "failed", reason: "proxy-bypass" });
  });
});
