/**
 * The limits list is kept current (PL-20; SKILL-REQ-001 amendment, DEC-0821). It checks
 * `skill/reference/limits.md` and the router's "What the framework does not do" section:
 *
 * - every entry (an H2 section with a "Cannot" line or a limit tag) has an ID `LIM-nn`, unique;
 * - every entry carries one tag comment, either
 *   `<!-- limit: LIM-nn · removed-by: WP-xx · decisions: DEC-aaaa..DEC-bbbb -->` (the work package that
 *   removes it and that package's reserved decision IDs), `<!-- limit: LIM-nn · permanent -->` (kept, the
 *   entry gives the reason) or `<!-- limit: LIM-nn · later: <bead> -->` (deferred work), plus the lines
 *   "Cannot", "Instead" and "Status";
 * - a `removed-by` entry fails once any decision of its range is in the decision log: the work package
 *   has landed, so its PR must delete the entry or narrow it and retag it (the rule this test chooses for
 *   "a limit whose work package is merged but whose entry remains", DEC-0821);
 * - the router lists exactly the entries' IDs, in the same order, one line each.
 *
 * No criterion tag: like plan-level rules elsewhere in tests/skill, it checks an amendment's design, not
 * a SKILL-AC row (plan.md §10.3).
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { read, REFERENCE_DIR, REPO_ROOT, ROUTER, sections, withoutFrontMatter } from "./support.js";

const LIMITS = join(REFERENCE_DIR, "limits.md");
const DECISION_LOG = join(REPO_ROOT, "docs", "decisions", "decision-log.md");

type Tag =
  | { readonly kind: "removed-by"; readonly wp: string; readonly from: number; readonly to: number }
  | { readonly kind: "permanent" }
  | { readonly kind: "later"; readonly bead: string };

interface Entry {
  readonly heading: string;
  readonly id: string | undefined;
  readonly tags: readonly { readonly id: string; readonly tag: Tag | undefined; readonly raw: string }[];
  readonly body: string;
}

const ID = /^(LIM-\d{2})\s+\S/;
const TAG_COMMENT = /<!--\s*limit:\s*([^>]*?)\s*-->/g;

function parseTag(raw: string): { id: string; tag: Tag | undefined } {
  const parts = raw.split("·").map((p) => p.trim());
  const id = parts[0] ?? "";
  const rest = parts.slice(1);
  const removed = /^removed-by:\s*(WP-\d{2})$/.exec(rest[0] ?? "");
  const decisions = /^decisions:\s*DEC-(\d{4})\.\.DEC-(\d{4})$/.exec(rest[1] ?? "");
  if (removed?.[1] !== undefined && decisions?.[1] !== undefined && decisions[2] !== undefined && rest.length === 2) {
    const from = Number(decisions[1]);
    const to = Number(decisions[2]);
    return { id, tag: from <= to ? { kind: "removed-by", wp: removed[1], from, to } : undefined };
  }
  if (rest.length === 1 && rest[0] === "permanent") return { id, tag: { kind: "permanent" } };
  const later = /^later:\s*(\S+)$/.exec(rest[0] ?? "");
  if (rest.length === 1 && later?.[1] !== undefined) return { id, tag: { kind: "later", bead: later[1] } };
  return { id, tag: undefined };
}

/** The entries of a limits document: its H2 sections that have a "Cannot" line or a limit tag. */
function parseLimits(text: string): Entry[] {
  return sections(text)
    .filter((s) => s.level === 2 && (/\*\*Cannot:\*\*/.test(s.body) || /<!--\s*limit:/.test(s.body)))
    .map((s) => ({
      heading: s.heading,
      id: ID.exec(s.heading)?.[1],
      tags: [...s.body.matchAll(TAG_COMMENT)].map((m) => ({ raw: m[1] ?? "", ...parseTag(m[1] ?? "") })),
      body: s.body,
    }));
}

