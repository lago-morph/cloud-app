/**
 * `dev`'s security headers (HTTP-REQ-009, DEC-0929; WP-02 evaluation N-5): what the client server
 * sets before Vite answers, and which of the Worker's headers it sends on, including on the client
 * page that replaces the Worker's marker response.
 *
 * Edge cases: `/`, a deep path, a query string, a percent-encoded path, a path matching an app
 * pattern; `/api` paths (the Worker's own answer, nothing pre-set); the Worker's answer with a
 * route-set header, with hop-by-hop headers, and the client-page marker (its body headers dropped).
 */
import { describe, expect, it } from "vitest";
import { defaultSecurityHeaders } from "../../http/headers.js";
import { LOCAL_CLIENT_PAGE_HEADER } from "../../targets/local/client-page.js";
import { clientServerHeaders, workerHeadersToSend } from "./headers.js";

describe("clientServerHeaders", () => {
  it("is the default set for every path outside /api", () => {
    for (const url of ["/", "/notes/4?tab=a", "/src/client/main.ts", "/caf%C3%A9"]) expect(clientServerHeaders(url, undefined)).toEqual(defaultSecurityHeaders());
  });

  it("applies the app's option by the raw path, as Cloudflare's _headers does, without the query (WP-14 evaluation B-3)", () => {
    const option = { "/docs/*": { "Referrer-Policy": null }, "/embed": { "X-Frame-Options": "SAMEORIGIN" } };
    expect(clientServerHeaders("/docs/a%20b", option)).not.toHaveProperty("referrer-policy");
    expect(clientServerHeaders("/embed?x=1", option)["x-frame-options"]).toBe("SAMEORIGIN");
    expect(clientServerHeaders("/%65mbed", option)).not.toHaveProperty("x-frame-options");
  });

  it("is empty for /api paths: the Worker answers them with its own headers", () => {
    expect(clientServerHeaders("/api/hello", undefined)).toEqual({});
    expect(clientServerHeaders("/api", undefined)).toEqual({});
    expect(clientServerHeaders("/api?x", undefined)).toEqual({});
    expect(clientServerHeaders("/apix", undefined)).toEqual(defaultSecurityHeaders());
  });
});

describe("workerHeadersToSend", () => {
  const answer = {
    "content-type": "application/json",
    "content-length": "12",
    connection: "keep-alive",
    "transfer-encoding": "chunked",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "set-cookie": ["a=1", "b=2"],
  };

  it("sends every header but hop-by-hop ones", () => {
    expect(workerHeadersToSend(answer)).toEqual([
      ["content-type", "application/json"],
      ["content-length", "12"],
      ["referrer-policy", "no-referrer"],
      ["x-content-type-options", "nosniff"],
      ["set-cookie", ["a=1", "b=2"]],
    ]);
  });

  it("for the client-page marker, keeps the Worker's headers (security headers, cookies) but not the marker's body headers", () => {
    expect(workerHeadersToSend({ ...answer, [LOCAL_CLIENT_PAGE_HEADER]: "1", etag: '"x"' })).toEqual([
      ["referrer-policy", "no-referrer"],
      ["x-content-type-options", "nosniff"],
      ["set-cookie", ["a=1", "b=2"]],
    ]);
  });
});
