import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tag } from "../../../../tests/support/tags.js";
import { FrameworkError } from "../core/errors.js";
import { DOMAINS_MAX, parseStageConfig } from "./schema.js";

const FILE = "config/cloudflare/prod.json";

function rejection(text: string): FrameworkError {
  try {
    parseStageConfig(text, FILE);
  } catch (err) {
    if (err instanceof FrameworkError) return err;
    throw err;
  }
  throw new Error("expected the values file to be rejected");
}

const json = (value: unknown) => JSON.stringify(value);

describe("stage values file schema (stage-config.schema.json)", () => {
  it("accepts a minimal file", () => {
    expect(parseStageConfig(json({ values: {}, framework: {} }), FILE)).toEqual({ values: {}, framework: {} });
  });

  it("accepts every value type and every framework field", () => {
    const text = json({
      values: { title: "Notes", limit: 3, open: true, tags: ["a", "b"] },
      framework: { email: { senderName: "Notes Demo" } },
    });
    expect(parseStageConfig(text, FILE)).toEqual({
      values: { title: "Notes", limit: 3, open: true, tags: ["a", "b"] },
      framework: { email: { senderName: "Notes Demo" } },
    });
  });

  it("framework.email may be empty; senderName is optional (MAIL-REQ-003)", () => {
    expect(parseStageConfig(json({ values: {}, framework: { email: {} } }), FILE).framework.email).toEqual({});
  });

  it.each([
    ["an admins list", { admins: ["u_1"] }, "framework.admins"],
    ["an empty admins list", { admins: [] }, "framework.admins"],
    ["a users list", { users: ["u_1"] }, "framework.users"],
    ["an empty users list", { users: [] }, "framework.users"],
  ])("rejects %s as an unknown field (DEC-0521, DEC-0522)", (_label, framework, field) => {
    const err = rejection(json({ values: {}, framework }));
    expect(err.code).toBe("CORE.MISCONFIGURED");
    expect(err.message).toContain(`unknown field "${field}"`);
  });

  it.each([
    ["at the top level", { values: {}, framework: {}, secrets: { apiKey: "x" } }, "secrets"],
    ["in framework", { values: {}, framework: { testStage: true } }, "framework.testStage"],
    ["in framework.email", { values: {}, framework: { email: { senderName: "Notes", from: "x" } } }, "framework.email.from"],
    ["framework.google (retired, DEC-0513)", { values: {}, framework: { google: { clientId: "id" } } }, "framework.google"],
  ])(tag("CFG-AC-006", "a values file with an unknown field %s is rejected, naming the field"), (_where, value, field) => {
    const err = rejection(json(value));
    expect(err.code).toBe("CORE.MISCONFIGURED");
    expect(err.message).toContain(FILE);
    expect(err.message).toContain(`unknown field "${field}"`);
  });

  it.each([
    ["values missing", { framework: {} }, '"values"'],
    ["framework missing", { values: {} }, '"framework"'],
    ["not an object", ["values"], "must be a JSON object"],
    ["a value of an unsupported type", { values: { limit: 1.5 }, framework: {} }, '"values.limit"'],
    ["a list value with a non-string item", { values: { tags: ["a", 1] }, framework: {} }, '"values.tags'],
    ["a nested object value", { values: { opts: { a: 1 } }, framework: {} }, '"values.opts"'],
    ["an empty senderName", { values: {}, framework: { email: { senderName: "" } } }, '"framework.email.senderName"'],
    ["a senderName over 64 characters", { values: {}, framework: { email: { senderName: "n".repeat(65) } } }, '"framework.email.senderName"'],
    ["a senderName holding an address", { values: {}, framework: { email: { senderName: "Me <me@example.test>" } } }, '"framework.email.senderName"'],
    ["a senderName with a line break", { values: {}, framework: { email: { senderName: "a\nb" } } }, '"framework.email.senderName"'],
    ["a senderName that is not a string", { values: {}, framework: { email: { senderName: 3 } } }, '"framework.email.senderName"'],
  ])("rejects a file with %s, naming where", (_label, value, where) => {
    const err = rejection(json(value));
    expect(err.code).toBe("CORE.MISCONFIGURED");
    expect(err.message).toContain(FILE);
    expect(err.message).toContain(where);
  });

  describe("framework.domains (PL-15, DEC-0942)", () => {
    const withDomains = (domains: unknown) => json({ values: {}, framework: { domains } });

    it("accepts hostnames with one canonical, keeping their order", () => {
      const parsed = parseStageConfig(withDomains({ hostnames: ["www.example.com", "example.com"], canonical: "example.com" }), FILE);
      expect(parsed.framework.domains).toEqual({ hostnames: ["www.example.com", "example.com"], canonical: "example.com" });
    });

    it("accepts one hostname that is the canonical, and deep subdomains", () => {
      expect(parseStageConfig(withDomains({ hostnames: ["a.b-c.example.co.uk"], canonical: "a.b-c.example.co.uk" }), FILE).framework.domains?.canonical).toBe("a.b-c.example.co.uk");
    });

    it("a file without framework.domains has none", () => {
      expect(parseStageConfig(json({ values: {}, framework: {} }), FILE).framework.domains).toBeUndefined();
    });

    it(`accepts ${String(DOMAINS_MAX)} hostnames (PAR-548) and rejects one more`, () => {
      const names = Array.from({ length: DOMAINS_MAX + 1 }, (_, i) => `h${String(i)}.example.com`);
      expect(parseStageConfig(withDomains({ hostnames: names.slice(0, DOMAINS_MAX), canonical: "h0.example.com" }), FILE).framework.domains?.hostnames).toHaveLength(DOMAINS_MAX);
      expect(rejection(withDomains({ hostnames: names, canonical: "h0.example.com" })).message).toContain('"framework.domains.hostnames"');
    });

    it.each([
      ["no hostnames", { hostnames: [], canonical: "example.com" }, '"framework.domains.hostnames"'],
      ["no canonical", { hostnames: ["example.com"] }, '"framework.domains.canonical"'],
      ["a canonical that is not one of the hostnames", { hostnames: ["example.com"], canonical: "www.example.com" }, "canonical must be one of framework.domains.hostnames"],
      ["a hostname listed twice", { hostnames: ["example.com", "example.com"], canonical: "example.com" }, 'lists "example.com" more than once'],
      ["a single-label hostname", { hostnames: ["localhost"], canonical: "localhost" }, '"framework.domains.hostnames.0"'],
      ["an upper-case hostname", { hostnames: ["Example.com"], canonical: "Example.com" }, '"framework.domains.hostnames.0"'],
      ["a wildcard hostname", { hostnames: ["*.example.com"], canonical: "*.example.com" }, '"framework.domains.hostnames.0"'],
      ["a trailing dot", { hostnames: ["example.com."], canonical: "example.com." }, '"framework.domains.hostnames.0"'],
      ["a URL instead of a hostname", { hostnames: ["https://example.com"], canonical: "https://example.com" }, '"framework.domains.hostnames.0"'],
      ["a port", { hostnames: ["example.com:8443"], canonical: "example.com:8443" }, '"framework.domains.hostnames.0"'],
      ["an underscore", { hostnames: ["my_app.example.com"], canonical: "my_app.example.com" }, '"framework.domains.hostnames.0"'],
      ["a label starting with a dash", { hostnames: ["-a.example.com"], canonical: "-a.example.com" }, '"framework.domains.hostnames.0"'],
      ["a label over 63 characters", { hostnames: [`${"a".repeat(64)}.example.com`], canonical: `${"a".repeat(64)}.example.com` }, '"framework.domains.hostnames.0"'],
      ["a hostname over 253 characters", { hostnames: [`${"a.".repeat(126)}com`], canonical: `${"a.".repeat(126)}com` }, '"framework.domains.hostnames.0"'],
      ["an IPv4 address", { hostnames: ["192.0.2.1"], canonical: "192.0.2.1" }, '"framework.domains.hostnames.0"'],
      ["a workers.dev hostname", { hostnames: ["app-prod.sub.workers.dev"], canonical: "app-prod.sub.workers.dev" }, "workers.dev"],
      ["an unknown field", { hostnames: ["example.com"], canonical: "example.com", zone: "example.com" }, 'unknown field "framework.domains.zone"'],
      ["a list instead of an object", ["example.com"], '"framework.domains"'],
    ])(tag("CFG-AC-006", "rejects framework.domains with %s, naming where"), (_label, domains, where) => {
      const err = rejection(withDomains(domains));
      expect(err.code).toBe("CORE.MISCONFIGURED");
      expect(err.message).toContain(FILE);
      expect(err.message).toContain(where);
    });

    // Evaluator's cases (WP-16, from CFG §2 and PL-15): internationalised names, case and the
    // canonical's spelling, an apex beside its subdomain, a duplicate at the limit.
    it("evaluator: a Unicode (IDN) hostname is refused, its punycode form is accepted, a punycode TLD too", () => {
      expect(rejection(withDomains({ hostnames: ["bücher.example"], canonical: "bücher.example" })).message).toContain('"framework.domains.hostnames.0"');
      const puny = { hostnames: ["xn--bcher-kva.example", "shop.xn--p1ai"], canonical: "xn--bcher-kva.example" };
      expect(parseStageConfig(withDomains(puny), FILE).framework.domains).toEqual(puny);
    });

    it.each([
      ["upper-case", "Example.com"],
      ["with a trailing dot", "example.com."],
      ["with a scheme", "https://example.com"],
      ["empty", ""],
    ])(tag("CFG-AC-006", "evaluator: a canonical that spells a listed hostname %s is refused"), (_label, canonical) => {
      expect(rejection(withDomains({ hostnames: ["example.com"], canonical })).message).toContain("canonical must be one of framework.domains.hostnames");
    });

    it("evaluator: an apex and its subdomain are two hostnames; either may be canonical", () => {
      for (const canonical of ["example.com", "www.example.com"]) {
        expect(parseStageConfig(withDomains({ hostnames: ["example.com", "www.example.com"], canonical }), FILE).framework.domains?.canonical).toBe(canonical);
      }
    });

    it("evaluator: ten hostnames with one twice are refused as a duplicate, not accepted", () => {
      const names = Array.from({ length: DOMAINS_MAX - 1 }, (_, i) => `h${String(i)}.example.com`);
      expect(rejection(withDomains({ hostnames: [...names, "h0.example.com"], canonical: "h0.example.com" })).message).toContain('lists "h0.example.com" more than once');
    });
  });

  it("rejects text that is not JSON, naming the file", () => {
    const err = rejection("{ values: ");
    expect(err.message).toContain(FILE);
    expect(err.message).toContain("not valid JSON");
  });
});

