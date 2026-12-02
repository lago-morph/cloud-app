/**
 * Scheduled jobs: declaration rules (names, crons, handlers), the per-stage override in the values
 * file and its resolution (CORE-REQ-010, DEC-0886, DEC-0887).
 *
 * Edge cases (testing-standards, edge-cases.md):
 * - boundaries: no `schedules`, an empty object, one job; a name of exactly PAR-520 characters and
 *   one past it; each cron field at its lowest and highest value and one past (minute 60, hour 24,
 *   day 0 and 32, month 0 and 13, day of week 0 and 8: 0 is not Cloudflare's Sunday);
 * - text: month and weekday names in any case, unknown names, extra or missing spaces, a leading or
 *   trailing space (the platform reports the declared text when it fires), a name with a dash, an
 *   upper-case first letter, a non-ASCII letter;
 * - order: a stage's jobs and distinct crons keep the declared order;
 * - access, repetition, time: not applicable to a declaration (they are covered where jobs run:
 *   test-app.unit.test.ts, run-schedule.unit.test.ts, the workerd tests).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tag } from "../../../../tests/support/tags.js";
import { FrameworkError } from "./errors.js";
import { checkSchedules, cronProblem, distinctCrons, SCHEDULE_NAME_MAX_LENGTH, normalizeCron, SCHEDULE_NAME_PATTERN, stageCrons } from "./schedules.js";
import { parseStageConfig } from "../config/schema.js";
import { resolveConfig } from "../config/resolve.js";
import { createDeployment } from "./identity.js";

const run = async () => {};

function rejected(fn: () => void): FrameworkError {
  try {
    fn();
  } catch (error) {
    if (error instanceof FrameworkError) return error;
    throw error;
  }
  throw new Error("expected a rejection");
}

describe("cron expressions (Cloudflare Cron Triggers syntax, UTC)", () => {
  it.each([
    "* * * * *",
    "0 6 * * *",
    "*/15 * * * *",
    "0 0 1 1 1",
    "59 23 31 12 7",
    "0 9 * * MON-FRI",
    "0 9 * * mon-fri",
    "0 9 * jan,Jul *",
    "0 0 L * *",
    "0 0 LW * *",
    "0 0 15W * *",
    "0 0 * * 6L",
    "0 0 * * FRI#2",
    "0,30 8-18/2 1-15 */3 2-6",
  ])("accepts %j", (cron) => {
    expect(cronProblem(cron)).toBeUndefined();
  });

  it.each([
    ["60 * * * *", "field 1 (minute)"],
    ["* 24 * * *", "field 2 (hour)"],
    ["* * 0 * *", "field 3 (day of month)"],
    ["* * 32 * *", "field 3 (day of month)"],
    ["* * * 0 *", "field 4 (month)"],
    ["* * * 13 *", "field 4 (month)"],
    ["* * * * 0", "1 = Sunday"],
    ["* * * * 8", "field 5 (day of week)"],
    ["* * * FOO *", "field 4 (month)"],
    ["* * * * FRIDAY", "field 5 (day of week)"],
    ["*/0 * * * *", "field 1 (minute)"],
    ["5-1 * * * *", "field 1 (minute)"],
    ["1-2-3 * * * *", "field 1 (minute)"],
    ["* * L * L#", "field 5 (day of week)"],
    ["* * * * * *", "five fields"],
    ["* * * *", "five fields"],
    ["*  * * * *", "five fields"],
    [" * * * * *", "five fields"],
    ["* * * * * ", "five fields"],
    ["", "five fields"],
    ["@daily", "five fields"],
  ])("rejects %j, saying which part is wrong", (cron, why) => {
    expect(cronProblem(cron)).toContain(why);
  });

  it("rejects a value that is not a string", () => {
    expect(cronProblem(5)).toBe("must be a string");
  });
});

describe("checkSchedules: the app's declaration (DEC-0886)", () => {
  it("passes no schedules, an empty object and valid jobs", () => {
    expect(() => checkSchedules(undefined)).not.toThrow();
    expect(() => checkSchedules({})).not.toThrow();
    expect(() => checkSchedules({ refresh: { cron: "0 6 * * *", run }, a: { cron: "* * * * *", run } })).not.toThrow();
  });

  it(`a name of exactly ${String(SCHEDULE_NAME_MAX_LENGTH)} characters (PAR-520) passes; one more is refused`, () => {
    expect(() => checkSchedules({ ["a".repeat(SCHEDULE_NAME_MAX_LENGTH)]: { cron: "* * * * *", run } })).not.toThrow();
    const error = rejected(() => checkSchedules({ ["a".repeat(SCHEDULE_NAME_MAX_LENGTH + 1)]: { cron: "* * * * *", run } }));
    expect(error.code).toBe("CORE.MISCONFIGURED");
    expect(error.message).toContain("PAR-520");
  });

  it.each(["Refresh", "daily-digest", "daily_digest", "1st", "", "rëfresh", "a/b"])("refuses the name %j", (name) => {
    const error = rejected(() => checkSchedules({ [name]: { cron: "* * * * *", run } }));
    expect(error.message).toContain(JSON.stringify(name));
    expect(error.message).toContain("lowerCamelCase");
  });

  it("lists every problem at once: a bad cron, a missing handler, a job that is not an object", () => {
    const error = rejected(() => checkSchedules({ a: { cron: "* * * * 0", run }, b: { cron: "* * * * *" }, c: null }));
    expect(error.message).toContain('job "a": cron');
    expect(error.message).toContain('job "b": run must be a function');
    expect(error.message).toContain('job "c" must be { cron, run }');
  });

  it("refuses schedules that are not an object of jobs", () => {
    expect(rejected(() => checkSchedules([])).message).toContain("object of named jobs");
    expect(rejected(() => checkSchedules(null)).message).toContain("object of named jobs");
  });
});

