/**
 * The process amendments of 0.2.0-rc03 WP-01 that no other docs test reads, written by the WP's
 * evaluator from the requirements, not from the implementation (testing-standards rule 1):
 *
 * - SKILL-REQ-003 amendment (G3 Q3-05 (a), DEC-0823; plan SK-18): the `FRAMEWORK-ISSUE.md` template
 *   carries an *Owner decision* field and the status value `adapted`, approved by the owner only, and
 *   keeps `open` as the status an entry starts with.
 * - G3 Q3-06 (b), DEC-0824 (plan PL-24, SK-15): the product skill's failure procedure has a lighter
 *   lane that keeps an independent reviewer, merges diagnoser and fixer, uses a short record, is closed
 *   to app-code changes and to weakening a check, and falls back to the full lane on rejection;
 *   `templates/ROOT-CAUSE.md` holds both record forms and `templates/README.md` lists it.
 * - PL-20: the release checklist (RELEASING.md) asks to update the limits list.
 * - G3 Q3-19 (a), DEC-0821: PAR-070 is 10,000 bytes in the parameter table, and the budget the
 *   size test enforces is that value.
 *
 * Edge cases (resources/edge-cases.md): boundaries, text, order/time, access, repetition and
 * failures prompts are about inputs and runtime; these are fixed documents, so the cases are the
 * document's own: a field present but without the owner condition (the regex ties `adapted` to the
 * owner), a light lane that drops the reviewer (the reviewer must be a role of the light lane, not
 * only of the full lane), and a repeat failure (the "has not failed before" condition).
 *
 * No criterion tag: like limits.unit.test.ts, these check amendments' designs, not SKILL-AC rows.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collapse, PAR_070_ROUTER_BYTES, read, REFERENCE_DIR, REPO_ROOT, SKILL_DIR, sections, tableRows } from "./support.js";

const TEMPLATES = join(SKILL_DIR, "templates");

/** The raw body of the first section whose heading matches. */
function section(text: string, heading: RegExp): string {
  return sections(text).find((s) => heading.test(s.heading.trim()))?.body ?? "";
}

describe("FRAMEWORK-ISSUE.md template: owner-approved adapted outcome (SKILL-REQ-003 amendment, DEC-0823)", () => {
  const text = read(join(TEMPLATES, "FRAMEWORK-ISSUE.md"));

  it("has an Owner decision field", () => {
    expect(text).toMatch(/^-\s*\*\*Owner decision:\*\*\s*\S/m);
  });

  it("starts an entry as open and allows status adapted only after the owner approves", () => {
    expect(text).toMatch(/^-\s*\*\*Status:\*\*\s*open\b/m);
    expect(text).toMatch(/^-\s*\*\*Status:\*\*[^\n]*`adapted`[^\n]*\bowner\b[^\n]*\bapprove/im);
  });
});

describe("failures.md: the lighter lane keeps a reviewer (G3 Q3-06 (b), DEC-0824)", () => {
  const raw = read(join(REFERENCE_DIR, "testing", "failures.md"));
  const text = collapse(raw);

  it("names a light lane and a full lane, and every other failure takes the full lane", () => {
    expect(text).toMatch(/\blight lane\b/i);
    expect(text).toMatch(/\bfull lane\b[^.]*\bevery other failure\b|\bevery other failure\b[^.]*\bfull lane\b/i);
  });

  it("closes the light lane to app-code changes, to weakening a check and to a repeat failure", () => {
    const lane = collapse(section(raw, /^choose the lane$/i));
    expect(lane, "a 'Choose the lane' section").not.toBe("");
    expect(lane).toMatch(/\bonly the test or its data\b/i);
    expect(lane).toMatch(/\bno app code\b/i);
    expect(lane).toMatch(/\bno skip\b/i);
    expect(lane).toMatch(/\bwider tolerance or timeout\b/i);
    expect(lane).toMatch(/\bhas not failed before\b/i);
  });

  it("light lane roles: the diagnoser also fixes, and a separate reviewer stays", () => {
    expect(text).toMatch(/light lane:[^.]*\bdiagnoser who also fixes\b[^.]*\breviewer\b/i);
    expect(text).toMatch(/\breviewer never reviews a cause it found itself\b/i);
  });

  it("the light lane's reviewer verdict is the only pass, and a rejection goes to the full lane", () => {
    const steps = collapse(section(raw, /^steps, light lane$/i));
    expect(steps, "a 'Steps, light lane' section").not.toBe("");
    expect(steps).toMatch(/\bonly pass\b/i);
    expect(steps).toMatch(/\brejected\b[^.]*\bfull lane\b/i);
  });

  it("the light lane uses a short record and links the ROOT-CAUSE template", () => {
    expect(text).toMatch(/\bshort record\b/i);
    expect(raw).toContain("(../../templates/ROOT-CAUSE.md)");
  });
});

describe("ROOT-CAUSE.md template and its README row (DEC-0824, plan SK-15, SK-18)", () => {
  const raw = read(join(TEMPLATES, "ROOT-CAUSE.md"));

  it("holds the full form with the full record's sections, Review last", () => {
    const full = sections(raw).filter((s) => s.level === 3).map((s) => s.heading.trim());
    expect(full).toEqual(["Symptom", "Evidence", "Causal chain", "Alternatives ruled out", "Proposed fix", "Verification plan", "Review"]);
  });

  it("holds the light lane's short form: Lane, Symptom, Evidence, Fix, Review", () => {
    const light = section(raw, /^light lane$/i);
    for (const field of ["Lane", "Symptom", "Evidence", "Fix", "Review"]) {
      expect(light, `light form field ${field}`).toMatch(new RegExp(`\\*\\*${field}:\\*\\*`));
    }
  });

  it("is listed in templates/README.md", () => {
    const rows = tableRows(read(join(TEMPLATES, "README.md")));
    expect(rows.some((r) => (r[0] ?? "").includes("(ROOT-CAUSE.md)"))).toBe(true);
  });
});

describe("release checklist and router budget (PL-20; G3 Q3-19 (a), DEC-0821)", () => {
  it("RELEASING.md's release steps ask to update the limits list", () => {
    const releasing = collapse(read(join(REPO_ROOT, "docs", "RELEASING.md")));
    expect(releasing).toMatch(/\bupdate the limits list\b[^.]*skill\/reference\/limits\.md/i);
  });

  it("PAR-070 is 10,000 UTF-8 bytes in the parameter table, and the size test enforces that value", () => {
    const row = tableRows(read(join(REPO_ROOT, "docs", "parameters", "parameters.md"))).find((r) => r[0]?.trim() === "PAR-070");
    expect(row?.[2]?.trim()).toBe("10,000 UTF-8 bytes");
    expect(PAR_070_ROUTER_BYTES).toBe(10_000);
  });
});
