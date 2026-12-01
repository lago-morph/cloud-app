# Pages and headers

Read this when you want a page or a route at a path outside `/api`, a status or redirect on a page, HTML built by server code, or headers on the page or its static files. Endpoints under `/api` are in [http-and-validation.md](http-and-validation.md).

## Pages and routes outside `/api`

<!-- section owner: WP-02 -->

App routes live only under `/api` ([limits.md](limits.md), LIM-01). Every other path returns the app's page, `index.html`, with status 200, and the client routes deep links itself. Static files built from `src/client` are served as they are. App code cannot read the app's public address (LIM-08).

## HTML from server code

<!-- section owner: WP-03 -->

Server code returns JSON. Never insert user text as HTML (hard rule 2): in browser code, build elements and set `textContent`.

## Headers on pages and files

<!-- section owner: WP-14 -->

The framework adds no security headers to the page or its static files, and the app cannot set headers there (LIM-02). Headers you set on your own `/api` responses are sent as you set them.

## Examples

- [examples/endpoint-and-page.md](../examples/endpoint-and-page.md): the template's `index.html`, its page code and the endpoint it calls.

## Stopping condition

Stop reading when you know whether your page, route or header is possible today; if it is not, see [limits.md](limits.md).
