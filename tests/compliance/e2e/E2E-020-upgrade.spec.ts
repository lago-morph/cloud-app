/**
 * E2E-020 — Upgrade from the oldest release that installs (Where: Local; DEC-0816).
 *
 * The baseline is 0.2.0-rc02, the oldest published release whose `npm create` installs cleanly
 * (DEC-0804). An app is made with the published 0.2.0-rc02 starter (which installs the published
 * 0.2.0-rc02 framework) and used under `dev`. Then its own `npm run upgrade` (rc02's command) moves
 * it to this repository's build, packed as `npm publish` packs it and served for the framework's
 * scope by a local registry (support/registry.ts), as if published as a release candidate on npm's
 * `next` (DEC-0792). The build's version is the repository's, or, while the repository is still at
 * the baseline's version, the next release candidate (support/packs.ts `version`). Every other
 * package comes from the public registry, so the run needs the npm registry (not a cloud).
 *
 * Checks (scenario text, docs/acceptance/e2e-scenarios.md): the framework pin and every companion
 * pin move to the build's (`@vitest/browser-playwright` is first set to another version, so its
 * move is seen); the committed skill copy is the build's; the upgrade's `verify` passes; the next
 * `dev` applies the build's framework migrations and the app's own, and the app's data survives.
 * The baseline already applied every migration the build ships, so before that `dev` the app adds
 * a migration of its own, which the build's `dev` must apply to the existing database.
 * Then the build's own commands on the upgraded app (DEC-0806, DEC-0808): with the build not
 * published (npm's `next` back at the baseline), plain `upgrade` leaves the app where it is and
 * changes nothing, and `version-check` reports nothing newer; with a newer candidate on `next`
 * (the build repacked once more), `version-check` names it and `npm run upgrade -- --next`, and
 * that command, the build's own, moves the app to it: pins (a companion set off again first),
 * skill copy and `verify`. Without this step only the baseline's `upgrade` would move anything.
 *
 * Expected errors (rc02's command; each stops before changing anything): `upgrade -- --next`,
 * which rc02 predates (DEC-0806; rc02 takes `next`); a version the registry does not have.
 *
 * Edge cases listed before writing (resources/edge-cases.md):
 * - boundaries: a version the registry lacks (above); the app already at the newest it can reach
 *   (plain `upgrade` after the upgrade, ahead of both dist-tags) changes nothing;
 * - order: the app's candidate ahead of both `latest` and `next` stays (DEC-0808); a newer
 *   candidate on `next` is named (DEC-0806). Other orderings are CLI-AC-009's and the unit tests';
 * - repetition: `upgrade` run again after the upgrade is the "stays put" case above;
 * - text: not applicable beyond `--next` above (the upgrade takes no names);
 * - access: one user's note survives; access levels are not touched by an upgrade (E2E-005);
 * - failures: a failed `npm install` or `verify` inside `upgrade` is the CLI unit tests' (fakes);
 *   local versus cloud: the cloud setup pointer and deploy-time migrations are CLI-AC-001's and
 *   E2E-010's.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tag } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { noCredentials } from "./support/offline-env.js";
import { packFramework } from "./support/packs.js";
import { REPO_ROOT, run, startDev, tail, type DevServer } from "./support/process.js";
import { FRAMEWORK_PACKAGE, startLocalRegistry, type LocalRegistry } from "./support/registry.js";

const BASELINE = "0.2.0-rc02";
const STARTER_PACKAGE = "@lago-morph/create-prototype-app";
/** The app pins that move with the framework (cli.md `upgrade`; DEC-0803). */
const COMPANION_PINS = ["hono", "zod", "typescript", "vite", "vitest", "@vitest/browser-playwright"];
const DRIFTED = "@vitest/browser-playwright";
const SKILL_DIR = join(".claude", "skills", "prototype-framework");
const USER = "e2e020-user";

