/**
 * HTTP-AC-008 in-process through `createTestApp` (testing.d.ts): an app route that answers with
 * `c.html(html`…`)` and with `new Response(html`…`)` sends the escaped page through the full
 * framework middleware chain (request ID, no-store, forgery check). The escaping cases themselves
 * are in `src/http/html.unit.test.ts` and fuzz target F7 (DEC-0838).
 *
 * Edge cases: a value with all five characters (escaped); a quoted attribute (not closable); a
 * nested `html` result and an array of them (inserted once); an empty query (empty text). Access,
 * order, repetition and unavailable capabilities: not applicable (no capability is used).
 */
import { afterEach, describe, expect, it } from "vitest";
import { tag } from "../../../../../tests/support/tags.js";
import { defineApp, html } from "../../../src/index.js";
import { createTestApp, type TestApp } from "../../../src/testing/index.js";

const page = defineApp({
  name: "htmlsuite",
  config: {},
  secrets: [],
  tables: {},
  routes: (api) => {
    api.get("/page", (c) => {
      const name = c.req.query("name") ?? "";
      const items = name.split(",").map((i) => html`<li>${i}</li>`);
      return c.html(html`<h1 title="${name}">Hello ${name}</h1><ul>${items}</ul>`);
    });
    api.get("/raw", (c) => new Response(html`<p>${c.req.query("name") ?? ""}</p>`, { headers: { "content-type": "text/html; charset=utf-8" } }));
  },
});

let app: TestApp | undefined;
afterEach(async () => {
  await app?.dispose();
  app = undefined;
});

describe("HTTP-AC-008 escaped HTML from server code (in-process)", () => {
  it(tag("HTTP-AC-008", "c.html(html`…`) answers 200 text/html with every interpolated value escaped, nested html inserted once"), async () => {
    app = await createTestApp(page);
    const evil = `<script>alert("x")</script>&'`;
    const res = await app.request(`/api/page?name=${encodeURIComponent(evil)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    const esc = "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;";
    expect(await res.text()).toBe(`<h1 title="${esc}">Hello ${esc}</h1><ul><li>${esc}</li></ul>`);
  });

  it(tag("HTTP-AC-008", "new Response(html`…`) sends the escaped text; an empty value renders empty"), async () => {
    app = await createTestApp(page);
    const res = await app.request(`/api/raw?name=${encodeURIComponent('"><img src=x>')}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<p>&quot;&gt;&lt;img src=x&gt;</p>");
    const empty = await app.request("/api/raw");
    expect(await empty.text()).toBe("<p></p>");
  });
});
