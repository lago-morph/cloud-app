/**
 * E2E-065 — Observe a stage from outside with `probe` (docs/acceptance/e2e-scenarios.md; Where:
 * Local; PL-30, DEC-0910, DEC-0914). API-first: the CLI and the files it writes, no browser.
 *
 * On a scratch copy of apps/template (a git repository of its own, so `probe`'s clean-tree check and
 * evidence record happen there and the run's working tree is untouched), under `dev`:
 * 1. the template's probe test passes and the record names `probe`;
 * 2. an added probe test expecting an answer the app does not give fails the run;
 * 3. added probe tests sending `POST`, a `cookie` header and a method-override header fail with the
 *    client's refusal (DEC-0975).
 * Expected error: uncommitted tracked changes stop `probe` before any test, naming the file.
 *
 * Edge cases (resources/edge-cases.md): pass, one failing test among passing ones, each refusal
 * kind (method, credential header, method-override header), a dirty tree. Access: the probe is always anonymous (no `as()`
 * exists). Not applicable here: sizes, paging, time; another user's data (no sign-in); a
 * production stage, which is CLI-AC-010's cloud part (a `test-` stage standing in for one).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { validateEvidence } from "../../../packages/framework/src/evidence/public.js";
import { tag, target } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { cli, runCommand, scratchCopy, startDev, type CommandResult, type DevSession, type ScratchApp } from "../criteria/core/support/processes.js";
import { TEMPLATE_DIR, uniqueValue } from "../criteria/core/support/repo.js";

interface Result {
  readonly id?: string;
  readonly status?: string;
  readonly detail?: string;
}
interface ProbeRecord {
  readonly command?: string;
  readonly exitStatus?: number;
  readonly results?: readonly Result[];
}

/** The evidence records `probe` wrote under validation/local. */
function records(dir: string): { name: string; record: ProbeRecord }[] {
  const at = join(dir, "validation", "local");
  if (!existsSync(at)) return [];
  return readdirSync(at)
    .filter((n) => n.endsWith(".json"))
    .map((name) => ({ name, record: JSON.parse(readFileSync(join(at, name), "utf8")) as ProbeRecord }));
}

