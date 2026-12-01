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

  it("[CLI-AC-010] with HTTPS_PROXY set, the proxy dispatcher is installed before the command runs", async () => {
    vi.stubEnv("HTTPS_PROXY", "http://proxy.invalid:3128");
    vi.stubEnv("NODE_USE_ENV_PROXY", undefined);
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect(getGlobalDispatcher()).not.toBeInstanceOf(EnvHttpProxyAgent);
    expect(await main(["no-such-command"])).toBe(2);
    expect(getGlobalDispatcher()).toBeInstanceOf(EnvHttpProxyAgent);
  });

  it("without a proxy the global dispatcher is left as it was", async () => {
    vi.stubEnv("HTTPS_PROXY", undefined);
    vi.stubEnv("https_proxy", undefined);
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect(await main(["no-such-command"])).toBe(2);
    expect(getGlobalDispatcher()).toBe(before);
  });
});
