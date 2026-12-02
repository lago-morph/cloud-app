/**
 * Foreign output (PL-33; DEC-0954): lines from a tool the framework runs are labelled with the
 * tool, and Node children never print the experimental proxy-agent warning.
 */
import { describe, expect, it } from "vitest";
import { labelToolOutput, QUIET_CHILD_WARNINGS, quietNodeOptions } from "./child-output.js";

describe("quietNodeOptions (PL-33)", () => {
  it("turns off exactly the experimental EnvHttpProxyAgent warning (UNDICI-EHPA) that NODE_USE_ENV_PROXY=1 makes every Node child print", () => {
    expect(QUIET_CHILD_WARNINGS).toBe("--disable-warning=UNDICI-EHPA");
    expect(quietNodeOptions(undefined)).toBe("--disable-warning=UNDICI-EHPA");
    expect(quietNodeOptions("")).toBe("--disable-warning=UNDICI-EHPA");
  });

  it("keeps the owner's own NODE_OPTIONS and adds the flag once", () => {
    expect(quietNodeOptions("--max-old-space-size=4096")).toBe("--max-old-space-size=4096 --disable-warning=UNDICI-EHPA");
    expect(quietNodeOptions("--disable-warning=UNDICI-EHPA --inspect")).toBe("--disable-warning=UNDICI-EHPA --inspect");
  });
});

describe("labelToolOutput (PL-33)", () => {
  it("prefixes every non-empty line with the tool's name, so it never reads as a framework or app error", () => {
    expect(labelToolOutput("sst", "Deploying\n\n✕ Failed: boom")).toBe("[sst] Deploying\n\n[sst] ✕ Failed: boom");
    expect(labelToolOutput("sst", "")).toBe("");
  });
});
