/**
 * The client-page fallback (HTTP-REQ-001, http.md §2 "Paths", DEC-0831): which requests to a path
 * outside `/api` that no route claims get the client page (the shell, `index.html`), and which get
 * 404. Static files that exist never reach this decision: the target serves them first.
 * Workers-compatible: no Node APIs.
 */
import { isApiPath } from "../core/routes.js";
import type { FallbackOptions } from "../core/public.js";

/** The parts of a request the decision reads. */
export interface FallbackRequest {
  readonly method: string;
  /** The URL path, without the query. */
  readonly path: string;
  /** The `Accept` header, if any. */
  readonly accept: string | undefined;
}

/** True when `path` matches `pattern`: an exact path, or a prefix ending in `/*` (`/docs/*` matches `/docs/` and below). */
export function matchesPathPattern(path: string, pattern: string): boolean {
  if (pattern.endsWith("/*")) return path.startsWith(pattern.slice(0, -1));
  return path === pattern;
}

/** True when the path's last segment looks like a file name (`app.js`, `logo.png`, `.well-known` is not one). */
export function hasFileExtension(path: string): boolean {
  const last = path.slice(path.lastIndexOf("/") + 1);
  return /^[^.].*\.[A-Za-z0-9]+$/.test(last);
}

/** True when the request asks for HTML (`Accept` lists `text/html` with a non-zero quality). */
export function acceptsHtml(accept: string | undefined): boolean {
  if (accept === undefined) return false;
  return accept.split(",").some((part) => {
    const [type, ...params] = part.trim().toLowerCase().split(";");
    if (type?.trim() !== "text/html") return false;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    return q === undefined || Number(q.slice(2)) > 0;
  });
}

/**
 * Whether an unclaimed request gets the client page. Never for `/api` paths or methods other than
 * `GET` and `HEAD`; `false` turns the fallback off; `exclude` wins over `include`; `include` paths
 * get it regardless of extension and `Accept`; otherwise it is a navigation: `Accept: text/html`
 * and no file extension.
 */
export function servesClientPage(request: FallbackRequest, options: FallbackOptions | false | undefined): boolean {
  if (options === false) return false;
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (isApiPath(request.path)) return false;
  if (options?.exclude?.some((p) => matchesPathPattern(request.path, p))) return false;
  if (options?.include?.some((p) => matchesPathPattern(request.path, p))) return true;
  return acceptsHtml(request.accept) && !hasFileExtension(request.path);
}
