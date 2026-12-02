/**
 * Fuzz target F8 (`ai/implementation/v0.2.0-coverage-fuzz.md` §2; plan PL-05, WP-14).
 * Reason: the `headers` option's path patterns and values are app-written text that becomes both
 * the Worker's matching (`matchesPathPattern`) and Cloudflare's `_headers` file; a pattern the two
 * read differently, or a value that breaks a line, sends different headers on files than on Worker
 * responses, or injects rules into `_headers`.
 * Runs: 1,000 (PAR-412). Seed: 2026103108 (DEC-0647: one seed per target, the next after F7's).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FrameworkError } from "../core/errors.js";
import type { HeadersOption } from "../core/public.js";
import { matchesPathPattern } from "./fallback.js";
import { ADJUSTABLE_HEADERS, checkHeadersOption, headersFile, MAX_HEADER_PATTERNS } from "./headers.js";

const RUNS = 1_000;
const SEED = 2026103108;

/** Path-ish text rich in the characters `_headers` and URLs treat specially. */
const pathText = fc
  .array(fc.oneof(fc.constantFrom("/", "*", ":", "?", "#", " ", "\n", "\t", ".", "a", "b", "docs", "x-y", "%2F", "!", "é", "\u0000"), fc.string({ maxLength: 3 })), { maxLength: 8 })
  .map((parts) => parts.join(""));
const pattern = fc.oneof(pathText, pathText.map((p) => `/${p}`), pathText.map((p) => `/${p}/*`));
const path = fc.oneof(pathText.map((p) => `/${p}`), fc.constantFrom("/", "/docs", "/docs/", "/docs/a/b", "/a*b"));

/** Cloudflare's reading of an accepted pattern: literal text, with a trailing splat matching anything (also nothing). */
function cloudflareMatches(p: string, pat: string): boolean {
  const escaped = pat.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "s").test(p);
}

function accepted(option: unknown): boolean {
  try {
    checkHeadersOption(option);
    return true;
  } catch (error) {
    expect(error).toBeInstanceOf(FrameworkError);
    expect((error as FrameworkError).code).toBe("CORE.MISCONFIGURED");
    return false;
  }
}

const value = fc.oneof(fc.constant(null), fc.string({ maxLength: 40 }), fc.constantFrom("a\nX-Evil: 1", "default-src 'self'", "  ", "a\r", "x".repeat(2100)));
const headerName = fc.oneof(fc.constantFrom(...ADJUSTABLE_HEADERS), fc.constantFrom(...ADJUSTABLE_HEADERS).map((n) => n.toUpperCase()), fc.constantFrom("Set-Cookie", "X-Other", "cache-control", ""));
const option = fc.dictionary(pattern, fc.dictionary(headerName, value, { maxKeys: 4 }), { maxKeys: 5 });

describe("F8: headers option patterns and the _headers file", () => {
  it("an accepted pattern matches exactly the paths Cloudflare's _headers rule matches; a refused one is CORE.MISCONFIGURED", () => {
    fc.assert(
      fc.property(pattern, fc.array(path, { maxLength: 6 }), (pat, paths) => {
        if (!accepted({ [pat]: {} })) return;
        for (const p of paths) expect(matchesPathPattern(p, pat), `${JSON.stringify(p)} vs ${JSON.stringify(pat)}`).toBe(cloudflareMatches(p, pat));
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  it("for an accepted option, _headers has only its patterns as rules, only adjustable headers as lines, no line over 2,000 characters", () => {
    const allowed = new Set(ADJUSTABLE_HEADERS);
    fc.assert(
      fc.property(option, (opt) => {
        if (!accepted(opt)) return;
        const lines = headersFile(opt as HeadersOption).split("\n");
        expect(lines.at(-1)).toBe("");
        const rules = lines.slice(1, -1).filter((l) => !l.startsWith("  "));
        expect(rules[0]).toBe("/*");
        for (const rule of rules.slice(1)) expect(Object.keys(opt)).toContain(rule);
        expect(rules.length).toBeLessThanOrEqual(MAX_HEADER_PATTERNS + 1);
        for (const line of lines.slice(1, -1).filter((l) => l.startsWith("  "))) {
          expect(line.length).toBeLessThanOrEqual(2000);
          const name = line.startsWith("  ! ") ? line.slice(4) : line.slice(2, line.indexOf(":"));
          expect(allowed.has(name), line).toBe(true);
        }
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  // Evaluator additions (WP-14 evaluation, rule 11 review of F8): values over the full Unicode range
  // (F8's value generator above is ASCII only), and the two readers' different views of one request
  // (the Worker matches Hono's decoded path, Cloudflare's `_headers` the raw URL pathname).
  const unicodeValue = fc.string({ unit: "binary", minLength: 1, maxLength: 20 });

  it("evaluator: every accepted value is visible ASCII that a response header carries unchanged", () => {
    fc.assert(
      fc.property(unicodeValue, (v) => {
        if (!accepted({ "/*": { "X-Robots-Tag": v } })) return;
        expect(v, JSON.stringify(v)).toMatch(/^[\x20-\x7e]+$/);
        const h = new Headers();
        h.set("X-Robots-Tag", v);
        expect(h.get("X-Robots-Tag")).toBe(v.trim());
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  it("evaluator: an accepted pattern matches a request in the Worker (decoded path) exactly when Cloudflare (raw pathname) does", () => {
    fc.assert(
      fc.property(pattern, fc.array(path, { maxLength: 6 }), (pat, paths) => {
        if (!accepted({ [pat]: {} })) return;
        for (const p of [pat.replace(/\*$/, "x"), ...paths]) { // the pattern's own path first
          const raw = new URL(`https://app.example${p.replace(/[\s#?\u0000]/g, "")}`).pathname;
          let decoded = raw;
          try {
            decoded = decodeURI(raw.replace(/%25/g, "%2525")); // as Hono's getPath
          } catch {
            // Hono keeps undecodable sequences as they are
          }
          expect(matchesPathPattern(decoded, pat), `${JSON.stringify(raw)} vs ${JSON.stringify(pat)}`).toBe(cloudflareMatches(raw, pat));
        }
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });
});
