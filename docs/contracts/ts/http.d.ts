/**
 * HTTP and hosting (HTTP), server side. Behavior: docs/components/http.md.
 * Browser API helper: client.d.ts. Error response format: errors.d.ts and
 * contracts/http/framework.openapi.yaml.
 */
import type { Env, MiddlewareHandler } from "hono";
import type { z } from "zod";

/**
 * Zod, re-exported so app code has one validation library at the framework's pinned version
 * (PAR-112). Shared and browser code import `zod` directly, so apps depend on `zod` at exactly
 * PAR-112, and `verify` checks that the installed version matches (docs/components/check.md §2).
 */
export { z } from "zod";

/**
 * Validates the JSON request body against `schema` before the handler runs. Rejects
 * with HTTP.INVALID_INPUT or HTTP.PAYLOAD_TOO_LARGE. The parsed value is available via
 * `c.req.valid("json")`.
 */
export declare function jsonBody<T extends z.ZodType>(
  schema: T,
): MiddlewareHandler<Env, string, { in: { json: z.input<T> }; out: { json: z.output<T> } }>;

/** Validates query parameters likewise; parsed value via `c.req.valid("query")`. */
export declare function queryParams<T extends z.ZodType>(
  schema: T,
): MiddlewareHandler<Env, string, { in: { query: z.input<T> }; out: { query: z.output<T> } }>;

declare const safeHtmlBrand: unique symbol;

/**
 * HTML built by `html` (HTTP-REQ-008, DEC-0838): safe to send as a response body, and inserted
 * unescaped into another `html` template. At run time a `String` object, so `c.html()`,
 * `new Response()` and template literals take it as text.
 */
export type SafeHtml = string & { readonly [safeHtmlBrand]: true };

/** What may be interpolated into `html`. */
export type HtmlValue = string | number | bigint | boolean | null | undefined | SafeHtml | readonly HtmlValue[];

/**
 * Tagged template for HTML that server code returns (hard rule 2; HTTP-REQ-008): the template's
 * own text is markup as written; every interpolated value is escaped for HTML text and quoted
 * attribute values (`&`, `<`, `>`, `"`, `'`). An earlier `html` result is inserted as it is;
 * arrays render item by item with nothing between; `null`, `undefined` and booleans render
 * nothing. Quote every attribute value; never interpolate into `<script>` or `<style>`, an event
 * handler attribute or a URL attribute (escaping does not make those safe).
 *
 * @example c.html(html`<h1>Hello ${name}</h1><ul>${items.map((i) => html`<li>${i}</li>`)}</ul>`)
 */
export declare function html(strings: TemplateStringsArray, ...values: readonly HtmlValue[]): SafeHtml;
