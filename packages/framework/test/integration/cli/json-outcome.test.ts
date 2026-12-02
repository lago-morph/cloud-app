/**
 * `--json` outcomes end to end through the CLI dispatch (CLI-REQ-009, PL-13, PL-32; DEC-0950…DEC-0953),
 * on the Cloudflare target with the stage databases on real local D1 and the rest of the account in
 * the fake Cloudflare API (`../provision/support.ts`). Expectations come from the plan items, the
 * outcome contract (`docs/contracts/schemas/command-outcome.schema.json`) and CLI-REQ-004, not from
 * the implementation: every run's stdout is exactly one object valid against the contract, every
 * human line is on stderr, and no secret value (a generated one, the framework's session key, a value
 * set on standard input, the API token) appears in either stream.
 *
 * Fake-API runs: no criterion tag (plan-v0.2.0 §7a.1.4).
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import { captureIo } from "../../../src/cli/io.test-support.js";
import { runCommand, type CommandTable } from "../../../src/cli/main.js";
import { parseOutcome } from "../../../src/cli/outcome.test-support.js";
import { deployCommand } from "../../../src/cli/commands/deploy.js";
import { removeCommand } from "../../../src/cli/commands/remove.js";
import { secretsCommand } from "../../../src/cli/commands/secrets.js";
import { cloudSecrets } from "../../../src/cli/commands/secrets-cloud.js";
import type { Histories } from "../../../src/mig/apply.js";
import type { SecretDeclaration } from "../../../src/secrets/public.js";
import { devFixtureFiles, makeTempApp, runCli, uniqueValue } from "../core/harness/harness.js";
import { cleanTempDirs, ENV, histories, openWorld, workerOf, type World } from "../provision/support.js";

const STAGE = { app: "reference", stage: "test-json" };
const ARGS = ["--target", "cloudflare", "--stage", STAGE.stage, "--json"];

let world: World;
let h: Awaited<ReturnType<typeof histories>>;
beforeEach(async () => {
  h ??= await histories();
  world = await openWorld();
}, 60_000);
afterEach(async () => {
  await world?.d1.close();
});
afterAll(cleanTempDirs);

/** The CLI's own dispatch over the real commands, bound to this world. */
function table(declared: readonly SecretDeclaration[], migrations: Histories = h.v1): CommandTable {
  const required = declared.filter((d): d is string => typeof d === "string");
  const generated = declared.flatMap((d) => (typeof d === "string" ? [] : [{ name: d.name, bytes: d.generate.bytes }]));
  return {
    deploy: {
      summary: "",
      json: true,
      run: deployCommand({
        env: {},
        prepare: async () => ({ app: STAGE.app, migrations, requiredSecrets: required, generatedSecrets: generated, code: {} }),
        operations: () => world.target,
        recordDeployOutput: () => undefined,
      }),
    },
    secrets: {
      summary: "",
      json: true,
      run: secretsCommand({
        loadDeclaredSecrets: async () => declared,
        setLocalSecret: async () => undefined,
        listLocalSecrets: async () => new Set(),
        cloud: cloudSecrets({ env: {}, appName: async () => STAGE.app, operations: () => world.target }),
      }),
    },
    remove: { summary: "", json: true, run: removeCommand({ env: {}, appName: async () => STAGE.app, operations: () => world.target, forgetDeployOutput: () => undefined }) },
  };
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly outcome: Record<string, unknown>;
}

async function cli(t: CommandTable, argv: readonly string[], stdin: readonly string[] = []): Promise<Run> {
  const io = captureIo("/apps/reference", stdin);
  const code = await runCommand(argv, io, t);
  return { code, out: io.out, err: io.err, outcome: parseOutcome(io.out) };
}

/** Every value the stage's Worker holds as a secret, and the API token: none may be printed. */
function secretValues(): string[] {
  return [...(world.cloud.workers.get(workerOf(STAGE))?.secrets.values() ?? [])].filter((v) => v.length >= 8).concat(ENV.CLOUDFLARE_API_TOKEN);
}

function expectNoSecret(runs: readonly Run[]): void {
  const values = secretValues();
  expect(values.length, "the stage holds secrets to look for").toBeGreaterThan(1);
  for (const r of runs) for (const v of values) expect(`${r.out}\n${r.err}`.includes(v), "a secret value in the command's output").toBe(false);
}

