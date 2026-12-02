/**
 * The server `html` tagged template (contract: docs/contracts/ts/http.d.ts; HTTP-REQ-008,
 * DEC-0838). The template's own text is trusted markup; every interpolated value is escaped for
 * HTML text and quoted attribute values (`& < > " '`), except an earlier `html` result, which is
 * inserted as it is. Arrays are rendered item by item; `null`, `undefined` and booleans render
 * nothing. The result is a `String` object (so `c.html()`, `new Response()` and template literals
 * take it as text) recorded in a private set, so a look-alike object is escaped like any value.
 */

declare const safeHtmlBrand: unique symbol;

/** HTML built by `html`: safe to send, and inserted unescaped into another `html` template. */
export type SafeHtml = string & { readonly [safeHtmlBrand]: true };

/** What may be interpolated into `html`. */
export type HtmlValue = string | number | bigint | boolean | null | undefined | SafeHtml | readonly HtmlValue[];

const ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

const made = new WeakSet<object>();

function escapeText(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

function render(value: unknown): string {
  if (value === null || value === undefined || typeof value === "boolean") return "";
  if (Array.isArray(value)) return value.map(render).join("");
  if (typeof value === "object" && made.has(value)) return String(value);
  return escapeText(String(value));
}

/** Builds HTML from a template, escaping each interpolated value (hard rule 2). */
export function html(strings: TemplateStringsArray, ...values: readonly HtmlValue[]): SafeHtml {
  let out = strings[0] ?? "";
  for (let i = 0; i < values.length; i++) out += render(values[i]) + (strings[i + 1] ?? "");
  const result = new String(out);
  made.add(result);
  return result as unknown as SafeHtml;
}
