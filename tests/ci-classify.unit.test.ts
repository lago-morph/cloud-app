// CI change classification (plan-v0.2.0 §7a.2.4): scripts/ci/classify.mjs against the committed
// scripts/ci/path-map.json. Each case is a PR's changed files and the layers it must select.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { ciPlan, classify, directFilter, duplicates, githubOutput, globToRegExp, loadMap, matches, tagsIn } from "../scripts/ci/classify.mjs";

interface Result {
  docs: string[];
  testInputs: string[];
  unit: { all: boolean; files: string[] };
  linters: string[];
  build: boolean;
  integration: Record<string, string[]>;
  direct: string[];
  e2e: { all: boolean; specs: string[] };
  chromium: boolean;
}
const REPO = join(import.meta.dirname, "..");
const map = loadMap(REPO) as { components: Record<string, { dependsOn: string[]; integration: string[] }>; testInputs: { unit?: string[] }[]; e2e: { ui: string[]; specs: string[] } };
const run = (...files: string[]): Result => classify(files, map) as Result;
const components = (r: Result): string[] => Object.keys(r.integration).sort();

describe("glob matching", () => {
  it("anchors at the repository root; ** spans directories, * one segment, {a,b} alternatives", () => {
    expect(globToRegExp("docs/**").test("docs/a/b.md")).toBe(true);
    expect(globToRegExp("docs/**").test("x/docs/a.md")).toBe(false);
    expect(globToRegExp("**/*.md").test("README.md")).toBe(true);
    expect(globToRegExp("**/*.md").test("a/b/c.md")).toBe(true);
    expect(globToRegExp("docs/*.md").test("docs/a/b.md")).toBe(false);
    expect(globToRegExp("tsconfig*.json").test("tsconfig.app.json")).toBe(true);
    expect(globToRegExp("p/{src,bin}/**/*.{ts,js}").test("p/bin/x/y.js")).toBe(true);
    expect(globToRegExp("p/{src,bin}/**/*.{ts,js}").test("p/test/y.js")).toBe(false);
    expect(globToRegExp("a.b").test("aXb")).toBe(false);
  });

  it("a leading ! excludes what earlier globs matched", () => {
    expect(matches("src/auth/password/x.ts", ["src/auth/**", "!src/auth/password/**"])).toBe(false);
    expect(matches("src/auth/x.ts", ["src/auth/**", "!src/auth/password/**"])).toBe(true);
  });
});

