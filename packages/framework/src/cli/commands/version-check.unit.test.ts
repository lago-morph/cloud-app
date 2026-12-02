import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { captureIo } from "../io.test-support.js";
import { changelogHeadline, versionCheckBinding, versionCheckCommand, type VersionCheckDeps } from "./version-check.js";
import { compareVersions, isPrerelease, NODE_RANGE, nodeInRange, readSkillCopy, setupScript } from "./versions.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function temp(): string {
  const d = mkdtempSync(join(tmpdir(), "version-check-"));
  dirs.push(d);
  return d;
}

function skill(dir: string, version?: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "# skill\n");
  if (version !== undefined) writeFileSync(join(dir, "VERSION"), `${version}\n`);
}

/** An app with the framework installed at `framework` (undefined: not installed) and a committed skill copy. */
function app(framework: string | undefined, committed?: string): string {
  const dir = temp();
  writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { "@lago-morph/prototype-framework": framework ?? "0.1.0" } }));
  if (framework !== undefined) {
    const fw = join(dir, "node_modules", "@lago-morph", "prototype-framework");
    mkdirSync(fw, { recursive: true });
    writeFileSync(join(fw, "package.json"), JSON.stringify({ version: framework }));
  }
  if (committed !== undefined) skill(join(dir, ".claude", "skills", "prototype-framework"), committed);
  return dir;
}

/** Fakes for npm (`latest`, and `next` for the dist-tag next) and the CHANGELOG; `tags` lists the dist-tags read. */
function deps(home: string, latest: string | undefined | Error, over: Partial<VersionCheckDeps> = {}, next?: string | Error): VersionCheckDeps & { headlines: string[]; tags: string[] } {
  const headlines: string[] = [];
  const tags: string[] = [];
  return {
    headlines,
    tags,
    home: () => home,
    release: (tag) => {
      tags.push(tag);
      const v = tag === "latest" ? latest : next;
      return v instanceof Error ? Promise.reject(v) : Promise.resolve(v);
    },
    headline: (v) => (headlines.push(v), Promise.resolve("Faster deploys.")),
    // A Node in the supported range, so the other rows' tests do not depend on the Node running them.
    node: () => "22.22.0",
    ...over,
  };
}

async function check(dir: string, d: VersionCheckDeps): Promise<{ code: number; out: string; err: string }> {
  const io = captureIo(dir);
  const code = await versionCheckCommand(d)([], io);
  return { code, out: io.out, err: io.err };
}

