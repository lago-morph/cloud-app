import { describe, expect, it } from "vitest";
import type { Migration } from "../../mig/history.js";
import { FakeTarget } from "../../provision/core/fake-target.js";
import type { TargetOperations } from "../../provision/core/operations.js";
import { UsageError } from "../args.js";
import { captureIo } from "../io.test-support.js";
import { deployCommand } from "./deploy.js";
import { startCommand, stopCommand, type StopStartDeps } from "./stop-start.js";

const STAGE = { app: "notes", stage: "prod" };
const ARGS = ["--target", "cloudflare", "--stage", "prod"];
const migration = (id: string): Migration => ({ id, name: id.split("/")[1] ?? id, file: `/apps/notes/migrations/sqlite/${id}.sql`, text: "", checksum: "0", statements: [] });

function harness(env: Record<string, string> = {}) {
  const fake = new FakeTarget({ databases: [{ name: "notes-prod-db-1", records: ["app/0000_init"] }] });
  const s = fake.stageState(STAGE);
  s.resources.push({ kind: "Worker", id: "notes-prod" });
  s.secrets = new Set();
  s.code = { database: "notes-prod-db-1" };
  s.running = true;
  const events: string[] = [];
  const deps: StopStartDeps = {
    env,
    appName: async (appDir) => (events.push(`appName ${appDir}`), "notes"),
    operations: (input) => (events.push(`operations ${input.target}`), fake as TargetOperations),
  };
  return { fake, deps, events };
}

describe("stop and start (CLI-REQ-001; DEC-0544)", () => {
  it("stop stops a production stage without a confirmation and records it; start starts it again", async () => {
    const h = harness();
    const io = captureIo("/apps/notes");
    expect(await stopCommand(h.deps)(ARGS, io)).toBe(0);
    expect(h.events).toEqual(["appName /apps/notes", "operations cloudflare"]);
    expect(h.fake.answering(STAGE)).toBeNull();
    expect(h.fake.stageState(STAGE).stopped).toBe(true);
    expect(io.out).toMatch(/stopped notes stage prod on fake/);

    expect(await startCommand(h.deps)(ARGS, captureIo())).toBe(0);
    expect(h.fake.answering(STAGE)).toBe("notes-prod-db-1");
    expect(h.fake.stageState(STAGE).stopped).toBe(false);
  });

  it("refuses target local, a missing or invalid stage and unknown options with a usage error, before anything is loaded", async () => {
    const h = harness();
    await expect(stopCommand(h.deps)(["--target", "local", "--stage", "local"], captureIo())).rejects.toThrow(/stop works on cloud targets/);
    await expect(startCommand(h.deps)(["--target", "cloudflare"], captureIo())).rejects.toThrow(/--stage is missing/);
    await expect(stopCommand(h.deps)(["--target", "cloudflare", "--stage", "Bad_Stage"], captureIo())).rejects.toThrow(UsageError);
    await expect(stopCommand(h.deps)([...ARGS, "--start"], captureIo())).rejects.toThrow(UsageError);
    expect(h.events).toEqual([]);
  });

  it("exits 1 before any request when the process cannot use the HTTPS proxy", async () => {
    const h = harness({ HTTPS_PROXY: "http://proxy:1" });
    const io = captureIo();
    expect(await stopCommand(h.deps)(ARGS, io)).toBe(1);
    expect(io.err).toContain("NODE_USE_ENV_PROXY=1");
    expect(h.fake.calls).toEqual([]);
  });

  it("[CLI-AC-003] a failure exits 1", async () => {
    const h = harness();
    h.fake.fail("stopApp", new Error("HTTP 500"));
    expect(await stopCommand(h.deps)(ARGS, captureIo())).toBe(1);
  });

  it("deploy leaves a stopped stage stopped; deploy --start starts it", async () => {
    const h = harness();
    await stopCommand(h.deps)(ARGS, captureIo());
    const deployDeps = {
      env: {},
      prepare: async () => ({ app: "notes", migrations: { framework: [], app: [migration("app/0000_init")] }, requiredSecrets: [], code: {} }),
      operations: () => h.fake as TargetOperations,
      recordDeployOutput: () => undefined,
    };
    expect(await deployCommand(deployDeps)(ARGS, captureIo())).toBe(0);
    expect(h.fake.answering(STAGE)).toBeNull();
    expect(await deployCommand(deployDeps)([...ARGS, "--start"], captureIo())).toBe(0);
    expect(h.fake.answering(STAGE)).toBe("notes-prod-db-1");
    expect(h.fake.stageState(STAGE).stopped).toBe(false);
  });
});

