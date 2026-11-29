// An offline live pass, in one session, in which the cloud container is lost twice: once in part 1
// while the S6 prompt waits, and once in the middle of part 2. A new container has an empty secrets
// directory, so the agent saves the owner's first message again (runbook section 1, "If something goes
// wrong"); the user's token went with the container, and Cloudflare shows a token's value only once, so
// the runner asks for a new one from the same link (it never rolls or changes the user's token,
// DEC-0796, DEC-0813). Everything is read back the way the analyst reads it: from the records bucket.
//
// Written from the owner's requirements (first by the independent test author on 2026-11-02, after
// PR #166; changed for DEC-0793):
// - the runner executes the commands itself;
// - its values come from a mode-600 secrets directory, never from the sandbox's environment (which
//   holds the primary Cloudflare account's token and ID);
// - a durable checkpoint in the records bucket lets the run resume with
//   `node scripts/live-pass/live-pass.mjs resume`, and the runbook (section 5) says a lost container
//   loses nothing: save the first message again and run `resume`;
// - credential values are never printed, logged or stored;
// - records may hold both people's emails and Cloudflare user IDs;
// - telemetry: every command (args, exit code, timing, scrubbed output), API snapshots after each
//   step, expected against observed per step, Workers Logs, prototype-logs and the auth app's rows;
// - the owner's token reads every record and can delete everything the run created.
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { ACCOUNT, harness, PRIMARY_ACCOUNT, PRIMARY_TOKEN, TESTER } from "./test-support/harness.mjs";

type Result = { status: number | null; out: string };
type H = Awaited<ReturnType<typeof harness>>;