/** Decision numbers recorded in a decision log (`### DEC-nnnn` headings). */
function recordedDecisions(log: string): Set<number> {
  return new Set([...log.matchAll(/^### DEC-(\d{4})\b/gm)].map((m) => Number(m[1])));
}

/** The IDs the router's "What the framework does not do" section lists, or problems with its lines. */
function routerIds(router: string): { ids: string[]; problems: string[] } {
  const section = sections(withoutFrontMatter(router)).find((s) => s.level === 2 && /what the framework does not do/i.test(s.heading));
  if (section === undefined) return { ids: [], problems: ['the router has no "What the framework does not do" section'] };
  const items = section.body.split("\n").filter((l) => /^[-*]\s+/.test(l));
  const ids: string[] = [];
  const problems: string[] = [];
  for (const item of items) {
    const m = /^[-*]\s+\*{0,2}(LIM-\d{2})\b/.exec(item);
    if (m?.[1] === undefined) problems.push(`router line without a limit ID: ${item.slice(0, 80)}`);
    else ids.push(m[1]);
  }
  if (items.length === 0) problems.push("the router's limits section lists no limit");
  return { ids, problems };
}

/** Every rule this test enforces, as readable problems (empty when the list is current). */
function limitProblems(limitsText: string, routerText: string, decisions: ReadonlySet<number>): string[] {
  const problems: string[] = [];
  const entries = parseLimits(limitsText);
  if (entries.length === 0) problems.push("limits.md has no entry");
  const seen = new Set<string>();
  for (const e of entries) {
    if (e.id === undefined) {
      problems.push(`entry "${e.heading}" has no ID (its heading must start with LIM-nn)`);
      continue;
    }
    if (seen.has(e.id)) problems.push(`${e.id} is used twice`);
    seen.add(e.id);
    if (e.tags.length !== 1) {
      problems.push(`${e.id} must carry exactly one limit tag comment, has ${e.tags.length}`);
      continue;
    }
    const t = e.tags[0];
    if (t === undefined) continue;
    if (t.id !== e.id) problems.push(`${e.id}'s tag names ${t.id}`);
    if (t.tag === undefined) problems.push(`${e.id}'s tag is not removed-by/decisions, permanent or later: ${t.raw}`);
    for (const line of ["Cannot", "Instead", "Status"]) {
      if (!new RegExp(`\\*\\*${line}:\\*\\*\\s*\\S`).test(e.body)) problems.push(`${e.id} has no "${line}:" line`);
    }
    if (t.tag?.kind === "removed-by") {
      const { wp, from, to } = t.tag;
      const landed = [...decisions].filter((d) => d >= from && d <= to).sort((a, b) => a - b);
      if (landed.length > 0) {
        problems.push(
          `${e.id} is still listed, but ${wp} has landed (DEC-${String(landed[0]).padStart(4, "0")} is in the decision log): delete the entry, or narrow it and retag it`,
        );
      }
    }
  }
  const router = routerIds(routerText);
  problems.push(...router.problems);
  const ids = entries.flatMap((e) => (e.id === undefined ? [] : [e.id]));
  if (router.problems.length === 0 && JSON.stringify(router.ids) !== JSON.stringify(ids)) {
    problems.push(`the router lists ${JSON.stringify(router.ids)}, limits.md has ${JSON.stringify(ids)} (same IDs, same order)`);
  }
  return problems;
}

const entry = (heading: string, tag: string, lines = "- **Cannot:** x.\n- **Instead:** y.\n- **Status:** z.\n"): string => `## ${heading}\n\n${tag}\n\n${lines}\n`;
const ROUTER_OK = "## What the framework does not do\n\nSee limits.\n\n- LIM-01 One.\n- LIM-02 Two.\n";
const TWO = `# Limits\n\n${entry("LIM-01 One", "<!-- limit: LIM-01 · removed-by: WP-02 · decisions: DEC-0830..DEC-0837 -->")}${entry("LIM-02 Two", "<!-- limit: LIM-02 · permanent -->")}## Stopping condition\n\nStop reading when done.\n`;

describe("the limits-list checker", () => {
  it("accepts a current list whose router lines match", () => {
    expect(limitProblems(TWO, ROUTER_OK, new Set([820]))).toEqual([]);
  });

  it("rejects an entry without an ID", () => {
    const text = TWO.replace("## LIM-02 Two", "## Two");
    expect(limitProblems(text, ROUTER_OK, new Set())).toContain('entry "Two" has no ID (its heading must start with LIM-nn)');
  });

  it("rejects an entry without a work-package tag, a permanent or a later tag", () => {
    const text = TWO.replace("<!-- limit: LIM-02 · permanent -->", "");
    expect(limitProblems(text, ROUTER_OK, new Set())).toContain("LIM-02 must carry exactly one limit tag comment, has 0");
    const bad = TWO.replace("<!-- limit: LIM-02 · permanent -->", "<!-- limit: LIM-02 · removed-by: WP-09 -->");
    expect(limitProblems(bad, ROUTER_OK, new Set())).toContain("LIM-02's tag is not removed-by/decisions, permanent or later: LIM-02 · removed-by: WP-09");
  });

  it("rejects an entry whose work package has landed (a decision of its range is recorded)", () => {
    expect(limitProblems(TWO, ROUTER_OK, new Set([837]))).toEqual([
      "LIM-01 is still listed, but WP-02 has landed (DEC-0837 is in the decision log): delete the entry, or narrow it and retag it",
    ]);
  });

  it("rejects a missing Cannot, Instead or Status line", () => {
    const text = TWO.replace("- **Instead:** y.\n", "");
    expect(limitProblems(text, ROUTER_OK, new Set())).toContain('LIM-01 has no "Instead:" line');
  });

  it("rejects router lines that differ from the entries, or lack an ID", () => {
    expect(limitProblems(TWO, ROUTER_OK.replace("- LIM-02 Two.\n", ""), new Set())).toContain('the router lists ["LIM-01"], limits.md has ["LIM-01","LIM-02"] (same IDs, same order)');
    expect(limitProblems(TWO, `${ROUTER_OK}- Another limit.\n`, new Set())).toContain("router line without a limit ID: - Another limit.");
    expect(limitProblems(TWO, "## Task map\n", new Set())).toContain('the router has no "What the framework does not do" section');
  });

  it("rejects a duplicated ID", () => {
    const text = TWO.replace("## LIM-02 Two", "## LIM-01 Two").replace("limit: LIM-02", "limit: LIM-01");
    expect(limitProblems(text, ROUTER_OK, new Set())).toContain("LIM-01 is used twice");
  });
});

// Evaluator addition (WP-01, testing-standards rule 1): the landed-WP rule above only works if each
// `removed-by` tag names its work package's own reserved decision block. A tag naming another range
// would never fail, so the entry could outlive its work package. The blocks are the plan's "ID blocks"
// table (ai/review/rc02-feedback/04-rc03/work-packages.md), which DEC-0821 names as the tag's source.
const WORK_PACKAGES = join(REPO_ROOT, "ai", "review", "rc02-feedback", "04-rc03", "work-packages.md");

/** The reserved decision block of each work package, from the plan's "ID blocks" table rows `| WP-xx | aaaa–bbbb | …`. */
function reservedBlocks(plan: string): Map<string, { from: number; to: number }> {
  const blocks = new Map<string, { from: number; to: number }>();
  for (const m of plan.matchAll(/^\|\s*(WP-\d{2})\s*\|\s*(\d{4})\s*[–-]\s*(\d{4})\s*\|/gm)) {
    if (m[1] !== undefined) blocks.set(m[1], { from: Number(m[2]), to: Number(m[3]) });
  }
  return blocks;
}

/** Problems with `removed-by` tags whose range is not their work package's reserved block. */
function blockProblems(limitsText: string, blocks: ReadonlyMap<string, { from: number; to: number }>): string[] {
  const problems: string[] = [];
  for (const e of parseLimits(limitsText)) {
    const t = e.tags[0]?.tag;
    if (t?.kind !== "removed-by") continue;
    const block = blocks.get(t.wp);
    if (block === undefined) problems.push(`${e.id ?? e.heading} names ${t.wp}, which has no reserved decision block`);
    else if (block.from !== t.from || block.to !== t.to) {
      problems.push(`${e.id ?? e.heading} names ${t.wp} with DEC-${t.from}..DEC-${t.to}, but ${t.wp}'s block is DEC-${block.from}..DEC-${block.to}`);
    }
  }
  return problems;
}

describe("the limits tags name their work package's own decision block (evaluator, DEC-0821)", () => {
  const PLAN = "| WP | DEC | E2E | PAR |\n|---|---|---|---|\n| WP-02 | 0830–0837 | 025–028 | 492–495 |\n";

  it("accepts a tag whose range is its work package's block", () => {
    expect(blockProblems(TWO, reservedBlocks(PLAN))).toEqual([]);
  });

  it("rejects a tag with another range, or a work package with no block", () => {
    const shifted = TWO.replace("DEC-0830..DEC-0837", "DEC-0838..DEC-0845");
    expect(blockProblems(shifted, reservedBlocks(PLAN))).toEqual(["LIM-01 names WP-02 with DEC-838..DEC-845, but WP-02's block is DEC-830..DEC-837"]);
    const unknown = TWO.replace("removed-by: WP-02", "removed-by: WP-99");
    expect(blockProblems(unknown, reservedBlocks(PLAN))).toEqual(["LIM-01 names WP-99, which has no reserved decision block"]);
  });

  it("every removed-by tag in limits.md uses its work package's reserved block", () => {
    const blocks = reservedBlocks(read(WORK_PACKAGES));
    expect(blocks.size, "work packages with a decision block in the plan").toBeGreaterThan(0);
    expect(blockProblems(read(LIMITS), blocks)).toEqual([]);
  });
});

describe("the skill's limits list (PL-20)", () => {
  it("limits.md and the router's list are current: IDs, tags, lines, no landed work package, same order", () => {
    expect(limitProblems(read(LIMITS), read(ROUTER), recordedDecisions(read(DECISION_LOG)))).toEqual([]);
  });
});
