import { describe, expect, it } from "vitest";
import { captureIo } from "../../cli/io.test-support.js";
import type { Histories } from "../../mig/apply.js";
import type { Migration } from "../../mig/history.js";
import { runDeploy, type DeployRequest } from "./deploy.js";
import { FakeTarget } from "./fake-target.js";

const stage = { app: "notes", stage: "test-abc" };
const db = (n: number) => `notes-test-abc-db-${n}`;

function mig(id: string): Migration {
  const [history, name] = id.split("/") as [string, string];
  const file = `/app/${history === "app" ? "" : "node_modules/fw/"}migrations/sqlite/${name}.sql`;
  return { id, name, file, text: "", checksum: "0", statements: [] };
}
const histories = (app: string[] = ["app/0000_schema"]): Histories => ({
  framework: [mig("framework/0000_framework_tables")],
  app: app.map(mig),
});
const ALL = ["framework/0000_framework_tables", "app/0000_schema"];

function request(overrides: Partial<DeployRequest> = {}): DeployRequest {
  return { stage, migrations: histories(), requiredSecrets: [], ...overrides };
}

/** A stage deployed once: database db-<n> with every migration of `histories()`, app answering. */
function deployedTarget(n = 1, extra: ConstructorParameters<typeof FakeTarget>[0] = {}): FakeTarget {
  const t = new FakeTarget({ databases: [{ name: db(n), records: ALL, rows: 5 }], ...extra });
  const s = t.stageState(stage);
  s.resources.push({ kind: "bucket", id: "b" }, { kind: "runtime", id: "r" });
  s.secrets = new Set(["apiKey"]);
  s.code = { database: db(n) };
  s.running = true;
  return t;
}

const changingCalls = (t: FakeTarget) =>
  t.calls.filter((c) => !/^(preflight|inspectAccount|readAccountSettings|readStageRecord|listSetSecrets|listStageResources|checkHealth)\b/.test(c));

describe("deploy step 2: database discovery (PROV-REQ-002)", () => {
  it("[COMPL-AC-007] takes the lowest-numbered stage database as current and deletes and reports every higher-numbered one", async () => {
    const t = new FakeTarget({
      databases: [
        { name: db(5), records: ALL },
        { name: db(2), records: ALL, rows: 7 },
        { name: db(3), records: ALL },
        { name: "notes-test-abcd-db-1", records: ALL },
        { name: "notes-prod-db-1", records: ALL },
      ],
    });
    const io = captureIo();
    const result = await runDeploy(t, request(), io);
    expect(result.status).toBe(0);
    expect(t.calls).toContain(`dropDatabase ${db(3)}`);
    expect(t.calls).toContain(`dropDatabase ${db(5)}`);
    expect(t.calls.filter((c) => c.startsWith("dropDatabase"))).toHaveLength(2);
    expect(t.calls).toContain(`deployCode notes/test-abc ${db(2)}`);
    expect(t.calls.some((c) => c.startsWith("createDatabase") || c.startsWith("copyDatabase"))).toBe(false);
    expect([...t.databases.keys()].sort()).toEqual(["notes-prod-db-1", db(2), "notes-test-abcd-db-1"]);
    expect(io.out).toContain(`removed leftover database ${db(3)}`);
    expect(io.out).toContain(`removed leftover database ${db(5)}`);
  });

  it("[CLI-AC-003] a failure deleting a leftover database stops the deploy at step 2 with failure status", async () => {
    const t = new FakeTarget({ databases: [{ name: db(1), records: ALL }, { name: db(2) }] }).fail("dropDatabase", new Error("D1 busy"));
    const io = captureIo();
    const result = await runDeploy(t, request(), io);
    expect(result.status).toBe(1);
    expect(result.failure?.step).toBe("databases");
    expect(io.err).toMatch(/step 2 \(find the databases\)/);
    expect(io.err).toMatch(/D1 busy/);
    expect(t.calls.some((c) => c.startsWith("deploy"))).toBe(false);
  });
});

