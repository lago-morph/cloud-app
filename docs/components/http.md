# HTTP — HTTP and hosting

API routing conventions, the HTTP error format, request validation and size limits, serving the browser client from the same deployment as the API, and the browser-side `api` helper.

Contracts: [http.d.ts](../contracts/ts/http.d.ts), [client.d.ts](../contracts/ts/client.d.ts) (`api`, `ApiError`), [framework.openapi.yaml](../contracts/http/framework.openapi.yaml) (`ErrorResponse`), [errors.d.ts](../contracts/ts/errors.d.ts).

## 1. Requirements

#### HTTP-REQ-001 — API and client paths
Origin: provenance-unclear · Derives from: SYS-REQ-008

All API routes MUST be under `/api`. Every other path MUST serve the browser client, with unknown non-API paths serving the client's entry page. An unknown `/api` path MUST return 404 `HTTP.NOT_FOUND` as an `ErrorResponse`, never the client page.

Amendment (Origin: owner, G3 Q3-01 (a), Q3-13 (c) · Decision: DEC-0831, DEC-0832): the second sentence is replaced. An app MAY register page routes at paths outside `/api` (`pages` in the app definition); they MUST run behind the same framework middleware as API routes and MAY answer with any status, headers and body. A page route under `/api`, or an app route inside a reserved prefix (`/api/auth/`, `/api/__framework/`), MUST be refused at build with `CORE.MISCONFIGURED`. A static file of the built client MUST be served as it is. Any other path outside `/api` MUST get the client's entry page when the request is a navigation (`GET` or `HEAD`, `Accept` lists `text/html`, the last path segment has no file extension) or matches the app's `fallback.include`, unless the app's `fallback` is `false` or `fallback.exclude` matches; otherwise it MUST get 404 `HTTP.NOT_FOUND`. On Cloudflare those requests run the Worker (they are billed requests); the product skill states this cost.

#### HTTP-REQ-002 — Error format
Origin: owner-approved · Derives from: SYS-REQ-010

Every error response from an API route MUST be an `ErrorResponse` whose status is the catalogue status for its code and whose `requestId` matches the request. Responses MUST NOT contain stack traces, provider error text, or secret values.

