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
