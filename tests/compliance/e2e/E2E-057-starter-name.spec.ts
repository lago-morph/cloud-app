/**
 * E2E-057 — Name a new app, and get the release's own create line (Where: Local; PL-35 (a),
 * PL-37; Q3-10 (a), Q3-17 (a); DEC-0894…DEC-0896).
 *
 * The `npm create` starter, packed as `npm publish` packs it (template and skill bundled, the
 * README pinned by its `prepack`), is run the way `npm create @lago-morph/prototype-app` runs it,
 * with `--no-install` (no registry needed: the scenario is about names and the create line, and
 * E2E-001 covers the install).
 *
 * Edge cases listed before writing (resources/edge-cases.md):
 * - boundaries: an empty `--name`; one character; exactly 20 characters (PAR-290); 21 characters;
 * - text: a dash (the rule this scenario states the reason for), an uppercase letter, a non-ASCII
 *   letter; a folder name with a dash and no `--name` (the derived app name drops it, the package
 *   name keeps the folder's);
 * - repetition: a refused name leaves no folder behind, so the corrected command then works in the
 *   same place;
 * - not applicable: order and time (no lists, no expiry), access (no sign-in; a local command),
 *   unavailable capabilities and local/cloud differences (nothing runs on a cloud).
 */
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tag } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { packStarter } from "./support/packs.js";
import { run, type RunResult } from "./support/process.js";

const CREATE = "npm create @lago-morph/prototype-app";
/** A git identity for the first commit, as a configured machine has; CI runners have none. */
const GIT_ENV = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };

let root: string;
let starter: string;
let version: string;

const create = (...args: string[]): Promise<RunResult> =>
  run(process.execPath, [join(starter, "bin", "create-prototype-app.js"), ...args, "--no-install"], { cwd: root, env: { ...process.env, ...GIT_ENV }, timeoutMs: 120_000 });
const json = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.setTimeout(10 * 60_000);
  root = mkdtempSync(join(tmpdir(), "e2e-057-"));
  starter = await packStarter(root);
  version = json<{ version: string }>(join(starter, "package.json")).version;
});

test.afterAll(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
});

test(tag("E2E-057", "the packed starter's README and bundled skill name its own release in the create line, and so does a new app's skill copy"), async () => {
  const readme = readFileSync(join(starter, "README.md"), "utf8");
  expect(readme).toContain(`${CREATE}@${version} my-app`);
  expect(readme).not.toContain(`${CREATE}@latest`);
  expect(readme).not.toContain("instead of `@latest`");
  for (const file of ["SKILL.md", "reference/local-development.md", "reference/owner-tasks.md"]) {
    const text = readFileSync(join(starter, "skill", file), "utf8");
    expect(text, file).toContain(`${CREATE}@${version} `);
    expect(text, file).not.toContain(`${CREATE}@latest`);
  }
  const r = await create("plain");
  expect(r.status, r.output).toBe(0);
  expect(readFileSync(join(root, "plain", ".claude", "skills", "prototype-framework", "SKILL.md"), "utf8")).toContain(`\`${CREATE}@${version} <dir>\``);
});

test(tag("E2E-057", "--name names the app in package.json, src/app.ts and index.html; without it a dashed folder gives a dash-free app name"), async () => {
  const named = await create("notes-folder", "--name", "mynotes");
  expect(named.status, named.output).toBe(0);
  expect(named.output).toContain("Created mynotes in");
  const app = join(root, "notes-folder");
  expect(json<{ name: string }>(join(app, "package.json")).name).toBe("mynotes");
  expect(readFileSync(join(app, "src", "app.ts"), "utf8")).toContain('name: "mynotes",');
  expect(readFileSync(join(app, "index.html"), "utf8")).toContain("<title>mynotes</title>");

  const derived = await create("my-board");
  expect(derived.status, derived.output).toBe(0);
  expect(readFileSync(join(root, "my-board", "src", "app.ts"), "utf8")).toContain('name: "myboard",');
  expect(json<{ name: string }>(join(root, "my-board", "package.json")).name).toBe("my-board");

  for (const name of ["a", "a".repeat(20)]) {
    const r = await create(`edge${name.length}`, "--name", name);
    expect(r.status, `${name}: ${r.output}`).toBe(0);
    expect(json<{ name: string }>(join(root, `edge${name.length}`, "package.json")).name).toBe(name);
  }
});

test(tag("E2E-057", "a dashed --name is refused with exit 1, the rule and its reason, and creates nothing; the corrected name then works"), async () => {
  const r = await create("notes", "--name", "my-notes");
  expect(r.status).toBe(1);
  expect(r.output).toContain('app name "my-notes" is not valid');
  expect(r.output).toContain("no dashes");
  expect(r.output).toContain("cloud resources are named <app>-<stage> and stage names may contain dashes");
  expect(r.output).toContain("same resource names");
  expect(existsSync(join(root, "notes"))).toBe(false);

  const fixed = await create("notes", "--name", "mynotes");
  expect(fixed.status, fixed.output).toBe(0);
});

test(tag("E2E-057", "other invalid names are refused the same way: empty, 21 characters, uppercase, a non-ASCII letter"), async () => {
  for (const name of ["", "a".repeat(21), "MyNotes", "notés"]) {
    const folder = `bad${Buffer.from(name).toString("hex").slice(0, 12) || "empty"}`;
    const r = await create(folder, "--name", name);
    expect(r.status, JSON.stringify(name)).toBe(1);
    expect(r.output).toContain(`app name ${JSON.stringify(name)} is not valid`);
    expect(r.output).toContain("<app>-<stage>");
    expect(existsSync(join(root, folder))).toBe(false);
  }
});
