/**
 * How the local Worker and `dev`'s client server share one origin (local.md §2, DEC-0830,
 * DEC-0831). Imported by the local Worker and by `dev` (Node); no Node or Workers-only APIs.
 */

/**
 * The header of the local Worker's client-page marker (DEC-0831): `dev`'s client server answers a
 * response carrying it with the client's `index.html`, transformed by Vite. The local Worker has
 * no assets; Vite serves the client.
 */
export const LOCAL_CLIENT_PAGE_HEADER = "x-prototype-framework-client-page";

/**
 * The request as the browser sent it (DEC-0830): `dev`'s client server forwards to the Worker's
 * loopback port, so the URL the Worker receives names that port; the app sees the URL on the
 * stage's public origin (`http://localhost:<dev port>`) instead, the origin the browser uses.
 */
export function onPublicOrigin(request: Request, publicOrigin: string | undefined): Request {
  if (publicOrigin === undefined || publicOrigin === "") return request;
  const url = new URL(request.url);
  const target = new URL(publicOrigin);
  if (url.origin === target.origin) return request;
  return new Request(`${target.origin}${url.pathname}${url.search}`, request);
}
