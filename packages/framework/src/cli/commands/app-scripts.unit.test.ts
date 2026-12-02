/**
 * Running an app's own check and setup steps (P-22 r6, DEC-0960; PAR-556): its npm script's
 * command line, run by the shell in the app's folder with the app's `node_modules/.bin` (and its
 * parents') first on PATH, as npm runs scripts, but without npm (which may write a log file).
 *
 * Edge cases: exit 0 and non-zero; output on both streams, captured together; a command found only
 * in `node_modules/.bin`; a command that runs past the limit (killed with its children, timedOut);
 * standard input closed (a command reading it gets end of file instead of waiting).
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { binPath, runAppScript } from "./app-scripts.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function app(): string {
  const d = mkdtempSync(join(tmpdir(), "app-scripts-"));
  dirs.push(d);
  mkdirSync(join(d, "node_modules", ".bin"), { recursive: true });
  const tool = join(d, "node_modules", ".bin", "wp18-tool");
  writeFileSync(tool, "#!/bin/sh\necho tool ran in \"$PWD\"\n");
  chmodSync(tool, 0o755);
  return d;
}

describe.skipIf(process.platform === "win32")("runAppScript", () => {
  it("returns the exit status and both output streams, run in the app's folder with node_modules/.bin on PATH", async () => {
    const dir = app();
    const ok = await runAppScript(dir, "wp18-tool && echo to-stderr 1>&2", { timeoutMs: 10_000 });
    expect(ok.code).toBe(0);
    expect(ok.timedOut).toBe(false);
    expect(ok.output).toContain("tool ran in");
    expect(ok.output).toContain("to-stderr");
    const failed = await runAppScript(dir, "echo nope; exit 7", { timeoutMs: 10_000 });
    expect(failed).toMatchObject({ code: 7, timedOut: false });
    expect(failed.output).toContain("nope");
  });

  it("closes standard input, so a command reading it ends instead of waiting", async () => {
    const r = await runAppScript(app(), "cat; echo done", { timeoutMs: 10_000 });
    expect(r).toMatchObject({ code: 0, timedOut: false });
  });

  it("stops a command that runs past the limit, with its children, and says it timed out", async () => {
    const started = Date.now();
    const r = await runAppScript(app(), "sleep 30 & sleep 30; echo never", { timeoutMs: 500 });
    expect(r.timedOut).toBe(true);
    expect(r.output).not.toContain("never");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("puts the app's node_modules/.bin and each parent's first on PATH, nearest first", () => {
    const path = binPath("/a/b/app", { PATH: "/usr/bin" });
    const parts = path.split(":");
    expect(parts.slice(0, 4)).toEqual(["/a/b/app/node_modules/.bin", "/a/b/node_modules/.bin", "/a/node_modules/.bin", "/node_modules/.bin"]);
    expect(parts.at(-1)).toBe("/usr/bin");
  });
});
