/**
 * The stage's Cron Triggers in the generated SST program (CORE-REQ-010, DEC-0888): one
 * `cloudflare.WorkersCronTrigger` on the stage's Worker script with the stage's distinct crons, as
 * SST 4.17.2's own `sst.cloudflare.Cron` declares it; none when the stage has no crons, so a deploy
 * without jobs (or with every job off) deletes the trigger, and `remove` deletes it with the Worker.
 * The live check is the Cloud criterion CORE-AC-014.
 *
 * Edge cases: no `crons` field, an empty list, one cron, several, a duplicate; the bucket-only
 * program (no Worker) declares no trigger; the account comes from SST's environment, never embedded.
 */
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";
import { CRON_COMPONENT, sstProgram, type SstInput, type WorkerCode } from "./sst.js";

const stage = { app: "notes", stage: "prod" };
const code: WorkerCode = { bundle: "/app/.framework/cloudflare/worker.js", compatibilityDate: "2026-10-01", logBucketBinding: "LOGS" };
const worker = { publicOrigin: "https://notes-prod.example.workers.dev", database: { id: "d1-uuid", name: "notes-prod-db-1" }, code };

interface Declared {
  readonly type: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

/** Runs the program against stand-ins for SST's globals and the Pulumi Cloudflare provider. */
async function declared(input: SstInput, env: Record<string, string> = { CLOUDFLARE_DEFAULT_ACCOUNT_ID: "acc-1" }): Promise<Declared[]> {
  const js = transformSync(sstProgram(input), { loader: "ts", format: "cjs" }).code;
  const out: Declared[] = [];
  const component = (type: string) =>
    function (this: Record<string, unknown>, name: string, args: Record<string, unknown>) {
      out.push({ type, name, args });
      const transform = (args.transform as Record<string, (a: Record<string, unknown>) => void> | undefined)?.worker;
      const script: Record<string, unknown> = {};
      transform?.(script);
      this.nodes = { worker: { scriptName: script.scriptName } };
    };
  const sst = { cloudflare: { Bucket: component("Bucket"), Worker: component("Worker") } };
  const cloudflare = { WorkersCronTrigger: component("WorkersCronTrigger") };
  const $util = { output: <T>(v: T) => ({ apply: <R>(f: (x: T) => R) => f(v) }) };
  let config: { run(): Promise<unknown> } | undefined;
  const $config = (c: typeof config) => (config = c);
  const module = { exports: {} };
  new Function("module", "exports", "$config", "sst", "$util", "cloudflare", "process", js)(module, module.exports, $config, sst, $util, cloudflare, { env });
  await config?.run();
  return out;
}

describe("Cron Triggers of a stage's scheduled jobs (CORE-REQ-010, DEC-0888)", () => {
  it("declares one WorkersCronTrigger on the stage's Worker script with each distinct cron, the account from SST's environment", async () => {
    const components = await declared({ stage, worker: { ...worker, code: { ...code, crons: ["0 6 * * *", "*/15 * * * *", "0 6 * * *"] } } });
    expect(components.map((c) => `${c.type} ${c.name}`)).toEqual(["Bucket Files", "Worker Worker", `WorkersCronTrigger ${CRON_COMPONENT}`]);
    expect(components[2]?.args).toStrictEqual({
      accountId: "acc-1",
      scriptName: "notes-prod",
      schedules: [{ cron: "0 6 * * *" }, { cron: "*/15 * * * *" }],
    });
  });

  it("one cron gives one schedule", async () => {
    const components = await declared({ stage, worker: { ...worker, code: { ...code, crons: ["0 0 * * SUN"] } } });
    expect(components.find((c) => c.type === "WorkersCronTrigger")?.args.schedules).toStrictEqual([{ cron: "0 0 * * SUN" }]);
  });

  it.each([
    ["no crons field", code],
    ["an empty list (no jobs, or every job off on this stage)", { ...code, crons: [] }],
  ])("declares no trigger with %s, so a deploy deletes an earlier one", async (_label, c) => {
    const components = await declared({ stage, worker: { ...worker, code: c } });
    expect(components.map((x) => x.type)).toEqual(["Bucket", "Worker"]);
  });

  it("the bucket-only program (first deploy step 3, remove) declares no trigger", async () => {
    expect((await declared({ stage })).map((x) => x.type)).toEqual(["Bucket"]);
  });

  it("embeds the crons as JSON data, and no account ID", () => {
    const program = sstProgram({ stage, worker: { ...worker, code: { ...code, crons: ["0 6 * * *"] } } });
    expect(program).toContain('"crons": [\n      "0 6 * * *"\n    ]');
    expect(program).not.toContain("acc-1");
    expect(program).toContain("process.env.CLOUDFLARE_DEFAULT_ACCOUNT_ID");
  });
});
