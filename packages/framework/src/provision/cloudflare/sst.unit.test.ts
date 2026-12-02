import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";
import { secretLocation } from "../../config/secret-locations.js";
import { processSstExec, runSst, SHARED_FRAMEWORK_SECRETS, sstBinary, sstProgram, writeSstApp, type SstExec, type SstInput } from "./sst.js";
import { logicalSecretName } from "./worker.js";

const stage = { app: "notes", stage: "test-abc" };

const code = {
  bundle: "/app/.framework/cloudflare/worker.js",
  assetsDirectory: "/app/dist/client",
  compatibilityDate: "2026-10-01",
  // Not a WorkerCode field (the flags come from the Worker settings); kept to show it is ignored.
  compatibilityFlags: ["something_else"],
  variables: { FRAMEWORK_DEPLOYMENT: "notes/test-abc" },
  logBucketBinding: "LOGS",
};

const worker = { publicOrigin: "https://notes-test-abc.example.workers.dev", database: { id: "d1-uuid", name: "notes-test-abc-db-1" }, code };
const full: SstInput = { stage, worker };

/**
 * Runs the generated `sst.config.ts` against stand-ins for SST's globals, the way SST evaluates
 * it, and returns the app settings and each component's arguments after its transforms ran.
 */
function evaluate(source: string) {
  const js = transformSync(source, { loader: "ts", format: "cjs" }).code;
  const components: { type: string; name: string; args: Record<string, unknown>; transformed: Record<string, unknown> }[] = [];
  const component = (type: string, key: string) =>
    function (this: unknown, name: string, args: Record<string, unknown>) {
      const transform = (args.transform as Record<string, (a: Record<string, unknown>) => void> | undefined)?.[key];
      const transformed: Record<string, unknown> = { bindings: [{ type: "plain_text", name: "SST_RESOURCE_App", text: "{}" }] };
      transform?.(transformed);
      components.push({ type, name, args, transformed });
    };
  const sst = { cloudflare: { Bucket: component("Bucket", "bucket"), Worker: component("Worker", "worker"), DEFAULT_ACCOUNT_ID: "account-from-env" } };
  // Raw Pulumi Cloudflare resources (cloudflare.md §2: only where SST has no component), with their resource options.
  const resources: { type: string; name: string; args: Record<string, unknown>; opts: Record<string, unknown> | undefined }[] = [];
  const cloudflare = {
    WorkersCustomDomain: function (this: unknown, name: string, args: Record<string, unknown>, opts?: Record<string, unknown>) {
      resources.push({ type: "WorkersCustomDomain", name, args, opts });
    },
  };
  const $util = { output: <T>(v: T) => ({ apply: <R>(f: (x: T) => R) => f(v) }) };
  let config: { app(input: unknown): unknown; run(): Promise<unknown> } | undefined;
  const $config = (c: typeof config) => (config = c);
  const module = { exports: {} as Record<string, unknown> };
  new Function("module", "exports", "$config", "sst", "$util", "cloudflare", js)(module, module.exports, $config, sst, $util, cloudflare);
  return { config: config!, components, resources };
}