async function commitAll(dir: string, message: string): Promise<void> {
  for (const args of [["add", "-A"], ["-c", "user.name=compliance", "-c", "user.email=compliance@example.invalid", "commit", "-q", "-m", message]]) {
    const r = await runCommand("git", args, { cwd: dir, timeoutMs: 60_000 });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.output}`);
  }
}

const probe = (dir: string): Promise<CommandResult> => cli(["probe", "--target", "local"], { cwd: dir, timeoutMs: 15 * 60_000 });

/** A probe test file that runs only under `probe` (under `verify` it would be an ordinary failing test). */
const probeOnly = (body: string): string => `import { connectProbeStage } from "@lago-morph/prototype-framework/testing";
import { expect, inject, it } from "vitest";

it.runIf(inject("prototypeFrameworkProbe") === true)${body}
`;

if (target().target === "local") {
  test(tag("E2E-065", "probe on the local dev server: the template's probe passes, a wrong expectation fails, an unsafe method, a cookie or a method override is refused, a dirty tree is refused"), async () => {
    test.setTimeout(40 * 60_000);
    const copy: ScratchApp = await scratchCopy(TEMPLATE_DIR, "e2e-065", { git: true });
    let dev: DevSession | undefined;
    try {
      const set = await cli(["secrets", "set", "apiKey", "--target", "local", "--stage", "local"], { cwd: copy.dir, stdin: `${uniqueValue("probeKey")}\n`, timeoutMs: 120_000 });
      expect(set.status, set.output).toBe(0);
      dev = await startDev(copy.dir);

      // 1. The template's own probe test passes.
      const pass = await probe(copy.dir);
      expect(pass.status, `probe (template):\n${pass.output.slice(-3000)}`).toBe(0);
      expect(pass.output).toContain("observe only: GET and HEAD, signed out");
      const first = records(copy.dir);
      expect(first.length, "probe wrote one evidence record").toBe(1);
      const ok = first[0]?.record ?? {};
      expect(validateEvidence(ok), "the probe record validates against evidence.schema.json").toEqual([]);
      expect(ok.command).toBe("probe --target local --stage local");
      expect(ok.exitStatus).toBe(0);
      expect((ok.results ?? []).length, "the probe ran tests").toBeGreaterThan(0);
      expect((ok.results ?? []).filter((r) => r.status !== "passed" || !(r.id ?? "").startsWith("probe: tests/probe/")), "results that are not passed probe results").toEqual([]);

      // Expected error: a tracked change stops probe before any test, naming the file, with no record.
      const readme = await copy.read("README.md");
      await copy.write("README.md", `${readme}\nprobe e2e change\n`);
      const dirty = await probe(copy.dir);
      expect(dirty.status, dirty.output).toBe(1);
      expect(dirty.output).toContain("README.md");
      expect(dirty.output).toContain("then run probe again");
      expect(records(copy.dir).length, "the refused run wrote no record").toBe(1);
      await copy.write("README.md", readme);

      // 2. A wrong expectation fails the run; its result is failed, the others passed.
      await copy.write("tests/probe/wrong.test.ts", probeOnly(`("the greeting is missing (wrong on purpose)", async () => {
  const probe = await connectProbeStage();
  expect((await probe.request("/api/hello")).status).toBe(404);
});`));
      await commitAll(copy.dir, "a probe test that is wrong on purpose");
      const wrong = await probe(copy.dir);
      expect(wrong.status, `probe (wrong expectation):\n${wrong.output.slice(-3000)}`).toBe(1);
      const second = records(copy.dir).filter((r) => !first.some((f) => f.name === r.name));
      expect(second.length, "one record of the failing run").toBe(1);
      const failedRun = second[0]?.record ?? {};
      expect(validateEvidence(failedRun)).toEqual([]);
      expect(failedRun.exitStatus).toBe(1);
      const results = failedRun.results ?? [];
      expect(results.filter((r) => r.status === "failed").map((r) => r.id)).toEqual(["probe: tests/probe/wrong.test.ts > the greeting is missing (wrong on purpose)"]);
      expect(results.filter((r) => r.status !== "failed").every((r) => r.status === "passed")).toBe(true);

      // 3. An unsafe method and a cookie header are refused by the client.
      await runCommand("git", ["rm", "-q", "tests/probe/wrong.test.ts"], { cwd: copy.dir, timeoutMs: 60_000 });
      await copy.write("tests/probe/unsafe.test.ts", probeOnly(`("posting a note is refused", async () => {
  const probe = await connectProbeStage();
  await probe.request("/api/notes", { method: "POST" as never });
});

it.runIf(inject("prototypeFrameworkProbe") === true)("a cookie is refused", async () => {
  const probe = await connectProbeStage();
  await probe.request("/api/notes", { headers: { cookie: "session=copied" } });
  expect(true).toBe(true);
});

it.runIf(inject("prototypeFrameworkProbe") === true)("a method override is refused", async () => {
  const probe = await connectProbeStage();
  await probe.request("/api/notes", { headers: { "X-HTTP-Method-Override": "DELETE" } });
  expect(true).toBe(true);
});`));
      await commitAll(copy.dir, "probe tests that try to change the stage or sign in");
      const unsafe = await probe(copy.dir);
      expect(unsafe.status, `probe (unsafe):\n${unsafe.output.slice(-3000)}`).toBe(1);
      expect(unsafe.output).toContain("FAILED posting a note is refused: probe: POST /api/notes refused: the probe client sends only GET and HEAD requests");
      expect(unsafe.output).toContain("FAILED a cookie is refused: probe: GET /api/notes refused: the probe runs signed out, so it sends no cookie header");
      expect(unsafe.output).toContain("FAILED a method override is refused: probe: GET /api/notes refused: the probe sends no x-http-method-override header");
    } finally {
      if (dev !== undefined) await dev.stop();
      await copy.remove();
    }
  });
}
