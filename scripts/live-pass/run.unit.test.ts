// An offline run of the whole live-pass runner, in one session, through its command line: the real
// runner (scripts/live-pass/live-pass.mjs) against a fake Cloudflare world behind fetch
// (test-support/fake-world.mjs) and a stand-in for the framework CLI (test-support/fake-framework.mjs).
// The test plays the owner: it changes the fake world the way the browser steps would, saves pasted
// values as the session agent does, then answers the runner's prompts. No network.
//
// Written from the owner's requirements (DEC-0793) and the one-token setup (DEC-0795…DEC-0800,
// docs/components/setup.md, DEC-0813): the owner gives the test Cloudflare account's ID and the runner's
// token; the runner does everything that needs no human Cloudflare login (it invites the tester, changes
// the tester's role and back); setup is met as a new user meets it: no credential (the template and the
// link), a bad paste, the user's one token made from the link setup printed, then setup from the secrets
// file and from the environment; the framework never changes that token; every human step is one link,
// one to three sentences, and the exact reply; the records end in R2, the same owner token reads them;
// no token value is printed or recorded; the sandbox's own (primary Cloudflare account's) token, ID and
// ~/.secrets/cloudflare are never used.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ACCOUNT, harness, PRIMARY_TOKEN, TESTER, USER_GROUPS, USER_TOKEN_NAME } from "./test-support/harness.mjs";
import { linkGroups } from "./lib/groups.mjs";
import { STEPS } from "./lib/steps.mjs";

const RUNBOOK = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "ai", "implementation", "live-pass-v0.2.0.md");
/** The runbook's numbered sections: { "3": "After the run: analysis and cleanup", … }. */
const runbookSections = (): Record<string, string> => Object.fromEntries([...readFileSync(RUNBOOK, "utf8").matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => [m[1], m[2]]));

const PART2 = new Set(STEPS.filter((s: { session: number }) => s.session === 2).map((s: { id: string }) => s.id));
/** The steps whose framework command reads the user's token from the framework's secrets file, not the environment. */
const FILE_STEPS = new Set(["S4", "S5"]);

describe("the runner's closing text", () => {
  // The agent relays it to the owner word for word; it must send the owner to the runbook's analysis
  // section. Root-cause record: ai/implementation/root-causes/2026-11-08-live-pass-closing-text-section.md
  it("names the runbook section that holds the analysis and the cleanup", () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "live-pass.mjs"), "utf8");
    const text = source.slice(source.indexOf("function finishText"), source.indexOf("function writeResults"));
    const refs = [...text.matchAll(/runbook's section (\d+)/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(0);
    const sections = runbookSections();
    for (const n of refs) expect(sections[n], `the closing text names the runbook's section ${n}`).toMatch(/analysis/i);
  });
});

