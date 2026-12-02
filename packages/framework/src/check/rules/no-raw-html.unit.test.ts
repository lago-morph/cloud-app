import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCheckApp, forFile, rulesFor, type CheckApp } from "../harness.js";
import type { CheckDiagnostic } from "../engine.js";

const FILES: Record<string, string> = {
  "src/client/inner.ts": `export function show(t: HTMLElement, s: string): void {\n  t.innerHTML = s;\n}\n`,
  "src/client/outer.ts": `export function show(t: HTMLElement, s: string): void {\n  t.outerHTML += s;\n}\n`,
  "src/client/adjacent.ts": `export function add(t: HTMLElement, s: string): void {\n  t.insertAdjacentHTML("beforeend", s);\n}\n`,
  "src/client/write.ts": `export const w = (s: string): void => document.write(s);\n`,
  "src/client/fragment.ts": `export const f = (s: string): DocumentFragment => document.createRange().createContextualFragment(s);\n`,
  "src/client/react-danger.tsx": `declare global { namespace JSX { interface IntrinsicElements { div: { dangerouslySetInnerHTML?: { __html: string } } } } }\nexport const v = (s: string): unknown => <div dangerouslySetInnerHTML={{ __html: s }} />;\n`,
  "src/client/ok.ts": `export function show(t: HTMLElement, s: string): void {\n  t.textContent = s;\n  const read = t.innerHTML;\n  t.replaceChildren(document.createTextNode(read));\n}\n`,
  "src/server/server-html.ts": `export const page = (o: { innerHTML: string }): void => { o.innerHTML = "<p>x</p>"; };\n`,
};

describe("[CHECK-AC-001] raw-HTML sinks in browser code (no-raw-html)", () => {
  let app: CheckApp;
  let diagnostics: CheckDiagnostic[];

  beforeAll(async () => {
    app = await createCheckApp(FILES);
    diagnostics = await app.lint();
  }, 120_000);

  afterAll(async () => {
    await app.dispose();
  });

  const rejects: [string, RegExp][] = [
    ["src/client/inner.ts", /innerHTML/],
    ["src/client/outer.ts", /outerHTML/],
    ["src/client/adjacent.ts", /insertAdjacentHTML/],
    ["src/client/write.ts", /document\.write|write/],
    ["src/client/fragment.ts", /createContextualFragment/],
    ["src/client/react-danger.tsx", /dangerouslySetInnerHTML/],
  ];

  for (const [file, construct] of rejects) {
    it(`rejects ${file}`, () => {
      const found = forFile(diagnostics, file).filter((d) => d.rule === "prototype-framework/no-raw-html");
      expect(found.length, JSON.stringify(forFile(diagnostics, file))).toBeGreaterThan(0);
      expect(found.some((d) => construct.test(d.message)), JSON.stringify(found)).toBe(true);
    });
  }

  it("accepts text insertion and reading innerHTML", () => {
    expect(forFile(diagnostics, "src/client/ok.ts")).toEqual([]);
  });

  it("DOM sinks are judged in browser code only", () => {
    expect(rulesFor(diagnostics, "src/server/server-html.ts")).not.toContain("no-raw-html");
  });
});

const FW = "@lago-morph/prototype-framework";
const ROUTE = (body: string, imports = ""): string =>
  `import type { Hono } from "hono";\n${imports}export function routes(api: Hono): void {\n${body}\n}\n`;

/**
 * Server code (plan PL-03, G3 Q3-11 (a), DEC-0839): HTML built by concatenation or by an
 * interpolating template without the framework's `html` tag.
 * Edge cases: a template and a concatenation that look like markup, anywhere in server code (a
 * helper function's return value included); a body passed to `c.html()` or to an HTML
 * `new Response()` that shows no markup (variables only), also through a `const`; `String.raw` and
 * an app's own tag; `+=` building a page. Allowed: the framework's `html` (also renamed on import,
 * nested, in arrays), static HTML with no interpolation, interpolating text that is not markup
 * (`value <${x}>`, `a < b`), and the same templates in test code (not judged). Shared code has
 * its own suite below (DEC-0842).
 */
