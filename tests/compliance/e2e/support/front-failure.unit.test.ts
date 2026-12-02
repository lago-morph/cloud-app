import { describe, expect, it } from "vitest";
import { frontFailure } from "./front-failure.js";

// The sign-in stack's front logs the exception it turns into a 502 (root-cause record
// ai/review/rc02-feedback/04-rc03/diagnoses/e2e005-018-front-502.md; evaluation
// ai/review/rc02-feedback/04-rc03/evaluations/ca-cvw.41.md B-1). The job log is public, so neither
// the log line nor the 502 body may carry a query value such as a sign-in code or state.
describe("frontFailure", () => {
  const code = "--Vi4Zwk6qjupUyrSecretCode_0123456789abcdefghij";
  const state = "ph_7K6c6glTk7/state+value";
  const url = `/callback?code=${code}&state=${encodeURIComponent(state)}`;

  it("names the front, the method, the path and the query keys, with no query value", () => {
    const { line } = frontFailure("gate", "GET", url, new Error("boom"));
    expect(line).toContain("signin-stack front (gate): GET /callback?code=<redacted>&state=<redacted> threw, answering 502: Error: boom");
    expect(line).not.toContain(code);
    expect(line).not.toContain(state);
    expect(line).not.toContain(encodeURIComponent(state));
  });

  it("keeps the stack, and removes query values that the error's message or stack repeats", () => {
    const e = new Error(`fetch failed for http://127.0.0.1:1234${url} (state ${state})`);
    const { line, body } = frontFailure("app", "GET", url, e);
    expect(line).toContain("    at ");
    expect(body).toContain("    at ");
    for (const text of [line, body]) {
      expect(text).not.toContain(code);
      expect(text).not.toContain(state);
      expect(text).not.toContain(encodeURIComponent(state));
    }
    expect(body).toContain("fetch failed for http://127.0.0.1:1234/callback?code=<redacted>&state=<redacted>");
  });

  it("handles a thrown non-Error and a URL with no query", () => {
    const { line, body } = frontFailure("app", "POST", "/api/levels/user", "plain");
    expect(line).toBe("signin-stack front (app): POST /api/levels/user threw, answering 502: plain");
    expect(body).toBe("plain");
  });
});
