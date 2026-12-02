/**
 * The root middleware that puts the security headers on every Worker response (HTTP-REQ-011,
 * DEC-0926, DEC-0927).
 *
 * Edge cases: a JSON route, a route that set a default header itself, an error answered by the
 * error handler, the not-found answer, a response whose headers are immutable (the client page from
 * the assets binding), a redirect, an app pattern matching only some paths.
 */
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { HeadersOption } from "../core/public.js";
import { defaultSecurityHeaders } from "./headers.js";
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
