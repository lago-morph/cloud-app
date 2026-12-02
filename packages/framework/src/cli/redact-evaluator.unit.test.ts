/**
 * No secret on either stream (CLI-REQ-004; DEC-0957 as re-evaluated). Written by WP-17's independent
 * evaluator (testing-standards rule 1) from the requirement, not from `redact.ts`.
 *
 * Edge cases (resources/edge-cases.md):
 * - a secret-named variable whose name ends `_URL` (a webhook or repository URL with a token) is a
 *   credential, not a location: its userinfo and its query values must stay masked, also when
 *   printed on their own;
 * - a URL-valued variable that is not secret-named but carries a password (`DATABASE_URL`): its
 *   password is a credential too, as a proxy URL's is;
 * - a path-only variable (`CLOUDFLARE_SECRETS_FILE`) is still printed as is (setup prints it);
 * - a secret value with characters JSON escapes (`"`, `\`) must not reach the `--json` object.
 */
import { describe, expect, it } from "vitest";
import { captureIo } from "./io.test-support.js";
import { runCommand } from "./main.js";
import { report } from "./outcome.js";
import { main } from "./public.js";
import { redactSecrets, registerSecretValue } from "./redact.js";

const QUERY_TOKEN = "qtok-0123456789abcdef";
const URL_PASSWORD = "ghp-0123456789abcdef";
const DB_PASSWORD = "dbpass-0123456789abcd";
const SECRETS_FILE = "/home/owner/.config/cloudflare-secrets";

describe("redaction of URL-valued credentials in the environment (CLI-REQ-004)", () => {
  it("after start-up, a secret-named _URL variable's query value and userinfo password, and a DATABASE_URL password, are masked wherever printed; a _FILE path is not", async () => {
    const env = {
      PATH: "/usr/bin:/bin",
      WEBHOOK_SECRET_URL: `https://hooks.example.test/in?token=${QUERY_TOKEN}&channel=ops`,
      GIT_TOKEN_URL: `https://owner:${URL_PASSWORD}@git.example.test/repo.git`,
      DATABASE_URL: `postgres://app:${DB_PASSWORD}@db.example.test:5432/app`,
      CLOUDFLARE_SECRETS_FILE: SECRETS_FILE,
    };
    await main(["no-such-command"], { env, io: captureIo() });
    const printed = redactSecrets(
      [
        `webhook ${env.WEBHOOK_SECRET_URL} answered 500`,
        `the hook token ${QUERY_TOKEN} was refused`,
        `authentication failed for password ${URL_PASSWORD}`,
        `could not connect: password ${DB_PASSWORD} rejected`,
        `secrets file: ${SECRETS_FILE}`,
      ].join("\n"),
    );
    expect(printed.includes(QUERY_TOKEN), `a secret _URL variable's query token:\n${printed}`).toBe(false);
    expect(printed.includes(URL_PASSWORD), `a secret _URL variable's password:\n${printed}`).toBe(false);
    expect(printed.includes(DB_PASSWORD), `DATABASE_URL's password:\n${printed}`).toBe(false);
    expect(printed, "a path-only variable is printed as is").toContain(`secrets file: ${SECRETS_FILE}`);
  });
});

describe("the --json object never holds a registered secret, whatever its characters (CLI-REQ-004, CLI-REQ-009)", () => {
  it("a secret holding a quote and a backslash, in a failure message, is masked in the object as on stderr", async () => {
    const secret = 'pa"ss\\word-0123456789';
    registerSecretValue(secret);
    const io = captureIo();
    const code = await runCommand(["deploy", "--json"], io, {
      deploy: {
        summary: "",
        json: true,
        run: async (_args, cio) => {
          cio.stderr(`login failed with ${secret}\n`);
          report(cio, { reason: "step-failed", message: `login failed with ${secret}` });
          return 1;
        },
      },
    });
    expect(code).toBe(1);
    expect(io.err.includes(secret), "the secret on stderr").toBe(false);
    const value = JSON.parse(io.out.trim()) as { message?: string };
    expect(value.message?.includes(secret), `the secret in the object: ${io.out}`).toBe(false);
    expect(io.out.includes(JSON.stringify(secret).slice(1, -1)), "the escaped secret on stdout").toBe(false);
  });
});

