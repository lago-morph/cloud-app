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

/**
 * One module for every command and doctor's relay (DEC-0976, bead ca-cvw.47). WP-17's `redact.ts`,
 * WP-18's `relay-redact.ts` and stop's ad-hoc credential masking (ca-cvw.45) each masked something
 * the others did not; the one module masks the union. Each case below is one that one of the three
 * masked and another did not.
 *
 * Edge cases (resources/edge-cases.md): a variable name with `KEY` or `AUTH` but none of the longer
 * words; `APIKEY` without the underscore; a URL query or fragment value under a parameter name that
 * does not look secret, after `&`, `;` or `#`; `+` in a query value (a space when decoded, and
 * literal); a URL in a path-named variable; a secret query value in a value that is not a URL; a
 * multi-line value with lone `\r` line ends; a value printed shell-escaped, `+`-encoded or with
 * `encodeURI`; a Basic or Bearer value shorter than 8 characters; a URL then an e-mail address in
 * one JSON object (the userinfo rule never crosses a quote, so the object stays valid).
 */
describe("one redaction module: the union of WP-17, WP-18 and stop's masking (DEC-0976)", () => {
  it("takes secret-named values under stop's names (…KEY…, …AUTH…) and WP-18's APIKEY, still never path-named or short ones", () => {
    const values = secretValuesOf({
      SIGNING_KEY: "signing-key-value-0001",
      GITHUB_AUTH: "github-auth-value-0002",
      SERVICE_APIKEY: "service-apikey-value-03",
      SIGNING_KEY_FILE: "/home/owner/.keys/signing",
      AUTH_DIR: "/home/owner/auth",
      OTHER_KEY: "short",
    });
    expect(values).toEqual(expect.arrayContaining(["signing-key-value-0001", "github-auth-value-0002", "service-apikey-value-03"]));
    expect(values).not.toContain("/home/owner/.keys/signing");
    expect(values).not.toContain("/home/owner/auth");
    expect(values).not.toContain("short");
  });

  it("takes every query and fragment value of a URL-valued variable, whatever the parameter's name, raw and decoded with + as a space (WP-18)", () => {
    const values = secretValuesOf({ HOOK_URL: "https://h.example/x?channel=opaque-value-0001;id=opaque-value-0002#state=opaque-value-0003&q=two+words+value" });
    expect(values).toEqual(expect.arrayContaining(["opaque-value-0001", "opaque-value-0002", "opaque-value-0003", "two+words+value", "two words value"]));
  });

  it("takes a URL's credentials from a path-named variable, and a secret-looking query value from a value that is not a URL (WP-17)", () => {
    const values = secretValuesOf({ REPO_HOME: "https://owner:home-url-pass-0001@git.example/x", CALLBACK_PATH: "/cb?token=non-url-token-0002" });
    expect(values).toEqual(expect.arrayContaining(["home-url-pass-0001", "non-url-token-0002"]));
  });

  it("masks a value printed shell-escaped, with \\$ only, +-encoded or with encodeURI, and each line of a multi-line value with lone \\r line ends", () => {
    const v = 'a"b$c d\\e`f-secret';
    const text = [v.replace(/([\\"$`])/g, "\\$1"), v.replace(/\$/g, "\\$"), encodeURIComponent(v).replace(/%20/g, "+"), encodeURI(v)].join(" | ");
    expect(redactSecrets(text, [v])).toBe([REDACTED, REDACTED, REDACTED, REDACTED].join(" | "));
    expect(redactSecrets("got cr-line-two-0123", ["cr-line-one-0123\rcr-line-two-0123"])).toBe(`got ${REDACTED}`);
  });

  it("masks a Basic or Bearer value of any length (WP-18), and keeps a JSON object valid when a URL and an e-mail address share it", () => {
    expect(redactSecrets("Authorization: Bearer abc", [])).toBe(`Authorization: Bearer ${REDACTED}`);
    const json = JSON.stringify({ url: "https://example.test/a", contact: "owner@example.test" });
    expect(redactSecrets(json, [])).toBe(json);
    // A URL with no path: only the quote stops the userinfo rule before the e-mail's `@` (evaluation N-1).
    const noPath = JSON.stringify({ url: "https://example.test", contact: "owner@example.test" });
    expect(redactSecrets(noPath, [])).toBe(noPath);
  });

  it("evaluation B-1: a query value holding ';' is masked whole, in a URL and in a value that is not one (WP-17 split at '&' only)", () => {
    const values = secretValuesOf({ HOOK_URL: "https://h.example/x?token=semi-part-one;semi-part-two#frag", CALLBACK_PATH: "/cb?token=other-part-one;other-part-two&x=1" });
    expect(values).toEqual(expect.arrayContaining(["semi-part-one;semi-part-two", "other-part-one;other-part-two"]));
    expect(redactSecrets("value semi-part-one;semi-part-two and other-part-one;other-part-two", values)).toBe(`value ${REDACTED} and ${REDACTED}`);
  });

  it("evaluation N-1: a query value is also taken up to its first white space (a URL printed in a sentence)", () => {
    const values = secretValuesOf({ CALLBACK_PATH: "/cb?token=space-cut-value-01 trailing words" });
    expect(values).toContain("space-cut-value-01");
  });
});
