/**
 * Default security headers and the app's `headers` option (HTTP-REQ-009, plan PL-04/PL-05,
 * DEC-0926, DEC-0927, DEC-0928).
 *
 * Edge cases: the switch off (report-only, no `X-Frame-Options`) and on (enforced, `DENY`); a
 * route that set a default header, or a policy under the other name; no option, an empty option,
 * one pattern, two overlapping patterns (later wins), exact vs prefix (`/docs/*` vs `/docs`,
 * `/docsx`), `/*`; override, add, remove (`null`) a default, removing a header no default sets;
 * header names in any case; the app's `Content-Security-Policy` replacing the report-only default;
 * refused: forbidden names (`Set-Cookie`, `Cache-Control`, CORS), unknown names, malformed patterns
 * (relative, `*` in the middle, placeholders, query), values with line breaks, empty values,
 * over-long lines, too many patterns (PAR-540), a non-object option; the `_headers` file for each.
 */
import { describe, expect, it } from "vitest";
import { FrameworkError } from "../core/errors.js";
import {
  applySecurityHeaders,
  checkHeadersOption,
  DEFAULT_CONTENT_SECURITY_POLICY,
  DEFAULT_CSP_ENFORCED,
  defaultSecurityHeaders,
  headersFile,
  headersForPath,
  MAX_HEADER_PATTERNS,
} from "./headers.js";

const CSP = DEFAULT_CONTENT_SECURITY_POLICY;

describe("defaultSecurityHeaders", () => {
  it("ships report-only in this release: the switch is off", () => {
    expect(DEFAULT_CSP_ENFORCED).toBe(false);
  });

  it("report-only: the policy as Content-Security-Policy-Report-Only, no X-Frame-Options, nosniff and the referrer policy", () => {
    expect(defaultSecurityHeaders(false)).toEqual({
      "content-security-policy-report-only": CSP,
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    });
  });

  it("enforced: Content-Security-Policy and X-Frame-Options: DENY", () => {
    expect(defaultSecurityHeaders(true)).toEqual({
      "content-security-policy": CSP,
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    });
  });

  it("the policy is self-only, refuses framing, and allows the framework's own R2 transfers", () => {
    expect(CSP).toContain("default-src 'self'");
    expect(CSP).toContain("frame-ancestors 'none'");
    expect(CSP).toContain("object-src 'none'");
    expect(CSP).toMatch(/connect-src 'self' https:\/\/\*\.r2\.cloudflarestorage\.com/);
    // Download tickets shown in the page (an <img> preview, a <video>) load from the same host.
    expect(CSP).toMatch(/img-src 'self' data: https:\/\/\*\.r2\.cloudflarestorage\.com/);
    expect(CSP).toMatch(/media-src 'self' https:\/\/\*\.r2\.cloudflarestorage\.com/);
    expect(CSP).not.toMatch(/unsafe-inline|unsafe-eval/);
  });

  it("defaults to the switch's value", () => {
    expect(defaultSecurityHeaders()).toEqual(defaultSecurityHeaders(DEFAULT_CSP_ENFORCED));
  });
});

