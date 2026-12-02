import { describe, expect, it } from "vitest";
import { addMissingDevSecrets, setDevVar } from "./dev-vars.js";

/**
 * How Wrangler (PAR-101, 4.149.0) reads `.dev.vars`: its bundled dotenv 16.3.1 `parse` followed by
 * dotenv-expand 12.0.2 `expand` (node_modules/wrangler/wrangler-dist/cli.js, `loadDotEnv`).
 * Transcribed here so the tests check what the Worker will actually see.
 */
function wranglerRead(text: string): Record<string, string> {
  const LINE = /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;
  const parsed: Record<string, string> = {};
  const lines = text.replace(/\r\n?/gm, "\n");
  let match: RegExpExecArray | null;
  while ((match = LINE.exec(lines)) != null) {
    let value = (match[2] ?? "").trim();
    const maybeQuote = value[0];
    value = value.replace(/^(['"`])([\s\S]*)\1$/gm, "$2");
    if (maybeQuote === '"') value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
    parsed[match[1]!] = value;
  }
  // dotenv-expand: `$NAME` / `${NAME}` not preceded by a backslash are replaced, then `\$` → `$`.
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(parsed)) {
    const expanded = raw.replace(/(?<!\\)\$\{([^{}]+)\}|(?<!\\)\$([A-Za-z_][A-Za-z0-9_]*)/g, (_m, a?: string, b?: string) => out[(a ?? b)!] ?? "");
    out[key] = expanded.replace(/\\\$/g, "$");
  }
  return out;
}

const dummy = (label: string) => `${label}-${crypto.randomUUID()}`;

describe("generating missing development-only framework secrets (secrets.md §2 Local)", () => {
  it("adds the session key and the local ticket key, each from at least PAR-253 (32) random bytes; no frameworkAuthSecret (DEC-0698, ca-qsy.3)", () => {
    const { text, added } = addMissingDevSecrets("");
    expect([...added].sort()).toEqual(["SECRET_FRAMEWORK_LOCAL_TICKET_KEY", "SECRET_FRAMEWORK_SESSION_KEY"]);
    const read = wranglerRead(text);
    expect(read).not.toHaveProperty("SECRET_FRAMEWORK_AUTH_SECRET");
    const session = read.SECRET_FRAMEWORK_SESSION_KEY!;
    const ticket = read.SECRET_FRAMEWORK_LOCAL_TICKET_KEY!;
    for (const key of [session, ticket]) {
      expect(key).toMatch(/^[A-Za-z0-9_-]{43,}$/);
      expect(Buffer.from(key, "base64url").length).toBeGreaterThanOrEqual(32);
    }
    expect(new Set([session, ticket]).size).toBe(2);
    expect(addMissingDevSecrets("").text).not.toBe(text);
  });

  it("never overwrites an existing value and changes nothing when all are present", () => {
    const session = dummy("s");
    const ticket = dummy("t");
    const before = `SECRET_API_KEY=a\nSECRET_FRAMEWORK_SESSION_KEY=${session}\nSECRET_FRAMEWORK_LOCAL_TICKET_KEY='${ticket}'\n`;
    expect(addMissingDevSecrets(before)).toEqual({ text: before, added: [] });
    const partial = addMissingDevSecrets(`SECRET_FRAMEWORK_SESSION_KEY=${session}\n`);
    expect(partial.added).toEqual(["SECRET_FRAMEWORK_LOCAL_TICKET_KEY"]);
    expect(wranglerRead(partial.text).SECRET_FRAMEWORK_SESSION_KEY).toBe(session);
  });

  it("fills an assignment whose value is empty (the Worker would see no value)", () => {
    const { text, added } = addMissingDevSecrets("SECRET_FRAMEWORK_SESSION_KEY=\n");
    expect(added).toContain("SECRET_FRAMEWORK_SESSION_KEY");
    expect(wranglerRead(text).SECRET_FRAMEWORK_SESSION_KEY).toMatch(/^[A-Za-z0-9_-]{43,}$/);
  });
});

describe("generating the app's declared generated secrets into .dev.vars (SEC-REQ-006, PL-11)", () => {
  const framework = ["SECRET_FRAMEWORK_SESSION_KEY", "SECRET_FRAMEWORK_LOCAL_TICKET_KEY"];

  it("adds each absent generated secret with exactly its declared number of random bytes, base64url without padding", () => {
    const { text, added } = addMissingDevSecrets("", [
      { name: "signingKey", bytes: 32 },
      { name: "shortKey", bytes: 16 },
      { name: "longKey", bytes: 256 },
      { name: "oddKey", bytes: 17 },
    ]);
    expect(added).toEqual([...framework, "SECRET_SIGNING_KEY", "SECRET_SHORT_KEY", "SECRET_LONG_KEY", "SECRET_ODD_KEY"]);
    const read = wranglerRead(text);
    for (const [location, bytes] of [["SECRET_SIGNING_KEY", 32], ["SECRET_SHORT_KEY", 16], ["SECRET_LONG_KEY", 256], ["SECRET_ODD_KEY", 17]] as const) {
      const value = read[location]!;
      expect(value, location).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(Buffer.from(value, "base64url").length, location).toBe(bytes);
      expect(Buffer.from(value, "base64url").toString("base64url"), location).toBe(value);
    }
  });

  it("never regenerates a generated secret that has a value, set by the owner or generated before", () => {
    const owner = dummy("owner");
    const first = addMissingDevSecrets(`SECRET_OWNER_KEY=${owner}\n`, [
      { name: "ownerKey", bytes: 32 },
      { name: "signingKey", bytes: 32 },
    ]);
    expect(first.added).toEqual([...framework, "SECRET_SIGNING_KEY"]);
    expect(wranglerRead(first.text).SECRET_OWNER_KEY).toBe(owner);
    const again = addMissingDevSecrets(first.text, [
      { name: "ownerKey", bytes: 32 },
      { name: "signingKey", bytes: 32 },
    ]);
    expect(again).toEqual({ text: first.text, added: [] });
  });

  it("a generated secret whose assignment is empty is filled; one declared with a new length keeps its value", () => {
    const filled = addMissingDevSecrets("SECRET_SIGNING_KEY=\n", [{ name: "signingKey", bytes: 32 }]);
    expect(filled.added).toContain("SECRET_SIGNING_KEY");
    const value = wranglerRead(filled.text).SECRET_SIGNING_KEY!;
    expect(Buffer.from(value, "base64url").length).toBe(32);
    expect(addMissingDevSecrets(filled.text, [{ name: "signingKey", bytes: 64 }]).added).toEqual([]);
  });

  it("two generated secrets never get the same value", () => {
    const read = wranglerRead(addMissingDevSecrets("", [{ name: "a", bytes: 16 }, { name: "b", bytes: 16 }]).text);
    expect(read.SECRET_A).not.toBe(read.SECRET_B);
  });
});

describe("[SEC-AC-003] writing SECRET_<NAME> into .dev.vars", () => {
  it("adds the assignment to an empty file and Wrangler reads the value back", () => {
    const value = dummy("v");
    const text = setDevVar("", "SECRET_API_KEY", value);
    expect(text.endsWith("\n")).toBe(true);
    expect(wranglerRead(text)).toEqual({ SECRET_API_KEY: value });
  });

  it.each([
    ["dollar signs", "a$HOME${PATH}b\\$c$"],
    ["a single quote", "it's"],
    ["single and double quotes", `it's "x"`],
    ["all three quote kinds", "'\"`"],
    ["quotes and a backslash-n", "'\"\\n"],
    ["a hash and surrounding spaces", "  #not a comment  "],
    ["backslashes", "a\\b\\\\c\\"],
    ["unicode", "pässwörd-🔑"],
  ])("a value with %s reads back unchanged", (_label, value) => {
    const text = setDevVar("", "SECRET_API_KEY", value);
    expect(wranglerRead(text).SECRET_API_KEY).toBe(value);
  });

  it.each([
    ["a line feed", "a\nb"],
    ["a carriage return", "a\rb"],
    ["all three quote kinds and a hash between them", "a'b\"c`d#e"],
  ])("a value with %s is refused (it cannot be stored as one .dev.vars value)", (_label, value) => {
    expect(() => setDevVar("", "SECRET_API_KEY", value)).toThrow(/cannot be stored in \.dev\.vars/);
    // The refusal names the location, never the value.
    expect(() => setDevVar("", "SECRET_API_KEY", value)).not.toThrow(value);
  });

  it("replaces an existing assignment (also a multi-line quoted one) and keeps other lines", () => {
    const other = dummy("o");
    const before = `# local secrets\nSECRET_OTHER=${other}\nSECRET_API_KEY="old\nvalue"\nexport SECRET_THIRD='t'\r\n`;
    const value = dummy("new");
    const text = setDevVar(before, "SECRET_API_KEY", value);
    expect(text.startsWith(`# local secrets\nSECRET_OTHER=${other}\n`)).toBe(true);
    expect(text).not.toContain("old");
    expect(wranglerRead(text)).toEqual({ SECRET_OTHER: other, SECRET_API_KEY: value, SECRET_THIRD: "t" });
  });

  it("keeps blank lines before a replaced assignment", () => {
    expect(setDevVar("A=1\n\n  SECRET_API_KEY=old\nB=2\n", "SECRET_API_KEY", "v")).toBe("A=1\n\nSECRET_API_KEY='v'\nB=2\n");
  });

  it("appends after a last line that has no line ending", () => {
    const text = setDevVar("SECRET_OTHER=o", "SECRET_API_KEY", "v");
    expect(wranglerRead(text)).toEqual({ SECRET_OTHER: "o", SECRET_API_KEY: "v" });
  });
});

describe("WP-05 evaluator: an existing frameworkAuthSecret in .dev.vars is left in place (DEC-0698, DEC-0856, ca-qsy.3)", () => {
  it("dev neither rewrites, removes nor reports a frameworkAuthSecret line that is already there", () => {
    const auth = dummy("auth");
    const before = `SECRET_FRAMEWORK_AUTH_SECRET=${auth}\n`;
    const { text, added } = addMissingDevSecrets(before, [{ name: "signingKey", bytes: 32 }]);
    expect(added).not.toContain("SECRET_FRAMEWORK_AUTH_SECRET");
    expect(wranglerRead(text).SECRET_FRAMEWORK_AUTH_SECRET).toBe(auth);
    expect(text.startsWith(before), "the existing line is kept as it was").toBe(true);
  });
});
