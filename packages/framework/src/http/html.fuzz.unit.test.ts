/**
 * Fuzz target F7 (`ai/implementation/v0.2.0-coverage-fuzz.md` §2; plan PL-03, WP-03).
 * Reason: values interpolated into the server `html` tagged template are user text that reaches
 * a browser as HTML; one unescaped `<`, `&` or quote is an injection (hard rule 2).
 * Runs: 1,000 (PAR-412). Seed: 2026103107 (DEC-0647).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { html, type HtmlValue } from "./html.js";

const RUNS = 1_000;
const SEED = 2026103107;

/** Text rich in the characters HTML treats specially, mixed with arbitrary Unicode. */
const text = fc.oneof(
  fc.string({ unit: "binary", maxLength: 24 }),
  fc.array(fc.constantFrom("<", ">", "&", '"', "'", "&amp;", "&lt;", "<script>", "</p>", "=", "`", " ", "a", "é", "\u0000"), { maxLength: 12 }).map((p) => p.join("")),
);

/** Values as app code passes them: strings, numbers, empties and (nested) arrays of them. */
const value: fc.Arbitrary<HtmlValue> = fc.letrec<{ v: HtmlValue }>((tie) => ({
  v: fc.oneof(
    { depthSize: "small" },
    text,
    fc.integer(),
    fc.constant(null),
    fc.constant(undefined),
    fc.boolean(),
    fc.array(tie("v"), { maxLength: 3 }),
  ),
})).v;

/** Undo the five escapes, to compare with the input. */
const unescape = (s: string): string => s.replace(/&lt;|&gt;|&quot;|&#39;|&amp;/g, (e) => ({ "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" })[e] ?? e);

/** What the value renders as text, before escaping. */
function plain(v: HtmlValue): string {
  if (Array.isArray(v)) return v.map(plain).join("");
  if (v === null || v === undefined || typeof v === "boolean") return "";
  return String(v);
}

describe("[HTTP-AC-008] F7: html tagged template (HTTP-REQ-008, DEC-0838) fuzz", () => {
  it(`no unescaped < > " ' or bare & from interpolated values (${RUNS} runs, seed ${SEED})`, () => {
    fc.assert(
      fc.property(value, (v) => {
        const out = String(html`${v}`);
        expect(out).not.toMatch(/[<>"']/);
        expect(out).not.toMatch(/&(?!(?:amp|lt|gt|quot|#39);)/);
        expect(unescape(out)).toBe(plain(v));
      }),
      { seed: SEED, numRuns: RUNS },
    );
  });
});
