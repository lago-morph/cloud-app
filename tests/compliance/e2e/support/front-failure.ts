/**
 * What the sign-in stack's front (signin-stack.ts `forward`) logs and answers when it turns an
 * exception into its own 502 (root-cause record
 * ai/review/rc02-feedback/04-rc03/diagnoses/e2e005-018-front-502.md). The line goes to stderr, which
 * reaches the public CI job log and the failure artifact, so every query value is replaced: on the
 * sign-in callbacks they are authorization codes and `state` (evaluation
 * ai/review/rc02-feedback/04-rc03/evaluations/ca-cvw.41.md B-1). The route and the query keys are
 * enough to tell which request failed; the stack tells which call threw.
 */
const REDACTED = "<redacted>";

export function frontFailure(worker: string, method: string, url: string, e: unknown): { readonly line: string; readonly body: string } {
  const parsed = new URL(url, "http://front.invalid");
  const rawQuery = parsed.search.replace(/^\?/, "");
  const secrets = new Set<string>();
  for (const [, value] of parsed.searchParams) secrets.add(value);
  for (const pair of rawQuery.split("&")) {
    const eq = pair.indexOf("=");
    if (eq >= 0) secrets.add(pair.slice(eq + 1));
  }
  const ordered = [...secrets].filter((s) => s !== "").sort((a, b) => b.length - a.length);
  const scrub = (text: string): string => ordered.reduce((t, s) => t.split(s).join(REDACTED), text);
  const keys = [...parsed.searchParams.keys()];
  const path = `${parsed.pathname}${keys.length === 0 ? "" : `?${keys.map((k) => `${k}=${REDACTED}`).join("&")}`}`;
  const body = scrub(e instanceof Error ? (e.stack ?? String(e)) : String(e));
  return { line: `signin-stack front (${worker}): ${method} ${path} threw, answering 502: ${body}`, body };
}