const SERVER_FILES: Record<string, string> = {
  "src/server/concat.ts": ROUTE(`  api.get("/", (c) => c.html("<p>Hello " + (c.req.query("q") ?? "") + "</p>"));`),
  "src/server/template.ts": ROUTE(`  api.get("/", (c) => c.html(\`<p>Hello \${c.req.query("q") ?? ""}</p>\`));`),
  "src/server/helper-fn.ts": `export function card(name: string): string {\n  return \`<div class="card">\${name}</div>\`;\n}\n`,
  "src/server/response.ts": `export const page = (name: string): Response => new Response(\`<h1>\${name}</h1>\`, { headers: { "content-type": "text/html" } });\n`,
  "src/server/no-markup.ts": ROUTE(`  api.get("/", (c) => {\n    const head = c.req.query("h") ?? "";\n    const body = c.req.query("b") ?? "";\n    const page = head + body;\n    return c.html(page);\n  });`),
  "src/server/no-markup-response.ts": `export const page = (a: string, b: string): Response => new Response(\`\${a}\${b}\`, { headers: { "Content-Type": "text/html; charset=utf-8" } });\n`,
  "src/server/string-raw.ts": ROUTE(`  api.get("/", (c) => c.html(String.raw\`<p>\${c.req.query("q") ?? ""}</p>\`));`),
  "src/server/own-tag.ts": `const tag = (s: TemplateStringsArray, ...v: unknown[]): string => s.reduce((a, p, i) => a + p + String(v[i] ?? ""), "");\nexport const page = (name: string): string => tag\`<p>\${name}</p>\`;\n`,
  "src/server/plus-assign.ts": `export function list(items: readonly string[]): string {\n  let out = "<ul>";\n  for (const i of items) out += "<li>" + i + "</li>";\n  return out + "</ul>";\n}\n`,
  "src/server/html-ok.ts": ROUTE(
    `  api.get("/", (c) => {\n    const name = c.req.query("q") ?? "";\n    const items = [name, "b"].map((i) => html\`<li>\${i}</li>\`);\n    return c.html(html\`<!doctype html><h1 title="\${name}">\${name}</h1><ul>\${items}</ul>\${h\`<p>\${name}</p>\`}\`);\n  });\n  api.get("/r", (c) => new Response(html\`<p>\${c.req.query("q") ?? ""}</p>\`, { headers: { "content-type": "text/html" } }));\n  api.get("/s", (c) => c.html("<p>static</p>"));\n  api.get("/t", (c) => c.html(\`<p>static</p>\`));`,
    `import { html } from "${FW}";\nimport { html as h } from "${FW}";\n`,
  ),
  "src/server/text-ok.ts": ROUTE(`  api.get("/", (c) => {\n    const x = c.req.query("x") ?? "";\n    const n = Number(x) + 1;\n    c.header("x-note", \`value <\${x}>\`);\n    return c.text(\`a < b and \${x} saved as note \${String(n)}\`);\n  });`),
  "tests/html.test.ts": `import { expect, it } from "vitest";\nit("x", () => { const n = "a"; expect(\`<p>\${n}</p>\`).toBe("<p>" + n + "</p>"); });\n`,
};

