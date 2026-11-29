/**
 * CLI-AC-009 (docs/components/cli.md §4, CLI-REQ-001; Where: Local; DEC-0806): the release
 * channel of `version-check` and `upgrade`. The package binary runs on a scratch app folder
 * against a local stand-in for the npm registry (an HTTP server on 127.0.0.1 that serves the
 * framework's dist-tags and packument and nothing else, `npm_config_registry` pointing at it,
 * with an empty npm cache of its own), so no run reads or changes the real registry.
 *
 * The scratch app is a `package.json` that pins the framework, with a stand-in installed
 * framework (`node_modules/@lago-morph/prototype-framework/package.json` at the same version).
 * `upgrade` writes the pin, then its `npm install` fails on the stand-in registry (it serves no
 * tarballs): the criterion reads which version step 1 pinned, so that exit status is not judged.
 * The versions are made up (`9.9.x`) so the CHANGELOG lookup finds no section; its headline is
 * not part of the criterion.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tag } from "../../harness/index.js";
import { cli, type CommandResult } from "../core/support/processes.js";
import { isLocal, PACKAGE_NAME } from "../core/support/repo.js";

const FINAL_OLD = "9.9.0";
const RC_OLD = "9.9.1-rc01";
const RC_NEW = "9.9.1-rc02";
const FINAL_NEW = "9.9.1";

/** The dist-tags the stand-in registry serves; tests set it before each run. */
let distTags: Record<string, string> = {};
let server: Server | undefined;
let registry = "";
const dirs: string[] = [];

function packument(): unknown {
  const versions = Object.fromEntries([FINAL_OLD, RC_OLD, RC_NEW, FINAL_NEW].map((v) => [v, { name: PACKAGE_NAME, version: v, dependencies: {} }]));
  return { name: PACKAGE_NAME, "dist-tags": distTags, versions };
}

function temp(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `cli-ac-009-${label}-`));
  dirs.push(d);
  return d;
}

