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
- `verify` rejects server HTML built any other way (`no-raw-html`): concatenation (`"<p>" + name`), a template literal without the `html` tag, `String.raw` or another tag, and such a string given to `c.html()` or to an HTML `new Response()`. Wrap it in `html` instead.

## Headers on pages and files

<!-- section owner: WP-14 -->

The framework adds no security headers to the page or its static files, and the app cannot set headers there (LIM-02). Headers you set on your own `/api` responses are sent as you set them.

## Examples

- [examples/endpoint-and-page.md](../examples/endpoint-and-page.md): the template's `index.html`, its page code and the endpoint it calls.

## Stopping condition

Stop reading when you know whether your page, route or header is possible today; if it is not, see [limits.md](limits.md).