describe("headersForPath", () => {
  it("is the default set when the app has no option", () => {
    expect(headersForPath("/", undefined, false)).toEqual(defaultSecurityHeaders(false));
    expect(headersForPath("/a/b", {}, true)).toEqual(defaultSecurityHeaders(true));
  });

  it("overrides, adds and removes defaults on matching paths only", () => {
    const option = { "/embed/*": { "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": null, "Permissions-Policy": "camera=()" } };
    expect(headersForPath("/embed/x", option, true)).toEqual({
      "content-security-policy": CSP,
      "x-frame-options": "SAMEORIGIN",
      "x-content-type-options": "nosniff",
      "permissions-policy": "camera=()",
    });
    expect(headersForPath("/embed", option, true)).toEqual(defaultSecurityHeaders(true));
    expect(headersForPath("/embedx/y", option, true)).toEqual(defaultSecurityHeaders(true));
  });

  it("applies matching patterns in order: a later pattern wins", () => {
    const option = { "/*": { "Referrer-Policy": "no-referrer" }, "/docs/*": { "Referrer-Policy": "same-origin" }, "/docs/old": { "Referrer-Policy": null } };
    expect(headersForPath("/x", option, false)["referrer-policy"]).toBe("no-referrer");
    expect(headersForPath("/docs/", option, false)["referrer-policy"]).toBe("same-origin");
    expect(headersForPath("/docs/old", option, false)).not.toHaveProperty("referrer-policy");
  });

  it("the app's Content-Security-Policy replaces the report-only default instead of adding to it", () => {
    const option = { "/*": { "content-security-policy": "default-src 'self' https://cdn.example" } };
    expect(headersForPath("/", option, false)).toEqual({
      "content-security-policy": "default-src 'self' https://cdn.example",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    });
  });

  it("removing Content-Security-Policy removes the default policy under either name", () => {
    const option = { "/*": { "Content-Security-Policy": null } };
    expect(headersForPath("/", option, false)).not.toHaveProperty("content-security-policy-report-only");
    expect(headersForPath("/", option, true)).not.toHaveProperty("content-security-policy");
  });

  it("the app may send its own report-only policy beside the enforced default", () => {
    const option = { "/*": { "Content-Security-Policy-Report-Only": "default-src 'none'" } };
    const enforced = headersForPath("/", option, true);
    expect(enforced["content-security-policy"]).toBe(CSP);
    expect(enforced["content-security-policy-report-only"]).toBe("default-src 'none'");
    expect(headersForPath("/", option, false)["content-security-policy-report-only"]).toBe("default-src 'none'");
  });

  it("removing a header no default sets changes nothing", () => {
    expect(headersForPath("/", { "/*": { "Strict-Transport-Security": null } }, false)).toEqual(defaultSecurityHeaders(false));
  });
});