describe("an offline live pass that loses its container in both parts", () => {
  let h: H;
  const values: Record<string, string> = {};
  let resumeAfterLoss: Result;
  let refusedEmpty: Result;
  let refusedPrimary: Result;
  let refusedLoose: Result;
  let afterLossR1: Result;
  let afterLossS17: Result;
  let stateBeforeRefusals = "";
  let stateAfterRefusals = "";
  let userIds: string[] = [];
  let tokenLink = "";
  let prefix = "";
  let rec: Record<string, string> = {};
  const json = (key: string) => JSON.parse(rec[`${prefix}${key}`] ?? "null");
  const keys = (sub: string) => Object.keys(rec).filter((k) => k.startsWith(`${prefix}${sub}`));
  const jsonl = (key: string) => (rec[`${prefix}${key}`] ?? "").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const stateKey = () => Object.keys(h.records()).find((k) => k.endsWith("/state.json")) ?? "";

  beforeAll(async () => {
    h = await harness();
    values.owner = h.tokens.owner;
    const idOf = (v: string) => h.world().tokens.find((t: { value: string }) => t.value === v).id;
    // ---- Part 1, container 1 ----
    let c = h.container();
    h.firstMessage(c);
    h.prompt(h.run(c, "start", "--primary-login", TESTER), "P3");
    h.owner.acceptInvitation();
    const tok = h.prompt(h.run(c, "answer", "ok"), "TOK");
    tokenLink = tok.out.match(/^Open: (\S+)$/m)![1];
    h.paste(c, "LIVE_PASS_USER_TOKEN", (values.user1 = h.owner.makeUserToken()));
    userIds.push(idOf(values.user1));
    h.prompt(h.run(c, "answer", "saved"), "S6");

    // ---- The container is lost while S6 waits; the new one has an empty secrets directory ----
    stateBeforeRefusals = h.records()[stateKey()];
    c = h.container();
    refusedEmpty = h.runOnce(c, "resume");
    h.paste(c, "CLOUDFLARE_ACCOUNT_ID", PRIMARY_ACCOUNT);
    h.paste(c, "LIVE_PASS_OWNER_TOKEN", h.tokens.owner);
    refusedPrimary = h.runOnce(c, "resume");
    h.firstMessage(c);
    chmodSync(join(c.secrets, "LIVE_PASS_OWNER_TOKEN"), 0o644);
    refusedLoose = h.runOnce(c, "resume");
    chmodSync(join(c.secrets, "LIVE_PASS_OWNER_TOKEN"), 0o600);
    stateAfterRefusals = h.records()[stateKey()];
    resumeAfterLoss = h.prompt(h.run(c, "resume"), "S6");
    h.prompt(h.run(c, "answer", "ok"), "S6");
    h.owner.adminSignIns();
    h.prompt(h.run(c, "answer", "ok"), "S10");
    // Part 2 begins in this container, whose secrets directory never held the user's token: R1 asks for a new one.
    afterLossR1 = h.prompt(h.run(c, "answer", "ok"), "R1");
    h.paste(c, "LIVE_PASS_USER_TOKEN", (values.user2 = h.owner.makeUserToken()));
    userIds.push(idOf(values.user2));
    h.prompt(h.run(c, "answer", "saved"), "S13");
    h.owner.ownerSignInAndUpload();
    h.prompt(h.run(c, "answer", "ok"), "S13");

    // ---- The container is lost again, in the middle of S13 ----
    c = h.container();
    h.firstMessage(c);
    h.prompt(h.run(c, "resume"), "S13");
    h.owner.testerSignIn("user");
    h.prompt(h.run(c, "answer", "ok"), "S14");
    h.owner.testerSignIn("admin");
    h.prompt(h.run(c, "answer", "admin"), "S14");
    h.owner.testerSignIn("user");
    h.prompt(h.run(c, "answer", "user"), "S15");
    h.prompt(h.run(c, "answer", "ok"), "S15");
    h.prompt(h.run(c, "answer", "ok"), "S16");
    // S17's removal needs the user's token, which went with the container: back to R1 for a new one.
    afterLossS17 = h.prompt(h.run(c, "answer", "ok"), "R1");
    h.paste(c, "LIVE_PASS_USER_TOKEN", (values.user3 = h.owner.makeUserToken()));
    userIds.push(idOf(values.user3));
    const r = h.run(c, "answer", "saved");
    if (r.status !== 0 || !r.out.includes("THE LIVE PASS IS FINISHED")) throw new Error(`the run did not finish:\n${h.transcript.join("\n")}`);
    values.primary = PRIMARY_TOKEN;

    rec = h.records();
    prefix = JSON.parse(rec["latest.json"]).key.replace(/state\.json$/, "");
  }, 600_000);

  it("refuses (exit 3) to resume without the secrets directory's two values, with the primary Cloudflare account's ID, or with a file others can read, and changes nothing", () => {
    expect(refusedEmpty.status).toBe(3);
    expect(refusedEmpty.out).toContain("CLOUDFLARE_ACCOUNT_ID is missing");
    expect(refusedEmpty.out).toContain("LIVE_PASS_OWNER_TOKEN is missing");
    expect(refusedPrimary.status).toBe(3);
    expect(refusedPrimary.out).toContain("primary Cloudflare account's ID");
    expect(refusedLoose.status).toBe(3);
    expect(refusedLoose.out).toContain("can be read by other users");
    expect(stateAfterRefusals).toBe(stateBeforeRefusals);
  });

  it("resumes part 1 in a new container and asks the waiting S6 prompt again", () => {
    expect(resumeAfterLoss.status, resumeAfterLoss.out).toBe(10);
    expect(resumeAfterLoss.out).toContain("OWNER STEP S6 ");
  });

  it("asks for a new user's token from the same link when a lost container took the pasted one, and never rolls or changes a token", () => {
    for (const r of [afterLossR1, afterLossS17]) {
      expect(r.out).toContain(`Open: ${tokenLink}`);
      expect(r.out).toContain("LIVE_PASS_USER_TOKEN, run chmod 600");
      expect(r.out).toMatch(/In the test account login's browser profile:/);
      expect(r.out).toMatch(/container that is gone/);
    }
    const w = h.world();
    expect(w.rolled).toBeUndefined();
    // Every user's token is still there, active and unchanged: the analyst deletes them at cleanup.
    for (const id of userIds) expect(w.tokens.find((t: { id: string }) => t.id === id)?.status, id).toBe("active");
    const state = json("state.json");
    expect(state.facts.userToken.id).toBe(userIds.at(-1));
    expect(state.facts.replacedUserTokenIds).toEqual(userIds.slice(0, -1));
    // Each framework command used the token pasted in its own container, never one that was not there.
    const used = (w.frameworkCalls as { cmd: string; token?: string }[]).filter((x) => x.token !== undefined && x.token !== "other").map((x) => x.token);
    expect(new Set(used)).toEqual(new Set(userIds.filter((id) => used.includes(id))));
    expect(used.every((id) => userIds.includes(id!))).toBe(true);
  });

  it("finishes with every step passed or recorded, both parts in the state", () => {
    const results = json("results.json");
    const bad = results.steps.filter((s: { result: string }) => !["pass", "info", "n/a"].includes(s.result));
    expect(bad, h.transcript.join("\n")).toEqual([]);
    const state = json("state.json");
    expect(state.phase).toBe("finished");
    expect(state.sessions.map((s: { number: number }) => s.number)).toEqual([1, 1, 2, 2]);
    expect(results.checks.find((x: { id: string }) => x.id === "SETUP-AC-011")?.result).toBe("pass");
  });

  it("keeps every container's lines of the append-only logs in the records bucket", () => {
    const starts = jsonl("events.jsonl").filter((e: { event: string }) => e.event === "invocation");
    // Refused invocations stop before anything is recorded.
    expect(starts.length).toBe(h.invocations());
    expect(starts.map((e: { command: string }) => e.command)).toEqual(expect.arrayContaining(["start", "resume", "answer"]));
    const calls = jsonl("api-calls.jsonl");
    const cp = Date.parse(json("state.json").checkpointAt);
    expect(calls.some((c: { at: string }) => Date.parse(c.at) < cp)).toBe(true);
    expect(calls.some((c: { at: string }) => Date.parse(c.at) > cp)).toBe(true);
    const obs = jsonl("observability.jsonl").map((o: { afterStep: string }) => o.afterStep);
    expect(obs).toEqual(expect.arrayContaining(["S4", "S17"]));
    const http = jsonl("http.jsonl").map((x: { step: string }) => x.step);
    expect(http).toEqual(expect.arrayContaining(["P1", "R1"]));
  });

  it("diffs the first snapshot of a new container against the last one of the previous container", () => {
    const s13 = keys("steps/").filter((k) => k.endsWith("-S13.json")).map((k) => JSON.parse(rec[k])).at(-1);
    expect(s13.snapshotDiff.added).not.toContain("worker:prototype-admin");
  });

  it("holds the telemetry the owner asked for: every command, a snapshot after every step, expected against observed, the server side", () => {
    const commands = keys("commands/").map((k) => JSON.parse(rec[k]));
    expect(commands.length).toBeGreaterThan(5);
    for (const c of commands) {
      expect(Array.isArray(c.argv) && c.argv.length > 0).toBe(true);
      expect(c.exitCode === null || Number.isInteger(c.exitCode)).toBe(true);
      expect(Number.isNaN(Date.parse(c.startedAt))).toBe(false);
      expect(Date.parse(c.endedAt)).toBeGreaterThanOrEqual(Date.parse(c.startedAt));
      expect(c.durationMs).toBeGreaterThanOrEqual(0);
      expect(typeof c.stdout).toBe("string");
      expect(typeof c.stderr).toBe("string");
      expect(c.rawSecretHits).toEqual({});
    }
    const state = json("state.json");
    const stepFiles = keys("steps/").map((k) => JSON.parse(rec[k]));
    for (const id of Object.keys(state.done)) {
      const r = stepFiles.filter((s) => s.id === id).at(-1);
      expect(r, id).toBeDefined();
      expect(Array.isArray(r.expected), id).toBe(true);
      for (const o of r.observations) expect(o, `${id} ${String(o.id)}`).toHaveProperty("observed");
      expect(rec[`${prefix}${r.snapshot}`], `${id} snapshot ${String(r.snapshot)}`).toBeDefined();
      expect(r.snapshotDiff, id).toHaveProperty("added");
    }
    const wl = json("server/workers-logs-final.json");
    expect(JSON.stringify(wl.events)).toContain("admin signed in");
    expect(json("server/workers-logs-checkpoint.json").count).toBeGreaterThan(0);
    expect(keys("server/log-bucket/livepass/prodcheck/").length).toBe(1);
    const db = json("server/auth-db-final.json");
    expect(db.users.rows).toEqual(expect.arrayContaining([expect.objectContaining({ sub: "u-owner", email: "owner@example.com" }), expect.objectContaining({ sub: "u-tester", email: TESTER })]));
    for (const c of jsonl("api-calls.jsonl")) {
      expect(c).toHaveProperty("method");
      expect(c).toHaveProperty("path");
      expect(c).toHaveProperty("status");
    }
  });

  it("keeps both people's emails and Cloudflare user IDs readable", () => {
    const run = json("run.json");
    expect(run.accountId).toBe(ACCOUNT);
    expect(run.facts.owner).toMatchObject({ email: "owner@example.com", userId: "u-owner" });
    expect(run.facts.tester).toMatchObject({ email: TESTER, userId: "u-tester" });
  });

  it("never prints, logs or stores a token value: not in the runner's output, not in any record, not in the state", () => {
    const printed = h.printed.join("\n");
    for (const [name, v] of Object.entries(values)) expect(printed.includes(v), `the runner printed ${name}`).toBe(false);
    for (const [key, body] of Object.entries(rec)) for (const [name, v] of Object.entries(values)) expect(body.includes(v), `${key} holds ${name}`).toBe(false);
    expect(h.world().primaryTokenUsed).toBeUndefined();
  });

  it("leaves only what the runbook keeps for the analyst, and the owner's token covers deleting all of it", () => {
    const w = h.world();
    expect(Object.keys(w.workers).sort()).toEqual(["prototype-admin", "prototype-auth"]);
    expect(Object.keys(w.buckets).sort()).toEqual(["live-pass-records", "prototype-backups", "prototype-logs", "sst-state"]);
    expect(w.d1.map((d: { name: string }) => d.name)).toEqual(["prototype-auth"]);
    expect(w.tokens.map((t: { name: string }) => t.name).sort()).toEqual(["live-pass-owner", "prototype-framework-cli", "prototype-framework-cli", "prototype-framework-cli", "prototype-r2-signing"]);
    // What deletes each kind of resource the final snapshot can hold (live-pass-analysis.md section 4), members included.
    const deleter: Record<string, string> = { workers: "Workers Scripts Write", d1: "D1 Write", r2: "Workers R2 Storage Write", secretsStore: "Secrets Store Write", tokens: "Account API Tokens Write", oauthClients: "OAuth Client Write", members: "Account Settings Write" };
    const handover = json("handover.json");
    expect(handover.token).toBe("live-pass-owner");
    const finalSnap = json(keys("snapshots/").sort().at(-1)!.slice(prefix.length));
    const kinds = Object.keys(finalSnap).filter((k) => Array.isArray(finalSnap[k]?.items) && finalSnap[k].items.length > 0);
    for (const k of kinds) {
      expect(deleter[k], `no known group deletes ${k}`).toBeDefined();
      expect(handover.tokenGroups, k).toContain(deleter[k]);
    }
    // Reading the records needs R2 access.
    expect(handover.tokenGroups).toContain("Workers R2 Storage Write");
  });
});

// The runbook (section 1, "If something goes wrong"): after a lost container the runner continues where it
// stopped, and a user's token pasted in the lost container is asked for again, from the same link. Here the
// container is lost in the middle of S4's setup, then (in another run) just after setup finished. Setup does
// only what is missing (SETUP-REQ-001), so S4 runs it again and records what it finds.
describe("a container lost during S4's setup", () => {
  /** Plays part 1 up to the TOK prompt; returns the container and the link. */
  async function toToken() {
    const h = await harness();
    const c = h.container();
    h.firstMessage(c);
    h.prompt(h.run(c, "start", "--primary-login", TESTER), "P3");
    h.owner.acceptInvitation();
    const r = h.prompt(h.run(c, "answer", "ok"), "TOK");
    return { h, c, link: r.out.match(/^Open: (\S+)$/m)![1] };
  }
  type Call = { cmd: string; token?: string };

  it("in the middle: does not run setup without the token, asks for a new one from the same link, then setup finishes", async () => {
    const { h, c, link } = await toToken();
    const first = h.owner.makeUserToken();
    h.paste(c, "LIVE_PASS_USER_TOKEN", first);
    h.change((w: Record<string, unknown>) => {
      w.loseContainerOnSetup = true;
    });
    h.runOnce(c, "answer", "saved"); // the runner dies in the middle of S4's setup
    const before = h.world().frameworkCalls.length;
    const next = h.container();
    h.firstMessage(next);
    const asked = h.prompt(h.run(next, "resume"), "TOK");
    expect(asked.out).toContain(`Open: ${link}`);
    expect(asked.out).toMatch(/\/LIVE_PASS_USER_TOKEN\b/);
    expect((h.world().frameworkCalls as Call[]).slice(before).filter((x) => x.cmd === "cloudflare-setup")).toEqual([]);
    h.paste(next, "LIVE_PASS_USER_TOKEN", h.owner.makeUserToken());
    h.prompt(h.run(next, "answer", "saved"), "S6");
    const state = JSON.parse(Object.entries(h.records()).find(([k]) => k.endsWith("/state.json"))![1]);
    expect(state.done.S4.result, h.transcript.join("\n")).toBe("pass");
    expect(state.done.S5.result).toBe("pass");
    expect(state.facts.replacedUserTokenIds).toEqual([h.world().tokens.find((t: { value: string }) => t.value === first).id]);
  }, 300_000);

  it("just after it finished: S4 runs setup again, which finds everything current, and records that plainly", async () => {
    const { h, c } = await toToken();
    h.paste(c, "LIVE_PASS_USER_TOKEN", h.owner.makeUserToken());
    h.change((w: Record<string, unknown>) => {
      w.loseContainerAfterSetup = true;
    });
    h.runOnce(c, "answer", "saved"); // setup finished; the runner dies before S4 is recorded
    expect(h.world().workers["prototype-admin"]).toBeDefined();
    const next = h.container();
    h.firstMessage(next);
    h.prompt(h.run(next, "resume"), "TOK");
    h.paste(next, "LIVE_PASS_USER_TOKEN", h.owner.makeUserToken());
    h.prompt(h.run(next, "answer", "saved"), "S6");
    const rec = h.records();
    const state = JSON.parse(Object.entries(rec).find(([k]) => k.endsWith("/state.json"))![1]);
    expect(state.done.S4.result, h.transcript.join("\n")).toBe("pass");
    const s4 = Object.entries(rec).filter(([k]) => /\/steps\/\d+-S4\.json$/.test(k)).map(([, b]) => JSON.parse(b)).at(-1);
    expect(s4.observations).toEqual(expect.arrayContaining([expect.objectContaining({ id: "setup already finished", pass: null })]));
    expect(state.facts.adminUrl).toMatch(/^https:\/\/prototype-admin\./);
  }, 300_000);
});

describe("S14 skipped partway, after the runner changed the role", () => {
  it("sets the primary account login's role back and records it", async () => {
    const h = await harness();
    const c = h.container();
    h.firstMessage(c);
    h.prompt(h.run(c, "start", "--primary-login", TESTER), "P3");
    h.owner.acceptInvitation();
    h.prompt(h.run(c, "answer", "ok"), "TOK");
    h.paste(c, "LIVE_PASS_USER_TOKEN", h.owner.makeUserToken());
    h.prompt(h.run(c, "answer", "saved"), "S6");
    h.prompt(h.run(c, "answer", "ok"), "S6");
    h.owner.adminSignIns();
    h.prompt(h.run(c, "answer", "ok"), "S10");
    h.prompt(h.run(c, "answer", "ok"), "S13");
    h.owner.ownerSignInAndUpload();
    h.prompt(h.run(c, "answer", "ok"), "S13");
    h.owner.testerSignIn("user");
    h.prompt(h.run(c, "answer", "ok"), "S14");
    expect(h.world().roleChanges).toEqual([{ member: "m2", roles: ["Administrator"] }]);
    h.prompt(h.run(c, "skip", "S14", "the owner stopped S14 here"), "S15");
    expect(h.world().roleChanges.at(-1)).toEqual({ member: "m2", roles: ["HTTP Applications Read"] });
    expect(h.world().members.find((m: { id: string }) => m.id === "m2").roles.map((r: { name: string }) => r.name)).toEqual(["HTTP Applications Read"]);
    const rec = h.records();
    const s14 = Object.entries(rec).filter(([k]) => /\/steps\/\d+-S14\.json$/.test(k)).map(([, b]) => JSON.parse(b)).at(-1);
    expect(s14.result).toBe("skipped");
    expect(s14.observations).toEqual(expect.arrayContaining([expect.objectContaining({ id: "role set back", pass: true })]));
  }, 300_000);
});

describe("the durable state in the records bucket", () => {
  it("holds no credential value, even when an owner's skip reason contains one", async () => {
    const h = await harness();
    const c = h.container();
    h.firstMessage(c);
    let r = h.run(c, "start", "--primary-login", TESTER);
    expect(r.status, h.transcript.join("\n")).toBe(10);
    r = h.run(c, "skip", "S2", `the owner pasted ${h.tokens.owner} by mistake`);
    expect(r.status, h.transcript.join("\n")).toBe(10);
    const rec = h.records();
    const state = Object.entries(rec).find(([k]) => k.endsWith("/state.json"))![1];
    expect(JSON.parse(state).done.S2).toMatchObject({ result: "skipped" });
    for (const [key, body] of Object.entries(rec)) expect(body.includes(h.tokens.owner), `${key} holds the owner's token`).toBe(false);
    expect(h.printed.join("\n").includes(h.tokens.owner), "the runner printed the owner's token").toBe(false);
  }, 120_000);

  it("refuses to start without the primary account login's email", async () => {
    const h = await harness();
    const c = h.container();
    h.firstMessage(c);
    const r = h.runOnce(c, "start");
    expect(r.status).toBe(2);
    expect(r.out).toContain("--primary-login <email>");
    expect(h.records()).toEqual({});
  }, 60_000);
});