Amendment for v0.2.0 (Origin: owner-approved · Decision: DEC-0846): an `AppError` thrown by app code (CORE-REQ-007 as amended) is answered instead with its own status and its JSON object body, with `requestId` (the request's ID) added when the body has no `requestId` member, `Cache-Control: no-store`, and every known secret value in the body's strings replaced by `[redacted]`. The rest of this requirement applies to every other error response.

#### HTTP-REQ-003 — Validated input
Origin: provenance-unclear · Derives from: SYS-REQ-007, SYS-REQ-010

JSON request bodies larger than PAR-200 MUST be rejected with `HTTP.PAYLOAD_TOO_LARGE` before parsing. `jsonBody` and `queryParams` MUST reject invalid input with `HTTP.INVALID_INPUT` before the handler runs.

#### HTTP-REQ-004 — One origin per deployment
Origin: ai-proposed · Derives from: SYS-REQ-008

On every target the browser client and the API MUST be served from one origin, so app browser code never needs cross-origin configuration (DEC-0040).

#### HTTP-REQ-005 — API responses are not cached
Origin: provenance-unclear · Derives from: SYS-REQ-017

API responses MUST carry `Cache-Control: no-store` unless a route sets its own caching, and no cache between the browser and the API may serve one user's response to another.

#### HTTP-REQ-006 — Browser API helper
Origin: owner-approved · Derives from: SYS-REQ-008, SYS-REQ-010

The `api` helper MUST send requests to the app's own API with the browser's session cookie, MUST parse `ErrorResponse` bodies into `ApiError` with the catalogue code, and MUST report unreachable APIs as `HTTP.NETWORK_ERROR`. Any response that is neither a valid `ErrorResponse` nor a successful response (2xx with a JSON body or no body) MUST become `HTTP.NETWORK_ERROR`, with `ApiError.status` set to the received status, `requestId` null, and the message `response did not come from the app (status N)`.

Amendment for v0.2.0 (Origin: owner-approved · Decision: DEC-0848, G3 Q3-03 (b)): every `ApiError` carries `body`: the response body parsed as JSON when the response is JSON and parses, else its text; null when no response arrived. A response with a status outside 2xx that is not a valid `ErrorResponse` MUST become `HTTP.APP_ERROR` (not `HTTP.NETWORK_ERROR`), with `status` set, `requestId` taken from the body's `requestId` when it is a string (else null), and the message `error response with status N`. A 2xx response that is not successful as defined above stays `HTTP.NETWORK_ERROR`, now with `body` set.

#### HTTP-REQ-007 — Server errors are logged
Origin: ai-proposed · Derives from: SYS-REQ-010, SYS-REQ-021

Every API response with status 500 or above MUST be accompanied by exactly one `error` log entry holding the method, the route path, the code (for an `AppError`, `AppError <status>`, with component `HTTP`; DEC-0847), the underlying error's name, message, and stack, and, where relevant, the missing configuration key or secret name. Framework log entries MUST NOT include request headers, cookies, request or response bodies, OAuth codes, state, nonces or tokens, or ticket URLs.

#### HTTP-REQ-008 — Escaped HTML from server code
Origin: owner-approved (G3 Q3-11 (a), plan PL-03) · Derives from: SYS-REQ-006

The server export MUST provide an `html` tagged template ([http.d.ts](../contracts/ts/http.d.ts)) that keeps the template's own text as written and escapes every interpolated value for HTML text and quoted attribute values (`&`, `<`, `>`, `"`, `'`), except an earlier `html` result, which it inserts unchanged. Arrays MUST render item by item with nothing between; `null`, `undefined` and booleans MUST render nothing. The result MUST be accepted as a response body by `c.html()` and `new Response()`. CHECK's `no-raw-html` rejects server HTML built without it (CHECK-REQ-001; DEC-0838, DEC-0839).

#### HTTP-REQ-009 — Security headers on every response
Origin: owner-approved (G3 Q3-16 (b), plan PL-04, PL-05; pair P-02) · Derives from: SYS-REQ-006, SYS-REQ-008

Every response the framework serves for an app (API and page routes, error and not-found responses, the client page, and static files including the shell) MUST carry the default security headers of §2 "Security headers" unless the route set the header itself. The default content security policy is sent report-only, with `X-Frame-Options` left out, until a later 0.2.0 candidate enforces both, before 0.2.0 final (DEC-0926). The app MUST be able to override, remove or add security headers by path pattern with `defineApp`'s `headers` option; the build MUST refuse unknown and forbidden headers (such as `Set-Cookie`) with `CORE.MISCONFIGURED` (DEC-0927).

## 2. Design

**Security headers** (`src/http/headers.ts`, HTTP-REQ-009, DEC-0926..DEC-0929, DEC-0932). One computation (`headersForPath`) gives the headers for a path, the raw URL pathname as Cloudflare's `_headers` matches it (never the decoded routing path): the default set, then each pattern of the app's `headers` option that matches the path, in the order written (a value sets the header, `null` removes it; the app's `Content-Security-Policy` replaces the default policy under either name). It is applied in three places so every response agrees: the Worker's root middleware (`securityHeaders`, registered first by the assembler, so routes, pages, errors, 404 and the client page get it; a header the route set wins, and a policy the route set under either name keeps the default policy off), the Cloudflare `_headers` file the deploy writes into the built client (static files and the shell, served without running the Worker), and `dev`'s client server. The default set:

| Header | Value | Sent |
| --- | --- | --- |
| `Content-Security-Policy` | `default-src 'self'; connect-src 'self' S; img-src 'self' data: S; media-src 'self' S; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`, where `S` is the stage's storage origin (Cloudflare: `https://<account ID>.r2.cloudflarestorage.com`, from `FRAMEWORK_R2_ACCOUNT_ID` in the Worker and the deploy's account ID in `_headers`); locally there is none and `S` is left out | as `Content-Security-Policy-Report-Only` while `DEFAULT_CSP_ENFORCED` is `false` (0.2.0-rc03); enforced once it is `true` |
| `X-Frame-Options` | `DENY` | only once `DEFAULT_CSP_ENFORCED` is `true` (it has no report-only form) |
| `X-Content-Type-Options` | `nosniff` | always |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | always |

The stage's own R2 host (never a wildcard over every account's) is in the policy because the framework's own file transfers go there (FILES tickets: `uploadFile`, download URLs used as an image or media source). The `headers` option may set `Content-Security-Policy`, `Content-Security-Policy-Report-Only`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Embedder-Policy`, `Cross-Origin-Resource-Policy` and `X-Robots-Tag`; it refuses `Set-Cookie`, `Cache-Control`, the body and routing headers (`Content-Type`, `Content-Length`, `Content-Encoding`, `Transfer-Encoding`, `Location`, `Vary`, `ETag`) and `Access-Control-*` by name, and every other header as unknown. A pattern is an exact path or a prefix ending in `/*`, as for `fallback`, made only of ASCII letters, digits and ``-._~!$&'()+,;=@/``: characters a URL path keeps literally, so the Worker and Cloudflare's `_headers` (which reads `:name` as a placeholder and `*` as a splat) match the same requests; at most PAR-540 patterns; a value is visible ASCII with inner spaces only (no leading or trailing space; `Headers` refuses characters above U+00FF, and U+0080..U+00FF would differ between the Worker and `_headers`), without `:splat` (which Cloudflare replaces), and its `_headers` line stays within Cloudflare's 2,000 characters. The build (`checkHeadersOption`) and, in tests, the first request refuse anything else with `CORE.MISCONFIGURED`.


