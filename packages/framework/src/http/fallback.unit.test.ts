/**
 * The client-page fallback decision (HTTP-REQ-001, DEC-0831).
 *
 * Edge cases: methods GET, HEAD, POST, OPTIONS; `Accept` absent, `*` + `/*`, `text/html` with
 * `q=0`, a list with `text/html` later, upper case; paths `/`, a deep link, a trailing slash, a
 * file name (`/a.js`, `/x/logo.PNG`), a dot segment that is not an extension (`/.well-known`,
 * `/v1.2/`), `/api` and below; `include`/`exclude` exact and prefix, exclude winning, a prefix
 * that is a prefix of another name (`/docs/*` vs `/docsx`); `false`.
 */
import { describe, expect, it } from "vitest";
import { tag } from "../../../../tests/support/tags.js";
import { acceptsHtml, hasFileExtension, matchesPathPattern, servesClientPage } from "./fallback.js";

const HTML = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const nav = (path: string, more: { method?: string; accept?: string | undefined } = {}) => ({ method: more.method ?? "GET", path, accept: "accept" in more ? more.accept : HTML });

describe("acceptsHtml", () => {
  it("is true only when text/html is listed with a non-zero quality", () => {
    expect(acceptsHtml(HTML)).toBe(true);
    expect(acceptsHtml("application/json, TEXT/HTML")).toBe(true);
    expect(acceptsHtml("text/html;q=0.5")).toBe(true);
    expect(acceptsHtml("text/html;q=0")).toBe(false);
    expect(acceptsHtml("*/*")).toBe(false);
    expect(acceptsHtml("application/json")).toBe(false);
    expect(acceptsHtml(undefined)).toBe(false);
  });
});

describe("hasFileExtension", () => {
  it("looks at the last segment only", () => {
    expect(["/a.js", "/x/logo.PNG", "/assets/app.1234.css", "/report.pdf"].map(hasFileExtension)).toEqual([true, true, true, true]);
    expect(["/", "/notes/42", "/.well-known", "/v1.2/", "/x.y/z", "/trailing."].map(hasFileExtension)).toEqual([false, false, false, false, false, false]);
  });
});

describe("matchesPathPattern", () => {
  it("matches an exact path, or a prefix ending in /*", () => {
    expect(matchesPathPattern("/help", "/help")).toBe(true);
    expect(matchesPathPattern("/help/", "/help")).toBe(false);
    expect(matchesPathPattern("/docs/", "/docs/*")).toBe(true);
    expect(matchesPathPattern("/docs/a/b.txt", "/docs/*")).toBe(true);
    expect(matchesPathPattern("/docs", "/docs/*")).toBe(false);
    expect(matchesPathPattern("/docsx/a", "/docs/*")).toBe(false);
  });
});

describe("servesClientPage", () => {
  it(tag("HTTP-AC-001", "default: GET/HEAD navigations without a file extension get the client page; everything else does not"), () => {
    expect(servesClientPage(nav("/some/deep/link"), undefined)).toBe(true);
    expect(servesClientPage(nav("/"), undefined)).toBe(true);
    expect(servesClientPage(nav("/notes/42/", { method: "HEAD" }), undefined)).toBe(true);
    expect(servesClientPage(nav("/missing.js"), undefined)).toBe(false);
    expect(servesClientPage(nav("/img/logo.png"), undefined)).toBe(false);
    expect(servesClientPage(nav("/deep/link", { accept: "*/*" }), undefined)).toBe(false);
    expect(servesClientPage(nav("/deep/link", { accept: undefined }), undefined)).toBe(false);
    expect(servesClientPage(nav("/deep/link", { method: "POST" }), undefined)).toBe(false);
    expect(servesClientPage(nav("/deep/link", { method: "OPTIONS" }), undefined)).toBe(false);
    for (const path of ["/api", "/api/", "/api/x"]) expect(servesClientPage(nav(path), undefined), path).toBe(false);
  });

  it("include widens to paths with extensions or without Accept: text/html, for GET and HEAD only", () => {
    const options = { include: ["/files/*", "/report.pdf"] };
    expect(servesClientPage(nav("/report.pdf", { accept: "*/*" }), options)).toBe(true);
    expect(servesClientPage(nav("/files/a/b.txt", { accept: undefined }), options)).toBe(true);
    expect(servesClientPage(nav("/files/a.txt", { method: "POST" }), options)).toBe(false);
    expect(servesClientPage(nav("/other.pdf"), options)).toBe(false);
  });

  it("exclude restricts, and wins over include", () => {
    const options = { include: ["/admin/*"], exclude: ["/admin/*", "/legacy"] };
    expect(servesClientPage(nav("/admin/users"), options)).toBe(false);
    expect(servesClientPage(nav("/legacy"), options)).toBe(false);
    expect(servesClientPage(nav("/legacy/x"), options)).toBe(true);
  });

  it("false turns the fallback off", () => {
    expect(servesClientPage(nav("/some/deep/link"), false)).toBe(false);
    expect(servesClientPage(nav("/"), false)).toBe(false);
  });
});
