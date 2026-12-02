/**
 * `run-schedule <name>` (cli.md §2, CORE-REQ-010, DEC-0889) against a stubbed dev server: the
 * request it sends, and the exit status and message for each answer. The real trigger in workerd is
 * covered by targets/local/schedule-trigger.workerd.unit.test.ts, and end to end by E2E-053.
 *
 * Edge cases (edge-cases.md): no name, an option instead of a name, two arguments; no dev server
 * recorded; the server unreachable; a name needing percent-encoding; success; a failed run; an
 * undeclared name (usage error, 2); a server without the trigger (an older dev); an unexpected
 * answer with no JSON body. Access (anonymous; the trigger's own header) and repetition are the
 * trigger's, covered there.
 */
import { describe, expect, it } from "vitest";
import { UsageError } from "../args.js";
import { captureIo } from "../io.test-support.js";
import { runCommand } from "../main.js";
import { runScheduleCommand, TRIGGER_HEADER, TRIGGER_PATH, type RunScheduleDeps } from "./run-schedule.js";
import { SCHEDULE_TRIGGER_HEADER, SCHEDULE_TRIGGER_PATH } from "../../targets/local/schedule-trigger.js";

const ORIGIN = "http://localhost:5173";

function deps(answer: (() => Response | Promise<Response>) | undefined, server: { origin: string } | null = { origin: ORIGIN }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const d: RunScheduleDeps = {
    devServer: () => server ?? undefined,
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (answer === undefined) throw new TypeError("fetch failed: connect ECONNREFUSED 127.0.0.1:5173");
      return answer();
    },
  };
  return { d, calls };
}

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function usage(command: ReturnType<typeof runScheduleCommand>, args: readonly string[]): Promise<string> {
  try {
    await command(args, captureIo());
  } catch (error) {
    if (error instanceof UsageError) return error.message;
    throw error;
  }
  throw new Error("expected a usage error");
}

describe("run-schedule (CORE-REQ-010, DEC-0889)", () => {
  it("uses the trigger path and header the local runtime registers", () => {
    expect(TRIGGER_PATH).toBe(SCHEDULE_TRIGGER_PATH);
    expect(TRIGGER_HEADER).toBe(SCHEDULE_TRIGGER_HEADER);
  });

  it("posts to the recorded dev server's trigger with its origin and the trigger header, and exits 0 on success", async () => {
    const { d, calls } = deps(() => json({ schedule: "refresh", runId: "run-1", outcome: "succeeded" }, 200));
    const io = captureIo("/apps/notes");
    expect(await runScheduleCommand(d)(["refresh"], io)).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${ORIGIN}/api/__framework/schedules/refresh`);
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.headers).toStrictEqual({ origin: ORIGIN, "X-Framework-Run-Schedule": "1" });
    expect(io.out).toBe("run-schedule: job refresh succeeded (run run-1); its log entries in .logs/ carry the request ID run-1\n");
    expect(io.err).toBe("");
  });

  it("percent-encodes the name in the path", async () => {
    const { d, calls } = deps(() => json({ error: { code: "HTTP.NOT_FOUND", message: 'the app declares no scheduled job "a/b"; declared: refresh', requestId: "r" } }, 404));
    await expect(runScheduleCommand(d)(["a/b"], captureIo())).rejects.toThrow(UsageError);
    expect(calls[0]?.url).toBe(`${ORIGIN}/api/__framework/schedules/a%2Fb`);
  });

  it("a failed run exits 1, naming the code and the run ID to find the error entry", async () => {
    const { d } = deps(() => json({ schedule: "refresh", runId: "run-2", outcome: "failed", code: "CORE.INTERNAL" }, 500));
    const io = captureIo();
    expect(await runScheduleCommand(d)(["refresh"], io)).toBe(1);
    expect(io.err).toBe("run-schedule: job refresh failed with CORE.INTERNAL (run run-2); the error entry with request ID run-2 in .logs/ has the details\n");
    expect(io.out).toBe("");
  });

  it("an undeclared name is a usage error (exit 2 through the CLI) listing the declared jobs", async () => {
    const message = 'the app declares no scheduled job "refesh"; declared: refresh, digest';
    const { d } = deps(() => json({ error: { code: "HTTP.NOT_FOUND", message, requestId: "r" } }, 404));
    expect(await usage(runScheduleCommand(d), ["refesh"])).toBe(message);
  });

  it("with no dev server it exits 1 and says to start dev; nothing is sent", async () => {
    const { d, calls } = deps(() => json({}, 200), null);
    const io = captureIo();
    expect(await runScheduleCommand(d)(["refresh"], io)).toBe(1);
    expect(io.err).toMatch(/no dev server is running for this app; start `dev`/);
    expect(calls).toHaveLength(0);
  });

  it("an unreachable dev server exits 1 naming its origin", async () => {
    const { d } = deps(undefined);
    const io = captureIo();
    expect(await runScheduleCommand(d)(["refresh"], io)).toBe(1);
    expect(io.err).toContain(`the dev server at ${ORIGIN} could not be reached`);
    expect(io.err).toContain("ECONNREFUSED");
  });

  it("a dev server without the trigger (started before an upgrade) exits 1 and says to restart dev", async () => {
    const { d } = deps(() => json({ error: { code: "HTTP.NOT_FOUND", message: "No such API route, or the app reported a missing resource.", requestId: "r" } }, 404));
    const io = captureIo();
    expect(await runScheduleCommand(d)(["refresh"], io)).toBe(1);
    expect(io.err).toContain("restart dev");
  });

  it("an answer without a JSON body exits 1 with its status", async () => {
    const { d } = deps(() => new Response("bad gateway", { status: 502 }));
    const io = captureIo();
    expect(await runScheduleCommand(d)(["refresh"], io)).toBe(1);
    expect(io.err).toBe("run-schedule: the dev server answered 502\n");
  });

  it.each([
    [[], "name the job to run"],
    [["--stage", "prod"], "name the job to run"],
    [["refresh", "digest"], "exactly one argument"],
  ])("refuses arguments %j", async (args, message) => {
    const { d, calls } = deps(() => json({}, 200));
    expect(await usage(runScheduleCommand(d), args)).toContain(message);
    expect(calls).toHaveLength(0);
  });

  it("is a registered command: no name exits 2 with its usage line", async () => {
    const io = captureIo();
    expect(await runCommand(["run-schedule"], io)).toBe(2);
    expect(io.err).toBe("run-schedule: name the job to run: run-schedule <name>\n");
  });
});