**Validation** uses Zod, re-exported at the framework's pinned version (PAR-112) so apps have exactly one validation library (DEC-0059). `jsonBody` checks `Content-Length` and the streamed size against PAR-200 before parsing, and stops reading at the first byte over the limit. It does not require a JSON `Content-Type`; a body that does not parse as JSON is `HTTP.INVALID_INPUT`. `queryParams` validates one string per name (the first value). `HTTP.INVALID_INPUT` messages name each failing field (`body.title: …`, `query.page: …`) without repeating input values (DEC-0125).

**Runtime parts.** HTTP fills the assembler's slots (core.md §2) through the framework-internal `createHttpParts({ healthChecks, secretValues })` (`src/http/runtime.ts`): the error handler, the not-found handler, and framework routes holding the `no-store` middleware and the health route. The target runtime then calls `attach(app)` with the assembled app so the not-found handler can see its routes (DEC-0122).

**Error handler.** One Hono `onError` handler maps `FrameworkError` codes through the catalogue; anything else is `CORE.INTERNAL`, and browser-only codes (status null) answer 500. Responses below 500 keep a `FrameworkError`'s own message; responses of 500 and above carry only the catalogue meaning, so provider text and wiring details stay in the log. Known secret values (supplied by the runtime from SEC) are replaced by `[redacted]` in both the response and the log entry (DEC-0123). A Hono 404 becomes `HTTP.NOT_FOUND`, and a path some route registers only for other methods becomes `HTTP.METHOD_NOT_ALLOWED` with an `Allow` header. Paths outside `/api` never reach the Worker on a deployed target; in-process they get the same `HTTP.NOT_FOUND` (DEC-0122). An `AppError` is answered with its own status and JSON body, `requestId` added when absent and known secret values redacted in every string of the body; at 500 and above it is logged like any server error, as `AppError <status>` under component `HTTP` (DEC-0846, DEC-0847). Amendment (DEC-0831): page routes are mounted after every `/api` route, behind a catch-all that keeps a page pattern from answering an unknown `/api` path. A request no route claims for any method, outside `/api`, is given to the client-page fallback (`src/http/fallback.ts`): when the request is a navigation or matches `fallback.include` (and no `fallback.exclude`), the target's client page answers (Cloudflare: `index.html` through the `ASSETS` binding; locally: a marker the dev server replaces with Vite's transformed `index.html`; `createTestApp`: a stand-in page); otherwise `HTTP.NOT_FOUND`. Error responses always carry `Cache-Control: no-store`. For any response with status 500 or above it writes the HTTP-REQ-007 entry through LOG's `logFailure`, so LOG-REQ-005's entry for the same failure (an adapter's `*.UNAVAILABLE`) is that entry, not a second one. The entry's path is the matched route's pattern (`/api/notes/:id`), never the query string, so IDs, tokens and ticket values in paths are not logged; the missing configuration key or secret name reaches the entry through the error's message, which CFG and SEC write to name it (DEC-0124).

**Health route.** `GET /api/__framework/health` ([framework.openapi.yaml](../contracts/http/framework.openapi.yaml)) is what the deploy health check calls (PROV-REQ-002). It runs the runtime's health checks in order (one trivial SQL read; every declared and every required framework secret has a value) and answers 204, or the first failure's `ErrorResponse` through the error handler (DEC-0126).

