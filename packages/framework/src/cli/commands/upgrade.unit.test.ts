import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { UsageError } from "../args.js";
import { captureIo } from "../io.test-support.js";
import { cloudflareVerdict, repin, upgradeCommand, type Release, type SetupVersions, type UpgradeDeps } from "./upgrade.js";

const FW = "@lago-morph/prototype-framework";
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function app(): string {
  const dir = mkdtempSync(join(tmpdir(), "upgrade-"));
  dirs.push(dir);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "a", dependencies: { [FW]: "0.1.0", hono: "4.13.13", zod: "4.6.7" }, devDependencies: { typescript: "6.0.3", vite: "8.3.4", vitest: "5.0.5" } }, null, 2) + "\n",
  );
  mkdirSync(join(dir, ".claude", "skills", "prototype-framework"), { recursive: true });
  writeFileSync(join(dir, ".claude", "skills", "prototype-framework", "SKILL.md"), "old skill\n");
  writeFileSync(join(dir, ".claude", "skills", "prototype-framework", "gone.md"), "removed in the new release\n");
  return dir;
}

const RELEASE: Release = { version: "0.2.0", dependencies: { hono: "4.14.0", zod: "4.6.7", typescript: "6.0.3", vite: "8.4.0", vitest: "5.0.5", wrangler: "4.150.0" } };

/** A fake npm: `install` puts the release's package (with `skill/` unless `withSkill` is false) into node_modules. */
function fakes(_dir: string, o: { release?: Release; tags?: Readonly<Record<string, Release>>; withSkill?: boolean; verify?: boolean; before?: SetupVersions; after?: SetupVersions } = {}): UpgradeDeps & { calls: string[] } {
  const calls: string[] = [];
  let installed = false;
  return {
    calls,
    /** With `tags`, npm knows only those specs (a dist-tag or a version); otherwise every spec names `release`. */
    view: (spec) => {
      calls.push(`view ${spec}`);
      if (o.tags === undefined) return Promise.resolve(o.release ?? RELEASE);
      const r = o.tags[spec];
      return r === undefined ? Promise.reject(new Error(`npm view ${spec} failed`)) : Promise.resolve(r);
    },
    install: (d) => {
      calls.push("install");
      const fw = join(d, "node_modules", "@lago-morph", "prototype-framework");
      mkdirSync(fw, { recursive: true });
      writeFileSync(join(fw, "package.json"), JSON.stringify({ version: (JSON.parse(readFileSync(join(d, "package.json"), "utf8")) as { dependencies: Record<string, string> }).dependencies[FW] }));
      if (o.withSkill !== false) {
        mkdirSync(join(fw, "skill", "reference"), { recursive: true });
        writeFileSync(join(fw, "skill", "SKILL.md"), "new skill\n");
        writeFileSync(join(fw, "skill", "VERSION"), "0.2.0\n");
        writeFileSync(join(fw, "skill", "reference", "kv.md"), "kv\n");
      }
      installed = true;
      return Promise.resolve();
    },
    verify: () => (calls.push("verify"), Promise.resolve(o.verify ?? true)),
    setupVersions: () => Promise.resolve(installed ? o.after : o.before),
  };
}

async function upgrade(dir: string, d: UpgradeDeps, args: string[] = []): Promise<{ code: number; out: string; err: string }> {
  const io = captureIo(dir);
  const code = await upgradeCommand(d)(args, io);
  return { code, out: io.out, err: io.err };
}

