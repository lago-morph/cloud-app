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
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { FrameworkError } from "../core/errors.js";
import {
  applySecurityHeaders,
  checkHeadersOption,
  contentSecurityPolicy,
  DEFAULT_CONTENT_SECURITY_POLICY,
  DEFAULT_CSP_ENFORCED,
  defaultSecurityHeaders,
  headersFile,
  headersForPath,
  MAX_HEADER_PATTERNS,
  storageOrigin,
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

  it("the policy is self-only and refuses framing; without a storage origin it names no other host", () => {
    expect(CSP).toBe("default-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
    expect(contentSecurityPolicy(undefined)).toBe(CSP);
  });

  it("with the stage's storage origin (its own R2 account host), transfers, image and media sources may use that host only (WP-14 evaluation N-1)", () => {
    const store = "https://acc123.r2.cloudflarestorage.com";
    const policy = contentSecurityPolicy(store);
    expect(policy).toContain(`connect-src 'self' ${store};`);
    // Download tickets shown in the page (an <img> preview, a <video>) load from the same host.
    expect(policy).toContain(`img-src 'self' data: ${store};`);
    expect(policy).toContain(`media-src 'self' ${store};`);
    expect(policy).not.toContain("*");
    expect(defaultSecurityHeaders(false, store)["content-security-policy-report-only"]).toBe(policy);
    expect(headersForPath("/", undefined, true, store)["content-security-policy"]).toBe(policy);
    expect(headersFile(undefined, false, store)).toContain(`  Content-Security-Policy-Report-Only: ${policy}\n`);
  });

  it("storageOrigin: the R2 S3 host of the account, or none", () => {
    expect(storageOrigin("acc123")).toBe("https://acc123.r2.cloudflarestorage.com");
    expect(storageOrigin("")).toBeUndefined();
    expect(storageOrigin(undefined)).toBeUndefined();
    expect(storageOrigin("evil.example/x")).toBeUndefined();
  });

  it("refuses :splat in a value: Cloudflare would put the request path there (WP-14 evaluation N-5)", () => {
    expect(refusal({ "/*": { "X-Robots-Tag": "noindex :splat" } })).toMatch(/:splat/);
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

  it("accepts only characters a URL path keeps literally, so the Worker and _headers read a pattern alike (WP-14 evaluation B-3)", () => {
    expect(() => checkHeadersOption({ "/a-b_c.d~e!$&'()+,;=@/X9/*": {} })).not.toThrow();
    for (const pattern of ["/café/*", "/caf%C3%A9/*", "/a%20b", "/</*", "/a|b", "/a^b", "/a{b}", "/a\"b", "/a`b", "/a\\b", "/a[b]"]) {
      expect(refusal({ [pattern]: {} }), pattern).toMatch(/pattern/);
    }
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

/*
 * Evaluator edge cases (WP-14 evaluation, testing-standards rule 1; written from HTTP-REQ-009, PL-04,
 * PL-05 and the WP-14 acceptance, not from the implementation):
 * - values: characters a header cannot carry (above U+00FF: `Headers` throws, so every matching
 *   response would fail) or that the Worker (Latin-1 bytes) and `_headers` (UTF-8 text) send
 *   differently (U+0080..U+00FF), and Unicode line separators;
 * - patterns: an accepted pattern must match the same requests in the Worker, which matches Hono's
 *   decoded `c.req.path`, and in Cloudflare's `_headers`, which matches the raw, percent-encoded URL
 *   pathname (workers-shared asset-worker `utils/rules-engine.ts` `generateRulesMatcher`); refusing
 *   such a pattern at build is also correct;
 * - the `_headers` file, applied as Cloudflare applies it (`attachCustomHeaders`: per matching rule in
 *   file order, unset then set, a header set twice is appended), gives `headersForPath`'s headers;
 * - the policy: scripts and styles only from the app's origin, no wildcard source but the R2 host.
 */
describe("evaluator: header values a response can carry", () => {
  it.each(["no-referrer ", "camera=() →", "default-src 'self' https://例.jp", "noindex \u{1F600}"])("refuses %j: a header cannot carry it", (value) => {
    expect(refusal({ "/*": { "Referrer-Policy": value } })).toMatch(/Referrer-Policy/);
  });

  it.each(["noindex é", "noindex\u0085"])("refuses %j: the Worker would send Latin-1 bytes, _headers UTF-8 text", (value) => {
    expect(refusal({ "/*": { "X-Robots-Tag": value } })).toMatch(/X-Robots-Tag/);
  });

  it("every value the option accepts can be set on a response", () => {
    for (const value of ["no-referrer", "default-src 'self' https://cdn.example; img-src * data:", "camera=(), geolocation=(self \"https://a.example\")", "max-age=63072000; includeSubDomains; preload"]) {
      expect(() => checkHeadersOption({ "/*": { "Content-Security-Policy": value } })).not.toThrow();
      expect(() => new Headers().set("Content-Security-Policy", value)).not.toThrow();
    }
  });
});

/** Cloudflare's `_headers` rule matching (asset-worker `generateRuleRegExp`), on the raw URL pathname. */
function cloudflareRuleMatches(url: string, rule: string): boolean {
  const escape = (s: string): string => s.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
  const source = rule.split("*").map(escape).join("(?<splat>.*)");
  return new RegExp(`^${source}$`).test(new URL(`https://app.example${url}`).pathname);
}

/** The path the Worker matches: Hono's `c.req.path` for the same URL. */
async function workerPath(url: string): Promise<string> {
  const h = new Hono();
  h.all("*", (c) => c.text(c.req.path));
  return (await h.request(url)).text();
}

describe("evaluator: a pattern matches the same requests in the Worker and in _headers", () => {
  it.each([
    ["/café/*", "/caf%C3%A9/menu"],
    ["/caf%C3%A9/*", "/caf%C3%A9/menu"],
    ["/a%20b", "/a%20b"],
    ["/docs/*", "/docs/a%20b"],
    ["/docs/*", "/docs%2Fx"],
    ["/assets/app.js", "/assets/appXjs"],
  ])("pattern %j, request %j", async (pattern, url) => {
    const option = { [pattern]: { "X-Robots-Tag": "noindex" } };
    let accepted = true;
    try {
      checkHeadersOption(option);
    } catch {
      accepted = false;
    }
    if (!accepted) return; // refusing the pattern at build is also correct
    const worker = headersForPath(await workerPath(url), option, false)["x-robots-tag"] === "noindex";
    expect(worker, "Worker vs _headers").toBe(cloudflareRuleMatches(url, pattern));
  });
});

/** Applies a `_headers` file to an empty response as Cloudflare's asset worker does. */
function applyHeadersFileAsCloudflare(file: string, url: string): Record<string, string> {
  const rules: { rule: string; set: [string, string][]; unset: string[] }[] = [];
  for (const line of file.split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      rules.push({ rule: line.trim(), set: [], unset: [] });
      continue;
    }
    const current = rules.at(-1);
    if (current === undefined) throw new Error("header line before any rule");
    const text = line.trim();
    if (text.startsWith("!")) current.unset.push(text.slice(1).trim());
    else current.set.push([text.slice(0, text.indexOf(":")).trim(), text.slice(text.indexOf(":") + 1).trim()]);
  }
  const headers = new Headers();
  const setMap = new Set<string>();
  for (const { rule, set, unset } of rules) {
    if (!cloudflareRuleMatches(url, rule)) continue;
    for (const name of unset) headers.delete(name);
    for (const [name, value] of set) {
      if (setMap.has(name.toLowerCase())) headers.append(name, value);
      else {
        headers.set(name, value);
        setMap.add(name.toLowerCase());
      }
    }
  }
  return Object.fromEntries(headers);
}

describe("evaluator: _headers as Cloudflare applies it gives the Worker's headers", () => {
  const option = {
    "/*": { "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" },
    "/docs/*": { "Referrer-Policy": "same-origin", "Content-Security-Policy": "default-src 'self' https://cdn.example" },
    "/docs/old": { "Referrer-Policy": null, "Content-Security-Policy-Report-Only": "default-src 'none'" },
    "/embed/*": { "X-Frame-Options": "SAMEORIGIN", "X-Content-Type-Options": null },
  };
  it.each([false, true])("enforced=%s", (enforced) => {
    const file = headersFile(option, enforced);
    for (const path of ["/", "/x", "/docs", "/docs/", "/docs/a", "/docs/old", "/embed/w", "/embedx"]) {
      expect(applyHeadersFileAsCloudflare(file, path), path).toEqual(headersForPath(path, option, enforced));
    }
  });
});

describe("evaluator: the default policy", () => {
  const directives = new Map(DEFAULT_CONTENT_SECURITY_POLICY.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...sources]) => [name ?? "", sources]));

  it("scripts and styles come only from the app's origin: no script-src/style-src wider than default-src 'self'", () => {
    expect(directives.get("default-src")).toEqual(["'self'"]);
    for (const name of ["script-src", "script-src-elem", "script-src-attr", "style-src", "style-src-elem", "style-src-attr", "worker-src"]) {
      const sources = directives.get(name);
      if (sources !== undefined) expect(sources, name).toEqual(["'self'"]);
    }
  });

  it("no source list allows any host: no bare *, https:, http:, blob: or unsafe keyword, and a wildcard only for the R2 host", () => {
    for (const [name, sources] of directives) {
      for (const source of sources) {
        expect(["*", "https:", "http:", "blob:", "'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "'wasm-unsafe-eval'"], `${name} ${source}`).not.toContain(source);
        if (source.includes("*")) expect(source, name).toBe("https://*.r2.cloudflarestorage.com");
      }
    }
  });
});
