/**
 * CLI-AC-001 (local part): each command in the CLI-REQ-001 table runs from the template app via
 * `npx <package> <command>` and via its npm script; CLI-AC-004 (local part): the output of every
 * command run here contains no test secret value (docs/components/cli.md §4).
 *
 * Both forms run every command on a scratch copy of apps/template (a git repository of its own,
 * so `smoke` can record evidence from a clean tree). Commands that need a cloud (`deploy`,
 * `deploy --start`, `remove`, `stop`, `start`, `setup-account`, `check-login`; `stop`, `start`
 * and `--start` from DEC-0544) are run with `--target local`, so a local run never
 * creates cloud resources; for them "runs" means the package dispatches them as commands (not as
 * unknown ones) and both forms behave the same. Their cloud part is not-run in this phase
 * (CLI-AC-001's cloud rule in the driver). `check-login` replaces the retired `certify-auth`
 * in the CLI-REQ-001 table (DEC-0512, DEC-0513).
 *
 * CLI-AC-001 also names `version-check`, `upgrade` and `cloudflare-setup` (DEC-0594, DEC-0595,
 * DEC-0584, DEC-0597). `version-check` changes nothing, so it runs as a local command that must
 * succeed. `upgrade` needs the npm registry and moves the app's pins, and `cloudflare-setup` needs
 * Cloudflare tokens, so like the cloud commands they are shown dispatched in both forms with the same
 * result: `upgrade` with a version npm does not have (the lookup fails, and the app's
 * `package.json` must be left as it was), `cloudflare-setup` with no token (it stops with its
 * instructions and exit 1, plan-setup-wizard §3.2). Every command here runs with the four Cloudflare
 * settings empty, so no run reads or uses a Cloudflare token of the operator's environment
 * (compliance.md §2, DEC-0604).
 *
 * `doctor` and `setup` (PL-38, PL-39; DEC-0958, DEC-0959): `doctor` changes nothing, so it runs with
 * the local commands and must succeed. `setup` writes in the app (it adds `.env.cloudflare` to
 * `.gitignore`, as `cloudflare-setup` does), so it runs after `smoke`, with the dispatched commands,
 * and must succeed in both forms; without `--install-browser` it never installs a browser.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tag } from "../../harness/index.js";
import { delay, npmScript, npxCli, readDevVars, scratchCopy, startDev, type CommandResult, type ScratchApp } from "../core/support/processes.js";
import { isLocal, PACKAGE_NAME, TEMPLATE_DIR, uniqueValue } from "../core/support/repo.js";
import { EVERYDAY_LINK, TOKEN_LINK } from "../setup/support/setup-runs.js";

type Form = "npx" | "npm";
const FORMS: readonly Form[] = ["npx", "npm"];

/** Commands that run fully locally: they must succeed. */
const LOCAL_COMMANDS = ["secrets", "build", "generate-migration", "verify", "test", "reset-local", "dev", "smoke", "probe", "describe", "version-check", "doctor"] as const;
/**
 * Commands that need a cloud, a token, the npm registry or a running dev server: dispatched only (the cloud ones with
 * `--target local`, `upgrade` with a version npm does not have, `cloudflare-setup` with no token).
 * A label's first word is the command.
 */
const CLOUD_COMMANDS = ["deploy", "deploy --start", "remove", "stop", "start", "setup-account", "check-login", "upgrade", "cloudflare-setup", "run-schedule", "setup"] as const;

/** A version `upgrade` cannot find on npm, so it changes nothing. */
const NO_SUCH_RELEASE = "0.0.0-compliance.no-such-release";

/**
 * The Cloudflare settings, empty (absent to the CLI), and the secrets file pointed at a path that
 * does not exist (PAR-487), so no command here sees a token of the operator's environment or home
 * directory (DEC-0795).
 */
const NO_CLOUDFLARE_SETTINGS = { CLOUDFLARE_API_TOKEN: "", CLOUDFLARE_BOOTSTRAP_TOKEN: "", CLOUDFLARE_ACCOUNT_ID: "", CLOUDFLARE_EMAIL_DOMAIN: "", CLOUDFLARE_SECRETS_FILE: "/nonexistent/compliance-cli-ac-001/cloudflare" };

