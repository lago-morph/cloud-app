/**
 * Test helpers owned by the testing component (contract: docs/contracts/ts/testing.d.ts:
 * `createTestApp`, `connectTestStage`, `connectProbeStage`, `probeTestApp` and their types). `mockUsers` is AUTH's (auth/testing.ts).
 * `createTestApp` lives in `test-app.ts` (B-16); `connectTestStage` in `connect.ts` (C-04).
 */
export type { LogEntry } from "../log/entry.js";
export { createTestApp } from "./test-app.js";
export type { TestApp, TestAppOptions, TestAuthApp, TestCapability, TestClock, TestRole, TestScheduleRun } from "./test-app.js";
export { connectTestStage } from "./connect.js";
export { connectProbeStage, probeTestApp } from "./probe.js";
export type { ProbeClient, ProbeMethod, ProbeRequestInit } from "./probe.js";
export { localTestControls } from "./controls.js";
export type { LocalTestClock, LocalTestControls, TestSeed } from "./controls.js";