describe("custom domains and page-altering zone features in deploy's output (PL-15, PL-16; DEC-0944, DEC-0945)", () => {
  const withDomains = (t: FakeTarget) => {
    t.deployedExtra = { publicOrigin: "https://notes.example.com", domains: ["notes.example.com", "www.notes.example.com"], warnings: ["zone example.com has Rocket Loader on, which rewrites scripts; turn it off"] };
    return t;
  };

  it("prints the canonical public origin, every custom domain and each zone warning, and returns them", async () => {
    const t = withDomains(new FakeTarget());
    const io = captureIo();
    const result = await runDeploy(t, request(), io);
    expect(result).toMatchObject({ status: 0, publicOrigin: "https://notes.example.com", domains: ["notes.example.com", "www.notes.example.com"], warnings: [expect.stringContaining("Rocket Loader")] });
    expect(io.out).toContain("public origin: https://notes.example.com");
    expect(io.out).toContain("custom domains: notes.example.com, www.notes.example.com");
    expect(io.err).toContain("warning: zone example.com has Rocket Loader on, which rewrites scripts; turn it off");
  });

  it("a stopped stage's deploy prints them too", async () => {
    const t = withDomains(deployedTarget(1));
    t.stageState(stage).stopped = true;
    const io = captureIo();
    const result = await runDeploy(t, request(), io);
    expect(result).toMatchObject({ status: 0, stopped: true, domains: ["notes.example.com", "www.notes.example.com"] });
    expect(io.out).toContain("custom domains: notes.example.com, www.notes.example.com");
    expect(io.err).toContain("warning: zone example.com has Rocket Loader on");
  });

  it("without custom domains: no domains line, no warning, nothing extra in the result", async () => {
    const io = captureIo();
    const result = await runDeploy(new FakeTarget(), request(), io);
    expect(result.domains).toBeUndefined();
    expect(result.warnings).toBeUndefined();
    expect(io.out).not.toContain("custom domains");
    expect(io.err).not.toContain("warning:");
  });
});

