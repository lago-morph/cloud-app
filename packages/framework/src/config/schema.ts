/**
 * Validation of a committed per-stage values file against the stage configuration schema
 * (docs/contracts/schemas/stage-config.schema.json, CFG-REQ-002, CFG-REQ-006). The schema is
 * mirrored here in Zod; `schema.unit.test.ts` checks the two agree on every rule. An unknown
 * field anywhere is rejected, so the file has no place for secret values.
 */
import { z } from "zod";
import { FrameworkError } from "../core/errors.js";
import { cronProblem, SCHEDULE_NAME_PATTERN, SCHEDULE_NAME_RULE, SCHEDULE_OFF } from "../core/schedules.js";
import type { ConfigValue } from "./keys.js";

/**
 * A validated values file. `framework` holds no `admins` or `users` list (DEC-0521, DEC-0522):
 * either is rejected as an unknown field. Admins hold the `admin` role in the stage's database.
 */
export interface StageConfigFile {
  readonly values: Readonly<Record<string, ConfigValue>>;
  readonly framework: {
    /** The framework's own email: only the sender's display name (MAIL-REQ-003, DEC-0514). */
    readonly email?: { readonly senderName?: string };
    /** Per-stage cron of a scheduled job, or `"off"` (CORE-REQ-010, DEC-0887). Names are checked against the app at resolution. */
    readonly schedules?: Readonly<Record<string, string>>;
    /**
     * The stage's custom domains (PL-15, DEC-0942): Worker custom domains `deploy` attaches, and
     * the one whose `https://` origin is the stage's public origin. Cloud stages only.
     */
    readonly domains?: StageDomains;
  };
}

/** `framework.domains` (DEC-0942): each hostname once, the canonical one of them. */
export interface StageDomains {
  readonly hostnames: readonly string[];
  readonly canonical: string;
}

/** PAR-548: the most custom domains one stage may declare. */
export const DOMAINS_MAX = 10;

/**
 * The contract's hostname pattern (DEC-0942): lower-case letters, digits and dashes in labels of
 * 1–63 characters, no dash at a label's ends, at least two labels, the last starting with a
 * letter (so no IP address); no wildcard, port, scheme or trailing dot. At most 253 characters.
 */
export const HOSTNAME_PATTERN = "^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$";
const HOSTNAME = new RegExp(HOSTNAME_PATTERN);
const HOSTNAME_RULE = "must be a lower-case hostname such as app.example.com (letters, digits and dashes; no scheme, port, wildcard or trailing dot)";

const value = z.union([z.string(), z.number().int(), z.boolean(), z.array(z.string())], {
  error: "must be a string, an integer, a boolean, or a list of strings",
});

/** The contract's `framework.email.senderName` pattern: no address syntax, quote or line break. */
const SENDER_NAME = /^[^<>"\\@\r\n]+$/;

const stageConfig = z.strictObject({
  values: z.record(z.string(), value),
  framework: z.strictObject({
    email: z
      .strictObject({
        senderName: z
          .string()
          .min(1, "must not be empty")
          .max(64, "must be at most 64 characters")
          .regex(SENDER_NAME, "must not contain <, >, \", \\, @ or a line break")
          .optional(),
      })
      .optional(),
    schedules: z
      .record(
        z.string().regex(SCHEDULE_NAME_PATTERN, SCHEDULE_NAME_RULE),
        z.string().refine((cron) => cron === SCHEDULE_OFF || cronProblem(cron) === undefined, {
          error: (issue) => `must be "${SCHEDULE_OFF}" or a cron expression: ${cronProblem(issue.input) ?? "invalid"}`,
        }),
      )
      .optional(),
    domains: z
      .strictObject({
        hostnames: z
          .array(z.string().max(253, HOSTNAME_RULE).regex(HOSTNAME, HOSTNAME_RULE).refine((h) => !h.endsWith(".workers.dev") && h !== "workers.dev", "is a workers.dev address, which every stage already has; list only your own domains"))
          .min(1, "must list at least one hostname")
          .max(DOMAINS_MAX, `must list at most ${String(DOMAINS_MAX)} hostnames (PAR-548)`),
        canonical: z.string(),
      })
      .superRefine((d, ctx) => {
        const seen = new Set<string>();
        for (const h of d.hostnames) {
          if (seen.has(h)) ctx.addIssue({ code: "custom", path: ["hostnames"], message: `lists "${h}" more than once` });
          seen.add(h);
        }
        if (!d.hostnames.includes(d.canonical)) ctx.addIssue({ code: "custom", path: ["canonical"], message: "canonical must be one of framework.domains.hostnames" });
      })
      .optional(),
  }),
});

/**
 * Parses and validates the text of `file`. Throws CORE.MISCONFIGURED naming the file and every
 * problem found (the build prints it).
 */
export function parseStageConfig(text: string, file: string): StageConfigFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw invalid(file, [`not valid JSON (${err instanceof Error ? err.message : String(err)})`]);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw invalid(file, ["must be a JSON object with \"values\" and \"framework\""]);
  }
  const result = stageConfig.safeParse(data);
  if (!result.success) throw invalid(file, result.error.issues.flatMap(describeIssue));
  const { email, domains, schedules } = result.data.framework;
  return {
    values: result.data.values,
    framework: {
      ...(email === undefined ? {} : { email: email.senderName === undefined ? {} : { senderName: email.senderName } }),
      ...(domains === undefined ? {} : { domains: { hostnames: [...domains.hostnames], canonical: domains.canonical } }),
      ...(schedules === undefined ? {} : { schedules }),
    },
  };
}

function describeIssue(issue: z.core.$ZodIssue): string[] {
  const where = issue.path.map(String).join(".");
  if (issue.code === "unrecognized_keys") {
    return issue.keys.map((key) => `unknown field "${where === "" ? key : `${where}.${key}`}"`);
  }
  // A record key that breaks its rule (a job name in `framework.schedules`): the key rule's own message.
  if (issue.code === "invalid_key") return [`"${where}": ${issue.issues.map((i) => i.message).join("; ")}`];
  return [`"${where}": ${issue.message}`];
}

function invalid(file: string, problems: readonly string[]): FrameworkError {
  return new FrameworkError("CORE.MISCONFIGURED", `${file} does not match the stage configuration schema:\n- ${problems.join("\n- ")}`);
}
