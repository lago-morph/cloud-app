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