/** A scratch app pinned at `version`, with a stand-in installed framework at it. */
function appAt(version: string): string {
  const dir = temp("app");
  writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name: "channel-app", private: true, dependencies: { [PACKAGE_NAME]: version } }, null, 2)}\n`);
  const fw = join(dir, "node_modules", "@lago-morph", "prototype-framework");
  mkdirSync(fw, { recursive: true });
  writeFileSync(join(fw, "package.json"), JSON.stringify({ name: PACKAGE_NAME, version }));
  return dir;
}

function pinned(dir: string): string | undefined {
  return (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { dependencies?: Record<string, string> }).dependencies?.[PACKAGE_NAME];
}

function run(dir: string, args: readonly string[]): Promise<CommandResult> {
  return cli(args, {
    cwd: dir,
    timeoutMs: 120_000,
    env: {
      npm_config_registry: registry,
      npm_config_cache: temp("npm-cache"),
      npm_config_fetch_retries: "0",
      npm_config_audit: "false",
      npm_config_fund: "false",
      NO_PROXY: "127.0.0.1,localhost",
      no_proxy: "127.0.0.1,localhost",
      HOME: temp("home"),
    },
  });
}

if (isLocal()) {
  describe("CLI-AC-009: version-check and upgrade follow the app's release channel (stand-in npm registry)", () => {
    beforeAll(async () => {
      server = createServer((req, res) => {
        const path = decodeURIComponent(req.url ?? "").toLowerCase();
        const name = PACKAGE_NAME.toLowerCase();
        const tagged = /\/(latest|next)$/.exec(path);
        if (path.includes(name) && tagged !== null && path.endsWith(`${name}/${tagged[1] ?? ""}`)) {
          const version = distTags[tagged[1] ?? ""];
          res.writeHead(version === undefined ? 404 : 200, { "content-type": "application/json" });
          res.end(JSON.stringify(version === undefined ? { error: "not found" } : { name: PACKAGE_NAME, version }));
        } else if (path.endsWith(name)) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(packument()));
        } else {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "not found" }));
        }
      });
      await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
      registry = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
    });

    afterAll(async () => {
      await new Promise<void>((done) => (server === undefined ? done() : server.close(() => done())));
      for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    });

    it(tag("CLI-AC-009", "an app on a release candidate: version-check names the newer candidate on next with npm run upgrade -- --next"), async () => {
      distTags = { latest: FINAL_OLD, next: RC_NEW };
      const r = await run(appAt(RC_OLD), ["version-check"]);
      expect(r.status, r.output).toBe(0);
      expect(r.output).toContain(`A newer release candidate, ${RC_NEW}, is on npm (dist-tag next)`);
      expect(r.output).toContain("`npm run upgrade -- --next`");
    });

    it(tag("CLI-AC-009", "an app on a release candidate: upgrade with no version pins the newer candidate on next, not latest"), async () => {
      distTags = { latest: FINAL_OLD, next: RC_NEW };
      const dir = appAt(RC_OLD);
      const r = await run(dir, ["upgrade"]);
      expect(r.output).toContain(`1. pinned ${PACKAGE_NAME} ${RC_NEW}`);
      expect(pinned(dir)).toBe(RC_NEW);
    });

    it(tag("CLI-AC-009", "upgrade --next pins the candidate on next, also for an app on a final version"), async () => {
      distTags = { latest: FINAL_OLD, next: RC_NEW };
      const dir = appAt(FINAL_OLD);
      const r = await run(dir, ["upgrade", "--next"]);
      expect(r.output).toContain(`1. pinned ${PACKAGE_NAME} ${RC_NEW}`);
      expect(pinned(dir)).toBe(RC_NEW);
    });

    it(tag("CLI-AC-009", "an app on a final version: version-check does not mention the candidate on next, and upgrade with no version stays on latest"), async () => {
      distTags = { latest: FINAL_OLD, next: RC_NEW };
      const check = await run(appAt(FINAL_OLD), ["version-check"]);
      expect(check.status, check.output).toBe(0);
      expect(check.output).not.toContain(RC_NEW);
      expect(check.output).toContain("Nothing to do");
      const dir = appAt(FINAL_OLD);
      const r = await run(dir, ["upgrade"]);
      expect(r.output).toContain(`1. ${PACKAGE_NAME} is already pinned at ${FINAL_OLD}`);
      expect(pinned(dir)).toBe(FINAL_OLD);
    });

    it(tag("CLI-AC-009", "after the final version is on latest (next still on the last candidate), an app on a candidate is told npm run upgrade, and upgrade pins the final version"), async () => {
      distTags = { latest: FINAL_NEW, next: RC_NEW };
      const check = await run(appAt(RC_NEW), ["version-check"]);
      expect(check.status, check.output).toBe(0);
      expect(check.output).toContain(`A newer release, ${FINAL_NEW}, is on npm`);
      expect(check.output).toContain("`npm run upgrade`");
      expect(check.output).not.toContain("--next");
      const dir = appAt(RC_NEW);
      const r = await run(dir, ["upgrade"]);
      expect(r.output).toContain(`1. pinned ${PACKAGE_NAME} ${FINAL_NEW}`);
      expect(pinned(dir)).toBe(FINAL_NEW);
    });

    it(tag("CLI-AC-009", "upgrade --next with a version is a usage mistake: exit 2, package.json unchanged"), async () => {
      distTags = { latest: FINAL_OLD, next: RC_NEW };
      const dir = appAt(FINAL_OLD);
      const before = readFileSync(join(dir, "package.json"), "utf8");
      const r = await run(dir, ["upgrade", "--next", FINAL_NEW]);
      expect(r.status, r.output).toBe(2);
      expect(readFileSync(join(dir, "package.json"), "utf8")).toBe(before);
    });
  });
}
