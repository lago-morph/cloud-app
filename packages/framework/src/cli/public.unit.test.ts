/**
 * The package binary's entry (`main`, CLI-REQ-001): it installs the declared proxy (PL-34,
 * DEC-0902) before it dispatches any command, so no command's request can leave before it.
 */
import { EnvHttpProxyAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "./public.js";

describe("main (CLI-REQ-001; DEC-0902)", () => {
  const before = getGlobalDispatcher();
  afterEach(() => {
    setGlobalDispatcher(before);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("[CLI-AC-011] with HTTPS_PROXY set, the proxy dispatcher is installed before the command runs", async () => {
    vi.stubEnv("HTTPS_PROXY", "http://proxy.invalid:3128");
    vi.stubEnv("NODE_USE_ENV_PROXY", undefined);
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect(getGlobalDispatcher()).not.toBeInstanceOf(EnvHttpProxyAgent);
    expect(await main(["no-such-command"])).toBe(2);
    expect(getGlobalDispatcher()).toBeInstanceOf(EnvHttpProxyAgent);
  });

  it("WP-17 evaluation B-2 (DEC-0974, amending DEC-0902): a declared proxy that is not a URL stops the command with exit 1, never prints the proxy URL or its password, and under --json prints one object", async () => {
    const password = "proxy-password-0123456789";
    const out: string[] = [];
    const err: string[] = [];
    const io = { cwd: "/nowhere", stdout: (t: string) => void out.push(t), stderr: (t: string) => void err.push(t), stdin: (async function* () {})() };
    const env = { HTTPS_PROXY: `http://owner:${password}@[not-a-host` };
    expect(await main(["deploy", "--target", "cloudflare", "--stage", "test-a", "--json"], { env, io })).toBe(1);
    expect(`${out.join("")}${err.join("")}`).not.toContain(password);
    expect(`${out.join("")}${err.join("")}`).not.toContain("not-a-host");
    expect(JSON.parse(out.join(""))).toMatchObject({ command: "deploy", status: "failed", reason: "proxy-invalid" });
    expect(err.join("")).toMatch(/HTTPS proxy.*not a valid URL/);
  });

  it("without a proxy the global dispatcher is left as it was", async () => {
    vi.stubEnv("HTTPS_PROXY", undefined);
    vi.stubEnv("https_proxy", undefined);
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect(await main(["no-such-command"])).toBe(2);
    expect(getGlobalDispatcher()).toBe(before);
  });
});
