// For the unit tests that run global-setup.ts or launcher.ts in a child `node`: when the child exits
// before the step a test waits for, the test fails at once with the child's exit and stderr instead of
// waiting out its timeout (root-cause record ai/review/rc02-feedback/04-rc03/diagnoses/local-unit-timeouts.md).
import { type ChildProcess } from "node:child_process";

/** Collects the child's stderr (spawn it with stderr "pipe"); call the result for what it wrote so far. */
export function stderrOf(child: ChildProcess): () => string {
  let text = "";
  child.stderr!.setEncoding("utf8");
  child.stderr!.on("data", (s: string) => (text += s));
  return () => text;
}

/** The failure message for a child that exited (code, signal) before `step`, with its stderr. */
export function earlyExit(step: string, code: number | null, signal: NodeJS.Signals | null, stderr: string): string {
  const hint = stderr.includes("ERR_UNKNOWN_FILE_EXTENSION")
    ? "\nThis Node cannot strip TypeScript (process.features.typescript is false), so the child cannot import the .ts files under test. Run the unit tests on the official Node 22.22.0 the repository pins, for example in Docker's node:22.22.0-bookworm image."
    : "";
  return `the child node exited (code ${code}, signal ${signal}) before ${step}. Its stderr:\n${stderr.trim() || "(empty)"}${hint}`;
}

/**
 * The child's first stdout chunk, trimmed. Rejects with earlyExit(...) as soon as the child's stdio closes
 * (it has exited) without having written to stdout.
 */
export function firstStdout(child: ChildProcess, stderr: () => string, step: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const onClose = (code: number | null, signal: NodeJS.Signals | null): void => reject(new Error(earlyExit(step, code, signal, stderr())));
    child.once("close", onClose);
    child.stdout!.once("data", (b: Buffer) => {
      child.off("close", onClose);
      resolve(b.toString().trim());
    });
  });
}
