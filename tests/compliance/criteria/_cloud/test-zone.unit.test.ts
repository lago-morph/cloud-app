/**
 * The custom-domain criteria's test zone (CF-AC-004, E2E-081; DEC-0947): explicit configuration,
 * never picked by the tests, and `blocked` (a missing prerequisite), never skipped or passed, when
 * absent or not a zone name.
 */
import { describe, expect, it } from "vitest";
import { PREREQUISITE_MARKER, PrerequisiteMissingError } from "../../harness/blocked.js";
import { requireTestZone, TEST_ZONE_ENV, testHostnames } from "./test-zone.js";

const blockedDetail = (env: Record<string, string | undefined>): string => {
  try {
    requireTestZone(env);
  } catch (error) {
    expect(error).toBeInstanceOf(PrerequisiteMissingError);
    return (error as Error).message;
  }
  throw new Error("expected a missing prerequisite");
};

describe("requireTestZone", () => {
  it("returns the configured zone, trimmed and lower-cased", () => {
    expect(TEST_ZONE_ENV).toBe("COMPLIANCE_CLOUDFLARE_TEST_ZONE");
    expect(requireTestZone({ [TEST_ZONE_ENV]: " Tests.Example.Org " })).toBe("tests.example.org");
  });

  it.each([
    ["unset", {}],
    ["empty", { [TEST_ZONE_ENV]: "" }],
    ["only spaces", { [TEST_ZONE_ENV]: "   " }],
  ])("%s: blocked, naming the variable and the open owner question", (_label, env) => {
    const detail = blockedDetail(env);
    expect(detail.startsWith(PREREQUISITE_MARKER)).toBe(true);
    expect(detail).toContain(TEST_ZONE_ENV);
    expect(detail).toContain("OQ-4");
    expect(detail).toContain("nothing was deployed");
  });

  it.each(["https://example.org", "example", "*.example.org", "example.org/path", "exa mple.org", "192.0.2.1"])("a value that is not a zone name (%s) is blocked, naming it", (value) => {
    const detail = blockedDetail({ [TEST_ZONE_ENV]: value });
    expect(detail).toContain("is not a zone name");
  });
});

describe("testHostnames", () => {
  it("names two hostnames per stage under the zone, the canonical first, each within the hostname rules", () => {
    expect(testHostnames("test-abc123", "tests.example.org")).toEqual({ canonical: "test-abc123.tests.example.org", second: "www-test-abc123.tests.example.org" });
  });
});
