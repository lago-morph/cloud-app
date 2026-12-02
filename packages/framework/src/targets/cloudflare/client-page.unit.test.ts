/**
 * The client page from the assets binding (DEC-0831) loses the security headers the assets layer
 * attached for `/` (its `_headers` rule), so the Worker's middleware sets the deep link's own
 * headers (HTTP-REQ-009; WP-14 evaluation B-2). Other headers of the asset are kept.
 */
import { describe, expect, it } from "vitest";
import { BINDINGS, workerClientPage, workerStorageOrigin } from "./bindings.js";

describe("workerClientPage", () => {
  it("drops the adjustable security headers of the asset response and keeps the rest", async () => {
    const asset = new Response("<p>page</p>", {
      headers: {
        "content-type": "text/html",
        etag: '"x"',
        "content-security-policy-report-only": "default-src 'self'",
        "referrer-policy": "strict-origin-when-cross-origin",
        "x-content-type-options": "nosniff",
        "x-robots-tag": "noindex",
      },
    });
    const seen: string[] = [];
    const env = { [BINDINGS.assets]: { fetch: async (r: Request) => (seen.push(new URL(r.url).pathname), asset) } };
    const page = await workerClientPage(env, new Request("https://app.example/embed/deep"));
    expect(seen).toEqual(["/"]);
    expect(page?.status).toBe(200);
    expect(await page?.text()).toBe("<p>page</p>");
    expect(Object.fromEntries(page?.headers ?? [])).toEqual({ "content-type": "text/html", etag: '"x"' });
  });
});

describe("workerStorageOrigin", () => {
  it("is the account's R2 host from FRAMEWORK_R2_ACCOUNT_ID, or none", () => {
    expect(workerStorageOrigin({ [BINDINGS.r2AccountId]: "acc123" })).toBe("https://acc123.r2.cloudflarestorage.com");
    expect(workerStorageOrigin({})).toBeUndefined();
  });
});
