/**
 * The real `secrets` binding (`wiring.ts`) hands the app's sign-in mode to `secrets list` (DEC-0971).
 * `SecretsDeps.loadAuthMode` is optional and defaults to "cloudflare", so a binding that stopped
 * passing it would list a session key for an auth "none" app while every command-level test still
 * passed. Here only the app loader and the cloud store are replaced (no file, no Cloudflare call);
 * the binding's own wiring runs as the CLI runs it.
 */
import { describe, expect, it, vi } from "vitest";
import { captureIo } from "./io.test-support.js";
import { secretsBinding } from "./wiring.js";

const state = vi.hoisted(() => ({ auth: undefined as string | undefined }));

vi.mock("../build/load.js", () => ({
  loadApp: async () => ({ definition: { name: "notes", secrets: ["apiKey"], ...(state.auth === undefined ? {} : { auth: state.auth }) } }),
}));

vi.mock("./commands/secrets-cloud.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./commands/secrets-cloud.js")>();
  const { FakeTarget } = await import("../provision/core/fake-target.js");
  const fake = new FakeTarget();
  fake.stageState({ app: "notes", stage: "test-abc" }).secrets = new Set();
  return { ...actual, cloudSecretsBinding: () => actual.cloudSecrets({ env: {}, appName: async () => "notes", operations: () => fake }) };
});

// The Cloudflare settings come from the process environment and a secrets file; this test reads neither.
vi.mock("./cloudflare-settings.js", () => ({
  withCloudflareSettings: (_name: string, load: (env: Record<string, string>) => Promise<(args: readonly string[], io: unknown) => Promise<number>>) => async (args: readonly string[], io: unknown) => (await load({}))(args, io),
}));

async function frameworkSecretsListed(auth: string | undefined): Promise<string[]> {
  state.auth = auth;
  const io = captureIo("/apps/notes");
  expect(await secretsBinding(["list", "--target", "cloudflare", "--stage", "test-abc"], io), io.err).toBe(0);
  return [...io.out.matchAll(/^ {2}(framework\w+) /gm)].map((m) => m[1]!);
}

describe("secrets list through the real binding: the app's sign-in mode decides the cloud's framework secrets (DEC-0937, DEC-0971)", () => {
  it('auth "none": no session key', async () => {
    expect(await frameworkSecretsListed("none")).toEqual([]);
  });

  it('auth "app": the session key', async () => {
    expect(await frameworkSecretsListed("app")).toEqual(["frameworkSessionKey"]);
  });

  it("no auth (the cloudflare default): the session key", async () => {
    expect(await frameworkSecretsListed(undefined)).toEqual(["frameworkSessionKey"]);
  });
});
