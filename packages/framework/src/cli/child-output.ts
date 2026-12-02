/**
 * Output of the tools the framework runs for the user (PL-33; DEC-0954).
 *
 * - Node children that get `NODE_USE_ENV_PROXY=1` (SST's providers, smoke's and probe's Vitest
 *   workers, Wrangler under `dev`) would each print Node's `[UNDICI-EHPA] Warning:
 *   EnvHttpProxyAgent is experimental`, which is about Node, not the user's code: their
 *   `NODE_OPTIONS` gets `--disable-warning=UNDICI-EHPA`, which turns off that warning only.
 * - A tool's own lines that the framework prints (the end of a failed SST run; Wrangler's lines
 *   under `dev` are already `[wrangler] `) carry the tool's name as a prefix.
 */

/** Node's option that turns off the experimental proxy-agent warning, and nothing else. */
export const QUIET_CHILD_WARNINGS = "--disable-warning=UNDICI-EHPA";

/** A child's `NODE_OPTIONS`: `existing` (the process's own) plus `QUIET_CHILD_WARNINGS`, once. */
export function quietNodeOptions(existing: string | undefined): string {
  const own = (existing ?? "").trim();
  if (own.split(/\s+/).includes(QUIET_CHILD_WARNINGS)) return own;
  return own === "" ? QUIET_CHILD_WARNINGS : `${own} ${QUIET_CHILD_WARNINGS}`;
}

/** `text` with every non-empty line prefixed `[<tool>] `. */
export function labelToolOutput(tool: string, text: string): string {
  return text
    .split("\n")
    .map((l) => (l.trim() === "" ? l : `[${tool}] ${l}`))
    .join("\n");
}
