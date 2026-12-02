/**
 * `--json` outcomes (CLI-REQ-009; PL-13; DEC-0950, DEC-0951): the dispatch's stdout/stderr split,
 * one object per run whatever happened, and the schema every emitted object must satisfy.
 * Expectations come from the plan item (PL-13) and the contract
 * `docs/contracts/schemas/command-outcome.schema.json`, not from the implementation.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateAgainstSchema } from "../evidence/schema.js";
import { UsageError } from "./args.js";
import { captureIo } from "./io.test-support.js";
import { JSON_COMMAND_NAMES, runCommand, type CommandTable } from "./main.js";
import { OUTCOME_SCHEMA } from "./outcome-schema.js";
import { parseOutcome } from "./outcome.test-support.js";
import { JSON_COMMANDS, OUTCOME_SCHEMA_ID, REASONS, report } from "./outcome.js";

const contract: unknown = JSON.parse(readFileSync(new URL("../../../../docs/contracts/schemas/command-outcome.schema.json", import.meta.url), "utf8"));

const table: CommandTable = {
  deploy: {
    summary: "",
    json: true,
    run: async (args, io) => {
      io.stdout(`deploying ${args.join(" ")}\n`);
      io.stderr("a warning\n");
      report(io, { target: "cloudflare", stage: "test-a", resources: [{ kind: "Worker", name: "app-test-a" }], publicOrigin: "https://app-test-a.x.workers.dev" });
      return 0;
    },
  },
  remove: { summary: "", json: true, run: async () => Promise.reject(new UsageError("--stage is missing")) },
  smoke: { summary: "", json: true, run: async () => Promise.reject(new Error("disk full")) },
  verify: {
    summary: "",
    json: true,
    run: async (_args, io) => {
      report(io, { step: "type checking", reason: "checks-failed", failedSteps: ["type checking"] });
      return 1;
    },
  },
  secrets: { summary: "", json: true, run: async () => 1 },
  build: { summary: "", run: async (args, io) => (io.stdout(`args: ${args.join(" ")}\n`), 0) },
};

describe("--json outcomes (CLI-REQ-009, DEC-0950)", () => {
  it("embeds exactly the contract file docs/contracts/schemas/command-outcome.schema.json", () => {
    expect(OUTCOME_SCHEMA).toEqual(contract);
  });

  it("the reason codes, commands and schema ID are the contract's", () => {
    const props = OUTCOME_SCHEMA.properties;
    expect([...REASONS].sort()).toEqual([...props.reason.enum].sort());
    expect([...JSON_COMMANDS].sort()).toEqual([...props.command.enum].sort());
    expect(props.schema.enum).toEqual([OUTCOME_SCHEMA_ID]);
  });

  it("exactly deploy, remove, smoke, probe, secrets and verify accept --json in the real command table", () => {
    expect([...JSON_COMMAND_NAMES].sort()).toEqual(["deploy", "probe", "remove", "secrets", "smoke", "verify"]);
  });

  it("success: stdout holds only the one outcome object; every human line goes to stderr; --json is not passed to the command", async () => {
    const io = captureIo();
    expect(await runCommand(["deploy", "--target", "cloudflare", "--json", "--stage", "test-a"], io, table)).toBe(0);
    const outcome = parseOutcome(io.out);
    expect(outcome).toEqual({
      schema: OUTCOME_SCHEMA_ID,
      command: "deploy",
      status: "ok",
      exitCode: 0,
      target: "cloudflare",
      stage: "test-a",
      resources: [{ kind: "Worker", name: "app-test-a" }],
      publicOrigin: "https://app-test-a.x.workers.dev",
    });
    expect(io.err).toBe("deploying --target cloudflare --stage test-a\na warning\n");
  });

  it("a usage error still prints one object: status usage-error, reason usage, exit 2, the message", async () => {
    const io = captureIo();
    expect(await runCommand(["remove", "--json"], io, table)).toBe(2);
    expect(parseOutcome(io.out)).toMatchObject({ command: "remove", status: "usage-error", exitCode: 2, reason: "usage", message: "--stage is missing" });
    expect(io.err).toContain("remove: --stage is missing");
  });

  it("a thrown error prints one object: status failed, reason failed, exit 1", async () => {
    const io = captureIo();
    expect(await runCommand(["smoke", "--json"], io, table)).toBe(1);
    expect(parseOutcome(io.out)).toMatchObject({ command: "smoke", status: "failed", exitCode: 1, reason: "failed", message: "disk full" });
  });

  it("a reported failure keeps its step and reason; a failure that reported none gets reason failed", async () => {
    const verify = captureIo();
    expect(await runCommand(["verify", "--json"], verify, table)).toBe(1);
    expect(parseOutcome(verify.out)).toMatchObject({ status: "failed", step: "type checking", reason: "checks-failed", failedSteps: ["type checking"] });
    const secrets = captureIo();
    expect(await runCommand(["secrets", "--json"], secrets, table)).toBe(1);
    expect(parseOutcome(secrets.out)).toMatchObject({ status: "failed", reason: "failed" });
  });

  it("without --json nothing changes: human text on stdout, no object", async () => {
    const io = captureIo();
    expect(await runCommand(["deploy", "--target", "cloudflare"], io, table)).toBe(0);
    expect(io.out).toBe("deploying --target cloudflare\n");
    expect(io.err).toBe("a warning\n");
  });

  it("a command that does not accept --json gets it as an ordinary argument", async () => {
    const io = captureIo();
    expect(await runCommand(["build", "--json"], io, table)).toBe(0);
    expect(io.out).toBe("args: --json\n");
  });

  it("the schema rejects an outcome that failed without a reason, an unknown reason and an unknown field", () => {
    const base = { schema: OUTCOME_SCHEMA_ID, command: "deploy", exitCode: 1 };
    expect(validateAgainstSchema(OUTCOME_SCHEMA, { ...base, status: "failed" })).not.toEqual([]);
    expect(validateAgainstSchema(OUTCOME_SCHEMA, { ...base, status: "failed", reason: "secret-missing" })).not.toEqual([]);
    expect(validateAgainstSchema(OUTCOME_SCHEMA, { ...base, status: "failed", reason: "failed", value: "x" })).not.toEqual([]);
    expect(validateAgainstSchema(OUTCOME_SCHEMA, { ...base, status: "failed", reason: "missing-secrets", missingSecrets: ["apiKey"] })).toEqual([]);
  });
});
