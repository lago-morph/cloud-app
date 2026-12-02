/**
 * Scheduled jobs (core.md §2 "Scheduled jobs", CORE-REQ-010, DEC-0886..DEC-0889). An app declares
 * named jobs in `defineApp({ schedules })`, each with a cron expression in the platform's syntax
 * (Cloudflare Cron Triggers: five fields, UTC, day of week 1 = Sunday … 7 = Saturday). A stage's
 * values file may replace a job's cron or turn the job off on that stage (`framework.schedules`).
 * This module holds the name and cron rules and the per-stage resolution; running a job is the
 * stage runtime's (`targets/stage.ts`). Workers-compatible: no Node APIs and no Zod.
 */
import { FrameworkError } from "./errors.js";

/** PAR-520: maximum length of a scheduled job's name. */
export const SCHEDULE_NAME_MAX_LENGTH = 40;

export const SCHEDULE_NAME_PATTERN = new RegExp(`^[a-z][a-zA-Z0-9]{0,${SCHEDULE_NAME_MAX_LENGTH - 1}}$`);

export const SCHEDULE_NAME_RULE = `job names are lowerCamelCase: a lowercase letter, then letters and digits, at most ${SCHEDULE_NAME_MAX_LENGTH} characters (PAR-520)`;

/** The value of `framework.schedules.<name>` that turns a job off on a stage. */
export const SCHEDULE_OFF = "off";

interface Field {
  readonly name: string;
  readonly min: number;
  readonly max: number;
  /** Three-letter names, first one = `min`. */
  readonly names?: readonly string[];
  /** Extra Quartz-style characters the platform accepts in this field. */
  readonly extra: "" | "LW" | "L#";
}

