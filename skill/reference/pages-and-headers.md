# Pages and headers

Read this when you want a page or a route at a path outside `/api`, a status or redirect on a page, HTML built by server code, or headers on the page or its static files. Endpoints under `/api` are in [http-and-validation.md](http-and-validation.md).

## Pages and routes outside `/api`

<!-- section owner: WP-02 -->

App routes live only under `/api` ([limits.md](limits.md), LIM-01). Every other path returns the app's page, `index.html`, with status 200, and the client routes deep links itself. Static files built from `src/client` are served as they are. App code cannot read the app's public address (LIM-08).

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

The framework adds no security headers to the page or its static files, and the app cannot set headers there (LIM-02). Headers you set on your own `/api` responses are sent as you set them.

## Examples

- [examples/endpoint-and-page.md](../examples/endpoint-and-page.md): the template's `index.html`, its page code and the endpoint it calls.

## Stopping condition

Stop reading when you know whether your page, route or header is possible today; if it is not, see [limits.md](limits.md).
