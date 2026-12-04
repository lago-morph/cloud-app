/**
 * One rule for the framework secrets a cloud stage gets (DEC-0937, DEC-0969, DEC-0971): `deploy`
 * (step 5) generates, `describe` lists and `secrets list` reports exactly what
 * `cloudGeneratedFrameworkSecrets(authMode)` returns. The rule is replaced here by one that returns a
 * name per sign-in mode that no real rule would, so a consumer that stops calling it (an inlined
 * copy of the rule, a hard-coded session key) or passes the wrong mode fails.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createDeployment } from "../../core/identity.js";
import { FakeTarget } from "../../provision/core/fake-target.js";
import { runDeploy } from "../../provision/core/deploy.js";
import type { HealthOutcome } from "../../provision/core/operations.js";
import { ACCOUNT, FakeCloud, FakeDatabases } from "../../provision/cloudflare/fake-cloud.test-support.js";
import { createCloudflareTarget } from "../../provision/cloudflare/target.js";
import { captureIo } from "../io.test-support.js";
import { stageDescription, type DescribedApp } from "./describe.js";
import { secretsCommand } from "./secrets.js";
import { cloudSecrets } from "./secrets-cloud.js";

type Mode = "cloudflare" | "app" | "none";
const MODES: readonly Mode[] = ["cloudflare", "app", "none"];
/** The name the replaced rule returns for `mode`: lowerCamelCase with the reserved prefix. */
const sentinel = (mode: Mode): string => `frameworkSharedRule${mode[0]!.toUpperCase()}${mode.slice(1)}`;

vi.mock("../../secrets/names.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../secrets/names.js")>();
  return { ...actual, cloudGeneratedFrameworkSecrets: (mode: Mode = "cloudflare") => [sentinel(mode)] };
});

const STAGE = { app: "notes", stage: "test-abc" };

async function deployed(mode: Mode): Promise<string[]> {
  const cloud = FakeCloud.withSharedResources();
  const target = createCloudflareTarget({
    api: cloud.api,
    accountId: ACCOUNT,
    env: { CLOUDFLARE_API_TOKEN: "placeholder", CLOUDFLARE_ACCOUNT_ID: ACCOUNT, PATH: "/usr/bin" },
    appDir: mkdtempSync(join(tmpdir(), "cf-shared-rule-")),
    databases: new FakeDatabases(),
    sst: cloud.sst,
    fetch: (async () => new Response(null, { status: 204 })) as unknown as typeof fetch,
    code: { bundle: "/app/.framework/cloudflare/worker.js", compatibilityDate: "2026-10-01", logBucketBinding: "LOGS" },
    files: {
      bucketCors: (origin) => ({ rules: [{ allowed: { origins: [origin], methods: ["PUT", "GET"], headers: ["Content-Type"] }, maxAgeSeconds: 60 }] }),
      storagePreflight: async (): Promise<HealthOutcome> => ({ ok: true }),
    },
    randomKey: () => "generated-key",
    sleep: async () => {},
    authMode: mode,
  });
  const io = captureIo();
  expect((await runDeploy(target, { stage: STAGE, migrations: { framework: [], app: [] }, requiredSecrets: [] }, io)).status, io.err).toBe(0);
  return [...(cloud.workers.get("notes-test-abc")?.secrets.keys() ?? [])].filter((s) => s.startsWith("SECRET_FRAMEWORK_SHARED_RULE"));
}

function described(mode: Mode): string[] {
  const definition = { name: "notes", config: {}, secrets: [], tables: {}, routes: () => undefined, auth: mode } as unknown as DescribedApp;
  const d = stageDescription({ definition, deployment: createDeployment({ app: "notes", target: "cloudflare", stage: STAGE.stage }), framework: {} });
  return d.secrets.filter((s) => s.kind === "framework").map((s) => s.name);
}

async function listed(mode: Mode): Promise<string[]> {
  const fake = new FakeTarget();
  fake.stageState(STAGE).secrets = new Set();
  const run = secretsCommand({
    loadDeclaredSecrets: async () => [],
    loadAuthMode: async () => mode,
    setLocalSecret: async () => undefined,
    listLocalSecrets: async () => new Set(),
    cloud: cloudSecrets({ env: {}, appName: async () => "notes", operations: () => fake }),
  });
  const io = captureIo("/apps/notes");
  expect(await run(["list", "--target", "cloudflare", "--stage", STAGE.stage], io)).toBe(0);
  return [...io.out.matchAll(/^ {2}(framework\w+) /gm)].map((m) => m[1]!);
}

describe("deploy, describe and secrets list share cloudGeneratedFrameworkSecrets (DEC-0937, DEC-0969, DEC-0971)", () => {
  for (const mode of MODES) {
    it(`auth "${mode}": deploy generates, describe lists and secrets list reports what the rule returns for "${mode}"`, async () => {
      const expected = sentinel(mode);
      const location = `SECRET_${expected.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`;
      expect(await deployed(mode), "deploy step 5").toEqual([location]);
      expect(described(mode), "describe").toEqual([expected]);
      expect(await listed(mode), "secrets list").toEqual([expected]);
    });
  }
});
