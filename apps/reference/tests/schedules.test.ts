import { describe, expect, it } from "vitest";
import { open } from "./support";

describe("scheduled jobs", () => {
  it("heartbeat records its run, which GET /ref/schedule returns", async () => {
    const t = await open();
    expect(await (await t.request("/api/ref/schedule")).json()).toEqual({ heartbeat: null });
    const at = new Date("2026-12-01T06:30:00.000Z");
    const run = await t.runSchedule("heartbeat", { scheduledTime: at });
    expect(run.outcome).toBe("succeeded");
    expect(await (await t.request("/api/ref/schedule")).json()).toEqual({ heartbeat: { runId: run.runId, scheduledTime: at.toISOString(), stage: "local" } });
    expect(t.logs().filter((e) => e.requestId === run.runId).map((e) => e.message)).toEqual(["heartbeat recorded"]);
  });

  it("refFail fails, and its error entry names the job", async () => {
    const t = await open();
    const run = await t.runSchedule("refFail");
    expect(run).toMatchObject({ outcome: "failed", code: "CORE.INTERNAL" });
    const error = t.logs().find((e) => e.severity === "error");
    expect(error?.requestId).toBe(run.runId);
    expect(error?.message).toMatch(/^schedule refFail failed with CORE\.INTERNAL\nError: reference schedule failure/);
  });
});
