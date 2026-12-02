/**
 * `dev`'s security headers (HTTP-REQ-011, DEC-0929): the client server sets the same headers the
 * Worker and the Cloudflare `_headers` file set, on what Vite answers (the shell, client files) and
 * on what it forwards from the Worker, including the client page that replaces the Worker's marker
 * response (WP-02 evaluation N-5). Node only.
 */
import type { IncomingHttpHeaders } from "node:http";
import type { HeadersOption } from "../../core/public.js";
import { isApiPath } from "../../core/routes.js";
import { headersForPath } from "../../http/headers.js";
import { LOCAL_CLIENT_PAGE_HEADER } from "../../targets/local/client-page.js";

/** Hop-by-hop headers a proxy does not pass on. */
export const HOP_BY_HOP: ReadonlySet<string> = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer"]);

/** Headers of the marker response's own (empty) body; the client page brings its own. */
const MARKER_BODY = new Set([LOCAL_CLIENT_PAGE_HEADER, "content-type", "content-length", "content-encoding", "etag", "last-modified"]);

function pathOf(url: string | undefined): string {
  const raw = new URL(url ?? "/", "http://localhost").pathname;
  try {
    return decodeURI(raw);
  } catch {
    return raw;
  }
}

/**
 * The headers the client server sets before Vite or the forwarder answers a request: the defaults
 * and the app's option for the path; none under `/api`, which the Worker answers itself.
 */
export function clientServerHeaders(url: string | undefined, option: HeadersOption | undefined): Record<string, string> {
  const path = pathOf(url);
  return isApiPath(path) ? {} : headersForPath(path, option);
}

/**
 * The Worker answer's headers to send on, in order: all but hop-by-hop ones; for the client-page
 * marker also without the marker and its body headers, so the page keeps the security headers and
 * anything else the Worker set.
 */
export function workerHeadersToSend(answer: IncomingHttpHeaders): [string, string | string[]][] {
  const marker = answer[LOCAL_CLIENT_PAGE_HEADER] !== undefined;
  const result: [string, string | string[]][] = [];
  for (const [name, value] of Object.entries(answer)) {
    if (value === undefined || HOP_BY_HOP.has(name)) continue;
    if (marker && MARKER_BODY.has(name)) continue;
    result.push([name, value]);
  }
  return result;
}
