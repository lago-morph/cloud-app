import { describe, expect, it } from "vitest";
import { secretLocation } from "../config/secret-locations.js";
import { DEV_GENERATED_SECRETS, LOCAL_FRAMEWORK_SECRETS, LOCAL_TICKET_KEY } from "./local-names.js";
import { checkSecretDeclarations, cloudGeneratedFrameworkSecrets, declaredSecretNames, FRAMEWORK_SECRETS, generatedSecrets, isReservedSecretName, MAX_GENERATED_SECRET_BYTES, MIN_GENERATED_SECRET_BYTES } from "./names.js";

describe("framework-internal secret names (secrets.md §2, DEC-0064)", () => {
  it("names the session key, the auth secret and R2 credentials; the local ticket key is in a local-only module", () => {
    expect(FRAMEWORK_SECRETS).toEqual({
      sessionKey: "frameworkSessionKey",
      authSecret: "frameworkAuthSecret",
      r2AccessKeyId: "frameworkR2AccessKeyId",
      r2SecretAccessKey: "frameworkR2SecretAccessKey",
    });
    // CORE-REQ-006: names.ts is in every cloud bundle; the local ticket key's name must not be.
    expect(LOCAL_TICKET_KEY).toBe("frameworkLocalTicketKey");
    expect(LOCAL_FRAMEWORK_SECRETS).toEqual(["frameworkLocalTicketKey"]);
  });

  it("every framework-internal name uses the reserved prefix", () => {
    for (const name of [...Object.values(FRAMEWORK_SECRETS), ...LOCAL_FRAMEWORK_SECRETS]) expect(isReservedSecretName(name), name).toBe(true);
    expect(isReservedSecretName("apiKey")).toBe(false);
  });

  it("the auth secret is stored at SECRET_FRAMEWORK_AUTH_SECRET on both targets (DEC-0509)", () => {
    expect(secretLocation("local", FRAMEWORK_SECRETS.authSecret)).toBe("SECRET_FRAMEWORK_AUTH_SECRET");
    expect(secretLocation("cloudflare", FRAMEWORK_SECRETS.authSecret)).toBe("SECRET_FRAMEWORK_AUTH_SECRET");
  });

  it("the Google client secret is retired (DEC-0513)", () => {
    expect(Object.values(FRAMEWORK_SECRETS)).not.toContain("frameworkGoogleClientSecret");
  });

  it("an app declaration of lowerCamelCase names outside the reserved prefix passes", () => {
    expect(() => checkSecretDeclarations(["apiKey", "smtpPassword", "key2"])).not.toThrow();
  });

  it("an app declaration using the reserved prefix, a non-lowerCamelCase name, or a duplicate fails, listing every problem", () => {
    let failure: unknown;
    try {
      checkSecretDeclarations(["frameworkSessionKey", "api_key", "ApiKey", "apiKey", "apiKey"]);
    } catch (e) {
      failure = e;
    }
    expect(failure).toMatchObject({ name: "FrameworkError", code: "CORE.MISCONFIGURED" });
    const message = (failure as Error).message;
    expect(message).toContain(`secret "frameworkSessionKey" uses the reserved prefix "framework"`);
    expect(message).toContain(`secret "api_key" is not a lowerCamelCase name`);
    expect(message).toContain(`secret "ApiKey" is not a lowerCamelCase name`);
    expect(message).toContain(`secret "apiKey" is declared more than once`);
  });

  it("only the session key and the local ticket key are generated for development; frameworkAuthSecret is retired (DEC-0698, ca-qsy.3)", () => {
    expect([...DEV_GENERATED_SECRETS].sort()).toEqual(["frameworkLocalTicketKey", "frameworkSessionKey"]);
  });
});