const ARGS: Readonly<Record<string, readonly string[]>> = {
  secrets: ["set", "apiKey", "--target", "local", "--stage", "local"],
  build: ["--target", "local", "--stage", "local"],
  "generate-migration": [],
  verify: [],
  test: [],
  "reset-local": [],
  smoke: ["--target", "local", "--stage", "local"],
  probe: ["--target", "local", "--stage", "local"],
  // Sends no request; with no dev server running it describes the stage with its origin unknown, exit 0 (DEC-0966).
  describe: ["--target", "local"],
  deploy: ["--target", "local", "--stage", "local"],
  "deploy --start": ["--target", "local", "--stage", "local", "--start"],
  stop: ["--target", "local", "--stage", "local"],
  start: ["--target", "local", "--stage", "local"],
  remove: ["--target", "local", "--stage", "local"],
  "setup-account": ["--target", "local"],
  "check-login": ["--target", "local", "--stage", "local"],
  "version-check": [],
  doctor: [],
  setup: [],
  upgrade: [NO_SUCH_RELEASE],
  "cloudflare-setup": [],
  // The template declares no jobs and no dev server runs here: dispatched, it exits 1 ("no dev server") in both forms (DEC-0889).
  "run-schedule": ["refresh"],
};

/** The command of a table label (`deploy --start` → `deploy`). */
function commandOf(label: string): string {
  return label.split(" ")[0] ?? label;
}

function run(form: Form, command: string, args: readonly string[], cwd: string, stdin?: string): Promise<CommandResult> {
  const options = { cwd, timeoutMs: 15 * 60_000, env: NO_CLOUDFLARE_SETTINGS, ...(stdin === undefined ? {} : { stdin }) };
  return form === "npx" ? npxCli([command, ...args], options) : npmScript(command, args, options);
}

async function runDev(form: Form, cwd: string): Promise<CommandResult> {
  const command = form === "npx" ? { file: "npx", args: ["--no", PACKAGE_NAME, "dev"] } : { file: "npm", args: ["run", "--silent", "dev"] };
  try {
    const dev = await startDev(cwd, command);
    const page = await fetch(`${dev.baseUrl}/`, { signal: AbortSignal.timeout(10_000) });
    const output = dev.output();
    // "Runs" for dev: it serves the client on its printed origin. The exit status after Ctrl-C
    // is the wrapper's (npm, npx) as much as the command's, so it is only reported.
    const stopped = await dev.stop();
    return { command: `${form} dev`, status: page.status === 200 ? 0 : -1, output: `${output}\n[c-t1] exit status after Ctrl-C: ${String(stopped)}\n` };
  } catch (error) {
    return { command: `${form} dev`, status: -2, output: error instanceof Error ? error.message : String(error) };
  }
}