/** The next release candidate after `v` (`0.2.0-rc02` → `0.2.0-rc03`; a final `0.2.0` → `0.2.1-rc01`). */
function nextCandidate(v: string): string {
  const rc = /^(\d+\.\d+\.\d+)-rc(\d\d)$/.exec(v);
  if (rc !== null) return `${rc[1] ?? ""}-rc${String(Number(rc[2]) + 1).padStart(2, "0")}`;
  const final = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (final === null) throw new Error(`not a release version: ${v}`);
  return `${final[1] ?? ""}.${final[2] ?? ""}.${String(Number(final[3]) + 1)}-rc01`;
}

type Pkg = { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
const pinOf = (pkg: Pkg, name: string): string | undefined => pkg.dependencies?.[name] ?? pkg.devDependencies?.[name];

/** Every file under `dir`, relative, with its SHA-256. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const n of readdirSync(at).sort()) {
      const p = join(at, n);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p)] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  walk(dir);
  return out;
}

/** The rows of `__framework_migrations` in the app's local SQLite files (the persisted local D1), outside node_modules. */
function migrationRecords(appDir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (n === "node_modules" || n === ".git") continue;
      if (statSync(p).isDirectory()) walk(p);
      else if (n.endsWith(".sqlite")) {
        const db = new DatabaseSync(p, { readOnly: true });
        try {
          const has = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__framework_migrations'").all();
          if (has.length > 0) for (const row of db.prepare("SELECT id, checksum FROM __framework_migrations").all()) out.set(String(row.id), String(row.checksum));
        } finally {
          db.close();
        }
      }
    }
  };
  walk(appDir);
  return out;
}

/** The migration history in `dir` (`<history>/<base name>` → the file's SHA-256), as the record names it. */
function history(dir: string, name: "framework" | "app"): Map<string, string> {
  return new Map(
    readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => [`${name}/${f.slice(0, -4)}`, createHash("sha256").update(readFileSync(join(dir, f))).digest("hex")]),
  );
}