describe("deploy sequence (PROV-REQ-002, MIG-REQ-006)", () => {
  it("first deploy: infrastructure, first database with migrations applied, code, explicit start, health; prints the origin", async () => {
    const t = new FakeTarget();
    const io = captureIo();
    const result = await runDeploy(t, request(), io);
    expect(result).toMatchObject({ status: 0, publicOrigin: "https://notes-test-abc.fake.example" });
    expect(changingCalls(t)).toEqual([
      "deployInfrastructure notes/test-abc",
      `createDatabase ${db(1)}`,
      `applyMigration ${db(1)} framework/0000_framework_tables`,
      `applyMigration ${db(1)} app/0000_schema`,
      `deployCode notes/test-abc ${db(1)}`,
      "startApp notes/test-abc",
    ]);
    expect(t.answering(stage)).toBe(db(1));
    expect(io.out).toContain("https://notes-test-abc.fake.example");
  });

  it("with nothing pending: no stop, copy or database change, and the app is still started explicitly", async () => {
    const t = deployedTarget(4);
    const result = await runDeploy(t, request(), captureIo());
    expect(result.status).toBe(0);
    expect(changingCalls(t)).toEqual(["deployInfrastructure notes/test-abc", `deployCode notes/test-abc ${db(4)}`, "startApp notes/test-abc"]);
    expect(t.databaseNames(stage)).toEqual([db(4)]);
  });

  it("with pending migrations: stop, copy, migrate, check, delete old, deploy, start; one database remains", async () => {
    const t = deployedTarget(2);
    const result = await runDeploy(t, request({ migrations: histories(["app/0000_schema", "app/0001_more"]) }), captureIo());
    expect(result.status).toBe(0);
    expect(changingCalls(t)).toEqual([
      "deployInfrastructure notes/test-abc",
      "stopApp notes/test-abc",
      `copyDatabase ${db(2)} ${db(3)}`,
      `applyMigration ${db(3)} app/0001_more`,
      `checkMigratedDatabase ${db(3)}`,
      `dropDatabase ${db(2)}`,
      `deployCode notes/test-abc ${db(3)}`,
      "startApp notes/test-abc",
    ]);
    expect(t.databaseNames(stage)).toEqual([db(3)]);
    expect(t.databases.get(db(3))?.rows).toBe(5);
    expect(t.answering(stage)).toBe(db(3));
  });

  it("a failing migration: new database deleted, previous version restarted on the unchanged database, failure printed with file, error, state and next action", async () => {
    const t = deployedTarget(2);
    t.failingMigrations.set("app/0001_more", new Error("near \"TABEL\": syntax error"));
    const io = captureIo();
    const result = await runDeploy(t, request({ migrations: histories(["app/0000_schema", "app/0001_more"]) }), io);
    expect(result.status).toBe(1);
    expect(result.failure).toMatchObject({ step: "migrate", migrationFile: "/app/migrations/sqlite/0001_more.sql" });
    expect(t.databaseNames(stage)).toEqual([db(2)]);
    expect([...(t.databases.get(db(2))?.records ?? [])]).toEqual(ALL);
    expect(t.answering(stage)).toBe(db(2));
    expect(t.calls.slice(-3)).toEqual([`dropDatabase ${db(3)}`, "startApp notes/test-abc", "checkHealth https://notes-test-abc.fake.example"]);
    expect(t.calls.some((c) => c.startsWith("deployCode"))).toBe(false);
    expect(io.err).toMatch(/step 4 \(migrate\)/);
    expect(io.err).toContain("migration file: /app/migrations/sqlite/0001_more.sql");
    expect(io.err).toContain('database error: near "TABEL": syntax error');
    expect(io.err).toContain(`stage state: previous version restarted; database ${db(2)} unchanged`);
    expect(io.err).toMatch(/next action: fix .* and run deploy again/);
  });

  it("[PROV-AC-002, MIG-AC-003] after a failing migration, the restarted previous version is reported restarted only once it answers healthy", async () => {
    const t = deployedTarget(2);
    t.answerDelayMs = 2000; // the restarted route answers 404 for its first 2 s
    t.failingMigrations.set("app/0001_more", new Error("syntax error"));
    const io = captureIo();
    const result = await runDeploy(t, request({ migrations: histories(["app/0000_schema", "app/0001_more"]) }), io);
    expect(result.status).toBe(1);
    expect(t.calls.slice(-3)).toEqual([`dropDatabase ${db(3)}`, "startApp notes/test-abc", "checkHealth https://notes-test-abc.fake.example"]);
    const started = t.stageState(stage).startedAt ?? Number.NaN;
    expect(t.healthTries.filter((x) => x >= started)).toEqual([started, started + 1000, started + 2000]);
    expect(io.err).toContain(`stage state: previous version restarted; database ${db(2)} unchanged`);
    expect(io.err).not.toContain("not answering");
  });

  it("[PROV-AC-002, MIG-AC-003] a restarted previous version that does not answer within 30 s is reported as not answering, exit 1", async () => {
    const t = deployedTarget(2);
    t.answerDelayMs = 60_000;
    t.failingMigrations.set("app/0001_more", new Error("syntax error"));
    const io = captureIo();
    const result = await runDeploy(t, request({ migrations: histories(["app/0000_schema", "app/0001_more"]) }), io);
    expect(result.status).toBe(1);
    expect(result.failure?.step).toBe("migrate");
    expect(t.healthTries.at(-1)! - t.healthTries[0]!).toBe(30_000);
    expect(io.err).toContain(`stage state: previous version restarted but not answering (status 404); database ${db(2)} unchanged`);
    expect(io.err).not.toContain(`stage state: previous version restarted; database ${db(2)} unchanged`);
  });

  it("[provisioning.md §2] a migration that fails after the copy still prints which copy ran, as does the after-copy abort", async () => {
    const t = deployedTarget(2);
    t.failingMigrations.set("app/0001_more", new Error("syntax error"));
    const io = captureIo();
    expect((await runDeploy(t, request({ migrations: histories(["app/0000_schema", "app/0001_more"]) }), io)).status).toBe(1);
    expect(io.out).toContain(`copied database ${db(2)} into ${db(3)}: fake copy`);
    const aborted = deployedTarget(2);
    const abortIo = captureIo();
    expect((await runDeploy(aborted, request({ migrations: histories(["app/0000_schema", "app/0001_more"]), abortAt: "after-copy" }), abortIo)).status).toBe(1);
    expect(abortIo.out).toContain(`copied database ${db(2)} into ${db(3)}: fake copy`);
  });

  it("a failing check takes the same failure path", async () => {
    const t = deployedTarget(2);
    t.checkFailure = new Error("row count of notes changed: 5 → 4");
    const io = captureIo();
    const result = await runDeploy(t, request({ migrations: histories(["app/0000_schema", "app/0001_more"]) }), io);
    expect(result.status).toBe(1);
    expect(result.failure?.step).toBe("migrate");
    expect(t.databaseNames(stage)).toEqual([db(2)]);
    expect(t.answering(stage)).toBe(db(2));
    expect(io.err).toMatch(/check of the migrated database failed: row count of notes changed/);
    expect(io.err).toContain(`stage state: previous version restarted; database ${db(2)} unchanged`);
    expect(io.err).not.toContain("not answering");
  });

  it("failing stop, copy or old-database deletion also restart the previous version on the unchanged database", async () => {
    for (const op of ["stopApp", "copyDatabase", "dropDatabase"] as const) {
      const t = deployedTarget(2).fail(op, new Error(`${op} broke`), 1);
      const io = captureIo();
      const result = await runDeploy(t, request({ migrations: histories(["app/0000_schema", "app/0001_more"]) }), io);
      expect(result.status, op).toBe(1);
      expect(t.databaseNames(stage), op).toEqual([db(2)]);
      expect(t.answering(stage), op).toBe(db(2));
      expect(io.err, op).toContain(`${op} broke`);
      expect(io.err, op).toContain(`stage state: previous version restarted; database ${db(2)} unchanged`);
      expect(io.err, op).not.toContain("not answering");
    }
  });

  it("[CLI-AC-003] a failing cleanup keeps the original failure's status, step and message, and reports the cleanup failure", async () => {
    const t = deployedTarget(2);
    t.failingMigrations.set("app/0001_more", new Error("syntax error"));
    t.fail("dropDatabase", new Error("delete refused")).fail("startApp", new Error("route API down"));
    const io = captureIo();
    const result = await runDeploy(t, request({ migrations: histories(["app/0000_schema", "app/0001_more"]) }), io);
    expect(result.status).toBe(1);
    expect(result.failure).toMatchObject({ step: "migrate", databaseError: "syntax error" });
    expect(result.failure?.cleanupErrors).toEqual([`deleting new database ${db(3)}: delete refused`, "restarting the previous version: route API down"]);
    expect(io.err).toContain("database error: syntax error");
    expect(io.err).toContain("delete refused");
    expect(io.err).toContain("route API down");
    expect(io.err).toMatch(/previous version NOT restarted/);
    expect(io.err).toMatch(new RegExp(`${db(3)} left behind`));
  });

  it("a failing migration on a stage's first database deletes that database and reports no version deployed", async () => {
    const t = new FakeTarget();
    t.failingMigrations.set("app/0000_schema", new Error("bad"));
    const io = captureIo();
    const result = await runDeploy(t, request(), io);
    expect(result.status).toBe(1);
    expect(t.databaseNames(stage)).toEqual([]);
    expect(t.calls.some((c) => c.startsWith("deployCode") || c.startsWith("stopApp"))).toBe(false);
    expect(io.err).toMatch(/stage state: no version deployed/);
  });

  it("[CLI-AC-003] failures of steps 3, 5 and 6 stop the deploy with failure status naming the step", async () => {
    const cases = [
      ["deployInfrastructure", "infrastructure", /step 3 \(long-lived infrastructure\)/],
      ["deployCode", "code", /step 5 \(code\)/],
      ["startApp", "start", /step 6 \(start\)/],
    ] as const;
    for (const [op, step, text] of cases) {
      const t = deployedTarget(1).fail(op, new Error(`${op} exploded`));
      const io = captureIo();
      const result = await runDeploy(t, request(), io);
      expect(result.status, op).toBe(1);
      expect(result.failure?.step, op).toBe(step);
      expect(io.err, op).toMatch(text);
      expect(io.err, op).toContain(`${op} exploded`);
      expect(io.err, op).toMatch(/next action:/);
    }
  });

  it("health failure: failure status, the error code and requestId printed", async () => {
    const t = deployedTarget(1);
    t.health = { ok: false, message: "health returned 500", status: 500, code: "SEC.MISSING", requestId: "req-123" };
    const io = captureIo();
    const result = await runDeploy(t, request(), io);
    expect(result.status).toBe(1);
    expect(result.failure?.step).toBe("health");
    expect(io.err).toMatch(/step 7 \(health check\)/);
    expect(io.err).toContain("SEC.MISSING");
    expect(io.err).toContain("req-123");
  });
});

