/**
 * Masking known and secret-shaped values in text `doctor` relays (DEC-0964; WP-18 evaluation B-1).
 * Edge cases: a value shorter than 8 characters (kept), a value that contains another (longest
 * first), a percent-encoded proxy password, a URL with userinfo not known in advance, a bearer
 * token, a location variable (`CLOUDFLARE_SECRETS_FILE`, kept).
 *
 * WP-18's suite for its own `cli/commands/relay-redact.ts`, moved unchanged but for the import when
 * the two modules became one, `cli/redact.ts` (DEC-0976, bead ca-cvw.47). Kept in its own file:
 * `redact.unit.test.ts` registers process-wide values that would change these exact outputs.
 */
import { describe, expect, it } from "vitest";
import { redactSecrets, REDACTED, secretValuesOf } from "./redact.js";

describe("secretValuesOf", () => {
  it("takes secret-named variables and proxy userinfo, not location variables or short values", () => {
    const values = secretValuesOf({
      CLOUDFLARE_API_TOKEN: "tok-0123456789",
      CLOUDFLARE_SECRETS_FILE: "/home/u/.secrets/cloudflare",
      MY_API_KEY: "short",
      HTTPS_PROXY: "http://user:p%40ss-word-1@proxy:3128",
      PATH: "/usr/bin",
    });
    expect(values).toContain("tok-0123456789");
    expect(values).toContain("p%40ss-word-1");
    expect(values).toContain("p@ss-word-1");
    expect(values).not.toContain("/home/u/.secrets/cloudflare");
    expect(values).not.toContain("short");
  });
});

describe("secretValuesOf: URL-valued variables (DEC-0965)", () => {
  it("takes the userinfo, password and query values of any URL-valued variable, and skips only path-like names", () => {
    const values = secretValuesOf({
      DATABASE_URL: "postgres://app:Pg-password-1@db:5432/x?sslkey=Ssl-key-value-2",
      KEYS_DIR: "/very/long/path/to/keys",
      SIGNING_KEY_HOME: "/home/user/signing",
    });
    for (const v of ["app:Pg-password-1", "Pg-password-1", "Ssl-key-value-2"]) expect(values).toContain(v);
    expect(values).not.toContain("/very/long/path/to/keys");
    expect(values).not.toContain("/home/user/signing");
  });
});

describe("redactSecrets", () => {
  it("masks a value's JSON-escaped, shell-escaped and percent-encoded forms (DEC-0965)", () => {
    const v = 'a"b$c d\\e-secret';
    const text = [JSON.stringify(v), v.replace(/([\\"$`])/g, "\\$1"), encodeURIComponent(v)].join(" | ");
    expect(redactSecrets(text, [v])).toBe(`"${REDACTED}" | ${REDACTED} | ${REDACTED}`);
  });

  it("replaces known values (longest first), bearer tokens and any URL userinfo", () => {
    const out = redactSecrets("a=abcdefgh123 b=abcdefgh Bearer xyzxyzxyz12 see http://bob:pw@db:5432/x and ok", ["abcdefgh", "abcdefgh123", "tiny"]);
    expect(out).toBe(`a=${REDACTED} b=${REDACTED} Bearer ${REDACTED} see http://${REDACTED}@db:5432/x and ok`);
  });

  it("masks a multi-line value whole, in its JSON form, and each of its lines printed alone (DEC-0965)", () => {
    const pem = "-----BEGIN KEY-----\nAAAABBBBCCCCDDDD1111\nEEEEFFFFGGGG2222\n-----END KEY-----";
    expect(redactSecrets(`x ${pem} y`, [pem])).toBe(`x ${REDACTED} y`);
    expect(redactSecrets(JSON.stringify(pem), [pem])).toBe(`"${REDACTED}"`);
    expect(redactSecrets("only EEEEFFFFGGGG2222 here", [pem])).toBe(`only ${REDACTED} here`);
  });

  it("masks any Basic or Bearer credential outright, and the base64 of every known user:password pair printed alone (DEC-0965)", () => {
    expect(redactSecrets("Authorization: Basic dXNlcjpwdw== next", [])).toBe(`Authorization: Basic ${REDACTED} next`);
    expect(redactSecrets("authorization: bearer abc next", [])).toBe(`authorization: bearer ${REDACTED} next`);
    const pair = Buffer.from("user:pw-secret-1").toString("base64");
    const values = secretValuesOf({ HTTPS_PROXY: "http://user:pw-secret-1@proxy:3128", DATABASE_URL: "postgres://app:p%40ss-word-2@db/x" });
    expect(values).toContain(pair);
    expect(values).toContain(Buffer.from("app:p@ss-word-2").toString("base64"));
    expect(redactSecrets(`header was ${pair}`, values)).toBe(`header was ${REDACTED}`);
  });

  it("keeps values shorter than 8 characters", () => {
    expect(redactSecrets("value abc", ["abc"])).toBe("value abc");
  });
});