describe("applySecurityHeaders", () => {
  it("adds every header the response does not have", () => {
    const h = new Headers({ "content-type": "text/html" });
    applySecurityHeaders(h, defaultSecurityHeaders(true));
    expect(Object.fromEntries(h)).toEqual({ "content-type": "text/html", ...defaultSecurityHeaders(true) });
  });

  it("a header the route set wins", () => {
    const h = new Headers({ "Referrer-Policy": "no-referrer", "X-Frame-Options": "SAMEORIGIN" });
    applySecurityHeaders(h, defaultSecurityHeaders(true));
    expect(h.get("referrer-policy")).toBe("no-referrer");
    expect(h.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(h.get("x-content-type-options")).toBe("nosniff");
  });

  it("a policy the route set under either name keeps the default policy off the response", () => {
    const enforcedRoute = new Headers({ "Content-Security-Policy": "sandbox" });
    applySecurityHeaders(enforcedRoute, defaultSecurityHeaders(false));
    expect(enforcedRoute.get("content-security-policy")).toBe("sandbox");
    expect(enforcedRoute.has("content-security-policy-report-only")).toBe(false);
    const reportRoute = new Headers({ "Content-Security-Policy-Report-Only": "default-src 'none'" });
    applySecurityHeaders(reportRoute, defaultSecurityHeaders(true));
    expect(reportRoute.has("content-security-policy")).toBe(false);
  });
});

function refusal(option: unknown): string {
  try {
    checkHeadersOption(option);
  } catch (error) {
    expect(error).toBeInstanceOf(FrameworkError);
    expect((error as FrameworkError).code).toBe("CORE.MISCONFIGURED");
    return (error as Error).message;
  }
  throw new Error("expected a refusal");
}

describe("checkHeadersOption", () => {
  it("accepts no option, an empty one, and every adjustable header in any case", () => {
    expect(() => checkHeadersOption(undefined)).not.toThrow();
    expect(() => checkHeadersOption({})).not.toThrow();
    expect(() =>
      checkHeadersOption({
        "/*": {
          "content-security-policy": "default-src 'self'",
          "Content-Security-Policy-Report-Only": "default-src 'self'",
          "X-FRAME-OPTIONS": "SAMEORIGIN",
          "X-Content-Type-Options": null,
          "Referrer-Policy": "no-referrer",
          "Permissions-Policy": "camera=()",
          "Strict-Transport-Security": "max-age=63072000",
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Embedder-Policy": "require-corp",
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-Robots-Tag": "noindex",
        },
        "/help": {},
      }),
    ).not.toThrow();
  });

  it.each(["Set-Cookie", "set-cookie", "Cache-Control", "Content-Type", "Location", "Access-Control-Allow-Origin"])("refuses the forbidden header %s, naming it and the pattern", (name) => {
    const message = refusal({ "/x": { [name]: "v" } });
    expect(message).toContain(name);
    expect(message).toContain('"/x"');
    expect(message).toMatch(/may not be set/);
  });

  it("refuses an unknown header and lists the ones it may set", () => {
    const message = refusal({ "/*": { "X-Powered-By": "me" } });
    expect(message).toContain("X-Powered-By");
    expect(message).toMatch(/unknown/);
    expect(message).toContain("Content-Security-Policy");
  });

  it.each(["docs/*", "/docs*", "/*/x", "/a/*/b", "/:id", "/a?b", "/a#b", "", "/a b", "/a\nb"])("refuses the malformed pattern %j", (pattern) => {
    expect(refusal({ [pattern]: { "Referrer-Policy": "no-referrer" } })).toMatch(/pattern/);
  });

  it.each(["", "   ", "a\r\nSet-Cookie: x", "a\nb", "a\u0000b", 42, true, ["a"]])("refuses the value %j", (value) => {
    expect(refusal({ "/*": { "Referrer-Policy": value } })).toMatch(/Referrer-Policy/);
  });

  it("refuses a header line longer than Cloudflare's 2,000 characters", () => {
    expect(refusal({ "/*": { "Content-Security-Policy": `default-src ${"a".repeat(2000)}` } })).toMatch(/2,000/);
    expect(() => checkHeadersOption({ "/*": { "Content-Security-Policy": "a".repeat(2000 - "  Content-Security-Policy: ".length) } })).not.toThrow();
  });

  it("refuses more path patterns than PAR-540 allows", () => {
    const many = Object.fromEntries(Array.from({ length: MAX_HEADER_PATTERNS + 1 }, (_, i) => [`/p${String(i)}`, {}]));
    expect(refusal(many)).toMatch(/PAR-540/);
    const most = Object.fromEntries(Array.from({ length: MAX_HEADER_PATTERNS }, (_, i) => [`/p${String(i)}`, {}]));
    expect(() => checkHeadersOption(most)).not.toThrow();
    expect(MAX_HEADER_PATTERNS).toBe(99);
  });

  it.each([null, "x", [], 3])("refuses an option that is not an object of objects: %j", (option) => {
    expect(refusal(option)).toMatch(/headers/);
    expect(refusal({ "/*": option })).toMatch(/headers/);
  });

  it("refuses the same header twice in one pattern under different cases", () => {
    expect(refusal({ "/*": { "Referrer-Policy": "a", "referrer-policy": "b" } })).toMatch(/twice/);
  });
});

describe("headersFile (Cloudflare `_headers`)", () => {
  it("without an option: one rule for every path with the defaults", () => {
    expect(headersFile(undefined, false)).toBe(
      [
        "# Generated by the framework build (HTTP-REQ-009). Do not edit; set headers with defineApp's headers option.",
        "/*",
        `  Content-Security-Policy-Report-Only: ${CSP}`,
        "  X-Content-Type-Options: nosniff",
        "  Referrer-Policy: strict-origin-when-cross-origin",
        "",
      ].join("\n"),
    );
    expect(headersFile(undefined, true)).toContain("  X-Frame-Options: DENY\n");
    expect(headersFile(undefined, true)).toContain(`  Content-Security-Policy: ${CSP}\n`);
  });

  it("each pattern detaches what it changes before setting it, in the app's order", () => {
    const text = headersFile({ "/embed/*": { "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": null }, "/help": { "Content-Security-Policy": "default-src 'self' https://cdn.example" } }, false);
    expect(text.split("\n").slice(5)).toEqual([
      "/embed/*",
      "  ! X-Frame-Options",
      "  X-Frame-Options: SAMEORIGIN",
      "  ! Referrer-Policy",
      "/help",
      "  ! Content-Security-Policy-Report-Only",
      "  ! Content-Security-Policy",
      "  Content-Security-Policy: default-src 'self' https://cdn.example",
      "",
    ]);
  });

  it("an empty pattern writes no rule", () => {
    expect(headersFile({ "/x": {} }, false)).toBe(headersFile(undefined, false));
  });
});