describe("upgrade (plan-setup-wizard §4.8a)", () => {
  it("pins the framework and its companions, installs, refreshes the skill copy, verifies, and prints the setup script", async () => {
    const dir = app();
    const d = fakes(dir, { before: { permissions: 1, accountSetup: 1 }, after: { permissions: 1, accountSetup: 1 } });
    const r = await upgrade(dir, d);
    expect(r.code).toBe(0);
    expect(d.calls).toEqual(["view latest", "install", "verify"]);
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(pkg.dependencies).toEqual({ [FW]: "0.2.0", hono: "4.14.0", zod: "4.6.7" });
    expect(pkg.devDependencies).toEqual({ typescript: "6.0.3", vite: "8.4.0", vitest: "5.0.5" });
    expect(pkg.dependencies.wrangler).toBeUndefined();
    const skill = join(dir, ".claude", "skills", "prototype-framework");
    expect(readFileSync(join(skill, "SKILL.md"), "utf8")).toBe("new skill\n");
    expect(readFileSync(join(skill, "VERSION"), "utf8")).toBe("0.2.0\n");
    expect(existsSync(join(skill, "reference", "kv.md"))).toBe(true);
    expect(existsSync(join(skill, "gone.md"))).toBe(false);
    expect(r.out).toContain(`1. pinned ${FW} 0.2.0, hono 4.14.0, vite 8.4.0; running npm install`);
    expect(r.out).toContain("2. refreshed");
    expect(r.out).toContain("verify passed");
    expect(r.out).toContain("4. Cloudflare setup: nothing new is needed");
    expect(r.out).toContain("npm pack -q @lago-morph/prototype-framework-skill@0.2.0");
    expect(r.out).toContain("upgraded to 0.2.0");
  });

  it("never creates or changes the app's CI (plan-v0.2.0 §7a.3, TS-14)", async () => {
    const dir = app();
    mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
    writeFileSync(join(dir, ".github", "workflows", "ci.yml"), "name: the user's own CI\n");
    const outside = (): string[] =>
      (readdirSync(dir, { recursive: true, encoding: "utf8" }) as string[])
        .map((f) => f.split(sep).join("/"))
        .filter((f) => !/^(?:node_modules|\.claude\/skills)(?:\/|$)/.test(f) && f !== "package.json")
        .sort()
        .map((f) => (statSync(join(dir, f)).isFile() ? `${f}: ${readFileSync(join(dir, f), "utf8")}` : `${f}/`));
    const before = outside();
    const d = fakes(dir, { before: { permissions: 1, accountSetup: 1 }, after: { permissions: 2, accountSetup: 2 } });
    expect((await upgrade(dir, d)).code).toBe(0);
    expect(outside()).toEqual(before);
  });

  it("takes a named version", async () => {
    const dir = app();
    const d = fakes(dir);
    expect((await upgrade(dir, d, ["0.2.0"])).code).toBe(0);
    expect(d.calls[0]).toBe("view 0.2.0");
  });

  it("refuses a version that is not latest, next or exact", async () => {
    const dir = app();
    await expect(upgrade(dir, fakes(dir), ["^0.2"])).rejects.toThrow(UsageError);
    await expect(upgrade(dir, fakes(dir), ["^0.2"])).rejects.toThrow(/--next/);
    await expect(upgrade(dir, fakes(dir), ["0.2.0", "x"])).rejects.toThrow(UsageError);
  });

  /** An app pinned at `version` (its other pins as `app()` has them). */
  function appAt(version: string): string {
    const dir = app();
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    pkg.dependencies[FW] = version;
    writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
    return dir;
  }
  const at = (version: string): Release => ({ ...RELEASE, version });
  const pinned = (dir: string): string => (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { dependencies: Record<string, string> }).dependencies[FW] ?? "";

  it("--next takes npm's next release, the same as the argument next (DEC-0806)", async () => {
    for (const args of [["--next"], ["next"]]) {
      const dir = app();
      const d = fakes(dir, { tags: { latest: at("0.1.1"), next: at("0.2.0-rc02") } });
      const r = await upgrade(dir, d, args);
      expect(r.code, args.join(" ")).toBe(0);
      expect(d.calls[0], args.join(" ")).toBe("view next");
      expect(d.calls, args.join(" ")).not.toContain("view latest");
      expect(pinned(dir), args.join(" ")).toBe("0.2.0-rc02");
      expect(r.out, args.join(" ")).toContain("npm pack -q @lago-morph/prototype-framework-skill@0.2.0-rc02");
      expect(r.out, args.join(" ")).toContain("upgraded to 0.2.0-rc02");
    }
  });

  it("--next with a version, or any other option, is a usage mistake and changes nothing", async () => {
    for (const args of [["--next", "0.2.0"], ["0.2.0", "--next"], ["--latest"], ["--next", "--next"]]) {
      const dir = app();
      const before = readFileSync(join(dir, "package.json"), "utf8");
      const d = fakes(dir);
      await expect(upgrade(dir, d, args), args.join(" ")).rejects.toThrow(UsageError);
      expect(d.calls, args.join(" ")).toEqual([]);
      expect(readFileSync(join(dir, "package.json"), "utf8"), args.join(" ")).toBe(before);
    }
  });

  it("with no version, an app on a final release follows latest only and never reads next", async () => {
    const dir = appAt("0.1.1");
    const d = fakes(dir, { tags: { latest: at("0.2.0"), next: at("0.3.0-rc01") } });
    expect((await upgrade(dir, d)).code).toBe(0);
    expect(d.calls.filter((c) => c.startsWith("view"))).toEqual(["view latest"]);
    expect(pinned(dir)).toBe("0.2.0");
  });

  it("with no version, an app on a release candidate moves to the newer of latest and next: a newer candidate (DEC-0806)", async () => {
    const dir = appAt("0.2.0-rc01");
    const d = fakes(dir, { tags: { latest: at("0.1.1"), next: at("0.2.0-rc02") } });
    const r = await upgrade(dir, d);
    expect(r.code).toBe(0);
    expect([...d.calls.filter((c) => c.startsWith("view"))].sort()).toEqual(["view latest", "view next"]);
    expect(pinned(dir)).toBe("0.2.0-rc02");
    expect(r.out).toContain("this app is on a release candidate, 0.2.0-rc01: npm's latest is 0.1.1 and next is 0.2.0-rc02; moving to the newer, 0.2.0-rc02");
    expect(r.out).not.toContain("older than the app's");
    expect(r.out).toContain("upgraded to 0.2.0-rc02");
  });

  it("with no version, an app on a release candidate moves to the final release once it is on latest (next still names the last candidate)", async () => {
    const dir = appAt("0.2.0-rc02");
    const d = fakes(dir, { tags: { latest: at("0.2.0"), next: at("0.2.0-rc02") } });
    const r = await upgrade(dir, d);
    expect(r.code).toBe(0);
    expect(pinned(dir)).toBe("0.2.0");
    expect(r.out).toContain("npm's latest is 0.2.0 and next is 0.2.0-rc02; moving to the newer, 0.2.0");
  });

  it("with no version, an app on a release candidate already at the newest stays there and still refreshes and verifies", async () => {
    const dir = appAt("0.2.0-rc02");
    const d = fakes(dir, { tags: { latest: at("0.1.1"), next: at("0.2.0-rc02") } });
    const r = await upgrade(dir, d);
    expect(r.code).toBe(0);
    expect(pinned(dir)).toBe("0.2.0-rc02");
    expect(r.out).toContain("moving to the newer, 0.2.0-rc02");
    expect(r.out).not.toContain(`pinned ${FW}`);
    expect(d.calls).toContain("verify");
  });

  it("with no version, an app on a release candidate newer than both latest and next stays put, changes nothing and says it is ahead (DEC-0808)", async () => {
    const dir = appAt("0.2.0-rc05");
    const pkgBefore = readFileSync(join(dir, "package.json"), "utf8");
    const skillFile = join(dir, ".claude", "skills", "prototype-framework", "SKILL.md");
    const d = fakes(dir, { tags: { latest: at("0.1.1"), next: at("0.2.0-rc03") } });
    const r = await upgrade(dir, d);
    expect(r.code).toBe(0);
    expect([...d.calls].sort()).toEqual(["view latest", "view next"]);
    expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(pkgBefore);
    expect(readFileSync(skillFile, "utf8")).toBe("old skill\n");
    expect(existsSync(join(dir, "node_modules"))).toBe(false);
    expect(r.out).toContain("0.2.0-rc05 is already ahead of the published versions (npm's latest is 0.1.1 and next is 0.2.0-rc03); nothing to do");
    expect(r.out).not.toContain("moving to it as asked");
    expect(r.out).not.toContain("moving to the newer");
    expect(r.out).not.toContain("upgraded to");
  });

  it("an app on a release candidate newer than both tags still moves down with --next or an explicit version, as asked", async () => {
    for (const [args, target] of [[["--next"], "0.2.0-rc03"], [["0.1.1"], "0.1.1"]] as const) {
      const dir = appAt("0.2.0-rc05");
      const d = fakes(dir, { tags: { latest: at("0.1.1"), next: at("0.2.0-rc03"), "0.1.1": at("0.1.1") } });
      const r = await upgrade(dir, d, [...args]);
      expect(r.code, args.join(" ")).toBe(0);
      expect(pinned(dir), args.join(" ")).toBe(target);
      expect(r.out, args.join(" ")).toContain(`note: ${target} is older than the app's 0.2.0-rc05; moving to it as asked.`);
      expect(r.out, args.join(" ")).not.toContain("already ahead");
    }
  });

  it("with no version, an app on a release candidate ahead of next but behind a final release on latest moves to latest, not stays put (DEC-0808)", async () => {
    const dir = appAt("0.2.0-rc05");
    const d = fakes(dir, { tags: { latest: at("0.2.0"), next: at("0.2.0-rc03") } });
    const r = await upgrade(dir, d);
    expect(r.code).toBe(0);
    expect(pinned(dir)).toBe("0.2.0");
    expect(d.calls).toContain("install");
    expect(d.calls).toContain("verify");
    expect(r.out).toContain("npm's latest is 0.2.0 and next is 0.2.0-rc03; moving to the newer, 0.2.0");
    expect(r.out).not.toContain("already ahead");
  });

  it("with no version, an app on a release candidate ahead of next does not claim to be ahead when npm's latest cannot be read: it stops, unchanged", async () => {
    const dir = appAt("0.2.0-rc05");
    const before = readFileSync(join(dir, "package.json"), "utf8");
    const d = fakes(dir, { tags: { next: at("0.2.0-rc03") } });
    await expect(upgrade(dir, d)).rejects.toThrow(/latest/);
    expect(d.calls).not.toContain("install");
    expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(before);
  });

  it("with no version, an app on a release candidate stops, unchanged, when npm's next cannot be read", async () => {
    const dir = appAt("0.2.0-rc01");
    const before = readFileSync(join(dir, "package.json"), "utf8");
    const d = fakes(dir, { tags: { latest: at("0.1.1") } });
    await expect(upgrade(dir, d)).rejects.toThrow(/next/);
    expect(d.calls).not.toContain("install");
    expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(before);
  });

  it("with no version, an app on a release candidate takes a final release on latest that is newer than the candidate on next", async () => {
    const dir = appAt("0.2.0-rc01");
    const d = fakes(dir, { tags: { latest: at("0.2.0"), next: at("0.2.0-rc02") } });
    const r = await upgrade(dir, d);
    expect(r.code).toBe(0);
    expect(pinned(dir)).toBe("0.2.0");
    expect(r.out).toContain("npm's latest is 0.2.0 and next is 0.2.0-rc02; moving to the newer, 0.2.0");
  });

  it("with no version, an app on a release candidate stops, unchanged, when npm's latest cannot be read or npm names a malformed version", async () => {
    for (const tags of [{ next: at("0.2.0-rc02") }, { latest: at("0.1.1"), next: at("not-a-version") }, { latest: at("^0.2.0"), next: at("0.2.0-rc02") }]) {
      const dir = appAt("0.2.0-rc01");
      const before = readFileSync(join(dir, "package.json"), "utf8");
      const d = fakes(dir, { tags });
      await expect(upgrade(dir, d), JSON.stringify(tags)).rejects.toThrow();
      expect(d.calls, JSON.stringify(tags)).not.toContain("install");
      expect(readFileSync(join(dir, "package.json"), "utf8"), JSON.stringify(tags)).toBe(before);
    }
  });

  it("a failed verify exits 1, keeps the upgrade, and says how to go back", async () => {
    const dir = app();
    const r = await upgrade(dir, fakes(dir, { verify: false }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("verify failed");
    expect(r.out).toContain("git checkout -- package.json package-lock.json .claude/skills/prototype-framework");
    expect(r.out).toContain("npm pack -q @lago-morph/prototype-framework-skill@0.2.0");
  });

  it("an installed framework without skill/ leaves the copy as it was and exits 1", async () => {
    const dir = app();
    const r = await upgrade(dir, fakes(dir, { withSkill: false }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("WARNING: the installed framework has no skill/ copy");
    expect(readFileSync(join(dir, ".claude", "skills", "prototype-framework", "SKILL.md"), "utf8")).toBe("old skill\n");
  });

  it("a failed npm install stops before the skill and verify", async () => {
    const dir = app();
    const d = { ...fakes(dir), install: () => Promise.reject(new Error("exit status 1")) };
    const r = await upgrade(dir, d);
    expect(r.code).toBe(1);
    expect(r.err).toContain("npm install failed");
    expect(readFileSync(join(dir, ".claude", "skills", "prototype-framework", "SKILL.md"), "utf8")).toBe("old skill\n");
  });

  it("an app that does not depend on the framework is refused, unchanged", async () => {
    const dir = app();
    writeFileSync(join(dir, "package.json"), "{}\n");
    const r = await upgrade(dir, fakes(dir));
    expect(r.code).toBe(1);
    expect(readFileSync(join(dir, "package.json"), "utf8")).toBe("{}\n");
  });
});

describe("whether Cloudflare setup needs re-running", () => {
  it("compares the versions the app had with the new release's", () => {
    expect(cloudflareVerdict({ permissions: 1, accountSetup: 1 }, { permissions: 2, accountSetup: 1 })).toBe(
      "Cloudflare setup needs re-running (token permissions 1 → 2): put one Cloudflare API token with the permissions setup names, and the account ID, in ~/.secrets/cloudflare or the environment (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID; .env.cloudflare is no longer read), then run `npm run cloudflare-setup`. It sets the account up and never changes the token.",
    );
    expect(cloudflareVerdict({ permissions: 1, accountSetup: 1 }, { permissions: 2, accountSetup: 3 })).toContain("token permissions 1 → 2, account setup 1 → 3");
    expect(cloudflareVerdict({ permissions: 2, accountSetup: 2 }, { permissions: 2, accountSetup: 2 })).toContain("nothing new is needed");
  });

  it("points an app moving to the one-token release to the one token and cloudflare-setup (DEC-0795, DEC-0798)", () => {
    // 0.1.x exported PERMISSIONS_VERSION 1, 0.2.0-rc01 2; the one token raises it to 3 (DEC-0797).
    for (const before of [{ permissions: 1, accountSetup: 1 }, { permissions: 2, accountSetup: 2 }]) {
      const verdict = cloudflareVerdict(before, { permissions: 3, accountSetup: 2 });
      expect(verdict).toContain("one Cloudflare API token");
      expect(verdict).toContain("~/.secrets/cloudflare");
      expect(verdict).toContain(".env.cloudflare is no longer read");
      expect(verdict).toContain("npm run cloudflare-setup");
      expect(verdict).toContain("never changes the token");
      expect(verdict).not.toMatch(/bootstrap|Everyday token|admin app/);
    }
  });

  it("is unknown when either release does not export the versions", () => {
    for (const [before, after] of [
      [undefined, { permissions: 1, accountSetup: 1 }],
      [{ permissions: 1, accountSetup: 1 }, undefined],
      [{ permissions: 1 }, { permissions: 1, accountSetup: 1 }],
    ] as const) {
      expect(cloudflareVerdict(before, after)).toBe("Cloudflare setup: unknown whether this release needs more; run `npm run cloudflare-setup` to check (it does only what is missing).");
    }
  });
});

describe("repin", () => {
  it("changes only pins the app has, to exact versions, and reports nothing when already there", () => {
    const pkg = { dependencies: { [FW]: "0.2.0", hono: "4.14.0" } };
    expect(repin(pkg, RELEASE).changed).toEqual([]);
    expect(repin({ dependencies: { [FW]: "0.1.0", zod: "4.6.7" } }, { version: "0.2.0", dependencies: { zod: "^4.7.0" } }).changed).toEqual([`${FW} 0.2.0`]);
  });

  // npm 10.9.4 crashes installing a vitest pin older than the newest @vitest/browser-playwright unless
  // @vitest/browser-playwright is pinned at the same version (DEC-0803; root cause
  // ai/implementation/root-causes/2026-11-27-starter-npm-install-edgesout.md). The framework depends
  // on it, so it is a companion pin like vitest: it moves to the release's own version.
  it("moves @vitest/browser-playwright to the release's own version, only when the app has it", () => {
    const release: Release = { version: "0.3.0", dependencies: { vitest: "5.1.2", "@vitest/browser-playwright": "5.1.2" } };
    const { pkg, changed } = repin({ dependencies: { [FW]: "0.2.0" }, devDependencies: { vitest: "5.0.5", "@vitest/browser-playwright": "5.0.5" } }, release);
    expect(pkg.devDependencies).toEqual({ vitest: "5.1.2", "@vitest/browser-playwright": "5.1.2" });
    expect(changed).toEqual([`${FW} 0.3.0`, "vitest 5.1.2", "@vitest/browser-playwright 5.1.2"]);
    expect(repin({ dependencies: { [FW]: "0.2.0" }, devDependencies: { vitest: "5.0.5" } }, release).pkg.devDependencies).toEqual({ vitest: "5.1.2" });
    expect(repin({ dependencies: { [FW]: "0.2.0" }, devDependencies: { "@vitest/browser-playwright": "5.0.5" } }, { version: "0.3.0", dependencies: { "@vitest/browser-playwright": "5.1.2" } }).changed).toEqual([`${FW} 0.3.0`, "@vitest/browser-playwright 5.1.2"]);
    expect(repin({ dependencies: { [FW]: "0.2.0" }, devDependencies: { vitest: "5.0.5", "@vitest/browser-playwright": "5.0.5" } }, { version: "0.3.0", dependencies: { vitest: "5.1.2", "@vitest/browser-playwright": "^5.1.0" } }).changed).toEqual([`${FW} 0.3.0`, "vitest 5.1.2"]);
  });
});
