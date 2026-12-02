import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDevVars } from "./dev-vars.js";
import { ensureDevSecrets, listLocalSecrets, setLocalSecret } from "./local.js";

const dummy = (label: string) => `${label}-${crypto.randomUUID()}`;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "b10-sec-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const devVars = () => readFile(join(dir, ".dev.vars"), "utf8");

describe("[SEC-AC-003] local setSecret writes SECRET_<NAME> into the app's .dev.vars", () => {
  it("creates .dev.vars, readable by its owner only, with the value at SECRET_<NAME>", async () => {
    const value = dummy("api");
    await setLocalSecret(dir, "apiKey", value);
    expect(readDevVars(await devVars())).toEqual({ SECRET_API_KEY: value });
    expect((await stat(join(dir, ".dev.vars"))).mode & 0o777).toBe(0o600);
  });

  it("replaces the value of an existing secret and keeps the others", async () => {
    const other = dummy("o");
    await writeFile(join(dir, ".dev.vars"), `SECRET_OTHER=${other}\nSECRET_API_KEY=old\n`);
    const value = dummy("new");
    await setLocalSecret(dir, "apiKey", value);
    expect(readDevVars(await devVars())).toEqual({ SECRET_OTHER: other, SECRET_API_KEY: value });
  });
});

describe("dev: generating missing development-only framework secrets into .dev.vars", () => {
  it("creates them when absent and leaves existing values unchanged on the next run; no frameworkAuthSecret (DEC-0698, ca-qsy.3)", async () => {
    const first = await ensureDevSecrets(dir);
    expect([...first].sort()).toEqual(["frameworkLocalTicketKey", "frameworkSessionKey"]);
    expect(readDevVars(await devVars())).not.toHaveProperty("SECRET_FRAMEWORK_AUTH_SECRET");
    const text = await devVars();
    expect(await ensureDevSecrets(dir)).toEqual([]);
    expect(await devVars()).toBe(text);
  });

  it("also generates the app's declared generated secrets, returning their names, never their values (SEC-REQ-006)", async () => {
    const owner = dummy("owner");
    await writeFile(join(dir, ".dev.vars"), `SECRET_API_KEY=${owner}\n`);
    const first = await ensureDevSecrets(dir, [{ name: "signingKey", bytes: 48 }, { name: "apiKey", bytes: 32 }]);
    expect(first).toEqual(["frameworkSessionKey", "frameworkLocalTicketKey", "signingKey"]);
    const vars = readDevVars(await devVars());
    expect(vars.SECRET_API_KEY).toBe(owner);
    expect(Buffer.from(vars.SECRET_SIGNING_KEY!, "base64url").length).toBe(48);
    for (const value of Object.values(vars)) expect(first.join(" ")).not.toContain(value);
    expect((await stat(join(dir, ".dev.vars"))).mode & 0o777).toBe(0o600);
    const text = await devVars();
    expect(await ensureDevSecrets(dir, [{ name: "signingKey", bytes: 48 }])).toEqual([]);
    expect(await devVars()).toBe(text);
  });
});

describe("WP-05 evaluator: secrets list reads which .dev.vars locations are set, never a value (SEC-REQ-007)", () => {
  it("no .dev.vars: nothing is set", async () => {
    expect([...(await listLocalSecrets(dir))]).toEqual([]);
  });

  it("returns only the locations with a non-empty value; an empty assignment counts as missing; no value is returned", async () => {
    const a = dummy("a");
    const t = dummy("t");
    await writeFile(join(dir, ".dev.vars"), `SECRET_API_KEY=${a}\nSECRET_SIGNING_KEY=\nSECRET_FRAMEWORK_SESSION_KEY='${t}'\n`);
    const set = await listLocalSecrets(dir);
    expect([...set].sort()).toEqual(["SECRET_API_KEY", "SECRET_FRAMEWORK_SESSION_KEY"]);
    expect(JSON.stringify([...set])).not.toContain(a);
    expect(JSON.stringify([...set])).not.toContain(t);
  });
});