describe("the Zod mirror matches the contract schema's fields", () => {
  const contract = JSON.parse(
    readFileSync(new URL("../../../../docs/contracts/schemas/stage-config.schema.json", import.meta.url), "utf8"),
  ) as {
    required: string[];
    properties: { framework: { properties: Record<string, { required?: string[]; properties?: object }> } };
  };

  it("required top-level fields and framework fields are the ones validated here", () => {
    expect(contract.required.sort()).toEqual(["framework", "values"]);
    expect(Object.keys(contract.properties).sort()).toEqual(["framework", "values"]);
    // DEC-0513/DEC-0514: no `google`; `email` holds only `senderName`. DEC-0521/DEC-0522: no `admins` or `users`.
    // DEC-0887: `schedules` holds per-stage crons of declared jobs.
    // DEC-0942: `domains` (PL-15) holds `hostnames` and `canonical`, both required.
    expect(Object.keys(contract.properties.framework.properties).sort()).toEqual(["domains", "email", "schedules"]);
    expect(contract.properties.framework.properties["domains"]?.required?.sort()).toEqual(["canonical", "hostnames"]);
    expect(Object.keys(contract.properties.framework.properties["domains"]?.properties ?? {}).sort()).toEqual(["canonical", "hostnames"]);
    expect(contract.properties.framework.properties["email"]?.required).toBeUndefined();
    expect(Object.keys(contract.properties.framework.properties["email"]?.properties ?? {})).toEqual(["senderName"]);
  });

  it("senderName's bounds and pattern are the contract's", () => {
    const senderName = (contract.properties.framework.properties["email"]?.properties as Record<string, { minLength: number; maxLength: number; pattern: string }>)["senderName"];
    expect([senderName?.minLength, senderName?.maxLength]).toEqual([1, 64]);
    const pattern = new RegExp(senderName?.pattern ?? "");
    for (const name of ["Notes", "Notes Demo", "Ünïcode team", "x".repeat(64), "Me <a>", "a@b", 'say "hi"', "back\\slash", "a\rb", "x".repeat(65)]) {
      const accepted = (() => {
        try {
          parseStageConfig(json({ values: {}, framework: { email: { senderName: name } } }), FILE);
          return true;
        } catch {
          return false;
        }
      })();
      expect(accepted, name).toBe(pattern.test(name) && name.length >= 1 && name.length <= 64);
    }
  });
  it("the domains' hostname pattern, item limits and uniqueness are the contract's (PAR-548)", () => {
    const domains = contract.properties.framework.properties["domains"]?.properties as Record<string, { minItems?: number; maxItems?: number; uniqueItems?: boolean; items?: { pattern: string; maxLength: number }; pattern?: string; maxLength?: number }>;
    const hostnames = domains["hostnames"];
    expect([hostnames?.minItems, hostnames?.maxItems, hostnames?.uniqueItems]).toEqual([1, DOMAINS_MAX, true]);
    expect(domains["canonical"]?.pattern).toBe(hostnames?.items?.pattern);
    const pattern = new RegExp(hostnames?.items?.pattern ?? "");
    for (const name of ["example.com", "a.example.com", "xn--bcher-kva.example", "a1-b.c2", "Example.com", "*.example.com", "a..b", "a", "-a.b", "a-.b", "a_b.c", "192.0.2.1", `${"a".repeat(63)}.com`, `${"a".repeat(64)}.com`, `${"a.".repeat(126)}com`]) {
      const accepted = (() => {
        try {
          parseStageConfig(json({ values: {}, framework: { domains: { hostnames: [name], canonical: name } } }), FILE);
          return true;
        } catch {
          return false;
        }
      })();
      expect(accepted, name).toBe(pattern.test(name) && name.length <= (hostnames?.items?.maxLength ?? 0));
    }
  });
});
