/**
 * `AppError` (CORE-REQ-007, HTTP-REQ-002, DEC-0846): a throwable app error with any 4xx/5xx
 * status and a JSON object body. The constructor validates both, so a wrong one fails where it
 * is thrown, not later in the error handler.
 */
import { describe, expect, it } from "vitest";
import { AppError } from "./errors.js";

describe("AppError", () => {
  it("carries its status and body, is an Error, and is named AppError", () => {
    const err = new AppError(502, { message: "upstream unavailable", retryAfter: 30 });
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("AppError");
    expect(err.status).toBe(502);
    expect(err.body).toEqual({ message: "upstream unavailable", retryAfter: 30 });
    expect(err.message).toBe("AppError 502");
  });

  it("accepts every integer status from 400 to 599", () => {
    for (const status of [400, 401, 413, 418, 451, 499, 500, 502, 503, 599]) {
      expect(new AppError(status, {}).status).toBe(status);
    }
  });

  it("rejects a status outside 400..599 or not an integer with a RangeError naming the status", () => {
    for (const status of [0, 200, 302, 399, 600, 1000, -404, 404.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new AppError(status, {}), String(status)).toThrow(RangeError);
      expect(() => new AppError(status, {}), String(status)).toThrow(`AppError status must be an integer from 400 to 599, got ${String(status)}`);
    }
  });

  it("rejects a body that is not a JSON object with a TypeError", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    const bodies: unknown[] = [null, [], ["a"], "text", 42, true, undefined, { n: 10n }, circular];
    for (const body of bodies) {
      expect(() => new AppError(400, body as object), String(body)).toThrow(TypeError);
    }
  });

  it("keeps a JSON copy of the body: later changes to the object do not change it; undefined members are dropped", () => {
    const body: { message: string; detail?: string | undefined; list: number[] } = { message: "a", detail: undefined, list: [1] };
    const err = new AppError(409, body);
    body.message = "changed";
    body.list.push(2);
    expect(err.body).toEqual({ message: "a", list: [1] });
    expect(Object.hasOwn(err.body, "detail")).toBe(false);
  });

  it("accepts an object of an interface type (no index signature needed)", () => {
    interface Problem {
      readonly type: string;
      readonly title: string;
    }
    const problem: Problem = { type: "about:blank", title: "Payload too large" };
    expect(new AppError(413, problem).body).toEqual(problem);
  });

  it("takes an optional log message and cause", () => {
    const cause = new Error("socket hang up");
    const err = new AppError(502, { message: "try later" }, { message: "billing API failed", cause });
    expect(err.message).toBe("billing API failed");
    expect(err.cause).toBe(cause);
  });
});