describe("deploy step 1: preflight (PROV-REQ-002, PROV-REQ-004)", () => {
  it("names every missing prerequisite and creates nothing", async () => {
    const t = deployedTarget(1);
    t.missingPrerequisites = ["CLOUDFLARE_API_TOKEN", "permission to create R2 API tokens"];
    const io = captureIo();
    const result = await runDeploy(
      t,
      request({ requiredSecrets: ["apiKey", "otherKey"], validateConfiguration: async () => ["config/cloudflare/test.json: unknown key \"x\""] }),
      io,
    );
    expect(result.status).toBe(1);
    expect(result.failure?.step).toBe("preflight");
    for (const name of ["CLOUDFLARE_API_TOKEN", "permission to create R2 API tokens", "otherKey", 'unknown key "x"']) expect(io.err).toContain(name);
    expect(io.err).not.toMatch(/\bapiKey\b/);
    expect(changingCalls(t)).toEqual([]);
  });

  it("[PROV-AC-004] (core part) an account set up by v0.2.0 (no email domain) is enough for a production deploy: the preflight passes and asks for no email domain (DEC-0698, DEC-0732)", async () => {
    const prod = { app: "notes", stage: "prod" };
    const t = new FakeTarget();
    t.stageState(prod).secrets = new Set();
    const io = captureIo();
    expect((await runDeploy(t, request({ stage: prod }), io)).status, io.err).toBe(0);
    expect(io.err).toBe("");
    expect(t.calls.some((c) => c.startsWith("deployCode notes/prod"))).toBe(true);
  });

  it("the result names the public origin only, for a production and a test stage: no sign-in page and no sender address (provisioning.md §2 'Publishing the result', DEC-0698)", async () => {
    const prod = { app: "notes", stage: "prod" };
    for (const s of [prod, stage]) {
      const t = new FakeTarget();
      t.stageState(s).secrets = new Set();
      const io = captureIo();
      expect((await runDeploy(t, request({ stage: s }), io)).status, io.err).toBe(0);
      expect(io.out).toContain(`public origin: https://${s.app}-${s.stage}.fake.example`);
      expect(io.out).not.toMatch(/sign-in page|sender address/);
    }
  });

  it("a production stage needs no retired Google setting or secret (DEC-0513)", async () => {
    const prod = { app: "notes", stage: "prod" };
    const t = new FakeTarget();
    t.stageState(prod).secrets = new Set();
    const io = captureIo();
    expect((await runDeploy(t, request({ stage: prod }), io)).status).toBe(0);
    expect(`${io.err}${io.out}`).not.toMatch(/google/i);
  });

  it("missing shared resources: deploy fails with a clear message to run setup-account, creating nothing", async () => {
    const t = new FakeTarget({ sharedResources: { "R2 bucket prototype-logs": "absent" } });
    const io = captureIo();
    expect((await runDeploy(t, request(), io)).status).toBe(1);
    expect(io.err).toContain("R2 bucket prototype-logs");
    expect(io.err).toMatch(/setup-account/);
    expect(changingCalls(t)).toEqual([]);
  });

  it("missing shared resources on a target with its own setup command: the message names that command (DEC-0802)", async () => {
    const t = new FakeTarget({ sharedResources: { "R2 bucket prototype-logs": "absent" }, setupCommand: "npm run fake-setup" });
    const io = captureIo();
    expect((await runDeploy(t, request(), io)).status).toBe(1);
    expect(io.err).toContain("the account's shared resources are missing (R2 bucket prototype-logs); run npm run fake-setup first");
    expect(io.err).not.toContain("setup-account");
    expect(changingCalls(t)).toEqual([]);
  });

  it("[PROV-AC-007] (core part) a shared resource owned by another account stops deploy with a message naming it and changes nothing", async () => {
    const t = new FakeTarget({ sharedResources: { "R2 bucket prototype-logs": "foreign" } });
    const io = captureIo();
    expect((await runDeploy(t, request(), io)).status).toBe(1);
    expect(io.err).toContain("R2 bucket prototype-logs");
    expect(io.err).toMatch(/another account/);
    expect(changingCalls(t)).toEqual([]);
  });

  it("a throwing check is reported as a missing prerequisite, not a crash", async () => {
    const t = new FakeTarget().fail("preflight", new Error("credentials rejected"));
    const io = captureIo();
    expect((await runDeploy(t, request(), io)).status).toBe(1);
    expect(io.err).toContain("credentials rejected");
    expect(changingCalls(t)).toEqual([]);
  });
});

