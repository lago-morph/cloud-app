/**
 * Independent evaluator's tests for the masking of a failing `doctor:app`'s relayed output
 * (WP-18 re-evaluation; CLI-REQ-009 "MUST NOT print a secret's value … also in the app check output
 * it relays", CLI-REQ-004; DEC-0964). Written from the requirement and from the cases that broke
 * WP-17's `redact.ts` (its evaluation R-1, R-2), through `readiness` with a real `.dev.vars` and a
 * fake app check that prints what it was given, as a careless error message would.
 *
 * Edge cases (testing-standards resources/edge-cases.md):
 * - text: URL-valued variables (`DATABASE_URL`, a secret-named `…_URL`) whose userinfo or query
 *   carries the credential, printed whole or alone; values holding `"`, `\` or `$`, printed in
 *   their JSON-escaped or `.dev.vars` file form; a value printed percent-encoded; ANSI colour around
 *   a value;
 * - boundaries: a very long line (the value past the kept length); more lines than the cap (the
 *   value in a kept line);
 * - not covered here, as non-blocking (WP-18 re-evaluation N-9): a value split across two lines, and
 *   ANSI codes inside a value; masking cannot be complete for an app's own output (DEC-0960).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setDevVar } from "../../secrets/dev-vars.js";
import { readiness, readinessReport, type DoctorDeps } from "./doctor.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function temp(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `wp18-relay-${label}-`));
  dirs.push(d);
  return d;
}

/** An app whose `doctor:app` fails printing `output`, with `.dev.vars` holding `devVars`. */
async function relayed(output: string, env: Record<string, string>, devVars: Record<string, string> = {}): Promise<string> {
  const dir = temp("app");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "relayapp", dependencies: {}, scripts: { "doctor:app": "the-check" } }));
  let text = "";
  for (const [k, v] of Object.entries(devVars)) text = setDevVar(text, k, v);
  writeFileSync(join(dir, ".dev.vars"), text);
  const home = temp("home");
  const deps: DoctorDeps = {
    env: { CLOUDFLARE_SECRETS_FILE: join(home, "none"), ...env },
    home,
    nodeVersion: () => "22.22.0",
    nodeTypeScript: () => true,
    declaredSecrets: () => Promise.resolve([]),
    pinnedBrowser: () => ({ kind: "found", installed: true }),
    isExecutable: () => false,
    runAppCheck: () => Promise.resolve({ code: 1, output, timedOut: false }),
  };
  const report = readinessReport(await readiness(dir, deps));
  expect(report).toMatch(/missing +app checks +`doctor:app` failed \(exit 1\)/);
  return report;
}

const DB_PASSWORD = "DbPassw0rdSecretValue";
const QUERY_TOKEN = "QueryTok3nSecretValue";
const URL_PASSWORD = "UrlUserinfoPw0rdValue";

