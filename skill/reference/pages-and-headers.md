# Pages and headers

Read this when you want a page or a route at a path outside `/api`, a status or redirect on a page, HTML built by server code, or headers on the page or its static files. Endpoints under `/api` are in [http-and-validation.md](http-and-validation.md).

## Pages and routes outside `/api`

<!-- section owner: WP-02 -->

Register them with `pages` in `defineApp`, beside `routes`. Paths are written in full; the router is the same as `routes` gets:

```ts
pages: (app) => {
  app.get("/healthz", (c) => c.text("ok"));
  app.get("/old-home", (c) => c.redirect("/", 301));
  app.post("/signout", (c) => c.redirect("/", 303));
},
```

- **Any status, headers, body:** a page route returns what it builds, redirects and error statuses included; the framework does not rewrite it.
- **Same protections:** request ID, log, error handling, redaction and the forgery check apply as on `/api` routes. Thrown errors still answer the JSON error envelope.
- **Reserved:** `/api` belongs to `routes`, and the framework keeps `/api/auth/*` and `/api/__framework/*`. If a page route is under `/api` or an API route is inside a reserved path, `dev` and `deploy` stop with `CORE.MISCONFIGURED` naming the route, and in tests every request answers that error.
- **Static files win:** a file built from `src/client` with the same path is served instead of your route.
- **Unclaimed paths:** a browser navigation (`GET`/`HEAD` asking for `text/html`, no file extension in the last segment) gets `index.html` with 200, so the client routes deep links itself. Anything else gets 404: an unknown file such as `/logo.png`, or a request that does not ask for HTML. Change it with `fallback`: `{ include: ["/files/*"] }` also serves the page for those paths (with extensions), `{ exclude: ["/admin/*"] }` gives them 404, `false` serves it for none. Patterns are exact paths or prefixes ending in `/*`.
- **Cost:** every request that matches no static file runs the Worker and counts as a billed request on Cloudflare: page routes, deep links and 404s. Static files do not.
- **The app's address:** `c.var.deployment.publicOrigin` (for example `https://notes-prod.<subdomain>.workers.dev`, locally `http://localhost:<port>`) is the origin to put in absolute links ([configuration.md](configuration.md)).

## HTML from server code

<!-- section owner: WP-03 -->

Never insert user text as HTML (hard rule 2). Browser code builds elements and sets `textContent`. Server code that returns HTML builds it with the framework's `html` tagged template, which escapes every value it inserts:

```ts
import { html } from "@lago-morph/prototype-framework";

api.get("/hello", (c) => {
  const name = c.req.query("name") ?? "there";
  const items = ["a", "b"].map((i) => html`<li>${i}</li>`);
  return c.html(html`<h1 title="${name}">Hello ${name}</h1><ul>${items}</ul>`);
});
```

- Each value is escaped (`&`, `<`, `>`, `"`, `'`). An `html` result inside another is inserted as it is; arrays render item by item; `null`, `undefined`, `true` and `false` render nothing, so ``${done && html`<b>done</b>`}`` works.
- Quote every attribute value. Never put a value inside `<script>` or `<style>`, an `on…` attribute or a URL attribute (`href`, `src`): escaping does not make those safe.
- `verify` (`no-raw-html`) rejects the common ways of building HTML without `html`: a concatenation (`"<p>" + name`) or a template literal without the `html` tag (also `String.raw` or another tag) whose text shows markup, and such a string given to `c.html()` or to an HTML `new Response()`. It cannot follow every path (a function's return value, a `let` built up step by step, `.join()`), so always use `html`; never rely on `verify` to catch it.
- Shared code (`src/shared`) cannot import `html`, so it never builds HTML from values: return the data from the shared helper, and build the HTML in server code with `html`, or in browser code with elements and `textContent`. `verify` rejects the common forms (a concatenation or template literal whose text shows markup) but not all of them (`.join()`, `.concat()`, a `let` built up step by step, a tag name given as a value), the same as on the server.

## Headers on pages and files

<!-- section owner: WP-14 -->

Every response gets these headers: `/api` and page routes, errors and 404s, `index.html` and every static file (locally in `dev` too):

| Header | Value |
| --- | --- |
| `Content-Security-Policy-Report-Only` | `default-src 'self'`, plus your stage's own file storage host for uploads and previews, no plugins, no framing (`frame-ancestors 'none'`) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |

- **Report-only now, enforced later:** in 0.2.0-rc03 the policy only reports, and `X-Frame-Options: DENY` is not sent yet. A later 0.2.0 release candidate enforces both. Then the browser blocks third-party scripts, styles, images and fonts, inline `<script>`/`<style>` and `style="…"`, and framing by any site, until you allow them.
- **Check now:** open the page with the browser console. Each `[Report Only]` message names something enforcement will block: allow it with `headers`, or remove it.
- **Except CSS in `dev`:** a CSS file your client imports is injected by `dev` as an inline `<style>`, which is reported there, but a deployed build loads it as a file and is not affected. Do not add `'unsafe-inline'` or drop the CSS for that report; check styles on a deployed `test-` stage.
- **A route's own header wins.** A header your handler sets is sent as set, and a policy it sets replaces the default policy.

Change them with `headers` in `defineApp`: path patterns (exact, or a prefix ending in `/*`; `/*` is every path) to header values. `null` removes a default. Matching patterns apply in order and a later one wins. They apply to routes, the page and static files alike:

```ts
headers: {
  "/*": { "Content-Security-Policy": "default-src 'self'; img-src 'self' https://images.example.com" },
  "/embed/*": { "X-Frame-Options": "SAMEORIGIN" },
  "/public/*": { "Referrer-Policy": null },
},
```

- Your `Content-Security-Policy` replaces the default policy and is enforced at once. To try one first, set it as `Content-Security-Policy-Report-Only`.
- Allowed: `Content-Security-Policy`, `Content-Security-Policy-Report-Only`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Embedder-Policy`, `Cross-Origin-Resource-Policy`, `X-Robots-Tag`.
- `dev` and `deploy` stop with `CORE.MISCONFIGURED` for any other header: `Set-Cookie`, `Cache-Control`, `Content-Type`, `Location`, `Access-Control-*` and unknown names. They also stop for a pattern with any character other than ASCII letters, digits and `-._~!$&'()+,;=@/` (or a `*` that is not the final `/*`), for a value with anything but visible ASCII and inner spaces (no line breaks, no accents or other non-ASCII text, no leading or trailing space), and for more than 99 patterns. Do not add a `_headers` file to `public/`: the build writes it.

## Examples

- [examples/endpoint-and-page.md](../examples/endpoint-and-page.md): the template's `index.html`, its page code and the endpoint it calls.
- [examples/page-and-headers.md](../examples/page-and-headers.md): page routes outside `/api` and a `headers` entry, from the reference app.

## Stopping condition

Stop reading when you know whether your page, route or header is possible today; if it is not, see [limits.md](limits.md).