async function asUser(dev: DevServer, path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; json: unknown }> {
  const login = await fetch(`${dev.origin}/api/auth/mock-login`, { method: "POST", headers: { "content-type": "application/json", origin: dev.origin }, body: JSON.stringify({ level: "user", id: USER, displayName: "E2E Twenty" }) });
  expect(login.status, "mock-login").toBe(204);
  const cookie = (login.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";
  const r = await fetch(`${dev.origin}${path}`, { method: init.method ?? "GET", headers: { cookie, origin: dev.origin, "content-type": "application/json" }, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let root = "";
let registry: LocalRegistry | undefined;

test.afterAll(async () => {
  await registry?.close();
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

test(tag("E2E-020", `an app made with the published ${BASELINE} starter upgrades to this build: pins and skill copy move, verify passes, migrations apply and its data survives; the build's upgrade and version-check then follow the release-candidate channel`), async () => {
  test.setTimeout(45 * 60_000);
  root = mkdtempSync(join(tmpdir(), "e2e020-"));
  const env = noCredentials(process.env, undefined);
  const npmJson = async <T>(args: readonly string[]): Promise<T> => {
    const r = await run("npm", [...args, "--json"], { cwd: root, env, timeoutMs: 120_000 });
    expect(r.status, `npm ${args.join(" ")}:\n${tail(r.output)}`).toBe(0);
    return JSON.parse(r.output) as T;
  };

  // 1. An app from the published baseline starter, which installs the published baseline framework.
  const appDir = join(root, "upgradeapp");
  const installedVersion = (): string => readJson<{ version: string }>(join(appDir, "node_modules", ...FRAMEWORK_PACKAGE.split("/"), "package.json")).version;
  const skillVersion = (): string => readFileSync(join(appDir, SKILL_DIR, "VERSION"), "utf8").trim();
  await test.step(`create the app with the published ${BASELINE} starter`, async () => {
    const packed = await run("npm", ["pack", `${STARTER_PACKAGE}@${BASELINE}`, "--pack-destination", root], { cwd: root, env, timeoutMs: 300_000 });
    expect(packed.status, tail(packed.output)).toBe(0);
    const starter = join(root, "starter");
    mkdirSync(starter);
    // Synchronous: a command that reads no standard input can close it before `run` writes to it (EPIPE).
    execFileSync("tar", ["xzf", join(root, `lago-morph-create-prototype-app-${BASELINE}.tgz`), "-C", starter, "--strip-components=1"]);
    const created = await run(process.execPath, [join(starter, "bin", "create-prototype-app.js"), appDir], { cwd: root, env, timeoutMs: 20 * 60_000 });
    expect(created.status, `${BASELINE} npm create failed:\n${tail(created.output)}`).toBe(0);
    expect(installedVersion()).toBe(BASELINE);
    expect(skillVersion()).toBe(BASELINE);
  });

  // 2. Used under the baseline's dev: a note.
  const devCommand = ["npx", "--no-install", "prototype-framework", "dev"];
  const noteText = `kept across the upgrade ${String(Date.now())}`;
  await test.step("store a note under the baseline's dev", async () => {
    const first = await startDev(appDir, { command: devCommand, env });
    try {
      const made = await asUser(first, "/api/notes", { method: "POST", body: { text: noteText } });
      expect(made.status, JSON.stringify(made.json)).toBe(201);
    } finally {
      await first.stop();
    }
  });

  // 3. The build, and the registry that serves it on `next` beside the published releases.
  const repoVersion = readJson<{ version: string }>(join(REPO_ROOT, "packages", "framework", "package.json")).version;
  const target = repoVersion === BASELINE ? nextCandidate(BASELINE) : repoVersion;
  const tarball = await packFramework(root, target === repoVersion ? undefined : target);
  const build = join(root, "build");
  mkdirSync(build);
  execFileSync("tar", ["xzf", tarball, "-C", build, "--strip-components=1"]);
  const buildPkg = readJson<Pkg & { version: string }>(join(build, "package.json"));
  expect(buildPkg.version).toBe(target);
  const tags = await npmJson<Record<string, string>>(["view", FRAMEWORK_PACKAGE, "dist-tags"]);
  const latest = tags.latest ?? "";
  const publishedVersions = [...new Set([latest, BASELINE])];
  const published = await Promise.all(publishedVersions.map((v) => npmJson<Record<string, unknown>>(["view", `${FRAMEWORK_PACKAGE}@${v}`])));
  // A newer candidate than the build: the build repacked once more, which the build's own upgrade moves to (step 6).
  const newer = nextCandidate(target);
  const newerTarball = await packFramework(root, newer);
  const newerBuild = join(root, "newer-build");
  mkdirSync(newerBuild);
  execFileSync("tar", ["xzf", newerTarball, "-C", newerBuild, "--strip-components=1"]);
  registry = await startLocalRegistry({ tarballs: [tarball, newerTarball], published, distTags: { latest, next: target } });
  writeFileSync(join(appDir, ".npmrc"), `@lago-morph:registry=${registry.url}\n`);
  const upgrade = (args: readonly string[]) => run("npm", ["run", "upgrade", ...(args.length === 0 ? [] : ["--", ...args])], { cwd: appDir, env, timeoutMs: 20 * 60_000 });

  // A companion pin the app has at another version than its framework's release (moved back below).
  const pkgFile = join(appDir, "package.json");
  const drift = (): void => {
    const appPkg = readJson<Pkg>(pkgFile);
    expect(pinOf(appPkg, DRIFTED), `the app pins ${DRIFTED}`).toBeDefined();
    if (appPkg.devDependencies?.[DRIFTED] !== undefined) appPkg.devDependencies[DRIFTED] = "5.0.0";
    else if (appPkg.dependencies?.[DRIFTED] !== undefined) appPkg.dependencies[DRIFTED] = "5.0.0";
    writeFileSync(pkgFile, `${JSON.stringify(appPkg, null, 2)}\n`);
    expect(pinOf(readJson<Pkg>(pkgFile), DRIFTED)).not.toBe(pinOf(buildPkg, DRIFTED));
  };
  drift();

  await test.step(`expected errors of ${BASELINE}'s upgrade change nothing`, async () => {
    const pkgBefore = readFileSync(pkgFile, "utf8");
    const skillBefore = tree(join(appDir, SKILL_DIR));
    // `--next` came after the baseline (DEC-0806): its own command refuses it as a usage mistake.
    const flag = await upgrade(["--next"]);
    expect(flag.status, tail(flag.output)).not.toBe(0);
    expect(flag.output).toMatch(/latest, next or an exact version/);
    // A version the registry does not have.
    const missing = await upgrade(["0.2.99"]);
    expect(missing.status, tail(missing.output)).not.toBe(0);
    expect(missing.output).toMatch(/0\.2\.99/);
    for (const r of [flag, missing]) expect(r.output).not.toMatch(/pinned|refreshed|running npm run verify/);
    expect(readFileSync(pkgFile, "utf8"), "package.json unchanged").toBe(pkgBefore);
    expect(tree(join(appDir, SKILL_DIR)), "skill copy unchanged").toEqual(skillBefore);
    expect(installedVersion()).toBe(BASELINE);
  });

  // 4. `npm run upgrade -- next` (the baseline's spelling of `--next`).
  await test.step(`upgrade ${BASELINE} → ${target} with the app's own npm run upgrade -- next`, async () => {
    const upgraded = await upgrade(["next"]);
    expect(upgraded.status, tail(upgraded.output)).toBe(0);
    expect(upgraded.output).toMatch(/verify passed/);
    expect(upgraded.output).toContain(`upgraded to ${target}`);
    expect(installedVersion()).toBe(target);
    const after = readJson<Pkg>(pkgFile);
    expect(pinOf(after, FRAMEWORK_PACKAGE)).toBe(target);
    for (const name of COMPANION_PINS) {
      const want = pinOf(buildPkg, name);
      if (want !== undefined && pinOf(after, name) !== undefined) expect(pinOf(after, name), `${name} moved to the build's`).toBe(want);
    }
    expect(pinOf(after, DRIFTED), `${DRIFTED} is a companion pin the build lists`).toBe(pinOf(buildPkg, DRIFTED));
    // The committed skill copy is the build's, byte for byte, with its version marker.
    expect(tree(join(appDir, SKILL_DIR))).toEqual(tree(join(build, "skill")));
    expect(skillVersion()).toBe(target);
    // The repository's SKILL.md, its create line naming the build's version (PL-37, DEC-0896).
    // A literal expected line, not pinCreateLines' own output (evaluation N-4).
    const repoLine = "`npm create @lago-morph/prototype-app@latest <dir>` (`@next` for a release candidate)";
    const copyLine = `\`npm create @lago-morph/prototype-app@${target} <dir>\``;
    const repoSkill = readFileSync(join(REPO_ROOT, "skill", "SKILL.md"), "utf8");
    expect(repoSkill).toContain(repoLine);
    const copied = readFileSync(join(appDir, SKILL_DIR, "SKILL.md"), "utf8");
    expect(copied).toContain(copyLine);
    expect(copied).toBe(repoSkill.replace(repoLine, copyLine));
  });

  // 5. The app adds a migration of its own (the baseline already applied every one the build ships,
  // so without it the build's dev would have nothing to apply); the next dev applies it and the
  // build's migrations, and the note stays.
  const appMigrations = join(appDir, "migrations");
  const number = String(readdirSync(join(appMigrations, "sqlite")).filter((f) => f.endsWith(".sql")).length).padStart(4, "0");
  const added = `${number}_after_upgrade`;
  await test.step(`the app adds its migration ${added} after the upgrade`, async () => {
    const sums = join(appMigrations, "checksums.json");
    const recorded = readJson<Record<string, string>>(sums);
    for (const [dialect, sql] of [
      ["sqlite", 'CREATE TABLE `after_upgrade` (\n\t`id` text PRIMARY KEY NOT NULL\n);\n'],
      ["postgres", 'CREATE TABLE "after_upgrade" (\n\t"id" text PRIMARY KEY NOT NULL\n);\n'],
    ] as const) {
      writeFileSync(join(appMigrations, dialect, `${added}.sql`), sql);
      recorded[`${dialect}/${added}.sql`] = createHash("sha256").update(sql).digest("hex");
    }
    writeFileSync(sums, `${JSON.stringify(recorded, null, 2)}\n`);
    expect(migrationRecords(appDir).has(`app/${added}`), "not applied before the next dev").toBe(false);
  });
  await test.step("the next dev applies the migrations and keeps the note", async () => {
    const second = await startDev(appDir, { command: devCommand, env });
    try {
      const listed = await asUser(second, "/api/notes");
      expect(listed.status).toBe(200);
      expect((listed.json as { notes: { text: string }[] }).notes.map((n) => n.text)).toContain(noteText);
    } finally {
      await second.stop();
    }
    const records = migrationRecords(appDir);
    const wanted = new Map([...history(join(build, "migrations", "sqlite"), "framework"), ...history(join(appDir, "migrations", "sqlite"), "app")]);
    expect(wanted.size).toBeGreaterThan(2);
    expect(wanted.has(`app/${added}`)).toBe(true);
    for (const [id, checksum] of wanted) expect(records.get(id), `migration ${id} applied with the build's file`).toBe(checksum);
  });

  // 6. The build's own commands follow the release-candidate channel (DEC-0806, DEC-0808).
  const versionCheck = () =>
    run("npx", ["--no-install", "prototype-framework", "version-check"], { cwd: appDir, env: { ...env, HOME: mkdtempSync(join(root, "home-")), npm_config_registry: registry?.url ?? "" }, timeoutMs: 120_000 });
  await test.step("unpublished build: plain upgrade stays put and version-check reports nothing newer", async () => {
    registry?.setDistTags({ latest, next: BASELINE });
    const files = ["package.json", "package-lock.json"].map((f) => readFileSync(join(appDir, f), "utf8"));
    const skill = tree(join(appDir, SKILL_DIR));
    const stay = await upgrade([]);
    expect(stay.status, tail(stay.output)).toBe(0);
    expect(stay.output).toContain(`${target} is already ahead of the published versions (npm's latest is ${latest} and next is ${BASELINE}); nothing to do`);
    expect(stay.output).not.toMatch(/pinned|refreshed|running npm run verify/);
    expect(["package.json", "package-lock.json"].map((f) => readFileSync(join(appDir, f), "utf8"))).toEqual(files);
    expect(tree(join(appDir, SKILL_DIR))).toEqual(skill);
    expect(installedVersion()).toBe(target);
    const quiet = await versionCheck();
    expect(quiet.status, tail(quiet.output)).toBe(0);
    expect(quiet.output).not.toMatch(/is on npm/);
  });
  await test.step("a newer candidate on next: version-check names it and upgrade -- --next", async () => {
    registry?.setDistTags({ latest, next: newer });
    const told = await versionCheck();
    expect(told.status, tail(told.output)).toBe(0);
    expect(told.output).toContain(`A newer release candidate, ${newer}, is on npm (dist-tag next)`);
    expect(told.output).toContain("npm run upgrade -- --next");
  });
  await test.step(`the build's own npm run upgrade -- --next moves the app to ${newer}`, async () => {
    drift();
    const moved = await upgrade(["--next"]);
    expect(moved.status, tail(moved.output)).toBe(0);
    expect(moved.output).toMatch(/verify passed/);
    expect(moved.output).toContain(`upgraded to ${newer}`);
    expect(installedVersion()).toBe(newer);
    const after = readJson<Pkg>(pkgFile);
    expect(pinOf(after, FRAMEWORK_PACKAGE)).toBe(newer);
    expect(pinOf(after, DRIFTED), `${DRIFTED} moved back by the build's upgrade`).toBe(pinOf(buildPkg, DRIFTED));
    expect(tree(join(appDir, SKILL_DIR))).toEqual(tree(join(newerBuild, "skill")));
    expect(skillVersion()).toBe(newer);
    // The app's own files stay: its added migration and its checksums entry.
    expect(existsSync(join(appMigrations, "sqlite", `${added}.sql`))).toBe(true);
    expect(readJson<Record<string, string>>(join(appMigrations, "checksums.json"))[`sqlite/${added}.sql`]).toBeDefined();
  });
});
