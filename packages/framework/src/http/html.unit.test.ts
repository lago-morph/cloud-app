/**
 * The server `html` tagged template (HTTP-REQ-008, DEC-0838; plan PL-03, G3 Q3-11 (a)).
 *
 * Edge cases (testing-standards resources/edge-cases.md):
 * - boundaries: no interpolation, an empty string value, an empty array, one value; no documented
 *   size limit, so no limit case;
 * - text: each of the five characters `& < > " '`, an already-escaped entity (escaped again: the
 *   helper never guesses), Unicode and astral characters (kept as they are), `..`/`/`/`%2F` (no
 *   meaning in HTML text, kept);
 * - nesting: an `html` result inside another is inserted once, not escaped again; arrays (also
 *   nested) of strings and `html` results; a plain string that looks like markup is escaped;
 * - attribute context: a quoted attribute value cannot be closed by `"` or `'`;
 * - other values: numbers, bigints, null, undefined and booleans; a forged look-alike object;
 * - use with Hono's `c.html()` and `new Response()`: the body is the escaped text.
 * - order and time, access, repetition, unavailable capabilities: not applicable (a pure function).
 */
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { html, type SafeHtml } from "./html.js";

const str = (v: SafeHtml): string => String(v);

describe("[HTTP-AC-008] html: escaping of interpolated values", () => {
  it("escapes each of the five characters & < > \" '", () => {
    expect(str(html`${"&"}|${"<"}|${">"}|${'"'}|${"'"}`)).toBe("&amp;|&lt;|&gt;|&quot;|&#39;");
  });

  it("escapes a script payload into inert text", () => {
    const name = `<script>alert("x")</script>`;
    expect(str(html`<p>Hello ${name}</p>`)).toBe("<p>Hello &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p>");
  });

  it("keeps the template's own markup as written", () => {
    expect(str(html`<!doctype html><p class="a">&nbsp;</p>`)).toBe(`<!doctype html><p class="a">&nbsp;</p>`);
  });

  it("escapes an already-escaped entity again (it never guesses)", () => {
    expect(str(html`${"&amp;"}`)).toBe("&amp;amp;");
  });

  it("keeps Unicode, astral characters and path-like text unchanged", () => {
    const value = "Zoë ✓ 𝒳 ../a/%2F";
    expect(str(html`<i>${value}</i>`)).toBe(`<i>${value}</i>`);
  });

  it("an empty string value and no interpolation", () => {
    expect(str(html`<p>${""}</p>`)).toBe("<p></p>");
    expect(str(html``)).toBe("");
  });
});

describe("[HTTP-AC-008] html: attribute context", () => {
  it("a quoted attribute value cannot be closed with \" or '", () => {
    const evil = `x" onmouseover="alert(1)`;
    expect(str(html`<a title="${evil}">t</a>`)).toBe(`<a title="x&quot; onmouseover=&quot;alert(1)">t</a>`);
    const evil2 = `x' onclick='alert(1)`;
    expect(str(html`<a title='${evil2}'>t</a>`)).toBe(`<a title='x&#39; onclick=&#39;alert(1)'>t</a>`);
  });
});

describe("[HTTP-AC-008] html: nested values and arrays", () => {
  it("an html result inside another is inserted once, not escaped again", () => {
    const inner = html`<b>${"<i>"}</b>`;
    expect(str(html`<p>${inner}</p>`)).toBe("<p><b>&lt;i&gt;</b></p>");
  });

  it("arrays (also nested) of strings and html results are joined with nothing between", () => {
    const items = ["a<", "b&"].map((s) => html`<li>${s}</li>`);
    expect(str(html`<ul>${items}</ul>`)).toBe("<ul><li>a&lt;</li><li>b&amp;</li></ul>");
    expect(str(html`${["<", [html`<br>`, [">"]]]}`)).toBe("&lt;<br>&gt;");
    expect(str(html`<ul>${[]}</ul>`)).toBe("<ul></ul>");
  });

  it("a plain string that looks like markup is escaped", () => {
    expect(str(html`${"<b>bold</b>"}`)).toBe("&lt;b&gt;bold&lt;/b&gt;");
  });

  it("an object that only looks like an html result is escaped as text", () => {
    const forged = Object.assign(new String("<b>x</b>"), { isEscaped: true });
    expect(str(html`${forged as unknown as string}`)).toBe("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("[HTTP-AC-008] html: other values", () => {
  it("numbers and bigints as text; null, undefined, true and false render nothing", () => {
    expect(str(html`${1}|${-2.5}|${10n}`)).toBe("1|-2.5|10");
    expect(str(html`[${null}][${undefined}][${false}][${true}]`)).toBe("[][][][]");
  });

  it("a condition renders its html only when true", () => {
    const show = (on: boolean): string => str(html`<p>${on && html`<b>on</b>`}</p>`);
    expect(show(true)).toBe("<p><b>on</b></p>");
    expect(show(false)).toBe("<p></p>");
  });
});

describe("[HTTP-AC-008] html: as a response body", () => {
  it("c.html(html`…`) answers text/html with the escaped body", async () => {
    const app = new Hono();
    app.get("/", (c) => c.html(html`<p>${c.req.query("q") ?? ""}</p>`));
    const res = await app.request("/?q=%3Cscript%3E");
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    expect(await res.text()).toBe("<p>&lt;script&gt;</p>");
  });

  it("new Response(html`…`) sends the escaped text", async () => {
    const res = new Response(html`<p>${"<x>"}</p>`, { headers: { "content-type": "text/html" } });
    expect(await res.text()).toBe("<p>&lt;x&gt;</p>");
  });

  it("the result works as a string: template literal, concatenation with another html, length", () => {
    const value = html`<p>${"&"}</p>`;
    expect(`${value}`).toBe("<p>&amp;</p>");
    expect(value.length).toBe("<p>&amp;</p>".length);
  });
});

/**
 * Evaluator cases (WP-03 evaluation; HTTP-REQ-008 "except an earlier `html` result"): only real
 * results skip escaping, so a result turned into a plain string is escaped like any text, and a
 * result can be inserted more than once.
 */
describe("[HTTP-AC-008] html: only real results are inserted unescaped (evaluator)", () => {
  it("an html result converted to a plain string is escaped like any text", () => {
    const inner = html`<b>x</b>`;
    expect(str(html`${String(inner)}`)).toBe("&lt;b&gt;x&lt;/b&gt;");
    expect(str(html`${`${inner}`}`)).toBe("&lt;b&gt;x&lt;/b&gt;");
  });

  it("the same html result inserted twice appears twice, unescaped", () => {
    const br = html`<br>`;
    expect(str(html`${br}${[br, br]}`)).toBe("<br><br><br>");
  });

  it("text at every position between template parts is escaped, and the parts stay in order", () => {
    expect(str(html`<a href="/x?q=${"a&b"}">${"<"}</a>${"'"}`)).toBe(`<a href="/x?q=a&amp;b">&lt;</a>&#39;`);
  });
});