const FIELDS: readonly Field[] = [
  { name: "minute", min: 0, max: 59, extra: "" },
  { name: "hour", min: 0, max: 23, extra: "" },
  { name: "day of month", min: 1, max: 31, extra: "LW" },
  { name: "month", min: 1, max: 12, names: ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"], extra: "" },
  { name: "day of week", min: 1, max: 7, names: ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"], extra: "L#" },
];

function valueOf(field: Field, text: string): number | undefined {
  if (/^\d{1,2}$/.test(text)) {
    const n = Number(text);
    return n >= field.min && n <= field.max ? n : undefined;
  }
  const index = field.names?.indexOf(text.toUpperCase()) ?? -1;
  return index < 0 ? undefined : field.min + index;
}

/** True when `part` (one comma-separated item) is valid for `field`. */
function validPart(field: Field, part: string): boolean {
  if (field.extra === "LW") {
    if (part === "L" || part === "LW") return true;
    const w = /^(\d{1,2})W$/.exec(part);
    if (w) return valueOf(field, w[1] ?? "") !== undefined;
  }
  if (field.extra === "L#") {
    const last = /^([^#L]+)L$/.exec(part);
    if (last) return valueOf(field, last[1] ?? "") !== undefined;
    const nth = /^([^#]+)#([1-5])$/.exec(part);
    if (nth) return valueOf(field, nth[1] ?? "") !== undefined;
    if (part === "L") return true;
  }
  const [range, step, ...rest] = part.split("/");
  if (range === undefined || rest.length > 0) return false;
  if (step !== undefined && !(/^\d{1,2}$/.test(step) && Number(step) >= 1)) return false;
  if (range === "*") return true;
  const bounds = range.split("-");
  if (bounds.length > 2) return false;
  const from = valueOf(field, bounds[0] ?? "");
  if (from === undefined) return false;
  if (bounds.length === 1) return true;
  const to = valueOf(field, bounds[1] ?? "");
  return to !== undefined && from <= to;
}

/**
 * Why `cron` is not a cron expression the platform accepts, or undefined when it is. Five fields
 * separated by single spaces, no leading or trailing space (so the expression the platform reports
 * when it fires is the one declared): minute 0-59, hour 0-23, day of month 1-31 (also `L`, `W`),
 * month 1-12 or JAN-DEC, day of week 1-7 or SUN-SAT (1 = Sunday; also `L`, `#`); each field `*`, a
 * value, a range `a-b`, a step `/n`, or a comma-separated list of those.
 */
export function cronProblem(cron: unknown): string | undefined {
  if (typeof cron !== "string") return "must be a string";
  const fields = cron.split(" ");
  if (fields.length !== 5 || fields.some((f) => f === "")) {
    return "must have five fields (minute hour day-of-month month day-of-week) separated by single spaces, in UTC";
  }
  for (const [i, field] of FIELDS.entries()) {
    const text = fields[i] ?? "";
    if (!text.split(",").every((part) => validPart(field, part))) {
      const names = field.names === undefined ? "" : ` or ${field.names[0] ?? ""}-${field.names[field.names.length - 1] ?? ""}`;
      const sunday = field.name === "day of week" ? " (1 = Sunday)" : "";
      return `field ${String(i + 1)} (${field.name}) ${JSON.stringify(text)} is not valid: use *, ${String(field.min)}-${String(field.max)}${names}${sunday}, ranges a-b, steps /n and lists`;
    }
  }
  return undefined;
}

/** The jobs as an app declares them, reduced to what the framework checks and resolves. */
export type DeclaredSchedules = Readonly<Record<string, { readonly cron: string; readonly run: unknown }>>;

/**
 * Throws CORE.MISCONFIGURED listing every problem in the app's `schedules` (names, crons, handlers).
 * The build and `createTestApp` call it; an app without `schedules` passes.
 */
export function checkSchedules(schedules: unknown): void {
  if (schedules === undefined) return;
  if (schedules === null || typeof schedules !== "object" || Array.isArray(schedules)) {
    throw new FrameworkError("CORE.MISCONFIGURED", "schedules must be an object of named jobs, such as { refresh: { cron: \"0 6 * * *\", run } }");
  }
  const problems: string[] = [];
  for (const [name, job] of Object.entries(schedules as Record<string, unknown>)) {
    if (!SCHEDULE_NAME_PATTERN.test(name)) problems.push(`job ${JSON.stringify(name)}: ${SCHEDULE_NAME_RULE}`);
    if (job === null || typeof job !== "object") {
      problems.push(`job ${JSON.stringify(name)} must be { cron, run }`);
      continue;
    }
    const { cron, run } = job as { cron?: unknown; run?: unknown };
    const problem = cronProblem(cron);
    if (problem !== undefined) problems.push(`job ${JSON.stringify(name)}: cron ${problem}`);
    if (typeof run !== "function") problems.push(`job ${JSON.stringify(name)}: run must be a function`);
  }
  if (problems.length > 0) throw new FrameworkError("CORE.MISCONFIGURED", `the app's schedules are invalid:\n- ${problems.join("\n- ")}`);
}

/**
 * A valid cron in one canonical form: month and day names, and the `L`/`W` letters, in upper case
 * (`mon-fri` becomes `MON-FRI`). The platform accepts names in any case; deploying and matching the
 * upper-case form keeps the declared cron equal to the cron a fired event reports (DEC-0886 amended).
 */
export function normalizeCron(cron: string): string {
  return cron.toUpperCase();
}

/**
 * Each declared job's cron on one stage, normalised (`normalizeCron`): the stage's override
 * (`framework.schedules`) when it has one, otherwise the declared cron; jobs turned off on the stage
 * are left out. Declared order.
 */
export function stageCrons(schedules: DeclaredSchedules | undefined, overrides: Readonly<Record<string, string>> | undefined): readonly { readonly name: string; readonly cron: string }[] {
  const jobs: { name: string; cron: string }[] = [];
  for (const [name, job] of Object.entries(schedules ?? {})) {
    const override = overrides !== undefined && Object.hasOwn(overrides, name) ? overrides[name] : undefined;
    const cron = override ?? job.cron;
    if (cron !== SCHEDULE_OFF) jobs.push({ name, cron: normalizeCron(cron) });
  }
  return jobs;
}

/** The distinct cron expressions of a stage, in first-use order: one platform trigger each. */
export function distinctCrons(jobs: readonly { readonly cron: string }[]): readonly string[] {
  return [...new Set(jobs.map((j) => j.cron))];
}