describe("classification", () => {
  it("docs, specs and plans that no test reads run no test and no build", () => {
    const r = run("docs/CONVENTIONS.md", "docs/README.md", "ai/implementation/plan.md", "retrospective/x.md", "README.md");
    expect(r.docs).toHaveLength(5);
    expect(r).toMatchObject({ build: false, unit: { all: false, files: [] }, e2e: { all: false, specs: [] }, chromium: false, linters: [] });
    expect(components(r)).toEqual([]);
  });

  it("a doc that tests read selects exactly the listed tests, never e2e and never dependents", () => {
    const r = run("docs/acceptance/e2e-scenarios.md");
    expect(r.testInputs).toEqual(["docs/acceptance/e2e-scenarios.md"]);
    expect(r.unit.all).toBe(false);
    expect(r.unit.files).toContain("tests/compliance/harness/catalogue.unit.test.ts");
    expect(components(r)).toEqual(["COMPL"]);
    expect(r.e2e).toEqual({ all: false, specs: [] });
    expect(run("docs/contracts/ts/errors.d.ts").linters).toEqual(["typecheck"]);
  });

  it("framework source: the unit layer, its component and direct dependents, the local e2e projects, eslint", () => {
    const r = run("packages/framework/src/kv/store.ts");
    expect(r.unit.all).toBe(true);
    expect(components(r)).toEqual(["CF", "COMPL", "KV", "LOCAL"]);
    expect(r.integration["LOCAL"]).toEqual(["depends on KV"]);
    expect(r.e2e.all).toBe(true);
    expect(r.chromium).toBe(true);
    expect(r.linters).toEqual(expect.arrayContaining(["eslint", "typecheck", "pack"]));
  });

  it("a unit test change runs the unit layer only", () => {
    const r = run("packages/framework/src/kv/store.unit.test.ts");
    expect(r.unit.all).toBe(true);
    expect(components(r)).toEqual([]);
    expect(r.e2e.all).toBe(false);
  });

  it("an integration test change runs its component's integration tests (no dependents) and never e2e", () => {
    const r = run("packages/framework/test/integration/kv/kv.sqlite.test.ts", "tests/compliance/criteria/sql/suite.ts");
    expect(components(r)).toEqual(["KV", "SQL"]);
    expect(r.e2e.all).toBe(false);
    expect(r.chromium).toBe(false);
  });

  it("a change only to e2e specs runs only those specs, with Chromium only for a browser spec", () => {
    const api = run("tests/compliance/e2e/E2E-002.spec.ts");
    expect(api).toMatchObject({ unit: { all: false }, e2e: { all: false, specs: ["tests/compliance/e2e/E2E-002.spec.ts"] }, chromium: false });
    expect(components(api)).toEqual([]);
    expect(run("tests/compliance/e2e/E2E-005.spec.ts").chromium).toBe(true);
  });

  it("shared inputs (lockfile, root configs, core, config, testing, build, harness) run every component", () => {
    for (const f of ["package-lock.json", "vitest.integration.config.ts", "packages/framework/src/core/errors.ts", "packages/framework/src/testing/x.ts", "tests/compliance/harness/driver.ts"]) {
      expect(components(run(f)), f).toEqual(Object.keys(map.components).sort());
    }
    expect(run("tests/compliance/harness/driver.ts").e2e.all).toBe(false);
  });

  it("a workflow change runs everything", () => {
    const r = run(".github/workflows/ci.yml");
    expect(r).toMatchObject({ unit: { all: true }, e2e: { all: true }, chromium: true, build: true });
    expect(components(r)).toEqual(Object.keys(map.components).sort());
  });

  it("the skill, the template and the reference app select SKILL, whose tests compare the examples with them", () => {
    for (const f of ["skill/reference/kv.md", "skill/examples/notes.md", "apps/template/src/server/app.ts", "apps/reference/src/server/app.ts", "QUICKSTART.md", "packages/framework/README.md"]) {
      expect(components(run(f)), f).toContain("SKILL");
    }
    expect(run("packages/framework/README.md").linters).toContain("pack");
  });

  it("shared test support also runs the e2e projects (every spec imports it)", () => {
    expect(run("tests/support/tags.ts").e2e.all).toBe(true);
  });

  it("planned v0.2.0 paths are pre-declared", () => {
    expect(components(run("packages/framework/src/auth-app/worker.ts"))).toContain("AUTH");
    expect(components(run("packages/framework/src/admin-app/pages.ts"))).toContain("SETUP");
    expect(components(run("tests/support/mock-oauth2/server.ts"))).toContain("AUTH");
    // The admin app's suite also runs on mock-oauth2-server (item E, review of #120).
    expect(components(run("tests/support/mock-oauth2/launcher.ts"))).toContain("SETUP");
  });
});