describe("an offline live pass in one session", () => {
  it("needs from the owner only the first message, links with one reply each, and one pasted token; never changes that token; records no token value", async () => {
    const h = await harness();
    const c = h.container();
    h.firstMessage(c);
    const prompts: string[] = [];
    const ask = (r: { status: number | null; out: string }, step: string) => {
      h.prompt(r, step);
      prompts.push(r.out.slice(r.out.lastIndexOf("=== OWNER STEP")));
      return r;
    };

    // ---- Part 1 ----
    let r = ask(h.run(c, "start", "--primary-login", TESTER), "P3");
    expect(h.world().invitations).toEqual([{ email: TESTER, roles: ["r3"], status: "pending" }]);
    h.owner.acceptInvitation();
    // S1 (no credential) and S2 (a bad paste) run on their own; then the owner makes the one token from setup's link.
    r = ask(h.run(c, "answer", "ok"), "TOK");
    const user = h.owner.makeUserToken();
    const userBefore = h.world().tokens.find((t: { value: string }) => t.value === user);
    h.paste(c, "LIVE_PASS_USER_TOKEN", user);
    r = ask(h.run(c, "answer", "saved"), "S6");
    // S4 and S5 used the framework's secrets file in the secrets directory, written mode 600 by the runner.
    expect(statSync(join(c.secrets, "cloudflare")).mode & 0o777).toBe(0o600);
    r = ask(h.run(c, "answer", "ok"), "S6");
    h.owner.adminSignIns();
    r = ask(h.run(c, "answer", "ok"), "S10");

    // ---- Part 2, in the same session ----
    r = ask(h.run(c, "answer", "ok"), "S13");
    expect(r.out).toContain("Part 2 begins now, in this session.");
    h.owner.ownerSignInAndUpload();
    r = ask(h.run(c, "answer", "ok"), "S13");
    h.owner.testerSignIn("user");
    // The runner changes the primary account login's role itself, with no wait (owner decision on #171, option B).
    r = ask(h.run(c, "answer", "ok"), "S14");
    expect(h.world().roleChanges).toEqual([{ member: "m2", roles: ["Administrator"] }]);
    expect(r.out).not.toContain("(waiting");
    h.owner.testerSignIn("admin");
    r = ask(h.run(c, "answer", "admin"), "S14");
    expect(h.world().roleChanges.at(-1)).toEqual({ member: "m2", roles: ["HTTP Applications Read"] });
    h.owner.testerSignIn("user");
    r = ask(h.run(c, "answer", "user"), "S15");
    r = ask(h.run(c, "answer", "ok"), "S15");
    r = ask(h.run(c, "answer", "ok"), "S16");
    r = h.run(c, "answer", "ok");
    expect(r.status, h.transcript.join("\n")).toBe(0);
    expect(r.out).toContain("THE LIVE PASS IS FINISHED");
    expect(r.out).toMatch(/R2 bucket live-pass-records, prefix runs\/lp-[0-9-]+\//);
    expect(r.out).toContain("no new token is needed");
    expect(r.out).toContain(`rm -rf ${c.secrets}`);

    // ---- Every owner prompt: the login whose browser profile it is for, one link, one to three sentences, the exact reply ----
    expect(prompts.map((p) => p.match(/OWNER STEP (\S+) \(part (\d+)/)?.slice(1).join("."))).toEqual(["P3.1", "TOK.1", "S6.1", "S6.2", "S10.1", "S13.1", "S13.2", "S14.1", "S14.2", "S15.1", "S15.2", "S16.1"]);
    const forPrimary = prompts.filter((p) => p.includes("===\nIn the primary account login's browser profile:")).map((p) => p.match(/OWNER STEP (\S+) \(part (\d+)/)?.slice(1).join("."));
    expect(forPrimary).toEqual(["P3.1", "S6.2", "S13.2", "S14.1", "S14.2"]);
    for (const p of prompts) {
      const body = p.slice(p.indexOf("===\n") + 4, p.search(/\n\nWhen the owner replies/)).split("\n");
      expect(body[0], p).toMatch(/^In the (test|primary) account login's browser profile:$/);
      expect(body[1], p).toMatch(/^Open: \S/);
      // One link: a URL, except P3's, which is the invitation link in the email Cloudflare sent.
      if (/OWNER STEP P3 /.test(p)) expect(body[1], p).toContain(TESTER);
      else expect(body[1], p).toMatch(/^Open: https:\/\/\S+$/);
      expect(body.at(-1), p).toMatch(/^Reply: \S/);
      expect(body.length - 3, p).toBeGreaterThanOrEqual(1);
      expect(body.length - 3, p).toBeLessThanOrEqual(3);
      // The owner's terminology: a login is "the test account login" or "the primary account login", never "the tester", "the owner" or "you".
      const words = body.join("\n").replace(/\S+@\S+/g, "<email>");
      expect(words, p).not.toMatch(/\btester\b|\bthe owner\b|\byour email\b|\byou \(/i);
      // Nothing is left of the two-token flow (S6 names the admin app's links as they are, its Everyday token page among them).
      expect(words, p).not.toMatch(/starter token|bootstrap|\broll/i);
      if (!/OWNER STEP S6 /.test(p)) expect(words, p).not.toMatch(/everyday/i);
    }
    // The user's token is made from the very link cloudflare-setup printed (S1), pre-filled with its name and the six groups.
    const tok = prompts.find((p) => /OWNER STEP TOK /.test(p))!;
    const link = tok.match(/^Open: (\S+)$/m)![1];
    const s1 = h.transcript.join("\n").match(/https:\/\/dash\.cloudflare\.com\/\S*api-tokens\S*/)![0];
    expect(link).toBe(s1);
    expect(new URL(link).searchParams.get("name")).toBe(USER_TOKEN_NAME);
    expect(linkGroups(link)).toEqual([...USER_GROUPS].sort());
    // A pasted value goes into a file, never into a command.
    expect(tok).toMatch(/save that value .* as \S+\/LIVE_PASS_USER_TOKEN, run chmod 600 .* answer saved/s);

    // ---- What the analyst gets ----
    const recordsDir = join(c.workdir, "records", readdirSync(join(c.workdir, "records"))[0]);
    const results = JSON.parse(readFileSync(join(recordsDir, "results.json"), "utf8"));
    const failed = results.steps.filter((s: { result: string }) => !["pass", "info", "n/a"].includes(s.result));
    if (failed.length > 0) {
      const details = failed.map((s: { id: string }) => {
        const f = readdirSync(join(recordsDir, "steps")).filter((n) => n.endsWith(`-${s.id}.json`)).at(-1);
        const rec = f ? JSON.parse(readFileSync(join(recordsDir, "steps", f), "utf8")) : {};
        return `${s.id}: ${JSON.stringify((rec.observations ?? []).filter((o: { pass: unknown }) => o.pass === false), null, 1)}`;
      });
      throw new Error(`steps not passed:\n${details.join("\n")}\n\n${h.transcript.join("\n")}`);
    }
    expect(results.steps.map((s: { id: string }) => s.id)).toEqual(["P1", "P2", "P3", "S1", "S2", "TOK", "S4", "S5", "S6", "S10", "CP", "R1", "R2", "S9", "S11", "S12", "S13", "S14", "S15", "S16", "S17", "FIN"]);
    expect(results.steps.filter((s: { result: string }) => s.result === "n/a").map((s: { id: string }) => s.id)).toEqual([]);
    expect(results.checks.find((x: { id: string }) => x.id === "A-1")?.result).toBe("pass");
    // SETUP-AC-011: the user's token was checked unchanged after every setup run and at the end, and passed each time.
    const ac011 = results.checks.find((x: { id: string }) => x.id === "SETUP-AC-011");
    expect(ac011?.result).toBe("pass");
    expect(ac011?.steps).toEqual(expect.arrayContaining(["S4:pass", "S5:pass", "S9:pass", "FIN:pass"]));

    // ---- The user's token: never changed, rolled or deleted; the framework's every command got it, and only it ----
    const w = h.world();
    const userAfter = w.tokens.find((t: { id: string }) => t.id === userBefore.id);
    expect(userAfter).toEqual(userBefore);
    expect(w.rolled).toBeUndefined();
    expect(w.primaryTokenUsed).toBeUndefined();
    type Call = { cmd: string; token?: string; tokenFrom?: string; accountFrom?: string; accountIsTest: boolean; defaultFileRead: boolean; secretsFile: string; tokenEnv: Record<string, string> };
    const calls = w.frameworkCalls as Call[];
    // No command ever read the runner's home directory's ~/.secrets/cloudflare (the primary Cloudflare account's).
    for (const x of calls) expect(x.defaultFileRead, `${x.cmd} read ~/.secrets/cloudflare`).toBe(false);
    for (const x of calls) expect(x.secretsFile.startsWith(c.secrets), x.cmd).toBe(true);
    const setups = calls.filter((x) => x.cmd === "cloudflare-setup").map((x) => ({ token: x.token, tokenFrom: x.tokenFrom, accountFrom: x.accountFrom }));
    const file = join(c.secrets, "cloudflare");
    expect(setups).toEqual([
      { token: undefined, tokenFrom: undefined, accountFrom: undefined },
      { token: "other", tokenFrom: "the environment variable CLOUDFLARE_API_TOKEN", accountFrom: "the environment variable CLOUDFLARE_ACCOUNT_ID" },
      { token: userBefore.id, tokenFrom: `the file ${file}`, accountFrom: `the file ${file}` },
      { token: userBefore.id, tokenFrom: `the file ${file}`, accountFrom: `the file ${file}` },
      { token: userBefore.id, tokenFrom: "the environment variable CLOUDFLARE_API_TOKEN", accountFrom: "the environment variable CLOUDFLARE_ACCOUNT_ID" },
    ]);
    const others = calls.filter((x) => x.cmd !== "cloudflare-setup");
    expect(others.length).toBeGreaterThan(0);
    for (const x of others) expect({ cmd: x.cmd, token: x.token, tokenFrom: x.tokenFrom, accountIsTest: x.accountIsTest }).toEqual({ cmd: x.cmd, token: userBefore.id, tokenFrom: "the environment variable CLOUDFLARE_API_TOKEN", accountIsTest: true });
    // By value, under any variable name: no command got the owner's token or the sandbox's own.
    for (const x of calls) expect(Object.values(x.tokenEnv).filter((id) => id !== userBefore.id), x.cmd).toEqual([]);
    const commands = readdirSync(join(recordsDir, "commands")).map((f) => JSON.parse(readFileSync(join(recordsDir, "commands", f), "utf8")));
    for (const cmd of commands) {
      const fwCmd = String(cmd.argv[0]).endsWith("prototype-framework");
      const where = `${cmd.step} ${cmd.label}`;
      expect(cmd.env.CLOUDFLARE_SECRETS_FILE, where).toBe("set");
      expect(cmd.env.CLOUDFLARE_BOOTSTRAP_TOKEN, where).toBeUndefined();
      expect(cmd.env.CLOUDFLARE_API_TOKEN, where).toBe(fwCmd && (PART2.has(cmd.step) || cmd.step === "S2") ? "set" : undefined);
      expect(cmd.env.CLOUDFLARE_ACCOUNT_ID, where).toBe(fwCmd && (cmd.step === "S1" || FILE_STEPS.has(cmd.step)) ? undefined : "set");
    }

    // ---- No token value anywhere: not printed, not in a record, not in the records bucket ----
    const secrets = { owner: h.tokens.owner, user, primary: PRIMARY_TOKEN };
    const printed = h.printed.join("\n");
    for (const [name, v] of Object.entries(secrets)) expect(printed.includes(v), `the runner printed ${name}`).toBe(false);
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
    for (const f of walk(recordsDir)) {
      const text = readFileSync(f, "utf8");
      for (const [name, v] of Object.entries(secrets)) expect(text.includes(v), `${f} holds ${name}`).toBe(false);
    }
    const uploaded = w.buckets["live-pass-records"].objects as Record<string, { body: string }>;
    for (const [key, o] of Object.entries(uploaded)) for (const [name, v] of Object.entries(secrets)) expect(o.body.includes(v), `${key} holds ${name}`).toBe(false);
    const state = JSON.parse(Object.entries(uploaded).find(([k]) => k.endsWith("/state.json"))![1].body);
    expect(state.phase).toBe("finished");
    expect(state.sessions.map((s: { number: number }) => s.number)).toEqual([1, 2]);
    expect(state.facts.userToken.id).toBe(userBefore.id);
    // What stays for the analyst's cleanup: the owner's token, the user's token and the framework's signing token.
    expect(w.tokens.map((t: { name: string }) => t.name).sort()).toEqual(["live-pass-owner", "prototype-framework-cli", "prototype-r2-signing"]);
    const handover = JSON.parse(Object.entries(uploaded).find(([k]) => k.endsWith("/handover.json"))![1].body);
    expect(handover).toMatchObject({ bucket: "live-pass-records", token: "live-pass-owner", prefix: state.prefix });

    // ---- The analyst fetches every record with one command and the same owner token ----
    const a = h.container();
    h.firstMessage(a);
    const to = join(a.workdir, "analysis");
    const dl = h.runOnce(a, "download", "--to", to);
    expect(dl.status, h.transcript.join("\n")).toBe(0);
    const runKeys = Object.keys(uploaded).filter((k) => k.startsWith(state.prefix));
    const downloaded = walk(to).map((f) => f.slice(to.length + 1)).sort();
    expect(downloaded).toEqual(runKeys.map((k) => k.slice(state.prefix.length)).sort());
    expect(downloaded).toEqual(expect.arrayContaining(["state.json", "results.md", "handover.json"]));
  }, 600_000);

  it("records a token the dashboard did not pre-fill as the link says, and the framework then names what it lacks", async () => {
    const h = await harness();
    const c = h.container();
    h.firstMessage(c);
    h.prompt(h.run(c, "start", "--primary-login", TESTER), "P3");
    h.owner.acceptInvitation();
    h.prompt(h.run(c, "answer", "ok"), "TOK");
    h.paste(c, "LIVE_PASS_USER_TOKEN", h.dashboardToken(USER_TOKEN_NAME, USER_GROUPS.filter((g) => g !== "OAuth Client Write"), 7 * 86_400));
    const r = h.run(c, "answer", "saved");
    expect(r.status, h.transcript.join("\n")).toBe(1);
    expect(r.out).toContain("BLOCKED");
    const rec = h.records();
    const steps = Object.entries(rec).filter(([k]) => /\/steps\/\d+-(TOK|S4)\.json$/.test(k)).map(([, b]) => JSON.parse(b));
    const tok = steps.find((x) => x.id === "TOK");
    expect(tok.observations).toEqual(expect.arrayContaining([expect.objectContaining({ id: "the link pre-filled every group", pass: false })]));
    const s4 = steps.filter((x) => x.id === "S4").at(-1);
    expect(s4.result).toBe("blocked");
    expect(h.world().frameworkCalls.filter((x: { cmd: string }) => x.cmd === "cloudflare-setup").length).toBe(3);
    expect(h.printed.join("\n")).toContain("lacks: OAuth Client Write");
  }, 300_000);

  // SETUP-AC-011, DEC-0796: the runner's check must catch a framework that changes the user's token.
  it("records SETUP-AC-011 as failed when a setup run changes the user's token", async () => {
    const h = await harness();
    const c = h.container();
    h.firstMessage(c);
    h.prompt(h.run(c, "start", "--primary-login", TESTER), "P3");
    h.owner.acceptInvitation();
    h.prompt(h.run(c, "answer", "ok"), "TOK");
    h.paste(c, "LIVE_PASS_USER_TOKEN", h.owner.makeUserToken());
    h.change((w: Record<string, unknown>) => {
      w.editUserTokenOnSetup = true;
    });
    h.prompt(h.run(c, "answer", "saved"), "S6");
    const state = JSON.parse(Object.entries(h.records()).find(([k]) => k.endsWith("/state.json"))![1]);
    expect(state.done.S4.result, h.transcript.join("\n")).toBe("fail");
    expect(state.done.S4.checks["SETUP-AC-011"]).toBe("fail");
    const s4 = Object.entries(h.records()).filter(([k]) => /\/steps\/\d+-S4\.json$/.test(k)).map(([, b]) => JSON.parse(b)).at(-1);
    expect(s4.observations).toEqual(expect.arrayContaining([expect.objectContaining({ id: "the user's token unchanged", pass: false })]));
    // S5's setup run did not change it again: its check compares with the token as it was pasted, so it fails too.
    expect(state.done.S5.checks["SETUP-AC-011"]).toBe("fail");
  }, 300_000);

  // Edge case of "a pasted token never reaches a record" (DEC-0793): the agent passes the pasted value to
  // `answer` instead of saving it as the prompt says.
  it("keeps the user's token out of every record and the output when the agent passes it to `answer` instead of saving it", async () => {
    const h = await harness();
    const c = h.container();
    h.firstMessage(c);
    h.prompt(h.run(c, "start", "--primary-login", TESTER), "P3");
    h.owner.acceptInvitation();
    h.prompt(h.run(c, "answer", "ok"), "TOK");
    const user = h.owner.makeUserToken();
    h.run(c, "answer", user);
    for (const [key, body] of Object.entries(h.records())) expect(body.includes(user), `${key} holds the pasted user's token`).toBe(false);
    expect(h.printed.join("\n").includes(user), "the runner printed the pasted user's token").toBe(false);
  }, 120_000);
});