describe("the SST app built from the app definition (PROV-REQ-001; cloudflare.md §2; DEC-0084, DEC-0087)", () => {
  it("is valid TypeScript with SST's settings: app name, never retains resources, state home on Cloudflare, the pinned provider", () => {
    const { config } = evaluate(sstProgram(full));
    expect(config.app({ stage: "test-abc" })).toEqual({ name: "notes", removal: "remove", home: "cloudflare", providers: { cloudflare: "6.15.0" } });
  });

  it("[CF-AC-002] declares the stage bucket and the stage Worker with fixed names, the stage's D1 database, bucket and the shared log bucket bound", async () => {
    const { config, components } = evaluate(sstProgram(full));
    await config.run();
    expect(components.map((c) => `${c.type} ${c.name}`)).toEqual(["Bucket Files", "Worker Worker"]);
    expect(components[0]!.transformed.name).toBe("notes-test-abc-files");
    const worker = components[1]!;
    expect(worker.args.handler).toBe(code.bundle);
    expect(worker.args.url).toBe(true);
    expect(worker.args.assets).toEqual({ directory: "/app/dist/client", notFoundHandling: "none", runWorkerFirst: ["/api", "/api/*"] });
    expect(worker.args.environment).toEqual({ FRAMEWORK_DEPLOYMENT: "notes/test-abc", FRAMEWORK_PUBLIC_ORIGIN: "https://notes-test-abc.example.workers.dev" });
    expect(worker.transformed.scriptName).toBe("notes-test-abc");
    expect(worker.transformed.compatibilityDate).toBe("2026-10-01");
    expect(worker.transformed.compatibilityFlags).toEqual(["nodejs_compat"]);
    expect(worker.transformed.bindings).toEqual([
      { type: "plain_text", name: "SST_RESOURCE_App", text: "{}" },
      { type: "d1", name: "DB", id: "d1-uuid" },
      { type: "r2_bucket", name: "FILES", bucketName: "notes-test-abc-files" },
      { type: "r2_bucket", name: "LOGS", bucketName: "prototype-logs" },
    ]);
  });

  it("keeps the secrets set through the Cloudflare API: keepBindings guard, and no SECRET_* binding is ever declared (DEC-0087)", async () => {
    const { config, components } = evaluate(sstProgram(full));
    await config.run();
    expect(components[1]!.transformed.keepBindings).toEqual(["secret_text", "secret_key"]);
    expect(() => sstProgram({ stage, worker: { ...worker, code: { ...code, variables: { SECRET_API_KEY: "x" } } } })).toThrow(/SECRET_API_KEY.*would replace the Worker secret/);
    expect(() => sstProgram({ stage, worker: { ...worker, code: { ...code, logBucketBinding: "SECRET_LOGS" } } })).toThrow(/SECRET_LOGS/);
  });

  it("serves the built client as static assets with D-01's settings: no asset-layer fallback (unmatched paths reach the Worker, DEC-0831), the Worker first for /api and /api/* (CF-REQ-001; D-06-1)", async () => {
    const { config, components } = evaluate(sstProgram(full));
    await config.run();
    expect(components[1]!.args.assets).toEqual({ directory: "/app/dist/client", notFoundHandling: "none", runWorkerFirst: ["/api", "/api/*"] });
    const { assetsDirectory: _client, ...withoutClient } = code;
    const noClient = evaluate(sstProgram({ stage, worker: { ...worker, code: withoutClient } }));
    await noClient.config.run();
    expect(noClient.components[1]!.args.assets).toBeUndefined();
    expect(() => sstProgram({ stage, worker: { ...worker, publicOrigin: "https://notes-test-abc.example.workers.dev/path" } })).toThrow(/public origin/);
  });

  it("[CF-AC-003] the Worker carries the compatibility flag nodejs_compat from the Worker settings, whatever the built code says", async () => {
    const { compatibilityFlags: _flags, ...withoutFlags } = code;
    for (const c of [code, withoutFlags]) {
      const { config, components } = evaluate(sstProgram({ stage, worker: { ...worker, code: c } }));
      await config.run();
      expect(components[1]!.transformed.compatibilityFlags).toEqual(["nodejs_compat"]);
    }
  });

  it("a production stage needs no email domain and binds exactly DB, FILES and LOGS: no EMAIL send_email binding and no FRAMEWORK_MAIL_FROM (cloudflare.md §2 v0.2.0 amendment, DEC-0698, DEC-0732)", async () => {
    const prodStage = { app: "notes", stage: "prod" };
    const prodWorker = { ...worker, publicOrigin: "https://notes-prod.example.workers.dev" };
    const { config, components } = evaluate(sstProgram({ stage: prodStage, worker: prodWorker }));
    await config.run();
    const w = components[1]!;
    expect(w.transformed.bindings).toEqual([
      { type: "plain_text", name: "SST_RESOURCE_App", text: "{}" },
      { type: "d1", name: "DB", id: "d1-uuid" },
      { type: "r2_bucket", name: "FILES", bucketName: "notes-prod-files" },
      { type: "r2_bucket", name: "LOGS", bucketName: "prototype-logs" },
    ]);
    expect(w.args.environment).toEqual({
      FRAMEWORK_DEPLOYMENT: "notes/test-abc",
      FRAMEWORK_PUBLIC_ORIGIN: "https://notes-prod.example.workers.dev",
    });
  });

  it("binds each Secrets Store secret under its SECRET_<NAME> name as a secrets_store_secret binding; only that binding type may take a SECRET_* name (DEC-0727)", async () => {
    const secretsStore = [{ binding: "SECRET_FRAMEWORK_R2_ACCESS_KEY_ID", storeId: "store1", secretName: "PROTOTYPE_R2_ACCESS_KEY_ID" }];
    const { config, components } = evaluate(sstProgram({ stage, worker: { ...worker, secretsStore } }));
    await config.run();
    expect(components[1]!.transformed.bindings).toContainEqual({ type: "secrets_store_secret", name: "SECRET_FRAMEWORK_R2_ACCESS_KEY_ID", storeId: "store1", secretName: "PROTOTYPE_R2_ACCESS_KEY_ID" });
    expect(components[1]!.transformed.keepBindings).toEqual(["secret_text", "secret_key"]);
    expect(() => sstProgram({ stage, worker: { ...worker, secretsStore: [{ ...secretsStore[0]!, binding: "R2_KEY" }] } })).toThrow(/Secrets Store binding R2_KEY.*SECRET_/);
    expect(() => sstProgram({ stage, worker: { ...worker, secretsStore, code: { ...code, variables: { SECRET_FRAMEWORK_R2_ACCESS_KEY_ID: "x" } } } })).toThrow(/would replace the Worker secret/);
  });

  it("every shared framework secret's binding name maps back to its logical name (deploy deletes the Worker secret of that name)", () => {
    expect(SHARED_FRAMEWORK_SECRETS.map((name) => logicalSecretName(secretLocation("cloudflare", name)))).toEqual([...SHARED_FRAMEWORK_SECRETS]);
  });

  it("only the shared framework secrets may come from Secrets Store (D7: per-app secrets stay Worker secrets), each once, with a store and a secret name (DEC-0727)", () => {
    const one = { binding: "SECRET_FRAMEWORK_R2_ACCESS_KEY_ID", storeId: "store1", secretName: "PROTOTYPE_R2_ACCESS_KEY_ID" };
    const program = (secretsStore: { binding: string; storeId: string; secretName: string }[]) => () => sstProgram({ stage, worker: { ...worker, secretsStore } });
    for (const binding of ["SECRET_API_KEY", "SECRET_FRAMEWORK_SESSION_KEY", "SECRET_", "SECRET_framework_r2_access_key_id"]) {
      expect(program([{ ...one, binding }])).toThrow(new RegExp(`Secrets Store binding ${binding} is not one of the shared framework secrets`));
    }
    expect(program([one, { ...one, secretName: "OTHER" }])).toThrow(/SECRET_FRAMEWORK_R2_ACCESS_KEY_ID is bound twice/);
    expect(program([{ ...one, storeId: "" }])).toThrow(/names no store or secret/);
    expect(program([{ ...one, secretName: "" }])).toThrow(/names no store or secret/);
    expect(program([one, { ...one, binding: "SECRET_FRAMEWORK_R2_SECRET_ACCESS_KEY", secretName: "PROTOTYPE_R2_SECRET_ACCESS_KEY" }])).not.toThrow();
  });

  it("with the auth app given, the Worker binds AUTH to its AuthApp entrypoint and gets FRAMEWORK_AUTH_APP_ORIGIN (DEC-0667, DEC-0661); without it neither", async () => {
    const authApp = { service: "prototype-auth", origin: "https://prototype-auth.example.workers.dev" };
    const { config, components } = evaluate(sstProgram({ stage, worker: { ...worker, authApp } }));
    await config.run();
    const w = components[1]!;
    expect(w.transformed.bindings).toContainEqual({ type: "service", name: "AUTH", service: "prototype-auth", entrypoint: "AuthApp" });
    expect((w.args.environment as Record<string, string>)["FRAMEWORK_AUTH_APP_ORIGIN"]).toBe("https://prototype-auth.example.workers.dev");

    const plain = evaluate(sstProgram(full));
    await plain.config.run();
    expect((plain.components[1]!.transformed.bindings as { name: string }[]).some((b) => b.name === "AUTH")).toBe(false);
    expect("FRAMEWORK_AUTH_APP_ORIGIN" in (plain.components[1]!.args.environment as object)).toBe(false);
  });

  it("declares one Worker custom domain per hostname, on the stage Worker, in its zone, after the Worker (PL-15, DEC-0943)", async () => {
    const domains = [
      { hostname: "notes.example.com", zoneId: "zone-1" },
      { hostname: "www.notes.example.org", zoneId: "zone-2" },
    ];
    const { config, components, resources } = evaluate(sstProgram({ stage, worker: { ...worker, publicOrigin: "https://notes.example.com", domains } }));
    await config.run();
    expect(resources.map((r) => `${r.type} ${r.name}`)).toEqual(["WorkersCustomDomain Domain-notes.example.com", "WorkersCustomDomain Domain-www.notes.example.org"]);
    expect(resources[0]!.args).toEqual({ accountId: "account-from-env", hostname: "notes.example.com", service: "notes-test-abc", zoneId: "zone-1" });
    expect(resources[1]!.args).toMatchObject({ hostname: "www.notes.example.org", service: "notes-test-abc", zoneId: "zone-2" });
    // The domain names the Worker by its script name, so it must be created after the Worker's upload.
    const workerComponent = components.find((c) => c.type === "Worker");
    for (const r of resources) expect((r.opts?.dependsOn as unknown[] | undefined)?.length, r.name).toBe(1);
    expect(workerComponent).toBeDefined();
    // The Worker keeps its workers.dev address; the public origin variable is the canonical domain's.
    expect(workerComponent!.args.url).toBe(true);
    expect((workerComponent!.args.environment as Record<string, string>).FRAMEWORK_PUBLIC_ORIGIN).toBe("https://notes.example.com");
  });

  it("without domains, and without a Worker, declares no custom domain (an earlier deploy's domains are detached by SST)", async () => {
    for (const input of [full, { stage }, { stage, worker: { ...worker, domains: [] } }]) {
      const { config, resources } = evaluate(sstProgram(input));
      await config.run();
      expect(resources).toEqual([]);
    }
  });

  it("refuses a domain without a zone, or one listed twice", () => {
    expect(() => sstProgram({ stage, worker: { ...worker, domains: [{ hostname: "a.example.com", zoneId: "" }] } })).toThrow(/a\.example\.com.*zone/);
    expect(() => sstProgram({ stage, worker: { ...worker, domains: [{ hostname: "a.example.com", zoneId: "z" }, { hostname: "a.example.com", zoneId: "z" }] } })).toThrow(/a\.example\.com.*twice/);
  });

  it("without a Worker (step 3 of a first deploy; remove) declares only the long-lived bucket", async () => {
    const { config, components } = evaluate(sstProgram({ stage }));
    await config.run();
    expect(components.map((c) => c.name)).toEqual(["Files"]);
  });

  it("a variable that is not a string literal-safe value is embedded as JSON, never as code", async () => {
    const { config, components } = evaluate(sstProgram({ stage, worker: { ...worker, code: { ...code, variables: { X: '"; process.exit(1); "' } } } }));
    await config.run();
    expect((components[1]!.args.environment as Record<string, string>).X).toBe('"; process.exit(1); "');
  });
});

