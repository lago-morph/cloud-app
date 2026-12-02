/**
 * The root middleware that puts the security headers on every Worker response (HTTP-REQ-009,
 * DEC-0926, DEC-0927).
 *
 * Edge cases: a JSON route, a route that set a default header itself, an error answered by the
 * error handler, the not-found answer, a response whose headers are immutable (the client page from
 * the assets binding), a redirect, an app pattern matching only some paths.
 */
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { HeadersOption } from "../core/public.js";
import { checkHeadersOption, defaultSecurityHeaders } from "./headers.js";
import { securityHeaders } from "./runtime.js";

function app(option?: HeadersOption): Hono {
  const h = new Hono();
  h.use(securityHeaders(option));
  h.get("/json", (c) => c.json({ ok: true }));
  h.get("/own", (c) => c.text("x", 200, { "Referrer-Policy": "no-referrer" }));
  h.get("/boom", () => {
    throw new Error("boom");
  });
  h.get("/frozen", () => {
    const res = Response.redirect("https://example.test/elsewhere", 302);
    expect(() => res.headers.set("x-test", "1")).toThrow();
    return res;
  });
  h.get("/moved", (c) => c.redirect("/json", 301));
  h.get("/embed/x", (c) => c.text("embed"));
  h.onError((_e, c) => c.json({ error: "x" }, 500));
  return h;
}

const DEFAULTS = defaultSecurityHeaders();
const NAMES = [...Object.keys(DEFAULTS), "x-frame-options", "content-security-policy"];

function securityOf(res: Response): Record<string, string> {
  return Object.fromEntries(NAMES.flatMap((n) => (res.headers.has(n) ? [[n, res.headers.get(n) ?? ""]] : [])));
}

describe("securityHeaders middleware", () => {
  it.each(["/json", "/boom", "/missing", "/moved", "/frozen"])("%s carries the default set", async (path) => {
    const res = await app().request(path);
    expect(securityOf(res)).toEqual(DEFAULTS);
  });

  it("keeps the status and headers of a response whose headers are immutable", async () => {
    const res = await app().request("/frozen");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://example.test/elsewhere");
  });

  it("a header the route set wins over the default", async () => {
    const res = await app().request("/own");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("applies the app's option on matching paths only", async () => {
    const h = app({ "/embed/*": { "Referrer-Policy": null, "X-Frame-Options": "SAMEORIGIN" } });
    const embed = await h.request("/embed/x");
    expect(embed.headers.has("referrer-policy")).toBe(false);
    expect(embed.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(securityOf(await h.request("/json"))).toEqual(DEFAULTS);
  });
});

// Evaluator edge cases (WP-14 evaluation): precedence of a route's header over the app's option
// on the same path (HTTP-REQ-009 "unless the route set the header itself"), and HEAD.
describe("evaluator: a header the route set wins over the app's option too", () => {
  it("the option's value or removal on the route's path does not touch the route's header", async () => {
    expect((await app({ "/own": { "Referrer-Policy": "same-origin" } }).request("/own")).headers.get("referrer-policy")).toBe("no-referrer");
    expect((await app({ "/own": { "Referrer-Policy": null } }).request("/own")).headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("an option the build accepts never turns a matching response into an error", async () => {
    for (const value of ["noindex →", "noindex \u{1F600}"]) {
      const option = { "/*": { "X-Robots-Tag": value } };
      let accepted = true;
      try {
        checkHeadersOption(option);
      } catch {
        accepted = false;
      }
      if (accepted) expect((await app(option).request("/json")).status, JSON.stringify(value)).toBe(200);
    }
  });

  it("HEAD gets the same headers as GET", async () => {
    const get = await app().request("/json");
    const head = await app().request("/json", { method: "HEAD" });
    expect(securityOf(head)).toEqual(securityOf(get));
  });
});

describe("the path the option matches", () => {
  it("is the raw URL pathname, as Cloudflare's _headers matches it, not the decoded routing path (WP-14 evaluation B-3)", async () => {
    const h = app({ "/embed/*": { "X-Frame-Options": "SAMEORIGIN" } });
    expect((await h.request("/embed/x")).headers.get("x-frame-options")).toBe("SAMEORIGIN");
    const encoded = await h.request("/%65mbed/x");
    expect(encoded.status).toBe(200);
    expect(encoded.headers.get("x-frame-options")).toBeNull();
  });
});

describe("the stage's storage origin", () => {
  it("goes into the default policy when the runtime names one (WP-14 evaluation N-1)", async () => {
    const h = new Hono();
    h.use(securityHeaders(undefined, () => "https://acc123.r2.cloudflarestorage.com"));
    h.get("/json", (c) => c.json({}));
    const policy = (await h.request("/json")).headers.get("content-security-policy-report-only") ?? "";
    expect(policy).toContain("connect-src 'self' https://acc123.r2.cloudflarestorage.com;");
  });
});