describe("stop warns that the stage's scheduled jobs keep running (DEC-0888)", () => {
  it("names each job running on the stage with its cron and how to turn it off; stop still exits 0", async () => {
    const h = harness();
    const asked: string[] = [];
    const deps: StopStartDeps = { ...h.deps, stageJobs: async (appDir, target, stage) => (asked.push(`${appDir} ${target} ${stage}`), [{ name: "refresh", cron: "0 6 * * *" }, { name: "digest", cron: "0 7 * * MON" }]) };
    const io = captureIo("/apps/notes");
    expect(await stopCommand(deps)(ARGS, io)).toBe(0);
    expect(asked).toEqual(["/apps/notes cloudflare prod"]);
    expect(io.err).toBe(
      'stop: warning: the scheduled jobs of stage prod keep running, because stop turns off only its address: refresh (0 6 * * *), digest (0 7 * * MON). To stop them, set each to "off" under framework.schedules in the stage\'s values file and deploy.\n',
    );
  });

  it("when the stage's jobs cannot be listed after a successful stop, it warns with the reason, never a credential, and still exits 0 (ca-cvw.45)", async () => {
    const token = "cf-token-0123456789abcdef";
    const h = harness({ CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: "acc-42" });
    const deps: StopStartDeps = { ...h.deps, stageJobs: async () => Promise.reject(new Error(`values file values.prod.yaml is invalid near ${token}`)) };
    const io = captureIo("/apps/notes");
    expect(await stopCommand(deps)(ARGS, io)).toBe(0);
    expect(h.fake.stageState(STAGE).stopped).toBe(true);
    expect(io.out).toMatch(/stopped notes stage prod on fake/);
    expect(io.err).toBe("stop: warning: could not list the stage's scheduled jobs: values file values.prod.yaml is invalid near [redacted]\n");
    expect(io.err).not.toContain(token);

    const thrown = harness();
    const plain = captureIo();
    expect(await stopCommand({ ...thrown.deps, stageJobs: () => { throw "no app"; } })(ARGS, plain)).toBe(0);
    expect(plain.err).toBe("stop: warning: could not list the stage's scheduled jobs: no app\n");
  });

  it("the warning masks credentials with the one redaction module (DEC-0976): escaped and encoded forms, a URL's password, a bearer token", async () => {
    const token = 'cf"token\\0123456789';
    const dbPassword = "db-pass-0123456789";
    const h = harness({ CLOUDFLARE_API_TOKEN: token, DATABASE_URL: `postgres://app:${dbPassword}@db:5432/app` });
    const why = `json ${JSON.stringify(token)} url ${encodeURIComponent(token)} db ${dbPassword} header Bearer unknown-bearer-0001`;
    const io = captureIo("/apps/notes");
    expect(await stopCommand({ ...h.deps, stageJobs: async () => Promise.reject(new Error(why)) })(ARGS, io)).toBe(0);
    expect(io.err).toBe(`stop: warning: could not list the stage's scheduled jobs: json "[redacted]" url [redacted] db [redacted] header Bearer [redacted]\n`);
  });

  it("no jobs on the stage, a failed stop, and start print no warning", async () => {
    const none = harness();
    const quiet = captureIo();
    expect(await stopCommand({ ...none.deps, stageJobs: async () => [] })(ARGS, quiet)).toBe(0);
    expect(quiet.err).toBe("");

    const failing = harness();
    failing.fake.fail("stopApp", new Error("HTTP 500"));
    let asked = 0;
    const jobs = async () => (asked++, [{ name: "refresh", cron: "0 6 * * *" }]);
    const failed = captureIo();
    expect(await stopCommand({ ...failing.deps, stageJobs: jobs })(ARGS, failed)).toBe(1);
    expect(failed.err).not.toContain("scheduled jobs");

    const started = captureIo();
    expect(await startCommand({ ...harness().deps, stageJobs: jobs })(ARGS, started)).toBe(0);
    expect(started.err).not.toContain("scheduled jobs");
    expect(asked).toBe(0);
  });
});
