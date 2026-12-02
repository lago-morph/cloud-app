/**
 * `rememberedReads` (DEC-0918), from the decision's text: a GET is sent once per run and answered
 * from memory until a write to the same service (`/accounts/<id>/<service>`) or until the lock is
 * taken (`forget()`); a 5xx is not kept. Shared with `cloudflare-setup`, so a stale answer after a
 * write would change what the CLI does too. Independent test-case author, WP-13.
 */
import { describe, expect, it } from "vitest";
import { rememberedReads } from "./account-setup-run.js";
import type { ApiReply, CloudflareApi } from "./api.js";

function counting(replies: (method: string, path: string, n: number) => ApiReply = () => ({ status: 200, body: { success: true, result: [] } })): { api: CloudflareApi; sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    api: async (method, path) => {
      sent.push(`${method} ${path}`);
      return replies(method, path, sent.length);
    },
  };
}

const A = "/accounts/acc1";

describe("rememberedReads (DEC-0918)", () => {
  it("sends a GET once and answers it again from memory", async () => {
    const c = counting((_, __, n) => ({ status: 200, body: { n } }));
    const r = rememberedReads(c.api);
    const one = await r.api("GET", `${A}/r2/buckets/a`);
    const two = await r.api("GET", `${A}/r2/buckets/a`);
    expect(c.sent).toEqual([`GET ${A}/r2/buckets/a`]);
    expect(two).toEqual(one);
  });

  it("a different path or query is a different read", async () => {
    const c = counting();
    const r = rememberedReads(c.api);
    await r.api("GET", `${A}/r2/buckets/a`);
    await r.api("GET", `${A}/r2/buckets/b`);
    await r.api("GET", `${A}/tokens?per_page=50&page=1`);
    await r.api("GET", `${A}/tokens?per_page=50&page=2`);
    expect(c.sent).toHaveLength(4);
  });

  it("a write to the same service (any method but GET) makes its reads go out again", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      const c = counting();
      const r = rememberedReads(c.api);
      await r.api("GET", `${A}/r2/buckets/a`);
      await r.api("GET", `${A}/r2/buckets?per_page=100`);
      await r.api(method, `${A}/r2/buckets/a/lifecycle`, {});
      await r.api("GET", `${A}/r2/buckets/a`);
      await r.api("GET", `${A}/r2/buckets?per_page=100`);
      expect(c.sent.filter((s) => s.startsWith("GET ")), method).toHaveLength(4);
    }
  });

  it("a write to another service keeps the reads", async () => {
    const c = counting();
    const r = rememberedReads(c.api);
    await r.api("GET", `${A}/r2/buckets/a`);
    await r.api("POST", `${A}/d1/database`, { name: "x" });
    await r.api("GET", `${A}/r2/buckets/a`);
    expect(c.sent.filter((s) => s.startsWith("GET "))).toHaveLength(1);
  });

  it("a 5xx answer is not kept; a 4xx answer (e.g. 404, absent) is", async () => {
    const c = counting((_, path, n) => (path.endsWith("/flaky") && n === 1 ? { status: 503, body: null } : path.endsWith("/absent") ? { status: 404, body: null } : { status: 200, body: { success: true } }));
    const r = rememberedReads(c.api);
    expect((await r.api("GET", `${A}/workers/flaky`)).status).toBe(503);
    expect((await r.api("GET", `${A}/workers/flaky`)).status).toBe(200);
    await r.api("GET", `${A}/workers/absent`);
    await r.api("GET", `${A}/workers/absent`);
    expect(c.sent).toEqual([`GET ${A}/workers/flaky`, `GET ${A}/workers/flaky`, `GET ${A}/workers/absent`]);
  });

  it("forget() (the lock taken) sends every read again", async () => {
    const c = counting();
    const r = rememberedReads(c.api);
    await r.api("GET", `${A}/r2/buckets/a`);
    await r.api("GET", `${A}/workers/subdomain`);
    r.forget();
    await r.api("GET", `${A}/r2/buckets/a`);
    await r.api("GET", `${A}/workers/subdomain`);
    expect(c.sent).toHaveLength(4);
  });
});