describe("running SST (DEC-0107)", () => {
  const exec = (code = 0, output = "✓ Complete"): SstExec & { calls: { args: readonly string[]; cwd: string; env: Record<string, string> }[] } => {
    const calls: { args: readonly string[]; cwd: string; env: Record<string, string> }[] = [];
    const f: SstExec = async (args, options) => {
      calls.push({ args, cwd: options.cwd, env: options.env });
      return { code, output };
    };
    return Object.assign(f, { calls });
  };

  it("writes the app into its own directory with a package.json", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "sst-")), "sst");
    writeSstApp(dir, full);
    expect(readFileSync(join(dir, "sst.config.ts"), "utf8")).toBe(sstProgram(full));
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))).toEqual({ name: "notes-sst", private: true, type: "module" });
  });

  it("installs SST's platform once, then deploys the stage with the SST environment; step 3 targets only the bucket", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sst-"));
    const e = exec();
    const env = { CLOUDFLARE_API_TOKEN: "placeholder", CLOUDFLARE_ACCOUNT_ID: "acc" };
    await runSst(e, { dir, env, stage }, "deploy", { target: "Files" });
    expect(e.calls.map((c) => c.args)).toEqual([
      ["install", "--stage", "test-abc"],
      ["deploy", "--stage", "test-abc", "--target", "Files"],
    ]);
    expect(e.calls[1]!.cwd).toBe(dir);
    expect(e.calls[1]!.env).toMatchObject({ CLOUDFLARE_DEFAULT_ACCOUNT_ID: "acc", NODE_USE_ENV_PROXY: "1" });

    mkdirSync(join(dir, ".sst", "platform"), { recursive: true });
    const again = exec();
    await runSst(again, { dir, env, stage }, "remove");
    expect(again.calls.map((c) => c.args)).toEqual([["remove", "--stage", "test-abc"]]);
    expect(existsSync(dir)).toBe(true);
  });

  it("a failing SST run throws with the command and the end of its output", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sst-"));
    mkdirSync(join(dir, ".sst", "platform"), { recursive: true });
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    await expect(runSst(exec(1, `${lines}\n✕ Failed: boom`), { dir, env: {}, stage }, "deploy")).rejects.toThrow(/sst deploy --stage test-abc failed \(exit 1\):[\s\S]*✕ Failed: boom/);
    const error = await runSst(exec(1, `${lines}\n✕ Failed: boom`), { dir, env: {}, stage }, "deploy").then(() => new Error("no rejection"), (e: unknown) => e as Error);
    expect(error.message).not.toContain("line 0\n");
  });

  it("PL-33: every line of SST's own output in the failure is labelled [sst], so it never reads as the framework's or the app's error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sst-"));
    mkdirSync(join(dir, ".sst", "platform"), { recursive: true });
    const error = await runSst(exec(1, "Deploying\n✕ Failed: boom"), { dir, env: {}, stage }, "deploy").then(() => new Error("no rejection"), (e: unknown) => e as Error);
    expect(error.message).toBe("sst deploy --stage test-abc failed (exit 1):\n[sst] Deploying\n[sst] ✕ Failed: boom");
  });

  it("WP-17 evaluation B-3 (DEC-0974): a token SST was given is redacted from the quoted lines, as is a bearer token", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sst-"));
    mkdirSync(join(dir, ".sst", "platform"), { recursive: true });
    const token = "api-token-0123456789abcdef";
    const env = { CLOUDFLARE_API_TOKEN: token };
    const error = await runSst(exec(1, `env CLOUDFLARE_API_TOKEN=${token}\nAuthorization: Bearer other-0123456789abcdef\n✕ Failed`), { dir, env, stage }, "deploy").then(() => new Error("no rejection"), (e: unknown) => e as Error);
    expect(error.message).not.toContain(token);
    expect(error.message).not.toContain("other-0123456789abcdef");
    expect(error.message).toContain("[sst] env CLOUDFLARE_API_TOKEN=[redacted]");
  });

  it("the real runner spawns the command in the app directory with the given environment and collects stdout and stderr", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sst-"));
    const script = join(dir, "fake-sst");
    writeFileSync(script, '#!/bin/sh\necho "args: $*"\necho "proxy: $NODE_USE_ENV_PROXY" >&2\npwd\nexit 3\n');
    chmodSync(script, 0o755);
    const r = await processSstExec(script)(["deploy", "--stage", "test-abc"], { cwd: dir, env: { PATH: process.env.PATH ?? "", NODE_USE_ENV_PROXY: "1" } });
    expect(r.code).toBe(3);
    expect(r.output).toContain("args: deploy --stage test-abc");
    expect(r.output).toContain("proxy: 1");
    expect(r.output).toContain(dir);
  });

  it("finds the SST binary of the pinned sst package", () => {
    expect(existsSync(sstBinary())).toBe(true);
  });
});
