/**
 * E2E-085 — Script the cloud commands from their `--json` outcomes (docs/acceptance/e2e-scenarios.md;
 * Where: Local, cloud; PL-13, PL-32; CLI-REQ-009; DEC-0950…DEC-0953, DEC-0956). API-first: the
 * package binary and the files it writes, no browser.
 *
 * Locally, on a scratch copy of apps/template (a git repository of its own, so `smoke`'s clean-tree
 * check and evidence record happen there): `secrets set` and `secrets list` with `--json`, then
 * `smoke --target local --json` under `dev`, read only from stdout. Expected errors: `deploy
 * --target local --json` (a usage mistake) and `smoke --json` on a dirty tree, each still one object.
 * On a fresh Cloudflare test stage: a first deploy of a copy of the reference app stops for its
 * missing owner secret, read by reason code and name; after `secrets set` the scripted deploy reads
 * the Worker, bucket and database names and the public origin from the object; `remove --json`
 * removes the stage.
 *
 * Edge cases (resources/edge-cases.md): success, a refusal before anything runs (usage), a failure
 * after a partial run (first deploy after step 5), a dirty tree; the secret value given on standard
 * input never appears on either stream. Not applicable: sizes, paging, time, other users' data.
 */
import { existsSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { OUTCOME_SCHEMA } from "../../../packages/framework/src/cli/outcome-schema.js";
import { validateAgainstSchema } from "../../../packages/framework/src/evidence/schema.js";
import { tag, target } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { cli, scratchCopy, startDev, type DevSession, type ScratchApp } from "../criteria/core/support/processes.js";
import { TEMPLATE_DIR, uniqueValue } from "../criteria/core/support/repo.js";
import { requireCloudD1 } from "../criteria/_cloud/d1.js";
import { copyApp, randomSuffix, removeDir, setSecret, withE2EStages } from "./support/apps.js";
import { frameworkCli, REFERENCE_DIR, run, tail } from "./support/process.js";

/** The one outcome object on stdout, checked against the contract. */
function outcome(r: { readonly stdout?: string; readonly output: string }): Record<string, unknown> {
  const lines = (r.stdout ?? "").split("\n").filter((l) => l.trim() !== "");
  expect(lines.length, `exactly one line on stdout:\n${tail(r.output)}`).toBe(1);
  const value = JSON.parse(lines[0] ?? "") as Record<string, unknown>;
  expect(validateAgainstSchema(OUTCOME_SCHEMA, value), JSON.stringify(value)).toEqual([]);
  return value;
}

const CLI_MS = 300_000;

if (target().target === "local") {
  test(tag("E2E-085", "local: secrets and smoke --json on the dev server are read from stdout alone; usage and dirty-tree refusals are still one object; no value is printed"), async () => {
    test.setTimeout(30 * 60_000);
    const copy: ScratchApp = await scratchCopy(TEMPLATE_DIR, "e2e-085", { git: true });
    let dev: DevSession | undefined;
    try {
      const value = uniqueValue("e2e085Key");
      const set = await cli(["secrets", "set", "apiKey", "--target", "local", "--stage", "local", "--json"], { cwd: copy.dir, stdin: `${value}\n`, timeoutMs: CLI_MS });
      expect(set.status, tail(set.output)).toBe(0);
      expect(outcome(set)).toMatchObject({ command: "secrets", status: "ok", secret: { name: "apiKey", location: "SECRET_API_KEY in .dev.vars" } });

      const list = await cli(["secrets", "list", "--target", "local", "--stage", "local", "--json"], { cwd: copy.dir, timeoutMs: CLI_MS });
      expect(list.status, tail(list.output)).toBe(0);
      const listed = outcome(list);
      expect(listed.secrets).toContainEqual({ name: "apiKey", state: "set", kind: "app" });
      expect(listed.missingSecrets).toEqual([]);

      dev = await startDev(copy.dir);
      const smoke = await cli(["smoke", "--target", "local", "--json"], { cwd: copy.dir, timeoutMs: 15 * 60_000 });
      expect(smoke.status, tail(smoke.output)).toBe(0);
      const ran = outcome(smoke);
      expect(ran).toMatchObject({ command: "smoke", status: "ok", target: "local", stage: "local" });
      const evidence = String(ran.evidence);
      expect(isAbsolute(evidence), "the evidence path is absolute").toBe(true);
      expect(existsSync(evidence), "the evidence record exists").toBe(true);
      expect(relative(join(copy.dir, "validation", "local"), evidence).startsWith(".."), "the record stays under the repository's validation/local").toBe(false);
      expect((ran.tests as { passed: number }).passed).toBeGreaterThan(0);
      expect(smoke.output).toContain(`smoke: evidence: ${evidence}`);

      // Expected errors, each still one object on stdout.
      const local = await cli(["deploy", "--target", "local", "--stage", "local", "--json"], { cwd: copy.dir, timeoutMs: CLI_MS });
      expect(local.status).toBe(2);
      expect(outcome(local)).toMatchObject({ command: "deploy", status: "usage-error", reason: "usage" });

      const readme = await copy.read("README.md");
      await copy.write("README.md", `${readme}\ne2e-085 change\n`);
      const dirty = await cli(["smoke", "--target", "local", "--json"], { cwd: copy.dir, timeoutMs: CLI_MS });
      expect(dirty.status).toBe(1);
      expect(outcome(dirty)).toMatchObject({ status: "failed", reason: "uncommitted-changes" });
      await copy.write("README.md", readme);

      for (const r of [set, list, smoke, local, dirty]) expect(r.output.includes(value), "the secret value in a command's output").toBe(false);
    } finally {
      if (dev !== undefined) await dev.stop();
      await copy.remove();
    }
  });
}

if (target().target !== "local") {
  test(tag(["E2E-085", "CLI-AC-013"], "cloud: a first deploy's missing secret is read by reason code; the scripted deploy reads every resource name; remove --json removes the stage"), async () => {
    test.setTimeout(60 * 60_000);
    const t = target();
    requireCloudD1(t.target);
    const stage = `test-e2e085${randomSuffix(3)}`;
    const copy = copyApp(REFERENCE_DIR, "e2e085");
    const deploy = () => frameworkCli(copy, ["deploy", "--target", t.target, "--stage", stage, "--json"], { timeoutMs: 900_000 });
    try {
      await withE2EStages(1, "E2E-085", async () => {
        try {
          const first = await deploy();
          expect(first.status, tail(first.output)).toBe(1);
          expect(outcome(first)).toMatchObject({ command: "deploy", status: "failed", step: "code", reason: "missing-secrets", missingSecrets: ["apiKey"] });

          const value = uniqueValue("e2e085Api");
          await setSecret(copy, t.target, stage, "apiKey", value);
          const second = await deploy();
          expect(second.status, tail(second.output)).toBe(0);
          const worker = `reference-${stage}`;
          const ok = outcome(second);
          expect(ok).toMatchObject({
            status: "ok",
            stage,
            resources: [
              { kind: "Worker", name: worker },
              { kind: "R2 bucket", name: `${worker}-files` },
              { kind: "D1 database", name: `${worker}-db-1` },
            ],
          });
          expect(new URL(String(ok.publicOrigin)).hostname.startsWith(`${worker}.`)).toBe(true);

          // smoke --json on the stage (the copy is a git repository of its own, so the record goes under it).
          writeFileSync(join(copy, ".gitignore"), ".framework\n.wrangler\n.dev.vars\n");
          for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", "commit", "-qm", "E2E-085"]]) {
            const g = await run("git", args, { cwd: copy, timeoutMs: 60_000 });
            expect(g.status, tail(g.output)).toBe(0);
          }
          const smoke = await frameworkCli(copy, ["smoke", "--target", t.target, "--stage", stage, "--json"], { timeoutMs: 900_000 });
          expect(smoke.status, tail(smoke.output)).toBe(0);
          const ran = outcome(smoke);
          expect(ran).toMatchObject({ command: "smoke", status: "ok", stage });
          const evidence = String(ran.evidence);
          expect(isAbsolute(evidence) && existsSync(evidence), "the evidence path is absolute and exists").toBe(true);
          expect(relative(join(copy, "validation", "cloudflare"), evidence).startsWith(".."), "the record is under the copy's validation/cloudflare").toBe(false);
          expect(smoke.output).toContain(`smoke: evidence: ${evidence}`);
          for (const r of [first, second]) expect(r.output.includes(value), "the secret value in deploy's output").toBe(false);
        } finally {
          const removed = await frameworkCli(copy, ["remove", "--target", t.target, "--stage", stage, "--json"], { timeoutMs: 900_000 });
          expect(removed.status, tail(removed.output)).toBe(0);
          expect(outcome(removed)).toMatchObject({ command: "remove", status: "ok", stage });
        }
      });
    } finally {
      removeDir(copy);
    }
  });
}