/**
 * Third check (WP-17 re-evaluation 2). Scope decided by the evaluator:
 * - in scope: percent-encoded userinfo, the `Basic` authorization form of a URL's credentials (the
 *   wire form of a proxy password, as `Bearer` is of a token), a secret that is a substring of
 *   another, multi-line secret values (a PEM key) printed with other line endings or one line at a
 *   time;
 * - out of scope: arbitrary base64 or other re-encodings of a secret (unbounded; no general rule
 *   can find them), and secrets shorter than 8 characters (DEC-0974 trades them for not masking
 *   ordinary words; documented).
 */
describe("redaction, third check (CLI-REQ-004)", () => {
  const PROXY_PASSWORD = "p@ss/w0rd-1234";
  const PEM_BODY = ["MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7", "VJTUt9Us8cKjMzEfYyjiWA4R4/M2bS1GB4t7NXp98C3SC6dVMvDu"];
  const PEM = ["-----BEGIN PRIVATE KEY-----", ...PEM_BODY, "-----END PRIVATE KEY-----"].join("\n");

  it("a percent-encoded proxy password is masked encoded and decoded, and in its Basic authorization form", async () => {
    const env = { HTTPS_PROXY: `http://owner:${encodeURIComponent(PROXY_PASSWORD)}@proxy.example.test:3128` };
    await main(["no-such-command"], { env, io: captureIo() });
    const basic = Buffer.from(`owner:${PROXY_PASSWORD}`).toString("base64");
    const printed = redactSecrets([`proxy password ${PROXY_PASSWORD} refused`, `encoded ${encodeURIComponent(PROXY_PASSWORD)} refused`, `Proxy-Authorization: Basic ${basic}`].join("\n"));
    expect(printed.includes(PROXY_PASSWORD), printed).toBe(false);
    expect(printed.includes(encodeURIComponent(PROXY_PASSWORD)), printed).toBe(false);
    expect(printed.includes(basic), `the Basic form of the proxy credentials:\n${printed}`).toBe(false);
  });

  it("a secret that is a substring of another: both masked, wherever each appears", () => {
    registerSecretValue("alpha-secret-0001");
    registerSecretValue("alpha-secret-0001-extended-xyz");
    const printed = redactSecrets("long alpha-secret-0001-extended-xyz and short alpha-secret-0001.");
    expect(printed).not.toContain("alpha-secret-0001");
    expect(printed).not.toContain("extended-xyz");
  });

  it("a multi-line secret (a PEM key in a secret-named variable) is masked with CRLF line endings and one line at a time", async () => {
    await main(["no-such-command"], { env: { SERVICE_PRIVATE_KEY: PEM }, io: captureIo() });
    const crlf = redactSecrets(`key:\r\n${PEM.split("\n").join("\r\n")}\r\n`);
    expect(crlf.includes(PEM_BODY[0]!), `CRLF:\n${crlf}`).toBe(false);
    const oneLine = redactSecrets(`    at line 2: ${PEM_BODY[1]!} is not valid base64`);
    expect(oneLine.includes(PEM_BODY[1]!), `one line:\n${oneLine}`).toBe(false);
  });

  it("a multi-line secret written line by line to a human stream, or cut to its first line in the --json message, is masked (line-split output)", async () => {
    await main(["no-such-command"], { env: { SERVICE_PRIVATE_KEY: PEM }, io: captureIo() });
    const io = captureIo();
    await runCommand(["deploy", "--json"], io, {
      deploy: {
        summary: "",
        json: true,
        run: async (_a, cio) => {
          for (const l of PEM.split("\n")) cio.stderr(`[tool] ${l}\n`);
          report(cio, { reason: "step-failed", message: `the key ${PEM.split("\n").slice(1).join("\n")}` });
          return 1;
        },
      },
    });
    for (const body of PEM_BODY) {
      expect(io.err.includes(body), `a key line on stderr:\n${io.err}`).toBe(false);
      expect(io.out.includes(body), `a key line in the object: ${io.out}`).toBe(false);
    }
  });

  it("over-masking stays harmless: a secret-named variable holding an ordinary word keeps the --json object valid and parseable", async () => {
    registerSecretValue("cloudflare");
    const io = captureIo();
    await runCommand(["deploy", "--json"], io, { deploy: { summary: "", json: true, run: async (_a, cio) => (report(cio, { target: "cloudflare", stage: "test-a" }), 0) } });
    const value = JSON.parse(io.out.trim()) as Record<string, unknown>;
    expect(value).toMatchObject({ schema: "prototype-framework/command-outcome/1", command: "deploy", status: "ok" });
  });
});
