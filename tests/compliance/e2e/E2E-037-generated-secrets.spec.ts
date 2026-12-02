/**
 * E2E-037 — Generated secrets and secret status (Where: Local, cloud; SEC-REQ-006, SEC-REQ-007).
 *
 * The reference app declares the generated secret `signingKey` (32 bytes) beside `apiKey`.
 * - Local: a copy of the reference app with no `.dev.vars`: `secrets list` before `dev` (all
 *   missing), `dev` generates `signingKey` (32 bytes by `GET /api/ref/generated-secret`), `secrets
 *   list` after it, and a second `dev` start keeps the digest. The expected usage errors.
 * - Cloud: on the run's test stage, `secrets list` shows the three secrets set; the digest is the
 *   same before and after another deploy; a never-deployed test stage lists everything missing.
 *
 * Edge cases (resources/edge-cases.md): empty (no `.dev.vars`; a stage with no Worker), one
 * generated secret beside a plain one, repetition (second `dev` start, redeploy: never
 * regenerated); text, order, access and expiry do not apply (names are fixed, no user input
 * reaches the store, the CLI runs as the owner); local and cloud differences are each covered.
 * The generated value is never printed: it is compared through its digest only.
 */
import { createHash } from "node:crypto";
import { CLOUD_WAITS, createClient, client, tag, target, waitFor } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { requireCloudD1 } from "../criteria/_cloud/d1.js";
import { copyApp, deployStage, randomSuffix, removeDir } from "./support/apps.js";
import { frameworkCli, REFERENCE_DIR, startDev, tail, type DevServer } from "./support/process.js";
import { localDevVarValues } from "./support/secrets.js";

const CLI_MS = 300_000;

/** True when some base64url token in `output` has the SHA-256 `sha256` (the generated value is known only by its digest). */
function valueDigestIn(output: string, sha256: string): boolean {
  return (output.match(/[A-Za-z0-9_-]{20,}/g) ?? []).some((token) => createHash("sha256").update(token, "utf8").digest("hex") === sha256);
}

interface GeneratedView {
  readonly bytes: number;
  readonly sha256: string;
}

async function generated(origin: string): Promise<GeneratedView> {
  const api = createClient({ baseUrl: origin });
  return api.expectStatus(await api.get("/api/ref/generated-secret"), 200).json<GeneratedView>();
}

/** `secrets list` in `appDir`; the lines after the heading as `name → status`. */
async function list(appDir: string, targetName: string, stage: string): Promise<{ status: number; output: string; rows: Map<string, string> }> {
  const r = await frameworkCli(appDir, ["secrets", "list", "--target", targetName, "--stage", stage], { timeoutMs: CLI_MS });
  const rows = new Map<string, string>();
  for (const line of r.output.split("\n")) {
    const m = /^ {2}(\S+)\s+(set|missing)\s/.exec(line);
    if (m) rows.set(m[1]!, m[2]!);
  }
  return { status: r.status, output: r.output, rows };
}

if (target().target === "local") {
  test(tag("E2E-037", "local: secrets list before and after dev; dev generates signingKey once, with 32 bytes, and keeps it"), async () => {
    test.setTimeout(15 * 60_000);
    const copy = copyApp(REFERENCE_DIR, "e2e037");
    let dev: DevServer | undefined;
    try {
      const before = await list(copy, "local", "local");
      expect(before.status, tail(before.output)).toBe(0);
      expect(Object.fromEntries(before.rows)).toEqual({ apiKey: "missing", signingKey: "missing", frameworkSessionKey: "missing", frameworkLocalTicketKey: "missing" });
      expect(before.output).toContain("secrets set apiKey --target local --stage local");
      expect(before.output).toMatch(/signingKey\s+missing\s+app secret, generated \(32 random bytes\) by the next dev/);

      dev = await startDev(copy);
      expect(dev.output()).toMatch(/dev: generated secrets in \.dev\.vars: .*signingKey/);
      const first = await generated(dev.origin);
      expect(first.bytes).toBe(32);
      const after = await list(copy, "local", "local");
      expect(Object.fromEntries(after.rows)).toEqual({ apiKey: "missing", signingKey: "set", frameworkSessionKey: "set", frameworkLocalTicketKey: "set" });
      let output = `${dev.output()}\n${before.output}\n${after.output}`;

      await dev.stop();
      dev = await startDev(copy);
      expect(dev.output(), "the second start generates nothing").not.toContain("generated secrets");
      expect(await generated(dev.origin), "never regenerated").toEqual(first);
      output += `\n${dev.output()}`;

      // No output names a generated value.
      for (const value of localDevVarValues(copy)) expect(output.includes(value), "a .dev.vars value in the commands' output").toBe(false);
    } finally {
      if (dev !== undefined) await dev.stop();
      removeDir(copy);
    }
  });

  test(tag("E2E-037", "local: secrets list with a name or without --stage is a usage mistake (exit 2) and lists nothing"), async () => {
    for (const args of [
      ["secrets", "list", "signingKey", "--target", "local", "--stage", "local"],
      ["secrets", "list", "--target", "local"],
    ]) {
      const r = await frameworkCli(REFERENCE_DIR, args, { timeoutMs: CLI_MS });
      expect(r.status, `${args.join(" ")}\n${tail(r.output)}`).toBe(2);
      expect(r.output).not.toMatch(/ {2}\S+\s+(set|missing)\s/);
    }
  });
}

if (target().target !== "local") {
  test(tag("E2E-037", "cloud: secrets list shows the stage's secrets set; a redeploy keeps the generated value"), async () => {
    test.setTimeout(30 * 60_000);
    const t = target();
    const stage = t.stage ?? "";
    expect(stage.startsWith("test-"), "the run's test stage").toBe(true);
    const listed = await list(REFERENCE_DIR, t.target, stage);
    expect(listed.status, tail(listed.output)).toBe(0);
    for (const name of ["apiKey", "signingKey", "frameworkSessionKey"]) expect(listed.rows.get(name), name).toBe("set");
    expect(listed.rows.size, "no other secret is listed").toBe(3);

    const origin = client().baseUrl;
    const first = await generated(origin);
    expect(first.bytes).toBe(32);
    requireCloudD1(t.target);
    const deployed = await deployStage(REFERENCE_DIR, t.target, stage);
    expect(deployed.output).not.toContain("generated secret signingKey");
    expect(valueDigestIn(`${listed.output}\n${deployed.output}`, first.sha256), "a command's output contains the generated value").toBe(false);
    const again = await waitFor(async () => (await generated(deployed.origin)).sha256 === first.sha256 || undefined, {
      what: "the redeployed stage to answer with the same generated secret",
      timeoutMs: CLOUD_WAITS.routeToggleMs,
      intervalMs: 1000,
    }).catch(() => false);
    expect(again, "the digest after the redeploy equals the one before").toBe(true);
  });

  test(tag("E2E-037", "cloud: secrets list for a test stage that was never deployed lists every secret as missing"), async () => {
    const t = target();
    const never = `test-e2e037${randomSuffix(3)}`;
    const r = await list(REFERENCE_DIR, t.target, never);
    expect(r.status, tail(r.output)).toBe(0);
    expect(r.output).toContain(`stage ${never} has no Worker yet`);
    expect([...r.rows.values()].every((s) => s === "missing")).toBe(true);
    expect(r.rows.size).toBe(3);
  });
}
