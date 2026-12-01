import { Agent, EnvHttpProxyAgent } from "undici";
import { describe, expect, it } from "vitest";
import { captureIo } from "../io.test-support.js";
import { cloudProcessProblems, withCloudProcessCheck } from "./smoke-cloud.js";

describe("cloud commands' process environment (DEC-0085, DEC-0107; fallback check of DEC-0902)", () => {
  const direct = new Agent();
  const proxied = new EnvHttpProxyAgent({ httpsProxy: "http://proxy:1" });

  it("[CLI-AC-010] behind a proxy, a process whose requests would bypass it is stopped, with the way out named", () => {
    expect(cloudProcessProblems({ HTTPS_PROXY: "http://proxy:1" }, direct)).toEqual([expect.stringContaining("would bypass the proxy")]);
    expect(cloudProcessProblems({ HTTPS_PROXY: "http://proxy:1" }, direct)).toEqual([expect.stringContaining("NODE_USE_ENV_PROXY=1")]);
    expect(cloudProcessProblems({ https_proxy: "http://proxy:1", NODE_USE_ENV_PROXY: "0" }, direct)).toHaveLength(1);
  });

  it("[CLI-AC-010] with the framework's proxy dispatcher installed there is no problem, without NODE_USE_ENV_PROXY", () => {
    expect(cloudProcessProblems({ HTTPS_PROXY: "http://proxy:1" }, proxied)).toEqual([]);
    expect(cloudProcessProblems({ https_proxy: "http://proxy:1" }, proxied)).toEqual([]);
  });

  it("with NODE_USE_ENV_PROXY=1, or with no proxy at all (an owner machine), there is no problem", () => {
    expect(cloudProcessProblems({ HTTPS_PROXY: "http://proxy:1", NODE_USE_ENV_PROXY: "1" }, direct)).toEqual([]);
    expect(cloudProcessProblems({}, direct)).toEqual([]);
    expect(cloudProcessProblems({ HTTPS_PROXY: "" }, direct)).toEqual([]);
  });

  it("[CLI-AC-005] smoke against a cloud stage stops with status 1 before any request when the process cannot use the proxy", async () => {
    let ran = false;
    const smoke = withCloudProcessCheck(async () => ((ran = true), 0), { HTTPS_PROXY: "http://proxy:1" });
    const io = captureIo();
    expect(await smoke(["--target", "cloudflare", "--stage", "test-abc"], io)).toBe(1);
    expect(ran).toBe(false);
    expect(io.err).toContain("NODE_USE_ENV_PROXY=1");
  });

  it("[CLI-AC-005] smoke --target local is passed through unchanged", async () => {
    let ran = false;
    const smoke = withCloudProcessCheck(async () => ((ran = true), 0), { HTTPS_PROXY: "http://proxy:1" });
    expect(await smoke(["--target", "local"], captureIo())).toBe(0);
    expect(await smoke(["--target=local"], captureIo())).toBe(0);
    expect(ran).toBe(true);
  });

  it("probe against a cloud stage, production included, makes the same check, named as probe (DEC-0912)", async () => {
    let ran = false;
    const probe = withCloudProcessCheck(async () => ((ran = true), 0), { HTTPS_PROXY: "http://proxy:1" }, "probe");
    const io = captureIo();
    expect(await probe(["--target", "cloudflare", "--stage", "prod"], io)).toBe(1);
    expect(ran).toBe(false);
    expect(io.err).toMatch(/^probe: .*NODE_USE_ENV_PROXY=1/);
  });

  it("an unknown or missing target is passed through, so smoke reports the usage error itself", async () => {
    let runs = 0;
    const smoke = withCloudProcessCheck(async () => (runs++, 2), { HTTPS_PROXY: "http://proxy:1" });
    expect(await smoke(["--target", "nowhere"], captureIo())).toBe(2);
    expect(await smoke([], captureIo())).toBe(2);
    expect(runs).toBe(2);
  });
});