/** Every file under `dir` with its modification time: version-check must change none. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else out.push(`${p}:${s.mtimeMs}:${s.size}`);
    }
  };
  walk(dir);
  return out.sort();
}

describe("version-check (plan-setup-wizard §4.8a)", () => {
  it("says nothing to do when the app, its committed skill and npm agree", async () => {
    const r = await check(app("0.2.0", "0.2.0"), deps(temp(), "0.2.0"));
    expect(r.code).toBe(0);
    expect(r.out).toContain("version-check: framework 0.2.0; committed skill 0.2.0; setup-script skill none");
    expect(r.out).toContain("Nothing to do");
  });

  it("row 1: a skill newer than the app's framework suggests npm run upgrade", async () => {
    const home = temp();
    skill(join(home, ".claude", "skills", "prototype-framework"), "0.3.0");
    const r = await check(app("0.2.0", "0.2.0"), deps(home, "0.3.0"));
    expect(r.out).toMatch(/The setup-script skill \(~\/\.claude\/skills\/prototype-framework\) is 0\.3\.0, newer than this app's framework 0\.2\.0: run `npm run upgrade`/);
    // npm's release is not newer than both, so it is not mentioned.
    expect(r.out).not.toContain("on npm");
  });

  it("row 2: an app framework newer than the setup-script skill: use the committed copy, and the setup script at the new version", async () => {
    const home = temp();
    skill(join(home, ".claude", "skills", "prototype-framework"), "0.1.0");
    const r = await check(app("0.2.0", "0.2.0"), deps(home, undefined));
    expect(r.out).toContain("This app's framework 0.2.0 is newer than the setup-script skill (0.1.0): use the app's committed copy (.claude/skills/prototype-framework) for this session.");
    expect(r.out).toContain(`    ${setupScript("0.2.0").split("\n").join("\n    ")}\n`);
    expect(r.out).toContain("npm pack -q @lago-morph/prototype-framework-skill@0.2.0");
    expect(r.out).not.toContain("npm run upgrade");
  });

  it("row 2 also covers a setup-script skill without a version marker (older than the marker)", async () => {
    const home = temp();
    skill(join(home, ".claude", "skills", "prototype-framework"));
    const r = await check(app("0.2.0", "0.2.0"), deps(home, undefined));
    expect(r.out).toContain("newer than the setup-script skill (a version without a marker (older))");
  });

  it("row 3: npm newer than both is printed, with the CHANGELOG headline, on every run (stateless; the skill mentions it once per session)", async () => {
    const d = deps(temp(), "0.4.0");
    const dir = app("0.2.0", "0.2.0");
    for (const run of [1, 2]) {
      const r = await check(dir, d);
      expect(r.out, `run ${run}`).toContain("A newer release, 0.4.0, is on npm: Faster deploys. To move this app to it: `npm run upgrade`.");
    }
    expect(d.headlines).toEqual(["0.4.0", "0.4.0"]);
  });

  it("row 3 without a headline, when the CHANGELOG cannot be read", async () => {
    const r = await check(app("0.2.0"), deps(temp(), "0.4.0", { headline: () => Promise.reject(new Error("offline")) }));
    expect(r.out).toContain("A newer release, 0.4.0, is on npm. To move");
  });

  it("an app on a final release reads only npm's latest: a newer release candidate on next is not mentioned", async () => {
    const d = deps(temp(), "0.2.0", {}, "0.3.0-rc01");
    const r = await check(app("0.2.0", "0.2.0"), d);
    expect(d.tags).toEqual(["latest"]);
    expect(r.out).toContain("Nothing to do");
  });

  it("an app on a release candidate also compares against npm's next: a newer candidate suggests npm run upgrade -- --next (DEC-0806)", async () => {
    const d = deps(temp(), "0.1.1", {}, "0.2.0-rc03");
    const r = await check(app("0.2.0-rc02", "0.2.0-rc02"), d);
    expect([...d.tags].sort()).toEqual(["latest", "next"]);
    expect(r.out).toContain("A newer release candidate, 0.2.0-rc03, is on npm (dist-tag next): Faster deploys. To move this app to it: `npm run upgrade -- --next`.");
    expect(d.headlines).toEqual(["0.2.0-rc03"]);
  });

  it("an app on a release candidate is told about the final release once it is on latest, with plain npm run upgrade", async () => {
    const r = await check(app("0.2.0-rc02", "0.2.0-rc02"), deps(temp(), "0.2.0", {}, "0.2.0-rc02"));
    expect(r.out).toContain("A newer release, 0.2.0, is on npm: Faster deploys. To move this app to it: `npm run upgrade`.");
    expect(r.out).not.toContain("--next");
  });

  it("an app on the newest release candidate is told nothing (latest is older, next is the same)", async () => {
    const r = await check(app("0.2.0-rc02", "0.2.0-rc02"), deps(temp(), "0.1.1", {}, "0.2.0-rc02"));
    expect(r.out).toContain("Nothing to do");
  });

  it("an app on a release candidate whose next lookup fails still compares against latest, quietly", async () => {
    const r = await check(app("0.2.0-rc02", "0.2.0-rc02"), deps(temp(), "0.2.0", {}, new Error("timeout")));
    expect(r.err).toBe("");
    expect(r.out).toContain("A newer release, 0.2.0, is on npm");
    const quiet = await check(app("0.2.0-rc02", "0.2.0-rc02"), deps(temp(), new Error("offline"), {}, new Error("offline")));
    expect(quiet.out).toContain("Nothing to do");
  });

  it("an app on a release candidate is told about a final release on latest that is newer than a newer candidate on next, with plain npm run upgrade", async () => {
    const d = deps(temp(), "0.2.0", {}, "0.2.0-rc03");
    const r = await check(app("0.2.0-rc02", "0.2.0-rc02"), d);
    expect(r.out).toContain("A newer release, 0.2.0, is on npm: Faster deploys. To move this app to it: `npm run upgrade`.");
    expect(r.out).not.toContain("0.2.0-rc03");
    expect(r.out).not.toContain("--next");
    expect(d.headlines).toEqual(["0.2.0"]);
  });

  it("an app on a release candidate whose latest lookup fails is still told about a newer candidate on next", async () => {
    const r = await check(app("0.2.0-rc02", "0.2.0-rc02"), deps(temp(), new Error("timeout"), {}, "0.2.0-rc03"));
    expect(r.err).toBe("");
    expect(r.out).toContain("A newer release candidate, 0.2.0-rc03, is on npm (dist-tag next)");
  });

  it("an app on a release candidate ignores a malformed version on next and still compares against latest", async () => {
    const r = await check(app("0.2.0-rc02", "0.2.0-rc02"), deps(temp(), "0.2.0", {}, "9.9.9-"));
    expect(r.err).toBe("");
    expect(r.out).toContain("A newer release, 0.2.0, is on npm");
    expect(r.out).not.toContain("--next");
  });

  it("an app on a release candidate newer than both latest and next is told nothing", async () => {
    const r = await check(app("0.3.0-rc01", "0.3.0-rc01"), deps(temp(), "0.2.0", {}, "0.2.0-rc05"));
    expect(r.out).toContain("Nothing to do");
  });

  it("an app without the framework installed but pinned at a release candidate follows next too", async () => {
    const dir = app(undefined, "0.2.0-rc01");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { "@lago-morph/prototype-framework": "0.2.0-rc01" } }));
    const d = deps(temp(), "0.1.1", {}, "0.2.0-rc02");
    const r = await check(dir, d);
    expect(r.out).toContain("A newer release candidate, 0.2.0-rc02, is on npm (dist-tag next)");
  });

  it("a failed npm lookup skips that row quietly", async () => {
    const r = await check(app("0.2.0", "0.2.0"), deps(temp(), new Error("getaddrinfo ENOTFOUND registry.npmjs.org")));
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out).not.toMatch(/npm|ENOTFOUND/i);
    expect(r.out).toContain("Nothing to do");
  });

  it("an app without the framework installed is told to run npm install, using its pin for the comparisons", async () => {
    const home = temp();
    skill(join(home, ".claude", "skills", "prototype-framework"), "0.3.0");
    const r = await check(app(undefined, "0.1.0"), deps(home, undefined));
    expect(r.out).toContain("framework not installed");
    expect(r.out).toContain("run `npm install` first");
    expect(r.out).toContain("is 0.3.0, newer than this app's framework 0.1.0");
  });

  it("never changes anything in the app or the home directory", async () => {
    const home = temp();
    skill(join(home, ".claude", "skills", "prototype-framework"), "0.1.0");
    const dir = app("0.2.0", "0.3.0");
    const before = [...snapshot(dir), ...snapshot(home)];
    await check(dir, deps(home, "0.4.0"));
    expect([...snapshot(dir), ...snapshot(home)]).toEqual(before);
  });

  it("the real binding writes no file anywhere: not in the app, the home directory or the temp directory", async () => {
    const home = temp();
    const tmp = temp();
    skill(join(home, ".claude", "skills", "prototype-framework"), "0.1.0");
    const dir = app("0.2.0", "0.2.0");
    const urls: string[] = [];
    const fakeFetch = ((input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      urls.push(url);
      const body = url.endsWith("/latest") ? JSON.stringify({ version: "0.4.0" }) : "## [0.4.0] - 2026-11-01\n\nFaster deploys.\n";
      return Promise.resolve(new Response(body, { status: 200 }));
    }) as typeof fetch;
    const saved = { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP };
    Object.assign(process.env, { HOME: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp });
    try {
      const before = [...snapshot(dir), ...snapshot(home), ...snapshot(tmp)];
      for (const run of [1, 2]) {
        const io = captureIo(dir);
        const command = await versionCheckBinding({ npm_config_registry: "https://registry.example/" }, fakeFetch);
        expect(await command([], io)).toBe(0);
        expect(io.out, `run ${run}`).toContain("A newer release, 0.4.0, is on npm: Faster deploys.");
      }
      expect([...snapshot(dir), ...snapshot(home), ...snapshot(tmp)]).toEqual(before);
      expect(readdirSync(tmp)).toEqual([]);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    expect(urls[0]).toBe("https://registry.example/@lago-morph%2Fprototype-framework/latest");
    expect(urls.some((u) => u.endsWith("/next"))).toBe(false);
  });

  it("the real binding reads npm's dist-tag next from the registry for an app on a release candidate", async () => {
    const home = temp();
    const dir = app("0.2.0-rc01", "0.2.0-rc01");
    const urls: string[] = [];
    const fakeFetch = ((input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      urls.push(url);
      const body = url.endsWith("/latest") ? JSON.stringify({ version: "0.1.1" }) : url.endsWith("/next") ? JSON.stringify({ version: "0.2.0-rc02" }) : "## [0.2.0-rc02] - 2026-11-20\n\nSecond candidate.\n";
      return Promise.resolve(new Response(body, { status: 200 }));
    }) as typeof fetch;
    const saved = process.env.HOME;
    process.env.HOME = home;
    try {
      const io = captureIo(dir);
      const command = await versionCheckBinding({ npm_config_registry: "https://registry.example" }, fakeFetch);
      expect(await command([], io)).toBe(0);
      expect(io.out).toContain("A newer release candidate, 0.2.0-rc02, is on npm (dist-tag next): Second candidate. To move this app to it: `npm run upgrade -- --next`.");
    } finally {
      if (saved === undefined) delete process.env.HOME;
      else process.env.HOME = saved;
    }
    expect(urls).toContain("https://registry.example/@lago-morph%2Fprototype-framework/next");
    expect(urls).toContain("https://raw.githubusercontent.com/lago-morph/cloud-app/v0.2.0-rc02/CHANGELOG.md");
  });

  it("takes no options", async () => {
    await expect(versionCheckCommand(deps(temp(), undefined))(["--fix"], captureIo(temp()))).rejects.toThrow(/unknown option/);
  });
});

// PL-36, Q3-09 (a), DEC-0897: the supported Node range is >=22.22.0 <23 (PAR-111); version-check
// reports a Node outside it and says which Node to use. It still changes nothing and exits 0.
describe("version-check: the Node in use against the supported range (PAR-111)", () => {
  const outside = /Node (\S+) is outside the framework's supported range >=22\.22\.0 <23 \(PAR-111\): use Node 22, 22\.22\.0 or a newer 22\.x/;

  it.each(["22.22.0", "v22.22.0", "22.22.1", "22.30.4"])("in range (%s): no Node suggestion, nothing to do", async (node) => {
    const r = await check(app("0.2.0", "0.2.0"), deps(temp(), "0.2.0", { node: () => node }));
    expect(r.code).toBe(0);
    expect(r.out).not.toMatch(/Node \S+ is outside/);
    expect(r.out).toContain("Nothing to do");
  });

  it.each([
    ["below the lowest", "22.21.9"],
    ["an older major", "20.19.0"],
    ["an older major, v-prefixed", "v18.20.8"],
    ["a pre-release of the lowest", "22.22.0-rc.1"],
  ])("below the range (%s): reports it with the range and the Node to use, exit 0", async (_label, node) => {
    const r = await check(app("0.2.0", "0.2.0"), deps(temp(), "0.2.0", { node: () => node }));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(outside);
    expect(r.out).toContain(`Node ${node.replace(/^v/, "")} is outside`);
    expect(r.out).not.toContain("Nothing to do");
  });

  it.each([
    ["the next major", "23.0.0"],
    ["a newer major", "24.11.1"],
  ])("above the range (%s): reports it, exit 0", async (_label, node) => {
    const r = await check(app("0.2.0", "0.2.0"), deps(temp(), "0.2.0", { node: () => node }));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(outside);
  });

  it("reports the Node even when the framework is not installed, next to the npm install suggestion", async () => {
    const r = await check(app(undefined), deps(temp(), undefined, { node: () => "24.0.0" }));
    expect(r.out).toMatch(outside);
    expect(r.out).toContain("run `npm install` first");
  });

  it("nodeInRange: the range's two ends", () => {
    expect(nodeInRange("22.22.0")).toBe(true);
    expect(nodeInRange("22.999.999")).toBe(true);
    expect(nodeInRange("22.21.99")).toBe(false);
    expect(nodeInRange("23.0.0-pre")).toBe(false);
    expect(nodeInRange("23.0.0")).toBe(false);
    expect(nodeInRange("not a version")).toBe(false);
  });

  // Evaluation N-3: `>=22.22.0 <23` as npm's semver reads it (Q3-09 (a): the range is what
  // engines states and CI tests): a pre-release Node is outside it, even one above 22.22.0.
  it("nodeInRange: a pre-release Node is outside the range, as npm's semver reads >=22.22.0 <23", () => {
    expect(nodeInRange("22.23.0-nightly20261201")).toBe(false);
    expect(nodeInRange("v22.30.0-rc.1")).toBe(false);
    expect(nodeInRange("22.30.0")).toBe(true);
  });

  it("the range is the one every package.json states in engines.node: framework, workspace root, starter and template", () => {
    const repo = join(import.meta.dirname, "..", "..", "..", "..", "..");
    for (const pkg of ["packages/framework", ".", "packages/create-prototype-app", "apps/template"]) {
      const engines = (JSON.parse(readFileSync(join(repo, pkg, "package.json"), "utf8")) as { engines?: { node?: string } }).engines;
      expect(engines?.node, pkg).toBe(NODE_RANGE);
    }
    expect(NODE_RANGE).toBe(">=22.22.0 <23");
  });
});

describe("versions", () => {
  it("a release candidate is an exact pre-release version; a final version, a range or a tag is not", () => {
    for (const v of ["0.2.0-rc01", "0.2.0-rc99", "1.0.0-beta.1"]) expect(isPrerelease(v), v).toBe(true);
    for (const v of ["0.2.0", "^0.2.0-rc01", "latest", "next", "v0.2.0-rc01", "file:vendor/x.tgz", ""]) expect(isPrerelease(v), v).toBe(false);
  });

  it("orders semantic versions, pre-releases before their release", () => {
    expect(compareVersions("0.2.0", "0.10.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "1.0.0-rc.2")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0-rc.2", "1.0.0-rc.10")).toBeLessThan(0);
    expect(compareVersions("1.0.0-alpha", "1.0.0-alpha.1")).toBeLessThan(0);
    expect(compareVersions("1.2.3", "1.2.3")).toBe(0);
  });

  it("reads a skill copy's VERSION marker, or a plugin install's manifest", () => {
    const d = temp();
    expect(readSkillCopy(join(d, "none"))).toEqual({ present: false });
    skill(join(d, "a"), "0.1.0");
    expect(readSkillCopy(join(d, "a"))).toEqual({ present: true, version: "0.1.0" });
    skill(join(d, "b"));
    mkdirSync(join(d, "b", ".claude-plugin"));
    writeFileSync(join(d, "b", ".claude-plugin", "plugin.json"), JSON.stringify({ version: "0.2.0" }));
    expect(readSkillCopy(join(d, "b"))).toEqual({ present: true, version: "0.2.0" });
    skill(join(d, "c"));
    expect(readSkillCopy(join(d, "c"))).toEqual({ present: true });
  });

  it("the setup script is plan §4.8's, pinned to the version", () => {
    expect(setupScript("0.2.0")).toBe(
      [
        "set -euo pipefail",
        'd=$(mktemp -d); cd "$d"',
        "npm pack -q @lago-morph/prototype-framework-skill@0.2.0",
        "tar xzf ./*.tgz",
        "mkdir -p ~/.claude/skills",
        "rm -rf ~/.claude/skills/prototype-framework",
        "cp -r package/skill ~/.claude/skills/prototype-framework",
      ].join("\n"),
    );
  });

  it("the CHANGELOG headline is the first line of the version's section", () => {
    const text = "# Changelog\n\n## [0.2.0] - 2026-11-01\n\nFaster deploys.\n\n### Added\n\n- x\n\n## [0.1.0] - 2026-10-26\n\nFirst.\n";
    expect(changelogHeadline(text, "0.2.0")).toBe("Faster deploys.");
    expect(changelogHeadline(text, "0.1.0")).toBe("First.");
    expect(changelogHeadline(text, "0.3.0")).toBeUndefined();
    expect(changelogHeadline("## [0.2.0] - x\n### Added\n", "0.2.0")).toBeUndefined();
  });
});

// WP-10 evaluator (DEC-0897: the Node finding is the first suggestion; version-check changes nothing).
describe("WP-10 evaluator: the Node finding among the other suggestions", () => {
  it("comes first, before the other suggestions, and changes no file", async () => {
    const dir = app(undefined);
    const before = snapshot(dir);
    const r = await check(dir, deps(temp(), undefined, { node: () => "20.0.0" }));
    expect(r.code).toBe(0);
    const lines = r.out.split("\n").filter((l) => l.startsWith("- "));
    expect(lines.length).toBeGreaterThan(1);
    expect(lines[0]).toMatch(/^- Node 20\.0\.0 is outside the framework's supported range >=22\.22\.0 <23/);
    expect(snapshot(dir)).toEqual(before);
  });

  it("v22.99.99 (just below the next major) is in range; v23.0.0 is not", async () => {
    for (const [node, inRange] of [["v22.99.99", true], ["v23.0.0", false]] as const) {
      const r = await check(app("0.2.0", "0.2.0"), deps(temp(), "0.2.0", { node: () => node }));
      expect(/Node \S+ is outside/.test(r.out), node).toBe(!inRange);
    }
  });
});