describe("stageCrons and distinctCrons: a stage's jobs (DEC-0887)", () => {
  const schedules = { refresh: { cron: "0 6 * * *", run }, digest: { cron: "0 7 * * MON", run }, cleanup: { cron: "0 6 * * *", run } };

  it("without overrides every job keeps its declared cron, in declared order", () => {
    expect(stageCrons(schedules, undefined)).toEqual([
      { name: "refresh", cron: "0 6 * * *" },
      { name: "digest", cron: "0 7 * * MON" },
      { name: "cleanup", cron: "0 6 * * *" },
    ]);
  });

  it("an override replaces a cron; \"off\" leaves the job out; others are kept", () => {
    expect(stageCrons(schedules, { refresh: "*/5 * * * *", digest: "off" })).toEqual([
      { name: "refresh", cron: "*/5 * * * *" },
      { name: "cleanup", cron: "0 6 * * *" },
    ]);
  });

  it("an app without jobs has none", () => {
    expect(stageCrons(undefined, undefined)).toEqual([]);
    expect(distinctCrons([])).toEqual([]);
  });

  it("jobs sharing a cron need one trigger: distinct crons in first-use order", () => {
    expect(distinctCrons(stageCrons(schedules, undefined))).toEqual(["0 6 * * *", "0 7 * * MON"]);
  });
});

describe("framework.schedules in the values file (stage-config.schema.json, DEC-0887)", () => {
  const FILE = "config/cloudflare/prod.json";
  const parse = (framework: unknown) => parseStageConfig(JSON.stringify({ values: {}, framework }), FILE);

  it("accepts crons and \"off\" per job, and keeps them", () => {
    expect(parse({ schedules: { refresh: "*/5 * * * *", digest: "off" } }).framework.schedules).toEqual({ refresh: "*/5 * * * *", digest: "off" });
    expect(parse({ schedules: {} }).framework.schedules).toEqual({});
    expect(parse({}).framework.schedules).toBeUndefined();
  });

  it.each([
    ["a bad cron", { refresh: "* * * * 0" }, '"framework.schedules.refresh"'],
    ["an empty cron", { refresh: "" }, '"framework.schedules.refresh"'],
    ["a non-string", { refresh: 5 }, '"framework.schedules.refresh"'],
    ["\"OFF\" (only \"off\" turns a job off)", { refresh: "OFF" }, '"framework.schedules.refresh"'],
    ["a bad job name", { "daily-digest": "off" }, "lowerCamelCase"],
  ])("rejects %s, naming where", (_label, schedules, where) => {
    const error = rejected(() => parse({ schedules }));
    expect(error.code).toBe("CORE.MISCONFIGURED");
    expect(error.message).toContain(FILE);
    expect(error.message).toContain(where);
  });

  it("the contract's job-name pattern is the framework's", () => {
    const contract = JSON.parse(readFileSync(new URL("../../../../docs/contracts/schemas/stage-config.schema.json", import.meta.url), "utf8")) as {
      properties: { framework: { properties: { schedules: { propertyNames: { pattern: string } } } } };
    };
    expect(contract.properties.framework.properties.schedules.propertyNames.pattern).toBe(SCHEDULE_NAME_PATTERN.source);
  });

  const resolve = (schedules: readonly string[], framework: unknown) =>
    resolveConfig({ deployment: createDeployment({ app: "notes", stage: "prod", target: "cloudflare" }), declaration: {}, secrets: [], schedules, file: FILE, config: parseStageConfig(JSON.stringify({ values: {}, framework }), FILE) });

  it(tag("CORE-AC-011", "per-stage override: a declared job's override is resolved into the embedded configuration"), () => {
    expect(resolve(["refresh"], { schedules: { refresh: "off" } }).schedules).toEqual({ refresh: "off" });
    expect(resolve(["refresh"], {}).schedules).toBeUndefined();
  });

  it("an override for a job the app does not declare is refused at build, naming it", () => {
    const error = rejected(() => resolve(["refresh"], { schedules: { refrsh: "off" } }));
    expect(error.code).toBe("CORE.MISCONFIGURED");
    expect(error.message).toContain('framework.schedules: job "refrsh" is not declared by the app');
  });
});

describe("cron names are normalised to upper case (evaluation N-1)", () => {
  it("normalizeCron upper-cases month and day names and the L/W letters, and nothing else changes", () => {
    expect(normalizeCron("0 9 * jan,Jul mon-fri")).toBe("0 9 * JAN,JUL MON-FRI");
    expect(normalizeCron("0 0 lw * fri#2")).toBe("0 0 LW * FRI#2");
    expect(normalizeCron("*/15 0-6 1 1 1")).toBe("*/15 0-6 1 1 1");
  });

  it("a stage's crons, declared or overridden, are normalised; distinct crons count a name in any case once", () => {
    const jobs = stageCrons({ a: { cron: "0 9 * * mon-fri", run }, b: { cron: "0 9 * * MON-FRI", run }, c: { cron: "0 0 * * sun", run } }, { c: "0 1 * dec Sat" });
    expect(jobs).toEqual([
      { name: "a", cron: "0 9 * * MON-FRI" },
      { name: "b", cron: "0 9 * * MON-FRI" },
      { name: "c", cron: "0 1 * DEC SAT" },
    ]);
    expect(distinctCrons(jobs)).toEqual(["0 9 * * MON-FRI", "0 1 * DEC SAT"]);
  });
});
