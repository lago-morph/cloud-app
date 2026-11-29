// Unit tests for the owner prompts of every step (scripts/live-pass/lib/steps.mjs). Written from the
// owner's rules (DEC-0793) and the one-token setup (DEC-0795, DEC-0813): every human prompt names the
// login whose browser profile it is for; the one token the owner makes during the pass, the user's
// token, is made from the very link cloudflare-setup printed (S1), which pre-fills its name and every
// permission, so nobody reads a permission list and clicks it together by hand; what the link cannot
// fill in (the end date) is said in one line. No prompt asks for a starter, bootstrap or everyday token.
import { describe, expect, it } from "vitest";
import { deepLink } from "../../packages/framework/src/provision/cloudflare/permissions.js";
import { formatPrompt } from "./lib/engine.mjs";
import { STEPS } from "./lib/steps.mjs";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const LINK = deepLink("token");

const ctx = {
  state: { accountId: ACCOUNT, appName: "livepass" },
  facts: { adminUrl: "https://prototype-admin.sub.workers.dev", appUrl: "https://livepass-prodcheck.sub.workers.dev", testerEmail: "p@example.com", owner: { email: "t@example.com" }, tester: { email: "p@example.com", roles: ["HTTP Applications Read"] }, roleChangedAt: new Date().toISOString(), tokenLink: LINK, userToken: { id: "u1" } },
  vault: { dir: "/s" },
};
type Part = { prompt: (c: typeof ctx) => unknown; saveAs?: string };
const parts = STEPS.flatMap((s: { id: string; owner?: Part[] }) => (s.owner ?? []).map((p, i) => ({ step: s.id, part: i + 1, p })));
const tokenParts = parts.filter((x) => x.p.saveAs !== undefined);

describe("every owner prompt", () => {
  it("starts by naming the login whose browser profile it is for", () => {
    expect(parts.length).toBeGreaterThan(10);
    for (const { step, part, p } of parts) {
      const first = formatPrompt(p.prompt(ctx)).split("\n")[0];
      expect(first, `${step} part ${part}`).toMatch(/^In the (test|primary) account login's browser profile:$/);
    }
  });
});

describe("every token prompt", () => {
  it("asks only for the user's token: in TOK, and again in R1 when a lost container took it; no starter, bootstrap or everyday token, and no S7, E-1, S8 or U3", () => {
    expect(tokenParts.map((x) => [x.step, x.p.saveAs])).toEqual([
      ["TOK", "LIVE_PASS_USER_TOKEN"],
      ["R1", "LIVE_PASS_USER_TOKEN"],
    ]);
    const ids = STEPS.map((s: { id: string }) => s.id);
    for (const gone of ["TOK-S4", "TOK-S5", "C-1", "S7", "E-1", "S8", "U3", "E-10", "U1"]) expect(ids, gone).not.toContain(gone);
  });

  it("links to the link cloudflare-setup printed in S1, as it is", () => {
    for (const { step, p } of tokenParts) {
      const prompt = p.prompt(ctx) as { link: string };
      expect(prompt.link, step).toBe(LINK);
    }
  });

  it("says in one line the one thing the link cannot set, and never asks to pick groups or the account by hand", () => {
    for (const { step, p } of tokenParts) {
      const prompt = p.prompt(ctx) as { text: string[] };
      const text = prompt.text.join("\n");
      expect(text.split("\n").filter((l) => /end date/i.test(l)), step).toHaveLength(1);
      expect(text, step).not.toMatch(/Account Resources|add (it|them|any) by hand|permission list/i);
      expect(text, step).not.toMatch(/starter|bootstrap|everyday|\broll/i);
    }
  });
});