/** `smoke` or `probe` (PL-30, DEC-0914), each against a `dev` server started for it. */
async function runSmoke(form: Form, cwd: string, command: "smoke" | "probe" = "smoke"): Promise<CommandResult> {
  let dev;
  try {
    dev = await startDev(cwd);
  } catch (error) {
    return { command: `${form} ${command}`, status: -2, output: `dev for ${command} failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  try {
    return await run(form, command, ARGS[command] ?? [], cwd);
  } finally {
    const devOutput = dev.output();
    await dev.stop();
    smokeDevOutputs.push(devOutput);
  }
}

const smokeDevOutputs: string[] = [];

if (isLocal()) {
  describe("CLI: commands from the template app", () => {
    const secret = uniqueValue("cliAc004");
    const results = new Map<string, CommandResult>();
    let unknown: CommandResult | undefined;
    let copy: ScratchApp | undefined;
    let packageJsonBefore = "";
    let packageJsonAfterUpgrade = "";

    beforeAll(async () => {
      copy = await scratchCopy(TEMPLATE_DIR, "cli-ac-001", { git: true });
      packageJsonBefore = await copy.read("package.json");
      unknown = await npxCli(["definitely-not-a-command"], { cwd: copy.dir, timeoutMs: 120_000 });
      // The local commands in both forms first, then the dispatched ones: `cloudflare-setup` adds
      // `.env.cloudflare` (the old file, DEC-0799) to `.gitignore`, and `smoke` needs a clean tree for its evidence record.
      for (const group of [LOCAL_COMMANDS, CLOUD_COMMANDS]) {
        for (const form of FORMS) {
          for (const command of group) {
            let r: CommandResult;
            if (command === "dev") r = await runDev(form, copy.dir);
            else if (command === "smoke" || command === "probe") r = await runSmoke(form, copy.dir, command);
            else r = await run(form, commandOf(command), ARGS[command] ?? [], copy.dir, command === "secrets" ? `${secret}\n` : undefined);
            results.set(`${form} ${command}`, r);
            if (command === "upgrade") packageJsonAfterUpgrade = await copy.read("package.json");
            await delay(100);
          }
        }
      }
    }, 60 * 60_000);

    afterAll(async () => {
      await copy?.remove();
    });

    it(tag("CLI-AC-001", "every local command of the table runs successfully via npx <package> <command> and via its npm script"), () => {
      const failed: string[] = [];
      for (const form of FORMS) {
        for (const command of LOCAL_COMMANDS) {
          const r = results.get(`${form} ${command}`);
          if (r?.status !== 0) failed.push(`${form} ${command}: status ${String(r?.status)}\n${(r?.output ?? "").slice(-1500)}`);
        }
      }
      expect(failed, "commands that did not succeed").toEqual([]);
    });

    it(tag("CLI-AC-001", "the cloud commands of the table (deploy, deploy --start, remove, stop, start, setup-account, check-login), upgrade, cloudflare-setup and run-schedule are dispatched by the package in both forms, with the same result"), () => {
      const unknownLine = (unknown?.output ?? "").trim().split("\n")[0] ?? "";
      expect(unknown?.status, "an unknown command is refused").not.toBe(0);
      const problems: string[] = [];
      for (const command of CLOUD_COMMANDS) {
        const npx = results.get(`npx ${command}`);
        const npm = results.get(`npm ${command}`);
        for (const r of [npx, npm]) {
          if (r === undefined || r.status === null || r.status === 127) problems.push(`${r?.command ?? command}: did not run (status ${String(r?.status)})`);
          else if (unknownLine !== "" && r.output.includes(unknownLine.replace("definitely-not-a-command", commandOf(command)))) problems.push(`${r.command}: answered as an unknown command`);
          else if (command === "deploy --start" && /unknown option/i.test(r.output)) problems.push(`${r.command}: --start answered as an unknown option`);
        }
        if (npx?.status !== npm?.status) problems.push(`${command}: npx status ${String(npx?.status)} differs from npm script status ${String(npm?.status)}`);
      }
      expect(problems).toEqual([]);
    });

    it(tag("CLI-AC-001", "upgrade to a version npm does not have fails in both forms and leaves the app's package.json as it was"), () => {
      for (const form of FORMS) expect(results.get(`${form} upgrade`)?.status, `${form} upgrade`).not.toBe(0);
      expect(packageJsonAfterUpgrade, "package.json after both upgrade runs").toBe(packageJsonBefore);
    });

    it(tag("CLI-AC-001", "cloudflare-setup with no credential prints its instructions (the two-line template, the token link, continue prototype setup) and exits 1 in both forms"), () => {
      for (const form of FORMS) {
        const r = results.get(`${form} cloudflare-setup`);
        expect(r?.status, `${form} cloudflare-setup:\n${r?.output.slice(-2000) ?? ""}`).toBe(1);
        expect(r?.output).toContain(TOKEN_LINK);
        // One token since DEC-0796: no everyday-token link.
        expect(r?.output).not.toContain(EVERYDAY_LINK);
        expect(r?.output).toContain("CLOUDFLARE_API_TOKEN=\nCLOUDFLARE_ACCOUNT_ID=\n");
        expect(r?.output).toContain("/nonexistent/compliance-cli-ac-001/cloudflare");
        expect(r?.output).toContain("continue prototype setup");
      }
    });

    it(tag("CLI-AC-001", "setup (no flag) succeeds in both forms and installs no browser"), () => {
      for (const form of FORMS) {
        const r = results.get(`${form} setup`);
        expect(r?.status, `${form} setup:\n${r?.output.slice(-2000) ?? ""}`).toBe(0);
        expect(r?.output).not.toMatch(/installing the pinned Chromium/);
        expect(r?.output).toContain("setup: readiness now:");
      }
    });

    it(tag("CLI-AC-004", "no output of any command run here (both forms, dev and smoke included) contains a test secret value"), () => {
      if (copy === undefined) throw new Error("the template copy was not created");
      const vars = readDevVars(copy.dir);
      const needles: Record<string, string> = { "test secret apiKey": secret };
      for (const [name, value] of vars) if (value.length >= 8) needles[name] = value;
      expect(Object.keys(needles).length, "the framework's generated development secrets are scanned too").toBeGreaterThan(1);
      const outputs = [...[...results.values()].map((r) => ({ label: r.command, text: r.output })), ...smokeDevOutputs.map((text, i) => ({ label: `dev during smoke ${String(i + 1)}`, text })), { label: "unknown command", text: unknown?.output ?? "" }];
      const hits = outputs.flatMap((o) => Object.entries(needles).filter(([, v]) => o.text.includes(v)).map(([label]) => `${o.label.replace(/\S*prototype-framework\.js/, "prototype-framework")}: ${label}`));
      expect(hits, "outputs containing a secret value").toEqual([]);
    });
  });
} else {
  // Untagged, so never selected as evidence: keeps the file a valid suite on cloud runs.
  describe("CLI: commands from the template app (local only)", () => {
    it("has nothing to run on a cloud", () => undefined);
  });
}
