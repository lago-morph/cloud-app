// Usage: node scaffold-prebuilt.mjs <new-app-dir> [--force]
// `skill/scripts/scaffold` with one step replaced: the framework is packed with
// `npm pack --ignore-scripts` from the `dist/` already built (CI and the compliance driver build it
// first), so its `prepack` does not rebuild `packages/framework/dist` in place while other test files
// start the CLI from it (root cause ai/review/rc02-feedback/04-rc03/diagnoses/cli-ac-001-bundleworker.md).
// Everything else is the scaffold command's own run: `main` of `skill/scripts/scaffold.mjs` with this
// process's arguments (the version check against the template's pin, the refusal, the output), and
// its result as the exit status, as `skill/scripts/scaffold` sets it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..");
const packDir = mkdtempSync(join(tmpdir(), "framework-pack-"));

/** The scaffolder's pack step without the `prepack` build: the same tarball name and version. */
function pack() {
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", packDir], {
      cwd: join(REPO, "packages", "framework"),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }),
  );
  return { tarball: join(packDir, packed.filename), version: packed.version };
}

const { main } = await import(pathToFileURL(join(REPO, "skill", "scripts", "scaffold.mjs")).href);
try {
  process.exitCode = await main(process.argv.slice(2), { pack });
} finally {
  rmSync(packDir, { recursive: true, force: true });
}