describe("the CI plan (what the staged ci.yml runs)", () => {
  interface Plan { unit: string; unitFiles: string[]; ids: string[]; direct: string[]; alsoE2e: string[]; alsoIntegration: string[]; chromium: boolean }
  const plan = (...files: string[]): Plan => ciPlan(run(...files), map, REPO) as Plan;

  it("an admin-app change runs the admin app's integration suite directly (item E)", () => {
    expect(plan("packages/framework/src/admin-app/app.ts").direct).toContain("packages/framework/test/integration/admin-app");
  });

  // COMPL's tests/compliance/coverage (E2E-004's Cloudflare coverage test, DEC-0782/0783) runs directly
  // whenever COMPL is selected or a criterion or spec changed.
  it("a criteria doc runs COMPL's tagged criteria through the harness, the catalogue unit tests and the Cloudflare coverage test; no e2e ID", () => {
    const p = plan("docs/acceptance/e2e-scenarios.md");
    expect(p.unit).toBe("files");
    expect(p.unitFiles).toContain("tests/compliance/harness/catalogue.unit.test.ts");
    expect(p.ids).toContain("COMPL-AC-001");
    expect(p.ids.filter((id) => id.startsWith("E2E-"))).toEqual([]);
    expect(p.direct).toEqual(["tests/compliance/coverage"]);
  });

  it("framework source: criteria IDs of the component and its dependents, e2e IDs of every spec, untagged framework suites run directly", () => {
    const p = plan("packages/framework/src/kv/store.ts");
    expect(p.unit).toBe("all");
    expect(p.ids).toEqual(expect.arrayContaining(["KV-AC-001", "E2E-001", "E2E-016", "DEMO-AC-001"]));
    expect(p.direct).toEqual(["packages/framework/test/integration/kv", "packages/framework/test/integration/local", "tests/compliance/coverage"]);
    expect(p.chromium).toBe(true);
  });

  it("an e2e spec change runs only that spec's IDs, and the Cloudflare coverage test directly", () => {
    const p = plan("tests/compliance/e2e/E2E-002.spec.ts");
    expect(p).toMatchObject({ unit: "none", ids: ["DEMO-AC-010", "E2E-002"], direct: ["tests/compliance/coverage"], alsoE2e: [], chromium: false });
  });

  describe("E2E-004's Cloudflare coverage test (tests/compliance/coverage, root cause 2026-10-31-selection-e2e004-under-load)", () => {
    const COVERAGE = "tests/compliance/coverage";
    const TITLE = "[E2E-004] the Cloudflare selection covers every criterion expected there > every criterion expected on Cloudflare has a tagged test in the cloud selection (AUTH-AC-005's contract part included)";
    /** Whether CI runs the coverage test for `files`: in the direct run, and not filtered out of it; or by the harness. */
    // With E2E-004 among the harness's IDs, the direct filter leaves the test out of the direct run and the harness
    // runs it instead: its local Vitest selection is the whole integration config (no path filter, harness/selection.ts),
    // which collects tests/compliance/coverage.
    const runs = (...files: string[]): boolean => {
      const p = plan(...files);
      if (p.ids.includes("E2E-004")) return p.alsoIntegration.includes(`${COVERAGE}/cloudflare-selection.test.ts`) || p.direct.includes(COVERAGE);
      return p.direct.includes(COVERAGE) && new RegExp(directFilter(p.ids) as string).test(TITLE);
    };

    it("a criteria-only change runs it directly, without selecting COMPL's criteria", () => {
      const r = run("tests/compliance/criteria/kv/kv.pglite.test.ts");
      expect(components(r)).toEqual(["KV"]);
      expect(r.direct).toEqual([COVERAGE]);
      const p = plan("tests/compliance/criteria/kv/kv.pglite.test.ts");
      expect(p.direct).toEqual(["packages/framework/test/integration/kv", COVERAGE]);
      expect(p.ids.some((id) => id.startsWith("COMPL-"))).toBe(false);
      expect(runs("tests/compliance/criteria/kv/kv.pglite.test.ts")).toBe(true);
    });

    it("every change that can change the Cloudflare selection or its expectations runs it", () => {
      for (const f of [
        "tests/compliance/criteria/auth/contract.test.ts",
        "tests/compliance/criteria/files/transfers.spec.ts",
        "tests/compliance/criteria/_fakes/cloud-fakes.ts",
        "tests/compliance/criteria/sql/suite.ts",
        "tests/compliance/e2e/E2E-002.spec.ts",
        "tests/compliance/e2e/E2E-004.spec.ts",
        "tests/compliance/e2e/support/process.ts",
        "docs/components/kv.md",
        "docs/acceptance/e2e-scenarios.md",
        "docs/demo/demo-spec.md",
        "tests/compliance/harness/selection.ts",
        "tests/compliance/tools/listing.ts",
        "tests/compliance/tools/run-bounded.mjs",
        "tests/compliance/coverage/cloudflare-selection.test.ts",
        "tests/support/tags.ts",
        "vitest.integration.config.ts",
        "playwright.config.ts",
        "packages/framework/src/targets/cloudflare/stage.ts",
      ]) {
        expect(existsSync(join(REPO, f)), f).toBe(true);
        expect(runs(f), f).toBe(true);
      }
    });

    it("a unit test under the criteria (not in the cloud selection), or a doc no test reads, does not run it", () => {
      expect(run("tests/compliance/criteria/compl/support.unit.test.ts").direct).toEqual([]);
      expect(runs("tests/compliance/criteria/compl/support.unit.test.ts")).toBe(false);
      expect(runs("docs/README.md")).toBe(false);
    });

    it("the path map names it once, under COMPL, and its test-input directories are never criteria", () => {
      const all = map as unknown as { components: Record<string, { integration: string[] }>; testInputs: { direct?: string[] }[] };
      expect(Object.entries(all.components).filter(([, c]) => c.integration.includes(COVERAGE)).map(([code]) => code)).toEqual(["COMPL"]);
      for (const d of all.testInputs.flatMap((t) => t.direct ?? [])) {
        expect(existsSync(join(REPO, d)), d).toBe(true);
        expect(d.startsWith("tests/compliance/criteria"), d).toBe(false);
      }
    });
  });

  it("an integration ID also tagged in an e2e spec names that spec, which the harness runs too", () => {
    const p = plan("packages/framework/test/integration/cli/verify.test.ts");
    expect(p.ids).toContain("CHECK-AC-005");
    // CLI-AC-013 is also tagged in E2E-085's cloud test (DEC-0956), so a change in the CLI integration directory runs that spec too.
    expect(p.alsoE2e).toEqual(["tests/compliance/e2e/E2E-085-json-outcomes.spec.ts", "tests/compliance/e2e/demo-local.spec.ts"]);
    expect(p.chromium).toBe(true);
  });

  it("an integration test outside the criteria tagged only with an unselected ID still runs, in the direct run (review finding)", () => {
    // E2E-004's offline Cloudflare coverage test (DEC-0782) is the integration-layer test tagged only with an E2E ID.
    // (admin-role.test.ts carried this premise until its stub test was re-tagged AUTH-AC-003, DEC-0759.)
    const file = "tests/compliance/coverage/cloudflare-selection.test.ts";
    const source = readFileSync(join(REPO, file), "utf8");
    expect([...tagsIn(REPO, [file])]).toEqual(["E2E-004"]);
    const p = plan(file);
    expect(p.direct).toContain("tests/compliance/coverage");
    expect(p.ids).not.toContain("E2E-004");
    // Vitest's -t matches the full name: the describe title, a space, the test title.
    const titles = [...source.matchAll(/\b(?:describe|it)\("([^"]+)"/g)].map((m) => m[1]);
    const fullName = titles.join(" ");
    expect(fullName.startsWith("[E2E-004] ")).toBe(true);
    const filter = new RegExp(directFilter(p.ids) as string);
    expect(filter.test(fullName), "the direct run keeps the E2E-004 test").toBe(true);
    expect(filter.test(`[${p.ids[0] ?? ""}] a test the harness runs`)).toBe(false);
    expect(filter.test("an untagged test")).toBe(true);
    expect(directFilter([])).toBe("");
  });

  it("an e2e spec change names the integration tests the harness also runs for its IDs", () => {
    expect(plan("tests/compliance/e2e/demo-local.spec.ts").alsoIntegration).toEqual(expect.arrayContaining(["packages/framework/test/integration/cli/verify.test.ts"]));
  });

  it("docs off the test-input list: nothing to run", () => {
    expect(githubOutput(plan("docs/README.md"), run("docs/README.md"))).toBe(["build=false", "linters=", "unit=none", "unit_files=", "ids=", "direct=", "direct_filter=", "chromium=false"].join("\n") + "\n");
  });
});

// The applied workflow, and a staged replacement while one waits for the owner (DEC-0637): the staged
// copy must pass the same checks, so applying it cannot turn these tests red.
const appliedAndStaged = (name: string): string[] => [`.github/workflows/${name}`, `scripts/ci/staged/${name}`].filter((f) => f.startsWith(".github/") || existsSync(join(REPO, f)));

describe.each(appliedAndStaged("ci.yml"))("ci.yml (%s; DEC-0637)", (file) => {
  const yml = readFileSync(join(REPO, file), "utf8");

  it("runs on pull requests only and prints the classification first", () => {
    expect(yml).toMatch(/\non:\n {2}pull_request:\n\n/);
    expect(yml).not.toMatch(/\n {2}push:/);
    expect(yml).toContain('node scripts/ci/classify.mjs --base "$PR_BASE" --github-output "$GITHUB_OUTPUT"');
  });

  it("reads every classify output it uses, and selects criteria only through the harness", () => {
    const keys = githubOutput({ unit: "none", unitFiles: [], ids: [], direct: [], alsoE2e: [], alsoIntegration: [], chromium: false }, run()).split("\n").filter(Boolean).map((l: string) => l.split("=")[0]);
    for (const k of keys) expect(yml, k).toContain(`${k}: \${{ steps.classify.outputs.${k} }}`);
    expect(yml).toContain('npm run compliance -- --target local --only "$IDS"');
    expect(yml).toContain('$DIRECT ${DIRECT_FILTER:+-t "$DIRECT_FILTER"}');
    expect(yml).not.toMatch(/test:integration|test:e2e/);
  });

  it("sets the reference app's local test secret before the harness runs, from a fresh random value", () => {
    const secret = yml.indexOf("npm run secrets -- set apiKey --target local --stage local");
    expect(secret).toBeGreaterThan(0);
    expect(secret).toBeLessThan(yml.indexOf("npm run compliance -- --target local --only"));
    expect(yml).toContain("randomBytes(24)");
  });
});

// Ubuntu 24.04 runners set kernel.apparmor_restrict_unprivileged_userns=1, so `unshare -rn` cannot write
// its uid_map and every offline test fails (root cause ai/implementation/root-causes/2026-11-02-ci-userns-offline.md).
// Each job that runs offline tests lifts the restriction, and proves the wrapper works, before npm ci.
describe("the jobs that run offline tests allow unprivileged user namespaces first", () => {
  // The staged copy while one waits for the owner (DEC-0637), the applied workflow otherwise.
  const workflow = (name: string): string => (existsSync(join(REPO, `scripts/ci/staged/${name}`)) ? `scripts/ci/staged/${name}` : `.github/workflows/${name}`);
  // A job's steps, as text: from `  <job>:` to the next top-level job, split at each `      - `.
  const steps = (yml: string, job: string): string[] => (yml.split(`\n  ${job}:\n`)[1]?.split(/\n {2}[a-z][\w-]*:\n/)[0] ?? "").split("\n      - ").slice(1);

  it.each([
    ["ci.yml", "compliance"],
    ["release.yml", "verify"],
  ])("%s job %s", (name, job) => {
    const file = workflow(name);
    const all = steps(readFileSync(join(REPO, file), "utf8"), job);
    const npmCi = all.findIndex((s) => s.trim() === "run: npm ci");
    const lift = all.findIndex((s) => s.includes("sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0"));
    expect(npmCi, `${file} ${job}: npm ci`).toBeGreaterThanOrEqual(0);
    expect(lift, `${file} ${job}: a step that sets kernel.apparmor_restrict_unprivileged_userns=0`).toBeGreaterThanOrEqual(0);
    expect(lift, `${file} ${job}: the step comes before npm ci`).toBeLessThan(npmCi);
    const lines = (all[lift] ?? "").split("\n").map((l) => l.trim());
    // The value is read in a command of its own: under bash -e a missing key then fails the step at that line.
    const read = lines.indexOf("before=$(sysctl -n kernel.apparmor_restrict_unprivileged_userns)");
    const set = lines.indexOf("sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0");
    const prove = lines.findIndex((l) => l.startsWith("unshare -rn sh scripts/offline.sh "));
    expect(read, `${file} ${job}: reads the value in its own command`).toBeGreaterThanOrEqual(0);
    expect(read, `${file} ${job}: reads it before setting it`).toBeLessThan(set);
    expect(prove, `${file} ${job}: proves unshare -rn sh scripts/offline.sh works after setting it`).toBeGreaterThan(set);
  });
});

describe("no duplicates (plan-v0.2.0 §7a.2.4)", () => {
  it("names every file that two layers collect, with the layers", () => {
    expect(duplicates({ unit: ["a.unit.test.ts", "b.unit.test.ts"], integration: ["c.test.ts", "b.unit.test.ts"], "playwright e2e-api": ["d.spec.ts", "d.spec.ts"] })).toEqual([{ file: "b.unit.test.ts", layers: ["unit", "integration"] }]);
  });

  it("the integration config leaves *.unit.test.ts files to the unit layer", () => {
    expect(readFileSync(join(REPO, "vitest.integration.config.ts"), "utf8")).toContain('exclude: [...configDefaults.exclude, "**/*.unit.test.ts"]');
  });

  it("a config change runs the duplicate check; the release runs everything once and checks too", () => {
    expect(run("vitest.unit.config.ts").linters).toContain("duplicates");
    const all = ciPlan(classify([], map, { everything: true }), map, REPO) as { unit: string; ids: string[]; direct: string[]; chromium: boolean };
    expect(all).toMatchObject({ unit: "all", chromium: true });
    expect(all.direct).toEqual(expect.arrayContaining(["packages/framework/test/integration/sql", "tests/skill", "packages/create-prototype-app/test"]));
    // The applied workflow and a staged replacement (DEC-0637, DEC-0792), as for ci.yml above.
    for (const file of appliedAndStaged("release.yml")) {
      const release = readFileSync(join(REPO, file), "utf8");
      expect(release, file).toMatch(/\n {2}push:\n {4}tags: \["v\*\.\*\.\*"\]/);
      for (const step of ["node scripts/ci/classify.mjs --check-duplicates", "npm run test:unit", "node scripts/ci/classify.mjs --all --github-output", '$DIRECT ${DIRECT_FILTER:+-t "$DIRECT_FILTER"}', "DIRECT_FILTER: ${{ steps.all.outputs.direct_filter }}", "npm run secrets -- set apiKey --target local --stage local", 'npm run compliance -- --target local --out "$RUNNER_TEMP/compliance"', "npx playwright install --with-deps chromium"]) {
        expect(release, `${file}: ${step}`).toContain(step);
      }
      expect(release, `${file}: verify re-ran the unit layer and both apps' verify, which the harness and unit steps now run once`).not.toContain("npm run verify");
      expect(release, file).not.toMatch(/vitest run --config vitest\.integration\.config\.ts tests\/skill/);
    }
  });
});

describe("the path map", () => {
  it("names only existing test files and components", () => {
    const codes = Object.keys(map.components);
    for (const [code, c] of Object.entries(map.components)) {
      for (const dep of c.dependsOn) expect(codes, `${code} depends on ${dep}`).toContain(dep);
      for (const dir of c.integration) expect(existsSync(join(REPO, dir)), dir).toBe(true);
    }
    for (const f of [...map.testInputs.flatMap((t) => t.unit ?? []), ...map.e2e.ui]) expect(existsSync(join(REPO, f)), f).toBe(true);
    for (const f of map.e2e.ui) expect(matches(f, map.e2e.specs), f).toBe(true);
  });

  it("every tsconfig the framework's packed build extends selects the Package contents step (pack)", () => {
    // packages/framework/tsconfig.build.json emits dist/, which `npm pack` packs; a change anywhere
    // in its extends chain changes what is packed (ca-cvw.46 evaluation N-3).
    const chain: string[] = [];
    for (let file: string | undefined = "packages/framework/tsconfig.build.json"; file !== undefined; ) {
      chain.push(file);
      const parent = /"extends"\s*:\s*"([^"]+)"/.exec(readFileSync(join(REPO, file), "utf8"))?.[1];
      file = parent === undefined ? undefined : relative(REPO, resolve(REPO, dirname(file), parent)).split(sep).join("/");
    }
    expect(chain).toContain("tsconfig.node.json");
    for (const f of chain) expect(run(f).linters, f).toContain("pack");
  });

  it("e2e.ui (the Playwright e2e-ui project) is exactly the specs that drive a browser", () => {
    // A browser fixture in a test's arguments, a Chromium launch, a new page, or the template-pages
    // driver (which E2E-001 runs as a child process with Chromium).
    const BROWSER = /\(\{[^})]*\b(?:page|browser|context)\b[^})]*\}\)|\bchromium\b|\.newPage\(|template-pages/;
    const dir = join(REPO, "tests/compliance/e2e");
    const specs = readdirSync(dir).filter((f) => f.endsWith(".spec.ts")).map((f) => `tests/compliance/e2e/${f}`);
    const browser = specs.filter((f) => BROWSER.test(readFileSync(join(REPO, f), "utf8")));
    expect(browser.length).toBeGreaterThan(0);
    expect(map.e2e.ui.slice().sort()).toEqual(browser.sort());
  });

  it("dependsOn mirrors docs/architecture/component-map.md §3", () => {
    const text = readFileSync(join(REPO, "docs/architecture/component-map.md"), "utf8");
    const table = (heading: string): string[] => ((text.split(`### ${heading}`)[1] ?? "").split(/\n##/)[0] ?? "").split("\n").filter((l) => /^\| \[`/.test(l)).map((l) => /`([A-Z]+)`/.exec(l)?.[1] ?? "");
    const capabilities = table("Capabilities").filter((c) => c !== "GOOGLE");
    const targets = table("Targets").filter((c) => c !== "AWS");
    const rows = (text.split("## 3. Dependencies")[1] ?? "").split("\n").filter((l) => /^\| [A-Z]/.test(l) && !l.startsWith("| Component"));
    for (const row of rows) {
      const [names = "", deps = ""] = row.split("|").slice(1, 3).map((s) => s.trim());
      const wanted = deps.startsWith("All capability and target") ? [...capabilities, ...targets] : deps.startsWith("All capability") ? capabilities : deps.split(",").map((s) => s.trim()).filter((s) => /^[A-Z]+$/.test(s) && s !== "AWS");
      for (const name of names.split(",").map((s) => s.trim()).filter((s) => s !== "AWS")) {
        expect(map.components[name]?.dependsOn.slice().sort(), name).toEqual([...new Set(wanted)].sort());
      }
    }
  });
});