describe("[CHECK-AC-001] HTML built without the html helper in server code (no-raw-html)", () => {
  let app: CheckApp;
  let diagnostics: CheckDiagnostic[];

  beforeAll(async () => {
    app = await createCheckApp(SERVER_FILES);
    diagnostics = await app.lint();
  }, 120_000);

  afterAll(async () => {
    await app.dispose();
  });

  const rule = "prototype-framework/no-raw-html";
  const rejects: [string, RegExp][] = [
    ["src/server/concat.ts", /concatenation/],
    ["src/server/template.ts", /template/],
    ["src/server/helper-fn.ts", /template/],
    ["src/server/response.ts", /template/],
    ["src/server/no-markup.ts", /concatenation/],
    ["src/server/no-markup-response.ts", /template/],
    ["src/server/string-raw.ts", /String\.raw/],
    ["src/server/own-tag.ts", /tag/],
    ["src/server/plus-assign.ts", /concatenation/],
  ];

  for (const [file, how] of rejects) {
    it(`rejects ${file}`, () => {
      const found = forFile(diagnostics, file).filter((d) => d.rule === rule);
      expect(found.length, JSON.stringify(forFile(diagnostics, file))).toBeGreaterThan(0);
      expect(found.some((d) => how.test(d.message)), JSON.stringify(found)).toBe(true);
    });
  }

  it("the server diagnostic names the html helper, the risk and pages-and-headers.md", () => {
    const found = forFile(diagnostics, "src/server/template.ts").filter((d) => d.rule === rule);
    expect(found.map((d) => d.message).join("\n")).toMatch(/\bhtml\b.*tagged template/);
    expect(found.map((d) => d.message).join("\n")).toMatch(/not escaped/);
    expect(found.map((d) => d.message).join("\n")).toMatch(/pages-and-headers\.md/);
  });

  it("reports one diagnostic per construct (a body passed through a const is not reported twice)", () => {
    expect(forFile(diagnostics, "src/server/template.ts").filter((d) => d.rule === rule)).toHaveLength(1);
    expect(forFile(diagnostics, "src/server/concat.ts").filter((d) => d.rule === rule)).toHaveLength(1);
    expect(forFile(diagnostics, "src/server/no-markup.ts").filter((d) => d.rule === rule)).toHaveLength(1);
  });

  for (const file of ["src/server/html-ok.ts", "src/server/text-ok.ts", "tests/html.test.ts"]) {
    it(`accepts ${file}`, () => {
      expect(forFile(diagnostics, file), JSON.stringify(forFile(diagnostics, file))).toEqual([]);
    });
  }
});

/**
 * Evaluator cases (WP-03 evaluation, testing-standards rule 1; plan PL-03, DEC-0839), written from
 * the criterion, not the implementation. Edge cases:
 * - a local function named `html` is not the framework's helper (it escapes nothing): rejected;
 * - `hono/html`'s `html` tag (it has a `raw()` escape hatch, DEC-0838 "Not chosen"): rejected;
 * - the list idiom `"<ul>" + items.map((i) => `<li>${i}</li>`).join("") + "</ul>"`: rejected;
 * - `src/app.ts` is server code by path (CHECK-REQ-001): an untagged page there is rejected;
 * - a `c.html()` body without markup reached through `?:`, `??` and `as` (DEC-0839 (2)): rejected;
 * - allowed: the framework's `html` reached through a namespace import, an `html` result held in
 *   a `const` and passed to `c.html()`, and a JSON message template with no markup.
 */
const EVAL_FILES: Record<string, string> = {
  "src/server/fake-html.ts": `const html = (s: TemplateStringsArray, ...v: unknown[]): string => s.reduce((a, p, i) => a + p + String(v[i] ?? ""), "");\nexport const page = (name: string): string => html\`<p>\${name}</p>\`;\n`,
  "src/server/hono-html.ts": `import { html } from "hono/html";\nexport const page = (name: string): unknown => html\`<p>\${name}</p>\`;\n`,
  "src/server/map-join.ts": `export const list = (items: readonly string[]): string => "<ul>" + items.map((i) => \`<li>\${i}</li>\`).join("") + "</ul>";\n`,
  "src/app.ts": `import { defineApp } from "${FW}";\nexport const app = defineApp({\n  name: "evalapp",\n  routes: (api) => {\n    api.get("/p", (c) => c.html(\`<p>\${c.req.query("q") ?? ""}</p>\`));\n  },\n});\n`,
  "src/server/no-markup-cond.ts": ROUTE(
    `  api.get("/a", (c) => {\n    const a = c.req.query("a") ?? "";\n    const b = c.req.query("b") ?? "";\n    return c.html(a.length > 0 ? a + b : "none");\n  });\n  api.get("/b", (c) => c.html(c.req.query("a") ?? \`\${c.req.query("b") ?? ""}!\`));\n  api.get("/c", (c) => {\n    const page = (c.req.query("a") ?? "") + (c.req.query("b") ?? "");\n    return c.html(page as string);\n  });`,
  ),
  "src/server/html-namespace-ok.ts": ROUTE(
    `  api.get("/", (c) => {\n    const page = fw.html\`<p>\${c.req.query("q") ?? ""}</p>\`;\n    return c.html(page);\n  });\n  api.get("/j", (c) => c.json({ message: \`saved \${c.req.query("q") ?? ""}\` }));`,
    `import * as fw from "${FW}";\n`,
  ),
};

