import { describe, expect, it } from "vitest";
import { connectTestStage as implemented } from "./connect.js";
import { connectProbeStage, connectTestStage, probeTestApp } from "./index.js";
import { connectProbeStage as probeImplemented, probeTestApp as probeTestAppImplemented } from "./probe.js";

describe("./testing exports (testing.d.ts)", () => {
  it("connectTestStage is the smoke connection, not a stub", () => {
    expect(connectTestStage).toBe(implemented);
  });

  it("connectProbeStage and probeTestApp are the observe-only probe client (PL-30, DEC-0910)", () => {
    expect(connectProbeStage).toBe(probeImplemented);
    expect(probeTestApp).toBe(probeTestAppImplemented);
  });
});
