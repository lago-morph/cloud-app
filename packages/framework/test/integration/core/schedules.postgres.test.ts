/**
 * Scheduled jobs on the Postgres dialect (PGlite). The dialect is selected before the framework is
 * loaded (../sql/support/dialect.ts).
 */
import { selectDialect } from "../sql/support/dialect.js";

selectDialect("postgres");
const { defineSchedulesSuite } = await import("./schedules.suite.js");
defineSchedulesSuite("postgres");