describe("first deploy secret check (provisioning.md §2 'First Cloudflare deploy')", () => {
  it("checks the required secrets right after step 5; if any is unset, stops the app, names them and fails", async () => {
    const t = new FakeTarget();
    const io = captureIo();
    const result = await runDeploy(t, request({ requiredSecrets: ["apiKey", "mailKey"] }), io);
    expect(result.status).toBe(1);
    expect(result.failure?.step).toBe("code");
    expect(changingCalls(t).slice(-2)).toEqual([`deployCode notes/test-abc ${db(1)}`, "stopApp notes/test-abc"]);
    expect(t.calls).not.toContain("startApp notes/test-abc");
    expect(io.err).toContain("apiKey");
    expect(io.err).toContain("mailKey");
    expect(io.err).toMatch(/secrets set/);

    t.stageState(stage).secrets = new Set(["apiKey", "mailKey"]);
    expect((await runDeploy(t, request({ requiredSecrets: ["apiKey", "mailKey"] }), captureIo())).status).toBe(0);
    expect(t.answering(stage)).toBe(db(1));
  });
});

describe("generated app secrets on deploy (SEC-REQ-006, PL-11)", () => {
  const signing = { name: "signingKey", bytes: 32 };

  it("a first deploy generates each declared generated secret right after step 5, before start and health, with its declared bytes, printing its name and never its value", async () => {
    const t = new FakeTarget();
    const io = captureIo();
    const result = await runDeploy(t, request({ generatedSecrets: [signing, { name: "webhookKey", bytes: 64 }] }), io);
    expect(result.status, io.err).toBe(0);
    expect(changingCalls(t).slice(-4)).toEqual([`deployCode notes/test-abc ${db(1)}`, "setSecret notes/test-abc signingKey", "setSecret notes/test-abc webhookKey", "startApp notes/test-abc"]);
    expect(t.calls.indexOf("setSecret notes/test-abc webhookKey")).toBeLessThan(t.calls.findIndex((c) => c.startsWith("checkHealth")));
    for (const [name, bytes] of [["signingKey", 32], ["webhookKey", 64]] as const) {
      const value = t.secretValues.get(`notes/test-abc ${name}`)!;
      expect(value).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(Buffer.from(value, "base64url")).toHaveLength(bytes);
      expect(io.out + io.err).not.toContain(value);
    }
    expect(t.secretValues.get("notes/test-abc signingKey")).not.toBe(t.secretValues.get("notes/test-abc webhookKey"));
    expect(io.out).toContain("generated secret signingKey (32 random bytes)");
    expect(io.out).toContain("generated secret webhookKey (64 random bytes)");
  });

  it("never regenerates: a redeploy leaves a generated secret that is set (generated before or set by the owner) untouched", async () => {
    const t = deployedTarget(1);
    t.stageState(stage).secrets = new Set(["apiKey", "signingKey"]);
    const io = captureIo();
    expect((await runDeploy(t, request({ requiredSecrets: ["apiKey"], generatedSecrets: [signing] }), io)).status, io.err).toBe(0);
    expect(t.calls.filter((c) => c.startsWith("setSecret"))).toEqual([]);
    expect(io.out).not.toContain("generated secret");
  });

  it("a generated secret added to an already deployed app is not a missing prerequisite: the preflight passes and the deploy generates it", async () => {
    const t = deployedTarget(1);
    const io = captureIo();
    expect((await runDeploy(t, request({ requiredSecrets: ["apiKey"], generatedSecrets: [signing] }), io)).status, io.err).toBe(0);
    expect(t.calls).toContain("setSecret notes/test-abc signingKey");
    expect(io.err).not.toContain("signingKey");
  });

  it("on a first deploy with an unset owner secret, the generated secrets are still written before the deploy stops for the owner's", async () => {
    const t = new FakeTarget();
    const io = captureIo();
    const result = await runDeploy(t, request({ requiredSecrets: ["apiKey"], generatedSecrets: [signing] }), io);
    expect(result.status).toBe(1);
    expect(result.failure?.message).toBe("required secrets are not set: apiKey");
    expect(t.calls).toContain("setSecret notes/test-abc signingKey");
    // The second run only needs the owner's secret; the generated one stays as it was.
    const generated = t.secretValues.get("notes/test-abc signingKey");
    t.stageState(stage).secrets!.add("apiKey");
    expect((await runDeploy(t, request({ requiredSecrets: ["apiKey"], generatedSecrets: [signing] }), captureIo())).status).toBe(0);
    expect(t.calls.filter((c) => c === "setSecret notes/test-abc signingKey")).toHaveLength(1);
    expect(t.secretValues.get("notes/test-abc signingKey")).toBe(generated);
  });

  it("a failure writing a generated secret stops the deploy at step 5, naming the secret, never a value", async () => {
    const t = new FakeTarget().fail("setSecret", new Error("Cloudflare said no"));
    const io = captureIo();
    const result = await runDeploy(t, request({ generatedSecrets: [signing] }), io);
    expect(result.status).toBe(1);
    expect(result.failure?.step).toBe("code");
    expect(io.err).toContain("generating secret signingKey failed: Cloudflare said no");
    expect(io.err).toMatch(/run deploy again/);
    expect(t.calls).not.toContain("startApp notes/test-abc");
  });

  it("a stage kept stopped still gets its generated secrets", async () => {
    const t = deployedTarget(1);
    await t.stopApp(stage);
    t.stageState(stage).stopped = true;
    const io = captureIo();
    const result = await runDeploy(t, request({ generatedSecrets: [signing] }), io);
    expect(result, io.err).toMatchObject({ status: 0, stopped: true });
    expect(t.calls).toContain("setSecret notes/test-abc signingKey");
  });

  it("WP-05 evaluator: generated secrets at the PAR-504 and PAR-505 bounds are written with exactly 16 and 256 random bytes", async () => {
    const t = new FakeTarget();
    const io = captureIo();
    const result = await runDeploy(t, request({ generatedSecrets: [{ name: "minKey", bytes: 16 }, { name: "maxKey", bytes: 256 }] }), io);
    expect(result.status, io.err).toBe(0);
    expect(Buffer.from(t.secretValues.get("notes/test-abc minKey")!, "base64url")).toHaveLength(16);
    expect(Buffer.from(t.secretValues.get("notes/test-abc maxKey")!, "base64url")).toHaveLength(256);
  });
});

