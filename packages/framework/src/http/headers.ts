/**
 * Default security headers and the app's `headers` option (HTTP-REQ-009, http.md §2 "Security
 * headers"; plan PL-04, PL-05; DEC-0926, DEC-0927, DEC-0928). One computation serves every place a
 * response leaves: the Worker's root middleware (`runtime.ts`), the Cloudflare `_headers` file the
 * build writes for static assets and the shell, and `dev`'s client server.
 * Workers-compatible: no Node APIs.
 */
import { FrameworkError } from "../core/errors.js";
import type { HeadersOption } from "../core/public.js";
import { matchesPathPattern } from "./fallback.js";

/**
 * THE SWITCH (DEC-0926, owner G3 Q3-16 (b)): `false` sends the default policy as
 * `Content-Security-Policy-Report-Only` and no `X-Frame-Options`; `true` enforces both. 0.2.0-rc03
 * ships `false`; a later 0.2.0 candidate turns it on, before the final.
 */
export const DEFAULT_CSP_ENFORCED = false;

/**
 * The default policy: the app's own origin only, plus the stage's storage origin when it has one
 * (on Cloudflare its own account's R2 host, where the framework's file transfers go: `uploadFile`
 * connects there, a download URL may be an image or media source); `data:` images; no plugins; no
 * framing (`frame-ancestors 'none'`).
 */
export function contentSecurityPolicy(storage: string | undefined): string {
  const store = storage === undefined ? "" : ` ${storage}`;
  return `default-src 'self'; connect-src 'self'${store}; img-src 'self' data:${store}; media-src 'self'${store}; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`;
}

/** The default policy of a stage without a storage origin (locally, file transfers are same-origin). */
export const DEFAULT_CONTENT_SECURITY_POLICY = contentSecurityPolicy(undefined);

/**
 * The storage origin of a Cloudflare stage: the R2 S3 host of its account (FILES tickets address
 * `https://<account>.r2.cloudflarestorage.com`); undefined without a well-formed account ID.
 */
export function storageOrigin(accountId: string | undefined): string | undefined {
  return accountId !== undefined && /^[A-Za-z0-9]+$/.test(accountId) ? `https://${accountId}.r2.cloudflarestorage.com` : undefined;
}

/** Cloudflare's `_headers` limit is 100 rules; the default rule takes one (PAR-540). */
export const MAX_HEADER_PATTERNS = 99;

/** Cloudflare's `_headers` limit on one line, indentation included. */
const MAX_LINE = 2000;

const CSP = "content-security-policy";
const CSP_REPORT_ONLY = "content-security-policy-report-only";

/** The headers the `headers` option may set or remove, in their written form. */
export const ADJUSTABLE_HEADERS: readonly string[] = Object.freeze([
  "Content-Security-Policy",
  "Content-Security-Policy-Report-Only",
  "X-Frame-Options",
  "X-Content-Type-Options",
  "Referrer-Policy",
  "Permissions-Policy",
  "Strict-Transport-Security",
  "Cross-Origin-Opener-Policy",
  "Cross-Origin-Embedder-Policy",
  "Cross-Origin-Resource-Policy",
  "X-Robots-Tag",
]);

const CANONICAL = new Map(ADJUSTABLE_HEADERS.map((name) => [name.toLowerCase(), name]));

/** Headers the option refuses by name, with the reason. */
const FORBIDDEN: readonly [RegExp, string][] = [
  [/^set-cookie$/, "the framework's session is the only cookie it sets on pages and files"],
  [/^cache-control$/, "the framework sets caching itself (HTTP-REQ-005 on API responses, Cloudflare's default on files)"],
  [/^(content-type|content-length|content-encoding|transfer-encoding|location|vary|etag)$/, "it describes the response body or its routing, which the route or the file decides"],
  [/^access-control-/, "the client and the API share one origin; the framework sends no CORS headers (DEC-0006)"],
];