**Browser helper.** `api` requests `/api<path>` (relative, so the page's own origin) with `credentials: "same-origin"`, JSON-encodes `body` and URL-encodes `query`. A 2xx with an empty body resolves `undefined`; a 2xx with a JSON `Content-Type` resolves its parsed body. A non-2xx whose body is exactly an `ErrorResponse` with a catalogue code becomes `ApiError` with that code, the status, message and request ID. Anything else is `HTTP.NETWORK_ERROR` with the status, `requestId` null and `response did not come from the app (status N)`; a failed fetch is `HTTP.NETWORK_ERROR` with status null and `could not reach the API`. `ApiError`'s constructor is `(message?, { code?, status?, requestId?, cause? })`, compatible with the contract's inherited `Error` constructor; other browser helpers (AUTH, FILES) use it too (DEC-0127).

**HTML helper** (`src/http/html.ts`, DEC-0838). `html` returns a `String` object, typed `SafeHtml` (`string` plus a brand), so Hono's `c.html()`, `new Response()` and template literals take it as text. Results are recorded in a module-private `WeakSet`; only those are inserted unescaped, so a look-alike object (Hono's `isEscaped`, a forged brand) is escaped like any value. No `raw` escape hatch is offered. Escaping does not make a value safe inside `<script>`, `<style>`, an event-handler attribute, a URL attribute or an unquoted attribute; the skill says so (`skill/reference/pages-and-headers.md`).

**Request size.** Large files never pass through the API; they move directly between browser and storage (FILES, DEC-0058). PAR-200 therefore only has to cover ordinary JSON. It stays well under the smallest platform request limit (PAR-201, PAR-202).

### Local
Vite serves the client and proxies `/api` to the Worker running under Wrangler (`wrangler dev`, workerd). Both run under one origin, `http://localhost:<port>`. Amendment (DEC-0831): Vite has no SPA fallback (`appType: "custom"`); after its own middlewares it serves the client's HTML files as the Cloudflare assets layer would (`/`, `/<dir>/`, `/<name>.html`, `/<name>`) and forwards every other path to the Worker, replacing the Worker's client-page marker with the transformed `index.html`. Amendment (DEC-0929): the client server sets the security headers for the path before Vite answers (the shell, client files); for a forwarded request it sends the Worker's own headers instead, and the client page keeps the marker response's headers other than its body headers.

### Cloudflare
One Worker serves both: static assets are uploaded with the Worker, the Worker runs first for `/api` and `/api/*`, and the assets layer serves everything else with single-page-app fallback to `index.html`. Amendment (DEC-0831): the assets layer serves only files that exist (`not_found_handling: "none"`); every other path runs the Worker, which answers page routes, the client page (through the `ASSETS` binding) or 404. Amendment (DEC-0928, DEC-0932): the client page fetched through `ASSETS` drops the security headers the assets layer attached for `/`, so the middleware gives a deep link its own path's headers; `deploy` writes the security headers into the built client as Cloudflare's `_headers` file (a `/*` rule with the defaults, then one rule per pattern of the `headers` option, each detaching with `! Name` what it changes before setting it, since Cloudflare joins repeated headers and applies rules in file order); SST passes it with the assets. A `_headers` file the app ships (from `public/`) is refused.

### AWS — deferred (branch `aws`)

Deferred to a later release (DEC-0508): this section describes the AWS target, which is not part of release 1. Its code is on the branch `aws`.
A CloudFront distribution (SST Router) sends `/api` and `/api/*` to the HTTP Lambda's Function URL (DEC-0044) and every other path to the static site bucket, with `index.html` fallback. API behaviors use a no-caching policy and forward cookies, query strings, and the `Origin` header, but not `Host`, which must be the Function URL's own host. The router's read timeout (PAR-271) exceeds the Lambda timeout (PAR-270), so the framework's own error arrives before a gateway timeout.

## 3. Uses

CORE (error catalogue), LOG (error entries for server errors).

## 4. Acceptance criteria