describe("runner-only abort points (compliance.md §2 'Deploy recovery')", () => {
  it("stopped after the database copy, a re-run leaves one database and the app answering", async () => {
    const t = deployedTarget(2);
    const req = request({ migrations: histories(["app/0000_schema", "app/0001_more"]) });
    const aborted = await runDeploy(t, { ...req, abortAt: "after-copy" }, captureIo());
    expect(aborted.status).toBe(1);
    expect(t.databaseNames(stage)).toEqual([db(2), db(3)]);
    expect(t.answering(stage)).toBeNull();
    expect((await runDeploy(t, req, captureIo())).status).toBe(0);
    expect(t.databaseNames(stage)).toHaveLength(1);
    expect(t.answering(stage)).toBe(t.databaseNames(stage)[0]);
  });

  it("stopped after the code deploy, a re-run leaves one database and the app answering", async () => {
    const t = deployedTarget(2);
    const req = request({ migrations: histories(["app/0000_schema", "app/0001_more"]) });
    const io = captureIo();
    expect((await runDeploy(t, { ...req, abortAt: "after-code" }, io)).status).toBe(1);
    expect(io.err).toMatch(/abort point after the code deploy/);
    expect(t.answering(stage)).toBeNull();
    expect((await runDeploy(t, req, captureIo())).status).toBe(0);
    expect(t.databaseNames(stage)).toEqual([db(3)]);
    expect(t.answering(stage)).toBe(db(3));
  });
});