describe("doctor relays app-check output without the secrets it knows (DEC-0964)", () => {
  it("masks a DATABASE_URL password and a secret-named _URL variable's query token and userinfo password, printed whole or alone", async () => {
    const env = {
      DATABASE_URL: `postgres://appuser:${DB_PASSWORD}@db.example:5432/app`,
      WEBHOOK_TOKEN_URL: `https://hooks.example/services/x?token=${QUERY_TOKEN}`,
      SERVICE_SECRET_URL: `https://svc:${URL_PASSWORD}@svc.example/v1`,
    };
    const report = await relayed(
      [`password authentication failed: ${DB_PASSWORD}`, `posting to ${env.WEBHOOK_TOKEN_URL}`, `rejected token ${QUERY_TOKEN}`, `login failed for ${URL_PASSWORD}`].join("\n"),
      env,
    );
    for (const v of [DB_PASSWORD, QUERY_TOKEN, URL_PASSWORD]) expect(report, `relayed ${v}`).not.toContain(v);
  });

  it("masks a known value holding a quote, a backslash or a dollar sign in its JSON-escaped and .dev.vars forms, and a known value printed percent-encoded", async () => {
    const quoted = 'abc"defSecret\\ghi1234';
    const dollar = "pa$$wordSecretValue99";
    const spaced = "p@ss word/with%chars1";
    const report = await relayed(
      [JSON.stringify({ error: "bad key", key: quoted }), `SECRET_API_KEY='${dollar.replace(/\$/g, "\\$")}'`, `key=${encodeURIComponent(spaced)}`].join("\n"),
      { SERVICE_API_KEY: quoted, OTHER_TOKEN: spaced },
      { SECRET_API_KEY: dollar },
    );
    expect(report).not.toContain(JSON.stringify(quoted).slice(1, -1));
    expect(report).not.toContain(dollar.replace(/\$/g, "\\$"));
    expect(report).not.toContain(encodeURIComponent(spaced));
  });

  it("masks a value wrapped in ANSI colour, on a very long line, and on the last kept line of a long output", async () => {
    const token = "LongLineTokenSecretValue42";
    const lines = Array.from({ length: 40 }, (_, i) => `line ${String(i)}`);
    lines.push(`\u001b[31m${token}\u001b[0m`, `${"x".repeat(5000)} ${token}`, `${"y".repeat(190)}${token}`);
    const report = await relayed(lines.join("\n"), { APP_TOKEN: token });
    expect(report).not.toContain(token);
    expect(report).not.toContain(token.slice(0, 10));
  });

  // Third check (DEC-0965): further cases.
  it("masks a multi-line known value (a PEM key in the environment or in .dev.vars) printed as it is, line by line", async () => {
    const body = ["MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu", "KUpRKfFLfRYC9AIKjbJTWit+CqvjWYzvQwECAwEAAQ"];
    const pem = ["-----BEGIN PRIVATE KEY-----", ...body, "-----END PRIVATE KEY-----"].join("\n");
    const fromEnv = await relayed(`could not parse the key:\n${pem}`, { SIGNING_PRIVATE_KEY: pem });
    for (const line of body) expect(fromEnv, "a line of the environment's key").not.toContain(line);
    const fromDevVars = await relayedWithRawDevVars(`could not parse the key:\n${pem}`, `SECRET_SIGNING_KEY="${pem.replace(/\n/g, "\\n")}"\n`);
    for (const line of body) expect(fromDevVars, "a line of the .dev.vars key").not.toContain(line);
  });

  it("masks percent-encoded userinfo in both forms, a secret that contains another, and .dev.vars values with quotes", async () => {
    const report = await relayed(
      ["proxy password p@ss:w0rdXYZ", "raw p%40ss%3Aw0rdXYZ", "outer OuterSecretInnerSecret99 inner InnerSecret99", `quoted ab"cd'efQuoteSecret`].join("\n"),
      { HTTPS_PROXY: "http://user:p%40ss%3Aw0rdXYZ@proxy.example:3128", OUTER_TOKEN: "OuterSecretInnerSecret99", INNER_TOKEN: "InnerSecret99" },
      { SECRET_QUOTED: `ab"cd'efQuoteSecret` },
    );
    for (const v of ["p@ss:w0rdXYZ", "p%40ss%3Aw0rdXYZ", "OuterSecret", "InnerSecret99", "efQuoteSecret"]) expect(report, `relayed ${v}`).not.toContain(v);
  });
});

/** As `relayed`, with `.dev.vars` written as raw text (for values `setDevVar` refuses, such as a line break). */
async function relayedWithRawDevVars(output: string, devVarsText: string): Promise<string> {
  const dir = temp("raw");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "relayapp", dependencies: {}, scripts: { "doctor:app": "the-check" } }));
  writeFileSync(join(dir, ".dev.vars"), devVarsText);
  const home = temp("home");
  const deps: DoctorDeps = {
    env: { CLOUDFLARE_SECRETS_FILE: join(home, "none") },
    home,
    nodeVersion: () => "22.22.0",
    nodeTypeScript: () => true,
    declaredSecrets: () => Promise.resolve([]),
    pinnedBrowser: () => ({ kind: "found", installed: true }),
    isExecutable: () => false,
    runAppCheck: () => Promise.resolve({ code: 1, output, timedOut: false }),
  };
  return readinessReport(await readiness(dir, deps));
}