describe("--json outcomes on the Cloudflare target with local D1 (CLI-REQ-009)", { timeout: 120_000 }, () => {
  it("a scripted deploy reads the Worker, bucket and database names, the public origin and the generated secret's name from one object; no value is printed", async () => {
    world.runtimeSecrets.add("signingKey");
    const t = table([{ name: "signingKey", generate: { bytes: 32 } }]);
    const r = await cli(t, ["deploy", ...ARGS]);
    expect(r.code, r.err).toBe(0);
    expect(r.outcome).toMatchObject({
      command: "deploy",
      status: "ok",
      exitCode: 0,
      target: "cloudflare",
      stage: STAGE.stage,
      resources: [
        { kind: "Worker", name: "reference-test-json" },
        { kind: "R2 bucket", name: "reference-test-json-files" },
        { kind: "D1 database", name: "reference-test-json-db-1" },
      ],
      generatedSecrets: ["signingKey"],
    });
    expect(r.outcome.publicOrigin).toMatch(/^https:\/\/reference-test-json\.[a-z0-9-]+\.workers\.dev$/);
    expect(world.cloud.workers.has(String((r.outcome.resources as { name: string }[])[0]!.name)), "the reported Worker exists").toBe(true);
    expect(r.err).toContain("resources: Worker reference-test-json, R2 bucket reference-test-json-files, D1 database reference-test-json-db-1");
    expectNoSecret([r]);
  });

  it("a missing owner secret is read by reason code and names; secrets set and list report by name; the next deploy passes; a newly declared secret stops the redeploy in the preflight", async () => {
    world.runtimeSecrets.add("apiKey");
    const first = await cli(table(["apiKey"]), ["deploy", ...ARGS]);
    expect(first.code).toBe(1);
    expect(first.outcome).toMatchObject({ status: "failed", step: "code", reason: "missing-secrets", missingSecrets: ["apiKey"] });

    const value = `api-${crypto.randomUUID()}`;
    const set = await cli(table(["apiKey"]), ["secrets", "set", "apiKey", ...ARGS], [`${value}\n`]);
    expect(set.code, set.err).toBe(0);
    expect(set.outcome).toMatchObject({ command: "secrets", status: "ok", secret: { name: "apiKey", location: expect.stringContaining("SECRET_API_KEY") } });

    const list = await cli(table(["apiKey", "mailKey"]), ["secrets", "list", ...ARGS]);
    expect(list.outcome).toMatchObject({
      status: "ok",
      secrets: [
        { name: "apiKey", state: "set", kind: "app" },
        { name: "mailKey", state: "missing", kind: "app" },
        { name: "frameworkSessionKey", state: "set", kind: "framework" },
      ],
      missingSecrets: ["mailKey"],
    });

    const again = await cli(table(["apiKey"]), ["deploy", ...ARGS]);
    expect(again.code, again.err).toBe(0);

    const redeploy = await cli(table(["apiKey", "mailKey"]), ["deploy", ...ARGS]);
    expect(redeploy.outcome).toMatchObject({ status: "failed", step: "preflight", reason: "missing-secrets", missingSecrets: ["mailKey"] });
    expect(secretValues()).toContain(value);
    expectNoSecret([first, set, list, again, redeploy]);
  });

  it("remove reports ok with no leftovers; a usage error is still one object", async () => {
    const t = table([]);
    expect((await cli(t, ["deploy", ...ARGS])).code).toBe(0);
    const removed = await cli(t, ["remove", ...ARGS]);
    expect(removed.code, removed.err).toBe(0);
    expect(removed.outcome).toEqual({ schema: "prototype-framework/command-outcome/1", command: "remove", status: "ok", exitCode: 0, target: "cloudflare", stage: STAGE.stage });
    expect(world.cloud.workers.has(workerOf(STAGE))).toBe(false);

    const usage = await cli(t, ["remove", "--target", "cloudflare", "--stage", "prod", "--json"]);
    expect(usage.outcome).toMatchObject({ status: "usage-error", exitCode: 2, reason: "usage" });
  });
});

describe("--json through the package binary on the local target (CLI-REQ-009, CLI-REQ-004)", { timeout: 300_000 }, () => {
  it(tag("CLI-AC-013", "secrets set and list: the process's stdout is exactly one object, the human lines are on its stderr, and the value read from standard input is in neither"), async () => {
    const app = await makeTempApp(devFixtureFiles({ name: "wp17jsonapp" }));
    try {
      const value = uniqueValue("wp17jsonsecret");
      const set = await runCli(["secrets", "set", "apiKey", "--target", "local", "--stage", "local", "--json"], { cwd: app.dir, stdin: value });
      expect(set.status, set.stderr).toBe(0);
      expect(parseOutcome(set.stdout)).toMatchObject({ command: "secrets", status: "ok", secret: { name: "apiKey", location: "SECRET_API_KEY in .dev.vars" } });
      expect(set.stderr).toContain("set secret apiKey");

      const list = await runCli(["secrets", "list", "--target", "local", "--stage", "local", "--json"], { cwd: app.dir });
      expect(list.status, list.stderr).toBe(0);
      const listed = parseOutcome(list.stdout);
      expect(listed).toMatchObject({ status: "ok", missingSecrets: ["unsetSecret"] });
      expect(listed.secrets).toContainEqual({ name: "apiKey", state: "set", kind: "app" });
      expect(list.stderr).toContain("values are never shown");

      const usage = await runCli(["secrets", "list", "--target", "local", "--json"], { cwd: app.dir });
      expect(usage.status).toBe(2);
      expect(parseOutcome(usage.stdout)).toMatchObject({ status: "usage-error", reason: "usage" });

      for (const r of [set, list, usage]) expect(r.output.includes(value), "the secret value in the output").toBe(false);
    } finally {
      await app.remove();
    }
  });
});