describe("[CHECK-AC-001] no-raw-html server code: evaluator edge cases (DEC-0839)", () => {
  let app: CheckApp;
  let diagnostics: CheckDiagnostic[];

  beforeAll(async () => {
    app = await createCheckApp(EVAL_FILES);
    diagnostics = await app.lint();
  }, 120_000);

  afterAll(async () => {
    await app.dispose();
  });

  const rule = "prototype-framework/no-raw-html";
  const raw = (file: string): CheckDiagnostic[] => forFile(diagnostics, file).filter((d) => d.rule === rule);

  for (const [file, how] of [
    ["src/server/fake-html.ts", /tag other than the framework's html/],
    ["src/server/hono-html.ts", /tag other than the framework's html/],
    ["src/server/map-join.ts", /template|concatenation/],
    ["src/app.ts", /template/],
  ] as const) {
    it(`rejects ${file}`, () => {
      const found = raw(file);
      expect(found.length, JSON.stringify(forFile(diagnostics, file))).toBeGreaterThan(0);
      expect(found.some((d) => how.test(d.message)), JSON.stringify(found)).toBe(true);
    });
  }

  it("rejects c.html() bodies without markup reached through ?:, ?? and as (one report each)", () => {
    const found = raw("src/server/no-markup-cond.ts");
    expect(found, JSON.stringify(found)).toHaveLength(3);
  });

  it("accepts the framework's html through a namespace import, held in a const, and a JSON message template", () => {
    const file = "src/server/html-namespace-ok.ts";
    expect(forFile(diagnostics, file), JSON.stringify(forFile(diagnostics, file))).toEqual([]);
  });
});

/**
 * Shared code (WP-03 evaluation N-2, DEC-0842): browser code may value-import shared code
 * (DEC-0840), shared code cannot import the framework's `html` helper, and the browser cannot
 * insert HTML, so markup built from values in shared code has no safe use. The markup half of the
 * server rule applies there (the `c.html()` / `new Response()` half cannot occur in shared code).
 * Edge cases: an untagged template, a concatenation, `String.raw` and an own tag that show markup
 * (rejected; the message names shared code and what to do instead); the `.map()` list idiom;
 * one report per construct. Allowed: static markup with no value, text that is not markup
 * (`value <${x}>`, `a < b`), a message template and a function returning data.
 */
const SHARED_FILES: Record<string, string> = {
  "src/shared/card.ts": `export const card = (name: string): string => \`<div>\${name}</div>\`;\n`,
  "src/shared/concat.ts": `export const row = (name: string): string => "<tr><td>" + name + "</td></tr>";\n`,
  "src/shared/string-raw.ts": `export const p = (name: string): string => String.raw\`<p>\${name}</p>\`;\n`,
  "src/shared/own-tag.ts": `const tag = (s: TemplateStringsArray, ...v: unknown[]): string => s.reduce((a, p, i) => a + p + String(v[i] ?? ""), "");\nexport const p = (name: string): string => tag\`<p>\${name}</p>\`;\n`,
  "src/shared/map-join.ts": `export const list = (items: readonly string[]): string => "<ul>" + items.map((i) => \`<li>\${i}</li>\`).join("") + "</ul>";\n`,
  "src/shared/ok.ts": `export const EMPTY = "<p>none</p>";\nexport const STATIC = \`<p>static</p>\`;\nexport const note = (x: string): string => \`value <\${x}> and a < b\`;\nexport const message = (n: number): string => \`saved \${String(n)} notes\`;\nexport const card = (name: string): { readonly title: string } => ({ title: name.trim() });\n`,
};

describe("[CHECK-AC-001] HTML built in shared code (no-raw-html, DEC-0842)", () => {
  let app: CheckApp;
  let diagnostics: CheckDiagnostic[];

  beforeAll(async () => {
    app = await createCheckApp(SHARED_FILES);
    diagnostics = await app.lint();
  }, 120_000);

  afterAll(async () => {
    await app.dispose();
  });

  const rule = "prototype-framework/no-raw-html";
  const raw = (file: string): CheckDiagnostic[] => forFile(diagnostics, file).filter((d) => d.rule === rule);

  for (const [file, how] of [
    ["src/shared/card.ts", /template/],
    ["src/shared/concat.ts", /concatenation/],
    ["src/shared/string-raw.ts", /String\.raw/],
    ["src/shared/own-tag.ts", /tag/],
    ["src/shared/map-join.ts", /template|concatenation/],
  ] as const) {
    it(`rejects ${file}`, () => {
      const found = raw(file);
      expect(found.length, JSON.stringify(forFile(diagnostics, file))).toBeGreaterThan(0);
      expect(found.some((d) => how.test(d.message)), JSON.stringify(found)).toBe(true);
    });
  }

  it("the shared diagnostic says values are not escaped, to return the data, and to build the HTML in server code with html or in the browser with textContent", () => {
    const text = raw("src/shared/card.ts").map((d) => d.message).join("\n");
    expect(text).toMatch(/shared code/);
    expect(text).toMatch(/not escaped/);
    expect(text).toMatch(/return the data/);
    expect(text).toMatch(/server code.*\bhtml\b.*tagged template/);
    expect(text).toMatch(/textContent/);
    expect(text).toMatch(/pages-and-headers\.md/);
  });

  it("reports one diagnostic per construct", () => {
    expect(raw("src/shared/card.ts")).toHaveLength(1);
    expect(raw("src/shared/concat.ts")).toHaveLength(1);
  });

  it("accepts static markup, text that is not markup, a message template and a function returning data", () => {
    expect(forFile(diagnostics, "src/shared/ok.ts"), JSON.stringify(forFile(diagnostics, "src/shared/ok.ts"))).toEqual([]);
  });
});

/**
 * Evaluator cases for shared code (ca-cvw.39 evaluation, testing-standards rule 1; DEC-0842),
 * written from the criterion ("a concatenation or interpolating template, untagged or with any
 * tag, whose own text shows markup fails; static markup with no value, and text that is not
 * markup, pass"), not the implementation. Edge cases:
 * - rejected: nested templates (the outer and the inner each report once); markup only after the
 *   value (`name + "</p>"`); upper-case tags; an HTML comment; a markup template nested inside a
 *   non-markup template; a local function named `html` (not the framework's); a file in a
 *   sub-folder of `src/shared`; `+=` with a markup concatenation on its right; a concatenation
 *   whose dynamic part is a template; the framework's `html` imported into shared code fails
 *   `verify` too (through `allowed-imports`), so shared code has no way to opt out;
 * - accepted (false positives that would block legitimate shared code): comparisons and shifts in
 *   code; generics in type positions; a template literal type that holds markup; regex literals
 *   and a `RegExp` built from a template (a tag-stripping helper); an escaping helper; a static
 *   concatenation of literals; inequality text (`${lo} <= x < ${hi}`); a "less than N units"
 *   label (`<${n}ms`), whose `<` and `ms` are separate text pieces around a value, not a tag;
 * - not applicable: boundaries, Unicode, order/time, access, repetition (a static rule over one
 *   file has no such inputs; case is covered by the upper-case tag); `c.html()`/`new Response()`
 *   cannot occur in shared code (DEC-0842);
 * - documented limits, not tested as rejections: `.join()` of a literal array, `.concat()`, a
 *   `let` built up step by step, a function's return value, and a tag name given as a value
 *   (`<${t}>${x}</${t}>`) (DEC-0839 known limits; see the ca-cvw.39 evaluation).
 */
const SHARED_EVAL_FILES: Record<string, string> = {
  "src/shared/nested.ts": `export const list = (items: readonly string[]): string =>\n  \`<ul>\${items.map((i) => \`<li>\${i}</li>\`).join("")}</ul>\`;\n`,
  "src/shared/close-only.ts": `export const end = (name: string): string => name + "</p>";\n`,
  "src/shared/upper.ts": `export const box = (x: string): string => \`<DIV CLASS="x">\${x}</DIV>\`;\n`,
  "src/shared/comment.ts": `export const note = (x: string): string => \`<!-- \${x} -->\`;\n`,
  "src/shared/wrapped.ts": `export const msg = (x: string): string => \`note: \${\`<b>\${x}</b>\`}\`;\n`,
  "src/shared/fake-html.ts": `const html = (s: TemplateStringsArray, ...v: unknown[]): string => s.reduce((a, p, i) => a + p + String(v[i] ?? ""), "");\nexport const p = (name: string): string => html\`<p>\${name}</p>\`;\n`,
  "src/shared/ui/deep/card.ts": `export const card = (name: string): string => \`<section>\${name}</section>\`;\n`,
  "src/shared/plus-eq.ts": `export const rows = (items: readonly string[]): string => {\n  let out = "";\n  for (const i of items) out += "<li>" + i + "</li>";\n  return out;\n};\n`,
  "src/shared/concat-template.ts": `export const cell = (n: number): string => "<td>" + \`\${n.toFixed(2)}\` + "</td>";\n`,
  "src/shared/fw-html.ts": `import { html } from "${FW}";\nexport const p = (x: string): unknown => html\`<p>\${x}</p>\`;\n`,
  "src/shared/ok-code.ts": [
    `export const between = (a: number, lo: number, hi: number): boolean => (lo < a && a < hi) || a <= lo || a >= hi || a > 0;`,
    `export const shifted = (a: number, b: number): number => (a << b) + (a >> b) + (a >>> b);`,
    `export function first<T extends Record<string, unknown>>(xs: Array<T>): T | undefined {\n  const m = new Map<string, Array<T>>();\n  m.set("k", xs);\n  return xs[0];\n}`,
    `export type Tagged<T extends string> = \`<b>\${T}</b>\`;`,
    `export const strip = (s: string, tag: string): string => s.replace(new RegExp(\`</?\${tag}\\\\b[^>]*>\`, "gi"), "").replace(/<[^>]*>/g, "");`,
    `export const escapeText = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");`,
    `export const STATIC = "<p>" + "none" + "</p>";`,
    `export const range = (lo: number, hi: number): string => \`\${String(lo)} <= x < \${String(hi)}\`;`,
    "",
  ].join("\n"),
  "src/shared/ok-units.ts": `export const latency = (n: number): string => \`<\${String(n)}ms\`;\n`,
};

describe("[CHECK-AC-001] no-raw-html shared code: evaluator edge cases (DEC-0842)", () => {
  let app: CheckApp;
  let diagnostics: CheckDiagnostic[];

  beforeAll(async () => {
    app = await createCheckApp(SHARED_EVAL_FILES);
    diagnostics = await app.lint();
  }, 120_000);

  afterAll(async () => {
    await app.dispose();
  });

  const rule = "prototype-framework/no-raw-html";
  const raw = (file: string): CheckDiagnostic[] => forFile(diagnostics, file).filter((d) => d.rule === rule);

  for (const [file, how, count] of [
    ["src/shared/nested.ts", /template/, 2],
    ["src/shared/close-only.ts", /concatenation/, 1],
    ["src/shared/upper.ts", /template/, 1],
    ["src/shared/comment.ts", /template/, 1],
    ["src/shared/wrapped.ts", /template/, 1],
    ["src/shared/fake-html.ts", /tag other than the framework's html/, 1],
    ["src/shared/ui/deep/card.ts", /template/, 1],
    ["src/shared/plus-eq.ts", /concatenation/, 1],
    ["src/shared/concat-template.ts", /concatenation/, 1],
  ] as const) {
    it(`rejects ${file} (${String(count)} report${count === 1 ? "" : "s"}, naming shared code)`, () => {
      const found = raw(file);
      expect(found, JSON.stringify(forFile(diagnostics, file))).toHaveLength(count);
      expect(found.every((d) => how.test(d.message) && /in shared code/.test(d.message)), JSON.stringify(found)).toBe(true);
    });
  }

  it("the framework's html imported into shared code still fails verify (allowed-imports), so shared code cannot opt out", () => {
    const rules = forFile(diagnostics, "src/shared/fw-html.ts").map((d) => d.rule);
    expect(rules, JSON.stringify(rules)).toContain("prototype-framework/allowed-imports");
  });

  it("accepts comparisons, shifts, generics, a template literal type, regexes, an escaping helper, static concatenation and inequality text", () => {
    const file = "src/shared/ok-code.ts";
    expect(forFile(diagnostics, file), JSON.stringify(forFile(diagnostics, file))).toEqual([]);
  });

  it("accepts a less-than label around a value (`<${n}ms`): the text pieces on either side of a value are not one tag", () => {
    const file = "src/shared/ok-units.ts";
    expect(forFile(diagnostics, file), JSON.stringify(forFile(diagnostics, file))).toEqual([]);
  });
});

/**
 * Re-evaluation cases (ca-cvw.39, after the F1 fix "each inserted value is read as a space",
 * DEC-0842): the space must not hide markup split around a value, in server or shared code.
 * - rejected: an attribute value inserted after the tag name with or without a space
 *   (`<div ${a}>`, `<input${a}>`), the same by concatenation (`"<div " + a + ">"`,
 *   `"<input" + a + ">"`), and markup in the last text piece after a value;
 * - accepted: a less-than label built by concatenation (`"<" + n + "ms"`), which the old
 *   glued reading took as the tag `<ms`;
 * - not asserted: a tag name given as a value (`<${t}>`), a documented limit (DEC-0839, DEC-0842).
 */
const SPLIT = (where: "server" | "shared"): Record<string, string> => ({
  [`src/${where}/split-tpl-space.ts`]: `export const d = (a: string, x: string): string => \`<div \${a}>\${x}\`;\n`,
  [`src/${where}/split-tpl-glued.ts`]: `export const i = (a: string): string => \`<input\${a}>\`;\n`,
  [`src/${where}/split-cat-space.ts`]: `export const d = (a: string): string => "<div " + a + ">";\n`,
  [`src/${where}/split-cat-glued.ts`]: `export const i = (a: string): string => "<input" + a + ">";\n`,
  [`src/${where}/split-tail.ts`]: `export const t = (x: string): string => \`\${x}<br>\`;\n`,
  [`src/${where}/ok-cat-units.ts`]: `export const latency = (n: number): string => "<" + String(n) + "ms";\n`,
});

describe("[CHECK-AC-001] no-raw-html: markup split around a value is still rejected (re-evaluation, DEC-0842)", () => {
  let app: CheckApp;
  let diagnostics: CheckDiagnostic[];

  beforeAll(async () => {
    app = await createCheckApp({ ...SPLIT("server"), ...SPLIT("shared") });
    diagnostics = await app.lint();
  }, 120_000);

  afterAll(async () => {
    await app.dispose();
  });

  const rule = "prototype-framework/no-raw-html";
  const raw = (file: string): CheckDiagnostic[] => forFile(diagnostics, file).filter((d) => d.rule === rule);

  for (const where of ["server", "shared"] as const) {
    for (const name of ["split-tpl-space", "split-tpl-glued", "split-cat-space", "split-cat-glued", "split-tail"]) {
      const file = `src/${where}/${name}.ts`;
      it(`rejects ${file} (one report)`, () => {
        expect(raw(file), JSON.stringify(forFile(diagnostics, file))).toHaveLength(1);
      });
    }
    it(`accepts src/${where}/ok-cat-units.ts ("<" + n + "ms" is not the tag <ms)`, () => {
      const file = `src/${where}/ok-cat-units.ts`;
      expect(raw(file), JSON.stringify(forFile(diagnostics, file))).toEqual([]);
    });
  }
});
