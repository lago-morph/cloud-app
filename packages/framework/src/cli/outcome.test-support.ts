/** Reads a `--json` run's stdout: exactly one line, one object, valid against the outcome contract (CLI-REQ-009). */
import { expect } from "vitest";
import { validateAgainstSchema } from "../evidence/schema.js";
import { OUTCOME_SCHEMA } from "./outcome-schema.js";

export function parseOutcome(stdout: string): Record<string, unknown> {
  const lines = stdout.split("\n").filter((l) => l !== "");
  expect(lines, "exactly one line on stdout").toHaveLength(1);
  const value = JSON.parse(lines[0]!) as Record<string, unknown>;
  expect(validateAgainstSchema(OUTCOME_SCHEMA, value), JSON.stringify(value)).toEqual([]);
  return value;
}
