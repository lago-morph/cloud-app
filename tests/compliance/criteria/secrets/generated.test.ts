/**
 * SEC-AC-006: a secret declared with `generate: { bytes: n }` has a value of exactly n random bytes
 * after the first deploy of a stage and after `dev` starts with no value for it; a later deploy or
 * `dev` start leaves it unchanged; no command's output contains it.
 * SEC-AC-007: `secrets list` names each declared secret and each generated framework secret as set
 * or missing, matching the stage's store, with no value in its output
 * (docs/components/secrets.md §4; SEC-REQ-006, SEC-REQ-007; DEC-0854, DEC-0855).
 *
 * The reference app declares `signingKey` with 32 bytes; `GET /api/ref/generated-secret` reports
 * its length and digest, never the value. Locally a scratch copy with no `.dev.vars` is used, so
 * the run's own `.dev.vars` is untouched. On a cloud the run's test stage (deployed by the run)
 * is read, then deployed once more.
 *
 * Edge cases (resources/edge-cases.md): empty (no `.dev.vars`), the length at its value, repetition
 * (second start, redeploy), a value set before (the run's `apiKey` stays as it was); text, order,
 * time and access do not apply (fixed names, owner-only CLI); local and cloud are each covered.
 */
import { describe, expect, it } from "vitest";
import { client, createClient, tag } from "../../harness/index.js";
import { requireCloudD1 } from "../_cloud/d1.js";
import { cli, readDevVars, scratchCopy, startDev, type DevSession } from "../core/support/processes.js";
import { isLocal, REFERENCE_DIR, runDeployment, sha256Hex } from "../core/support/repo.js";

interface GeneratedView {
  readonly bytes: number;
  readonly sha256: string;
}

async function generated(baseUrl: string): Promise<GeneratedView> {
  const c = createClient({ baseUrl });
  return c.expectStatus(await c.get("/api/ref/generated-secret"), 200).json<GeneratedView>();
}

function rows(output: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of output.split("\n")) {
    const m = /^ {2}(\S+)\s+(set|missing)\s/.exec(line);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

describe("SEC: generated secrets and secret status", () => {
  // Untagged, so never selected as evidence: keeps the suite valid on every target.
  it("the local and cloud parts are registered by target", () => undefined);

  if (isLocal()) {
    it(
      tag("SEC-AC-006", "locally, dev writes the generated secret with exactly 32 random bytes when absent, and a second start leaves it unchanged; no output has the value"),
      async () => {
        const copy = await scratchCopy(REFERENCE_DIR, "sec-ac-006");
        let dev: DevSession | undefined;
        try {
          dev = await startDev(copy.dir);
          const value = readDevVars(copy.dir).get("SECRET_SIGNING_KEY") ?? "";
          expect(value).toMatch(/^[A-Za-z0-9_-]+$/);
          expect(Buffer.from(value, "base64url"), "the stored value decodes to 32 bytes").toHaveLength(32);
          const first = await generated(dev.baseUrl);
          expect(first.bytes, "the app reads 32 bytes").toBe(32);
          let output = dev.output();
          await dev.stop();
          dev = await startDev(copy.dir);
          expect(readDevVars(copy.dir).get("SECRET_SIGNING_KEY"), "never regenerated").toBe(value);
          expect(await generated(dev.baseUrl)).toEqual(first);
          output += dev.output();
          expect(output.includes(value), "dev's output contains the generated value").toBe(false);
        } finally {
          if (dev !== undefined) await dev.stop();
          await copy.remove();
        }
      },
      600_000,
    );

    it(
      tag("SEC-AC-007", "locally, secrets list names every declared and generated framework secret as set or missing, as .dev.vars holds them, with no value"),
      async () => {
        const copy = await scratchCopy(REFERENCE_DIR, "sec-ac-007");
        try {
          const empty = await cli(["secrets", "list", "--target", "local", "--stage", "local"], { cwd: copy.dir, timeoutMs: 120_000 });
          expect(empty.status, empty.output).toBe(0);
          expect(rows(empty.output)).toEqual({ apiKey: "missing", signingKey: "missing", frameworkSessionKey: "missing", frameworkLocalTicketKey: "missing" });
          const apiKey = "secAc007LocalValue1234";
          const set = await cli(["secrets", "set", "apiKey", "--target", "local", "--stage", "local"], { cwd: copy.dir, stdin: `${apiKey}\n`, timeoutMs: 120_000 });
          expect(set.status, set.output).toBe(0);
          const after = await cli(["secrets", "list", "--target", "local", "--stage", "local"], { cwd: copy.dir, timeoutMs: 120_000 });
          expect(rows(after.output)).toEqual({ apiKey: "set", signingKey: "missing", frameworkSessionKey: "missing", frameworkLocalTicketKey: "missing" });
          expect(after.output.includes(apiKey), "the listing contains a value").toBe(false);
        } finally {
          await copy.remove();
        }
      },
      300_000,
    );
  } else {
    it(
      tag("SEC-AC-007", "on the cloud, secrets list names the run's stage's declared secrets and the session key as set, and a never-deployed stage's as missing"),
      async () => {
        const run = runDeployment();
        const listed = await cli(["secrets", "list", "--target", run.target, "--stage", run.stage], { cwd: REFERENCE_DIR, timeoutMs: 300_000 });
        expect(listed.status, listed.output).toBe(0);
        expect(rows(listed.output)).toEqual({ apiKey: "set", signingKey: "set", frameworkSessionKey: "set" });
        const never = `${run.stage}x`;
        const none = await cli(["secrets", "list", "--target", run.target, "--stage", never], { cwd: REFERENCE_DIR, timeoutMs: 300_000 });
        expect(none.status, none.output).toBe(0);
        expect(rows(none.output)).toEqual({ apiKey: "missing", signingKey: "missing", frameworkSessionKey: "missing" });
      },
      600_000,
    );

    it(
      tag("SEC-AC-006", "on the cloud, the run's deployed stage has the generated secret with 32 bytes, and another deploy leaves it unchanged without printing it"),
      async () => {
        const run = runDeployment();
        const origin = client().baseUrl;
        const first = await generated(origin);
        expect(first.bytes).toBe(32);
        requireCloudD1(run.target);
        const deploy = await cli(["deploy", "--target", run.target, "--stage", run.stage], { cwd: REFERENCE_DIR, timeoutMs: 1_200_000 });
        expect(deploy.status, deploy.output.slice(-3000)).toBe(0);
        expect(deploy.output, "the redeploy generates nothing").not.toContain("generated secret signingKey");
        // The value is known only by its digest: no base64url token in the output may hash to it.
        const tokens = deploy.output.match(/[A-Za-z0-9_-]{20,}/g) ?? [];
        expect(tokens.some((token) => sha256Hex(token) === first.sha256), "the deploy output contains the generated value").toBe(false);
        expect(await generated(origin), "never regenerated").toEqual(first);
      },
      1_500_000,
    );
  }
});
