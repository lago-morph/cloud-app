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
  it("keeps the error's name, the first line of its message, its stack frames as file:line, and the cause's name and code", () => {
    const text = describeFetchError(playwrightError());
    expect(text).toContain("FetchError: apiRequestContext._wrapApiCall: read ECONNRESET");
    expect(text).toContain("at /repo/tests/compliance/e2e/support/demo.ts:306");
    expect(text).toContain("cause: Error (code ECONNRESET)");
    expect(text).not.toContain("socket hang up");
    expect(text).not.toContain("Call log");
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

describe("describeFetchError keeps an allowlist only (ca-cvw.43 evaluation B-1 to B-4)", () => {
  it("drops an ANSI-coloured multi-line Playwright call log, its cookies and auth headers, and keeps the diagnosis", () => {
    const red = (s: string): string => `\u001b[31m${s}\u001b[39m`;
    const dim = (s: string): string => `\u001b[2m${s}\u001b[22m`;
    const cause = Object.assign(new Error("connect ECONNREFUSED cookie=CAUSECOOKIE"), { name: "SystemError", code: "ECONNREFUSED" });
    const error = Object.assign(
      new Error(
        [
          red("route.fetch: socket hang up at http://127.0.0.1:5173/api/posts/abc?code=SECRETCODE"),
          dim("Call log:"),
          dim("  - → DELETE http://127.0.0.1:5173/api/posts/abc?code=SECRETCODE"),
          dim("    - cookie: session_local=SESSIONSECRET"),
          dim("    - Authorization: Bearer BEARERSECRET"),
          dim("    - x-whatever-auth: CUSTOMSECRET"),
          dim("  - ← 200 OK"),
          dim("    - set-cookie: session_local=SETCOOKIESECRET; HttpOnly"),
        ].join("\n"),
        { cause },
      ),
      { name: "Error", code: "ECONNRESET" },
    );
    error.stack = `Error: ${error.message}\n    at Recorder.start (file:///repo/tests/compliance/e2e/support/demo.ts:320:38)\n    at async Promise.all (index 0)`;
    const text = describeFetchError(error);
    for (const secret of ["SECRETCODE", "SESSIONSECRET", "BEARERSECRET", "CUSTOMSECRET", "SETCOOKIESECRET", "CAUSECOOKIE", "127.0.0.1"]) expect(text).not.toContain(secret);
    expect(text).not.toContain("\u001b");
    expect(text).not.toContain("Call log");
    expect(text).toBe(
      "Error: route.fetch: socket hang up at /api/posts/abc (code ECONNRESET)\n    at /repo/tests/compliance/e2e/support/demo.ts:320:38\ncause: SystemError (code ECONNREFUSED)\ncategory: connection reset",
    );
  });

  it("still tells a reset, a timeout, a refused connection, a closed page and a browser network error apart", () => {
    const category = (error: Error): string | undefined => /\ncategory: (.*)$/.exec(describeFetchError(error))?.[1];
    expect(category(new Error("route.fetch: socket hang up"))).toBe("connection reset");
    expect(category(Object.assign(new Error("read failed"), { code: "ECONNRESET" }))).toBe("connection reset");
    expect(category(Object.assign(new Error("route.fetch: Timeout 30000ms exceeded."), { name: "TimeoutError" }))).toBe("timeout");
    expect(category(new Error("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5173"), { code: "ECONNREFUSED" }) }))).toBe("connection refused");
    expect(category(new Error("route.fetch: Target page, context or browser has been closed"))).toBe("target closed");
    expect(category(new Error("route.fetch: net::ERR_CONNECTION_RESET at http://h/api/x?code=SECRET"))).toBe("net::ERR_CONNECTION_RESET");
    expect(category(new Error("something else"))).toBeUndefined();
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

// Added by the ca-cvw.43 evaluation (ai/review/rc02-feedback/04-rc03/evaluations/ca-cvw.43.md).
// Each test is the shape of a real or plausible error text; none of its secrets may survive.
describe("describeFetchError: redaction cannot be bypassed (ca-cvw.43 evaluation)", () => {
  const dim = (line: string): string => `\u001b[2m${line}\u001b[22m`;
  const leaks = (text: string, secrets: readonly string[]): string[] => secrets.filter((s) => text.includes(s));

  it("redacts the cookie and authorization lines when Playwright colours its call log (B-1)", () => {
    // The test runner colours the call log line by line. Seen in a local DEMO-AC-008 run with
    // route.fetch() made to throw: the session cookie reached the assertion message.
    const message = [
      "route.fetch: Timeout 1ms exceeded.",
      "Call log:",
      dim("  - → DELETE http://127.0.0.1:5173/api/posts/abc"),
      dim("    - user-agent: prototype-framework-compliance/0.1.0"),
      dim("    - cookie: session_local=SESSIONSECRET"),
      dim("    - authorization: Bearer BEARERSECRET"),
    ].join("\n");
    const error = Object.assign(new Error(message), { name: "TimeoutError" });
    expect(leaks(describeFetchError(error), ["SESSIONSECRET", "BEARERSECRET"])).toEqual([]);
  });

  it("redacts the value of every request and response header line, whatever its name (B-2)", () => {
    // Playwright lists every header the page sent. The demo is rebuilt from its specification,
    // so a CSRF or custom auth header can carry a secret under any name.
    const error = new Error(
      [
        "route.fetch: socket hang up (ECONNRESET)",
        "Call log:",
        "  - → POST http://127.0.0.1:5173/api/posts",
        "    - x-csrf: CSRFSECRET",
        "    - x-xsrf-protection: XSRFSECRET",
        "    - cf-access-jwt-assertion: JWTSECRET",
        "  - ← 200 OK",
        "    - x-request-auth: RESPONSESECRET",
      ].join("\n"),
    );
    expect(leaks(describeFetchError(error), ["CSRFSECRET", "XSRFSECRET", "JWTSECRET", "RESPONSESECRET"])).toEqual([]);
  });

  it("drops the whole query string even when a value holds ( ) or a quote (B-3)", () => {
    const error = new Error("socket hang up at http://h.example/api/shared?token=ab(PARENSECRET)cd and /api/shared?token=x'QUOTESECRET");
    expect(leaks(describeFetchError(error), ["PARENSECRET", "QUOTESECRET"])).toEqual([]);
    expect(describeRecorded({ method: "GET", path: "/api/shared?token=ab(PARENSECRET)", status: 404 })).toBe("GET /api/shared 404");
  });

  it("drops a fragment and the userinfo of a URL without a scheme (B-3)", () => {
    const error = new Error("navigated to /callback#access_token=FRAGSECRET via //user:PASSSECRET@proxy.example:8080/x");
    expect(leaks(describeFetchError(error), ["FRAGSECRET", "PASSSECRET"])).toEqual([]);
  });

  it("redacts credentials written inline rather than one per line (B-4)", () => {
    const cause = new Error(`request failed: headers: { cookie: '__Host-session=INLINECOOKIE', authorization: 'Token INLINETOKEN' } {"set-cookie":"JSONCOOKIE"}`);
    const error = new Error("fetch failed", { cause });
    expect(leaks(describeFetchError(error), ["INLINECOOKIE", "INLINETOKEN", "JSONCOOKIE"])).toEqual([]);
  });

  it("is not fooled by case variants, and keeps the diagnosis", () => {
    const error = new Error(
      ["READ ECONNRESET at HTTPS://USER:UPSECRET@H.EXAMPLE/Api/X?Code=CODESECRET", "Call log:", "  - COOKIE: COOKIESECRET", "  - Authorization: BASIC BASICSECRET", "  - Proxy-Authorization: PROXYSECRET"].join("\n"),
    );
    const text = describeFetchError(error);
    expect(leaks(text, ["UPSECRET", "CODESECRET", "COOKIESECRET", "BASICSECRET", "PROXYSECRET"])).toEqual([]);
    expect(text).toContain("READ ECONNRESET");
    expect(text).toContain("/Api/X");
  });
});

// Added by the ca-cvw.43 re-evaluation (ai/review/rc02-feedback/04-rc03/evaluations/ca-cvw.43.md, R-1 to R-3).
describe("describeFetchError: the kept first line and frames carry no unquoted secret (ca-cvw.43 re-evaluation)", () => {
  const leaks = (text: string, secrets: readonly string[]): string[] => secrets.filter((s) => text.includes(s));

  it("drops long token-like words from the first line: a JWT, a base64 blob, a bare cookie value, a percent-encoded URL (R-1)", () => {
    const cases = [
      new Error("invalid session eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJKV1RTRUNSRVQifQ.c2lnbmF0dXJl"),
      new Error("unexpected body QkFTRTY0U0VDUkVUQkFTRTY0U0VDUkVU"),
      new Error("rejected session_local SESSIONSECRET0123456789abcdef"),
      new Error("bad http%3A%2F%2Fh%2Fcb%3Fcode%3DPCTSECRET0123"),
      "timed out holding eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJUSFJPV05TRUNSRVQifQ.c2ln",
    ];
    for (const error of cases) {
      const text = describeFetchError(error);
      expect(leaks(text, ["eyJzdWIiOiJKV1RTRUNSRVQifQ", "QkFTRTY0U0VDUkVU", "SESSIONSECRET", "PCTSECRET", "eyJzdWIiOiJUSFJPV05TRUNSRVQifQ"]), text).toEqual([]);
    }
    // The diagnosis survives: plain words, error codes and the path are kept.
    expect(describeFetchError(new Error("route.fetch: socket hang up (ECONNRESET) at http://h/api/posts/c2b3c09e-276f-489e-a438-d83f49faba59"))).toMatch(
      /^Error: route\.fetch: socket hang up \(ECONNRESET\) at \/api\/posts\/c2b3c09e-276f-489e-a438-d83f49faba59/,
    );
  });

  it("drops non-ASCII look-alikes of a separator or credential word (R-1)", () => {
    const text = describeFetchError(new Error("session＝FULLWIDTHSECRET and Веarer CYRILLICSECRET"));
    expect(leaks(text, ["FULLWIDTHSECRET", "CYRILLICSECRET"])).toEqual([]);
  });

  it("keeps only the first line whatever the line separator, and no control characters (R-2)", () => {
    for (const sep of ["\r", " ", " ", "\u0085", "\u000b", "\u000c"]) {
      const text = describeFetchError(new Error(`socket hang up${sep}SEPSECRET`));
      expect(text, JSON.stringify(sep)).not.toContain("SEPSECRET");
      expect(text.split("\n")[0], JSON.stringify(sep)).toBe("Error: socket hang up");
    }
    expect(describeFetchError(new Error("\u001b]8;;http://h/x\u0007link\u001b]8;;\u0007 failed"))).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f]/);
  });

  it("keeps no data: or other inline-content frame (R-3)", () => {
    const error = new Error("x");
    error.stack = ["Error: x", "    at data:text/javascript,DATASECRET:1:1", "    at blob:BLOBSECRET:2:2", "    at /repo/tests/a.ts:3:4"].join("\n");
    const text = describeFetchError(error);
    expect(leaks(text, ["DATASECRET", "BLOBSECRET"])).toEqual([]);
    expect(text).toContain("at /repo/tests/a.ts:3");
  });
});

// Added by the ca-cvw.43 third check (ai/review/rc02-feedback/04-rc03/evaluations/ca-cvw.43.md, S-1 to S-3).
// Paths keep lowercase route words, numbers of up to 4 digits and UUIDs (identifiers such as a
// post ID, which DEMO-AC-008 correlates with the log); any other segment is opaque and replaced.
describe("describeFetchError and describeRecorded: no opaque path segment or short secret (ca-cvw.43 third check)", () => {
  const leaks = (text: string, secrets: readonly string[]): string[] => secrets.filter((s) => text.includes(s));
  const OPAQUE = ["AbCdEfGhIjKlMnOpQrStUvWxYzAbCd", "abcDEFghiJKLmnoPQRstu", "vwxYZabcDEF", "482913", "123456789012"];
  const paths = ["/reset/AbCdEfGhIjKlMnOpQrStUvWxYzAbCd", "/invite/abcDEFghiJKLmnoPQRstu-vwxYZabcDEF_ghiJKLmno", "/callback/482913", "/verify/123456789012"];

  it("replaces opaque segments of a path in the message: mixed-case or long letter runs, codes of 5+ digits (S-1)", () => {
    for (const path of paths) {
      const text = describeFetchError(new Error(`route.fetch: socket hang up at http://h.example${path}`));
      expect(leaks(text, OPAQUE), text).toEqual([]);
    }
    expect(describeFetchError(new Error("socket hang up at http://h/api/auth/mock-login"))).toContain("at /api/auth/mock-login");
  });

  it("replaces opaque segments of the recorded path too, and keeps route words and UUIDs (S-1)", () => {
    for (const path of paths) {
      const text = describeRecorded({ method: "GET", path: `/api${path}?x=1`, status: 404 });
      expect(leaks(text, OPAQUE), text).toEqual([]);
    }
    expect(describeRecorded({ method: "DELETE", path: "/api/posts/c2b3c09e-276f-489e-a438-d83f49faba59", status: 0 })).toBe("DELETE /api/posts/c2b3c09e-276f-489e-a438-d83f49faba59 0");
    expect(describeRecorded({ method: "POST", path: "/api/auth/mock-login", status: 200 })).toBe("POST /api/auth/mock-login 200");
  });

  it("drops short secrets from the message: PINs and one-time codes of 4+ digits, all-caps codes (S-2)", () => {
    for (const [message, secret] of [
      ["your code is 482913", "482913"],
      ["pin 4821 rejected", "4821"],
      ["otp QXZRTB accepted", "QXZRTB"],
    ] as const) {
      expect(describeFetchError(new Error(message)), message).not.toContain(secret);
    }
    // Still kept: a timeout with its unit, a known errno, an HTTP method.
    expect(describeFetchError(new Error("route.fetch: Timeout 30000ms exceeded."))).toContain("route.fetch: Timeout 30000ms exceeded.");
    expect(describeFetchError(new Error("read ECONNRESET on DELETE"))).toContain("read ECONNRESET on DELETE");
  });

  it("drops a random-looking dotted name and keeps only known shapes of code and syscall (S-3)", () => {
    expect(describeFetchError(new Error("bad session.AbCdEfGhIjKlMnOpQrStUvWx here"))).not.toContain("AbCdEfGhIjKlMnOpQrStUvWx");
    expect(describeFetchError(new Error("apiRequestContext._wrapApiCall: read ECONNRESET"))).toContain("apiRequestContext._wrapApiCall: read ECONNRESET");
    const error = Object.assign(new Error("x"), { code: "SECRET_ABCDEFGHIJ", syscall: "Kqzvxmplrtwb" });
    expect(leaks(describeFetchError(error), ["SECRET_ABCDEFGHIJ", "Kqzvxmplrtwb"])).toEqual([]);
    const known = Object.assign(new Error("x"), { code: "UND_ERR_SOCKET", errno: -104, syscall: "read" });
    expect(describeFetchError(known)).toContain("(code UND_ERR_SOCKET, errno -104, syscall read)");
  });
});
