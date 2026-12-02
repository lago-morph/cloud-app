/**
 * No secret on either stream (CLI-REQ-004; WP-17 evaluation B-2, B-3; DEC-0974): known secret values
 * and secret-shaped text are replaced before anything is printed.
 */
import { describe, expect, it } from "vitest";
import { REDACTED, redactSecrets, registerSecretValue, secretValuesOf } from "./redact.js";

describe("secretValuesOf (DEC-0974)", () => {
  it("takes the values of secret-named variables and a proxy URL's userinfo, never other values or short ones", () => {
    const values = secretValuesOf({
      CLOUDFLARE_API_TOKEN: "tok-0123456789abcdef",
      MY_SECRET: "s3cr3t-value-long",
      DB_PASSWORD: "hunter2hunter2",
      PATH: "/usr/bin:/bin",
      CLOUDFLARE_ACCOUNT_ID: "acc-0123456789",
      SHORT_TOKEN: "abc",
      CLOUDFLARE_SECRETS_FILE: "/home/owner/.secrets/cloudflare",
      TOKEN_DIR: "/home/owner/tokens",
      HTTPS_PROXY: "http://owner:pa%40ss-word-1@proxy.example:3128",
    });
    expect(values).toEqual(expect.arrayContaining(["tok-0123456789abcdef", "s3cr3t-value-long", "hunter2hunter2", "pa%40ss-word-1", "pa@ss-word-1"]));
    expect(values).not.toContain("/usr/bin:/bin");
    expect(values).not.toContain("acc-0123456789");
    expect(values).not.toContain("abc");
    // A variable that names where a secret is (a file, a folder) is not itself a secret: its path is printed on purpose (setup).
    expect(values).not.toContain("/home/owner/.secrets/cloudflare");
    expect(values).not.toContain("/home/owner/tokens");
  });
});

describe("redactSecrets (DEC-0974)", () => {
  it("replaces every given value, every registered value, bearer tokens and URL userinfo", () => {
    registerSecretValue("registered-generated-value-42");
    const text = [
      "token tok-0123456789abcdef in a line",
      "the generated registered-generated-value-42",
      "Authorization: Bearer abcdefghijklmnopqrstuvwxyz",
      "proxy http://owner:hunter2hunter2@proxy.example:3128 refused",
    ].join("\n");
    const out = redactSecrets(text, ["tok-0123456789abcdef"]);
    expect(out).not.toMatch(/tok-0123456789abcdef|registered-generated-value-42|abcdefghijklmnopqrstuvwxyz|hunter2hunter2|owner:/);
    expect(out).toContain(`token ${REDACTED} in a line`);
    expect(out).toContain(`Bearer ${REDACTED}`);
    expect(out).toContain(`http://${REDACTED}@proxy.example:3128`);
  });

  it("re-evaluation R-1, R-2 (DEC-0974): any URL-valued variable's password and secret-looking query values are secrets; a secret's JSON-escaped and URL-encoded forms are masked too", () => {
    const values = secretValuesOf({ DATABASE_URL: "postgres://app:db-pass-0123456789@db:5432/app", HOOK_URL: "https://h.example/x?token=tok-abcdefghij&channel=ops", SITE_URL: "https://example.test/a" });
    expect(values).toEqual(expect.arrayContaining(["db-pass-0123456789", "tok-abcdefghij"]));
    expect(values).not.toContain("ops");
    expect(values).not.toContain("https://example.test/a");
    const secret = 'quo"te\\back-0123456789';
    const out = redactSecrets(`${JSON.stringify(secret)} ${encodeURIComponent(secret)}`, [secret]);
    expect(out).toBe(`"${REDACTED}" ${REDACTED}`);
  });

  it("third check S-1, S-2 (DEC-0974): any Basic or Bearer authorization value is masked outright; each 8+ character line of a registered multi-line secret is masked on its own", () => {
    expect(redactSecrets("Authorization: Basic dXNlcjpwYXNzd29yZA==")).toBe(`Authorization: Basic ${REDACTED}`);
    registerSecretValue("-----BEGIN KEY-----\nline-one-0123456789\r\nline-two-abcdefghij\n-----END KEY-----");
    expect(redactSecrets("got line-two-abcdefghij")).toBe(`got ${REDACTED}`);
  });

  it("leaves ordinary text alone", () => {
    expect(redactSecrets("deployed notes stage test-abc to cloudflare; database notes-test-abc-db-1")).toBe("deployed notes stage test-abc to cloudflare; database notes-test-abc-db-1");
  });
});
