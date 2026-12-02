/**
 * The demo Recorder's record of an exchange that threw (root-cause record
 * ai/review/rc02-feedback/04-rc03/diagnoses/demo-ac-008-one-off.md, link 4): when `route.fetch()`
 * or reading its body throws, the Recorder keeps the error's name, message, cause and stack, and a
 * failing assertion shows them. Nothing it keeps may carry a query string, a cookie, a token or a
 * request body (the ca-cvw.41 evaluation, B-1): only the method and the path.
 */
import { describe, expect, it } from "vitest";
import { describeFetchError, describeRecorded } from "./fetch-error.js";

const SECRETS = ["SECRETCODE", "SECRETSTATE", "SESSIONSECRET", "BEARERSECRET", "APIKEYSECRET", "QUERYSECRET", "BODYSECRET"];

/** An error shaped like Playwright's: the call log lists the full URL and the request headers. */
function playwrightError(): Error {
  const cause = Object.assign(new Error("socket hang up at http://127.0.0.1:5173/api/posts/abc?state=SECRETSTATE"), { code: "ECONNRESET" });
  const error = new Error(
    [
      "apiRequestContext._wrapApiCall: read ECONNRESET",
      "Call log:",
      "  - → DELETE http://127.0.0.1:5173/api/posts/abc?code=SECRETCODE&state=SECRETSTATE",
      "  -   user-agent: Playwright",
      "  -   cookie: __Host-session=SESSIONSECRET; other=1",
      "  -   authorization: Bearer BEARERSECRET",
      "  -   x-api-key: APIKEYSECRET",
      '  - post data: {"title":"BODYSECRET"}',
    ].join("\n"),
    { cause },
  );
  error.name = "FetchError";
  error.stack = `FetchError: ${error.message}\n    at Recorder.start (/repo/tests/compliance/e2e/support/demo.ts:306:40)\n    at /api/posts/abc?token=QUERYSECRET`;
  return error;
}

describe("describeFetchError (DEMO-AC-008 diagnostics)", () => {
  it("keeps the error's name, message, cause and stack", () => {
    const text = describeFetchError(playwrightError());
    expect(text).toContain("FetchError");
    expect(text).toContain("read ECONNRESET");
    expect(text).toContain("socket hang up");
    expect(text).toContain("code ECONNRESET");
    expect(text).toContain("at Recorder.start (/repo/tests/compliance/e2e/support/demo.ts:306:40)");
    expect(text).toContain("DELETE /api/posts/abc");
  });

  it("keeps no query string, cookie, token, request body or origin", () => {
    const text = describeFetchError(playwrightError());
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    expect(text).not.toContain("?");
    expect(text).not.toContain("127.0.0.1:5173");
  });

  it("describes a thrown value that is not an Error", () => {
    expect(describeFetchError("timed out after /api/x?code=SECRETCODE")).toBe("timed out after /api/x");
  });
});

describe("describeRecorded", () => {
  it("shows the method, the path without its query, the status and the kept error", () => {
    const text = describeRecorded({ method: "DELETE", path: "/api/posts/abc?token=QUERYSECRET", status: 0, error: "Error: read ECONNRESET" });
    expect(text).toBe("DELETE /api/posts/abc 0 (no response: Error: read ECONNRESET)");
  });

  it("shows only the method, path and status of an answered request", () => {
    expect(describeRecorded({ method: "GET", path: "/api/posts?x=QUERYSECRET", status: 200 })).toBe("GET /api/posts 200");
  });
});