describe("deploy's complete output and machine-readable result (PL-32, PL-13; DEC-0951, DEC-0952)", () => {
  const resourcesLine = `resources: runtime notes-test-abc, bucket notes-test-abc-files, database ${db(1)}`;

  it("a successful deploy prints and returns every resource of the stage: the target's (Worker, bucket) and the database, by kind and name", async () => {
    const t = new FakeTarget();
    t.stageState(stage).secrets = new Set();
    const io = captureIo();
    const result = await runDeploy(t, request(), io);
    expect(result.status, io.err).toBe(0);
    expect(result.resources).toEqual([
      { kind: "runtime", name: "notes-test-abc" },
      { kind: "bucket", name: "notes-test-abc-files" },
      { kind: "database", name: db(1) },
    ]);
    expect(io.out).toContain(resourcesLine);
  });

  it("a deploy that keeps a stopped stage stopped prints and returns the resources too", async () => {
    const t = deployedTarget(1);
    t.stageState(stage).stopped = true;
    const io = captureIo();
    const result = await runDeploy(t, request(), io);
    expect(result.status, io.err).toBe(0);
    expect(result.resources?.map((r) => r.name)).toEqual(["notes-test-abc", "notes-test-abc-files", db(1)]);
    expect(io.out).toContain(resourcesLine);
  });

  it("returns the generated secrets it wrote, by name only", async () => {
    const t = deployedTarget(1);
    const result = await runDeploy(t, request({ generatedSecrets: [{ name: "signingKey", bytes: 32 }] }), captureIo());
    expect(result.generatedSecrets).toEqual(["signingKey"]);
    expect(JSON.stringify(result)).not.toContain(t.secretValues.get("notes/test-abc signingKey")!);
  });

  it("missing owner secrets in the preflight: reason missing-secrets with the names, in declaration order", async () => {
    const result = await runDeploy(deployedTarget(1), request({ requiredSecrets: ["apiKey", "otherKey", "thirdKey"] }), captureIo());
    expect(result.failure).toMatchObject({ step: "preflight", reason: "missing-secrets", missingSecrets: ["otherKey", "thirdKey"] });
  });

  it("missing secrets beside another missing prerequisite: reason missing-prerequisites, still with the secret names", async () => {
    const t = deployedTarget(1);
    t.missingPrerequisites = ["CLOUDFLARE_API_TOKEN"];
    const result = await runDeploy(t, request({ requiredSecrets: ["otherKey"] }), captureIo());
    expect(result.failure).toMatchObject({ step: "preflight", reason: "missing-prerequisites", missingSecrets: ["otherKey"] });
  });

  it("a missing prerequisite without missing secrets: reason missing-prerequisites, no secret names", async () => {
    const result = await runDeploy(new FakeTarget({ sharedResources: { "R2 bucket prototype-logs": "absent" } }), request(), captureIo());
    expect(result.failure?.reason).toBe("missing-prerequisites");
    expect(result.failure?.missingSecrets).toBeUndefined();
  });

  it("a first deploy's deferred secret check: reason missing-secrets at step code, with the names", async () => {
    const result = await runDeploy(new FakeTarget(), request({ requiredSecrets: ["apiKey", "mailKey"] }), captureIo());
    expect(result.failure).toMatchObject({ step: "code", reason: "missing-secrets", missingSecrets: ["apiKey", "mailKey"] });
  });

  it("a failing migration: reason migration-failed; a failing health check: health-check-failed; another step: step-failed", async () => {
    const migrating = deployedTarget(2);
    migrating.failingMigrations.set("app/0001_more", new Error('near "TABEL": syntax error'));
    const migration = await runDeploy(migrating, request({ migrations: histories(["app/0000_schema", "app/0001_more"]) }), captureIo());
    expect(migration.failure).toMatchObject({ step: "migrate", reason: "migration-failed" });

    const unhealthy = deployedTarget(1);
    unhealthy.health = { ok: false, message: "health returned 500", status: 500 };
    expect((await runDeploy(unhealthy, request(), captureIo())).failure).toMatchObject({ step: "health", reason: "health-check-failed" });

    const broken = deployedTarget(1).fail("deployInfrastructure", new Error("exploded"));
    expect((await runDeploy(broken, request(), captureIo())).failure).toMatchObject({ step: "infrastructure", reason: "step-failed" });
  });
});
