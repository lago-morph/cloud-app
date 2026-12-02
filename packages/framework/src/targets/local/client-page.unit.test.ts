/**
 * The local Worker sees requests on the stage's public origin (DEC-0830).
 *
 * Edge cases: no origin configured; the request already on the origin; path and query kept,
 * including percent-encoding; method, headers and body kept.
 */
import { describe, expect, it } from "vitest";
import { onPublicOrigin } from "./client-page.js";

describe("onPublicOrigin", () => {
  it("moves the request from the Worker's loopback port to the public origin, keeping path, query, method, headers and body", async () => {
    const original = new Request("http://127.0.0.1:8801/a%20b/c?x=1&y=%2F", { method: "POST", headers: { origin: "http://localhost:5173", "x-a": "1" }, body: "hello" });
    const moved = onPublicOrigin(original, "http://localhost:5173");
    expect(moved.url).toBe("http://localhost:5173/a%20b/c?x=1&y=%2F");
    expect(moved.method).toBe("POST");
    expect(moved.headers.get("origin")).toBe("http://localhost:5173");
    expect(moved.headers.get("x-a")).toBe("1");
    expect(await moved.text()).toBe("hello");
  });

  it("leaves the request as it is without an origin, or when it is already on it", () => {
    const request = new Request("http://localhost:5173/x");
    expect(onPublicOrigin(request, undefined)).toBe(request);
    expect(onPublicOrigin(request, "")).toBe(request);
    expect(onPublicOrigin(request, "http://localhost:5173")).toBe(request);
  });
});