describe("generated app secrets in the declaration (SEC-REQ-006, PL-11)", () => {
  it("PAR-504 and PAR-505 bound a generated secret's length: 16 to 256 bytes", () => {
    expect(MIN_GENERATED_SECRET_BYTES).toBe(16);
    expect(MAX_GENERATED_SECRET_BYTES).toBe(256);
  });

  it("a declaration may mix plain names and { name, generate: { bytes } } entries, at both length bounds", () => {
    expect(() => checkSecretDeclarations(["apiKey", { name: "signingKey", generate: { bytes: 32 } }, { name: "a", generate: { bytes: 16 } }, { name: "b", generate: { bytes: 256 } }])).not.toThrow();
  });

  it("names and generated entries are read back in declaration order", () => {
    const declared = ["apiKey", { name: "signingKey", generate: { bytes: 32 } }, "other", { name: "webhookKey", generate: { bytes: 64 } }] as const;
    expect(declaredSecretNames(declared)).toEqual(["apiKey", "signingKey", "other", "webhookKey"]);
    expect(generatedSecrets(declared)).toEqual([
      { name: "signingKey", bytes: 32 },
      { name: "webhookKey", bytes: 64 },
    ]);
    expect(generatedSecrets(["apiKey"])).toEqual([]);
    expect(declaredSecretNames([])).toEqual([]);
  });

  it("a length below PAR-504, above PAR-505, not a whole number, or missing fails, listing every problem", () => {
    let failure: unknown;
    try {
      checkSecretDeclarations([
        { name: "tooShort", generate: { bytes: 15 } },
        { name: "tooLong", generate: { bytes: 257 } },
        { name: "fraction", generate: { bytes: 32.5 } },
        { name: "noBytes", generate: {} as { bytes: number } },
        { name: "textBytes", generate: { bytes: "32" as unknown as number } },
      ]);
    } catch (e) {
      failure = e;
    }
    expect(failure).toMatchObject({ name: "FrameworkError", code: "CORE.MISCONFIGURED" });
    const message = (failure as Error).message;
    for (const name of ["tooShort", "tooLong", "fraction", "noBytes", "textBytes"]) {
      expect(message).toContain(`secret "${name}" must generate a whole number of bytes from 16 to 256`);
    }
  });

  it("a generated entry's name follows the same rules as a plain name, and duplicates across both forms fail", () => {
    let failure: unknown;
    try {
      checkSecretDeclarations(["apiKey", { name: "apiKey", generate: { bytes: 32 } }, { name: "frameworkKey", generate: { bytes: 32 } }, { name: "Bad", generate: { bytes: 32 } }]);
    } catch (e) {
      failure = e;
    }
    const message = (failure as Error).message;
    expect(message).toContain(`secret "apiKey" is declared more than once`);
    expect(message).toContain(`secret "frameworkKey" uses the reserved prefix "framework"`);
    expect(message).toContain(`secret "Bad" is not a lowerCamelCase name`);
  });

  it("an entry that is neither a name nor { name, generate: { bytes } } fails without echoing it", () => {
    let failure: unknown;
    try {
      checkSecretDeclarations([42 as unknown as string, { name: "x1" } as unknown as string, null as unknown as string]);
    } catch (e) {
      failure = e;
    }
    expect(failure).toMatchObject({ code: "CORE.MISCONFIGURED" });
    const message = (failure as Error).message;
    expect(message).toContain("secret entry 1 is neither a name nor { name, generate: { bytes } }");
    expect(message).toContain("secret entry 3 is neither a name nor { name, generate: { bytes } }");
    // An object with a name but no generate is not a generated declaration either.
    expect(message).toContain("secret entry 2 is neither a name nor { name, generate: { bytes } }");
  });
});

describe("the framework secrets deploy generates on a cloud stage, by sign-in mode (DEC-0937, DEC-0969)", () => {
  it.each([
    ["cloudflare", ["frameworkSessionKey"]],
    ["app", ["frameworkSessionKey"]],
    ["none", []],
  ] as const)('auth "%s": %j', (mode, expected) => {
    expect(cloudGeneratedFrameworkSecrets(mode)).toEqual(expected);
  });

  it("an app that names no sign-in mode gets the default's (cloudflare) session key", () => {
    expect(cloudGeneratedFrameworkSecrets()).toEqual(["frameworkSessionKey"]);
  });
});