| ID | Criterion | Verifies | Where |
| --- | --- | --- | --- |
| HTTP-AC-001 | `GET /api/does-not-exist` returns 404 `HTTP.NOT_FOUND` JSON; a navigation (`Accept: text/html`) to `/some/deep/link` returns the client entry page; `GET /missing.js`, and `/some/deep/link` without `Accept: text/html`, return 404, never the entry page; the reference app's page routes `/status` (200), `/old-status` (301 to `/status`) and `/forbidden-page` (403) answer as registered (amended, DEC-0831). | HTTP-REQ-001 | Local, cloud |
| HTTP-AC-002 | For every catalogue code with a status, a reference route throwing it returns that status and a schema-valid `ErrorResponse` with the request's ID; a route throwing an error containing a known secret value does not echo it. | HTTP-REQ-002 | Local, cloud |
| HTTP-AC-003 | A body of PAR-200 + 1 bytes is rejected with 413 before the handler runs; a schema-invalid body is rejected with 400 `HTTP.INVALID_INPUT`. | HTTP-REQ-003 | Local, cloud |
| HTTP-AC-004 | The deployed client calls the API with no CORS preflight and no cross-origin requests to the API. | HTTP-REQ-004 | Cloud |
| HTTP-AC-005 | Two different mock users requesting the same personal route through the deployed router each receive their own response; API responses carry `no-store`. | HTTP-REQ-005 | Cloud |
| HTTP-AC-006 | In a browser test, `api` sends the session cookie, throws `ApiError` with the server's code on an error response, and throws `HTTP.NETWORK_ERROR` when the API is unreachable. A stubbed 502 HTML response throws `HTTP.APP_ERROR` with status 502, `requestId` null and the HTML text as `body`; a non-JSON 200 throws `HTTP.NETWORK_ERROR` with that status, `requestId` null, and the `response did not come from the app` message. A route throwing `AppError(502, body)` throws `HTTP.APP_ERROR` with status 502, that body (with its `requestId`) as `body`, and the request's ID as `requestId` (amended by DEC-0848). | HTTP-REQ-006 | Local |
| HTTP-AC-007 | Through `TestApp.logs()`: reference routes raising `CORE.INTERNAL`, `CORE.MISCONFIGURED`, `CFG.UNDECLARED_KEY`, `SEC.MISSING`, and (with `unavailable: ["sql"]`) `SQL.UNAVAILABLE` each leave exactly one `error` entry with method, route path, code, error name, message, and stack, plus the key or secret name for the CFG and SEC cases. A failing request carrying a session cookie, a JSON body, and OAuth-like `code` and `state` query values leaves none of those values in any entry. | HTTP-REQ-007 | Local |
| HTTP-AC-008 | Unit: each of `& < > " '` in an interpolated value is escaped; a quoted attribute value cannot be closed by `"` or `'`; a nested `html` result is inserted once and not escaped again, a look-alike object is escaped; arrays (also nested) render item by item; `null`, `undefined` and booleans render nothing; `c.html(html`…`)` answers `text/html` with the escaped body and `new Response(html`…`)` sends it. Fuzz target F7: for arbitrary values no unescaped `<`, `>`, `"`, `'` or bare `&` comes from an interpolation, and unescaping gives the value's text back. | HTTP-REQ-008 | Local |
| HTTP-AC-009 | A reference route throwing `AppError(502, body)` answers 502 with exactly that body plus the request's `requestId`, `Content-Type: application/json` and `Cache-Control: no-store`; a body with its own `requestId` keeps it; a known secret value in the body is not echoed; in-process (`TestApp.logs()`), the 502 leaves exactly one `error` entry naming `AppError 502` (DEC-0846, DEC-0847). | HTTP-REQ-002, HTTP-REQ-007 | Local, cloud |
| HTTP-AC-010 | Unit: the default set with the switch off (policy report-only, no `X-Frame-Options`) and on (enforced, `DENY`); a header or policy the route set wins; the `headers` option overrides, removes and adds headers on matching paths only, later patterns winning; forbidden, unknown and malformed entries are refused with `CORE.MISCONFIGURED`; the `_headers` file for each case. On local workerd (the Cloudflare bundle with its assets and `_headers`) and on `dev`: an API route, a page route, a 404, `HEAD`, the shell, a static file and the client page for a deep link carry the defaults with the policy report-only; a route's own header or policy wins; the option's headers apply on their paths only. | HTTP-REQ-009 | Local |
| HTTP-AC-011 | On a `test-` stage: the shell (`/`, also `HEAD`) and the first script it loads, which the assets layer serves without running the Worker (CF-AC-001), carry the defaults and the reference app's `headers` values from `_headers`; an API route, a deep link, a deep link under `/reports/*` (that pattern's replacement and removal, not the shell's headers) and `/status` (its own referrer policy) carry the same headers from the Worker. | HTTP-REQ-009 | Cloud |

## 5. Portability note

The HTTP contract is plain HTTP plus Web APIs. A new target needs only a way to route `/api` to the runtime and serve static files from the same origin.