function misconfigured(message: string): FrameworkError {
  return new FrameworkError("CORE.MISCONFIGURED", `defineApp's headers option: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * An exact path, or a prefix ending in `/*`, made only of characters a URL path keeps literally
 * (ASCII letters, digits and `-._~!$&'()+,;=@/`): the Worker matches the raw URL pathname and
 * Cloudflare's `_headers` does too, so both read the pattern alike (WP-14 evaluation B-3).
 */
function validPattern(pattern: string): boolean {
  const body = pattern.endsWith("/*") ? pattern.slice(0, -1) : pattern;
  return /^\/[A-Za-z0-9\-._~!$&'()+,;=@/]*$/.test(body);
}

/**
 * A value a response header carries unchanged on every target: visible ASCII and inner spaces, no
 * leading or trailing space (WP-14 evaluation B-1). `Headers` refuses characters above U+00FF, and
 * U+0080..U+00FF would go out as Latin-1 from the Worker but UTF-8 from `_headers`.
 */
function validValue(value: string): boolean {
  return /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(value);
}

/**
 * Refuses (`CORE.MISCONFIGURED`) an option the framework cannot apply the same way everywhere:
 * not an object of objects, a malformed pattern, more than PAR-540 patterns, a forbidden or unknown
 * header, the same header twice, a value that is not a non-empty single-line string or `null`, or a
 * `_headers` line over 2,000 characters.
 */
export function checkHeadersOption(option: unknown): void {
  if (option === undefined) return;
  if (!isRecord(option)) throw misconfigured("headers must be an object of path patterns, each an object of header names to values");
  const patterns = Object.keys(option);
  if (patterns.length > MAX_HEADER_PATTERNS) {
    throw misconfigured(`${String(patterns.length)} path patterns; at most ${String(MAX_HEADER_PATTERNS)} (PAR-540, Cloudflare's limit of 100 header rules less the framework's default rule)`);
  }
  for (const pattern of patterns) {
    if (!validPattern(pattern)) {
      throw misconfigured(`path pattern ${JSON.stringify(pattern)} is malformed: write an exact path (/help) or a prefix ending in /* (/docs/*), using only ASCII letters, digits and -._~!$&'()+,;=@/ (no spaces, ":", "?", "#", "%", non-ASCII characters or another "*")`);
    }
    const entries = option[pattern];
    if (!isRecord(entries)) throw misconfigured(`headers for ${JSON.stringify(pattern)} must be an object of header names to values`);
    const seen = new Set<string>();
    for (const [name, value] of Object.entries(entries)) {
      const lower = name.toLowerCase();
      const forbidden = FORBIDDEN.find(([re]) => re.test(lower));
      if (forbidden) throw misconfigured(`${name} (for ${JSON.stringify(pattern)}) may not be set: ${forbidden[1]}`);
      const canonical = CANONICAL.get(lower);
      if (canonical === undefined) throw misconfigured(`${name} (for ${JSON.stringify(pattern)}) is unknown; the option sets only ${ADJUSTABLE_HEADERS.join(", ")}`);
      if (seen.has(lower)) throw misconfigured(`${canonical} is given twice for ${JSON.stringify(pattern)}`);
      seen.add(lower);
      if (value === null) continue;
      if (typeof value !== "string" || !validValue(value)) {
        throw misconfigured(
          `${canonical} for ${JSON.stringify(pattern)} must be a non-empty string of visible ASCII characters and inner spaces (no line breaks, no leading or trailing space, no other characters), or null to remove the default`,
        );
      }
      if (value.includes(":splat")) throw misconfigured(`${canonical} for ${JSON.stringify(pattern)} may not contain ":splat": Cloudflare would replace it with the request path`);
      if (`  ${canonical}: ${value}`.length > MAX_LINE) throw misconfigured(`${canonical} for ${JSON.stringify(pattern)} is longer than Cloudflare's 2,000 characters per header line`);
    }
  }
}

/** The framework's default set, by lower-case name, for the switch's position. */
export function defaultSecurityHeaders(enforced: boolean = DEFAULT_CSP_ENFORCED, storage?: string): Readonly<Record<string, string>> {
  const policy = contentSecurityPolicy(storage);
  return enforced
    ? { [CSP]: policy, "x-frame-options": "DENY", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" }
    : { [CSP_REPORT_ONLY]: policy, "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };
}

/** The default headers a `Content-Security-Policy` entry of the app replaces (the policy under either name). */
function replacedBy(lower: string, enforced: boolean): readonly string[] {
  if (lower === CSP) return enforced ? [CSP] : [CSP_REPORT_ONLY, CSP];
  return [lower];
}

/**
 * The headers for a response at `path`: the defaults, then each matching pattern of the option in
 * its order (a later one wins): a value sets the header, `null` removes it. The app's
 * `Content-Security-Policy` replaces the default policy, report-only or not. Lower-case names.
 */
export function headersForPath(path: string, option: HeadersOption | undefined, enforced: boolean = DEFAULT_CSP_ENFORCED, storage?: string): Record<string, string> {
  const result: Record<string, string> = { ...defaultSecurityHeaders(enforced, storage) };
  for (const [pattern, entries] of Object.entries(option ?? {})) {
    if (!matchesPathPattern(path, pattern)) continue;
    for (const [name, value] of Object.entries(entries)) {
      const lower = name.toLowerCase();
      for (const replaced of replacedBy(lower, enforced)) delete result[replaced];
      if (value !== null) result[lower] = value;
    }
  }
  return result;
}

/**
 * Adds each header the response does not already carry: a header the route set wins, and a policy
 * the route set under either name keeps the computed policy headers off the response.
 */
export function applySecurityHeaders(target: Headers, headers: Readonly<Record<string, string>>): void {
  const routePolicy = target.has(CSP) || target.has(CSP_REPORT_ONLY);
  for (const [name, value] of Object.entries(headers)) {
    if (routePolicy && (name === CSP || name === CSP_REPORT_ONLY)) continue;
    if (!target.has(name)) target.set(name, value);
  }
}

function written(lower: string): string {
  return CANONICAL.get(lower) ?? lower;
}

/**
 * Cloudflare's `_headers` file for the static assets and the shell: the defaults on `/*`, then one
 * rule per pattern in the option's order, each detaching (`! Name`) what it changes before setting
 * it, because Cloudflare joins repeated headers with a comma and applies rules in file order.
 */
export function headersFile(option: HeadersOption | undefined, enforced: boolean = DEFAULT_CSP_ENFORCED, storage?: string): string {
  const lines = ["# Generated by the framework build (HTTP-REQ-009). Do not edit; set headers with defineApp's headers option.", "/*"];
  for (const [name, value] of Object.entries(defaultSecurityHeaders(enforced, storage))) lines.push(`  ${written(name)}: ${value}`);
  for (const [pattern, entries] of Object.entries(option ?? {})) {
    const rule: string[] = [];
    for (const [name, value] of Object.entries(entries)) {
      const lower = name.toLowerCase();
      for (const replaced of replacedBy(lower, enforced)) rule.push(`  ! ${written(replaced)}`);
      if (value !== null) rule.push(`  ${written(lower)}: ${value}`);
    }
    if (rule.length > 0) lines.push(pattern, ...rule);
  }
  return `${lines.join("\n")}\n`;
}
