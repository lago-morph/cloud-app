/**
 * The declared proxy (PL-34, DEC-0902; CLI-REQ-007): with `HTTPS_PROXY` (or `https_proxy`) set, the
 * CLI installs undici's `EnvHttpProxyAgent` as the global dispatcher before any request, honouring
 * `NO_PROXY`; loopback addresses always go direct.
 *
 * Edge cases listed before writing (resources/edge-cases.md): unset, empty and whitespace-only
 * variables (empty); upper case wins over lower case when both are set, lower case alone counts
 * (case); `NO_PROXY` unset, set in either case, and with its own loopback entries (no duplicates
 * matter: entries are a list); `HTTP_PROXY` alone (not a declared HTTPS proxy: nothing installed);
 * `NODE_USE_ENV_PROXY=1` already set (still installed, the same routing). Not applicable: order,
 * access, repetition beyond installing twice (the second replaces the first, both proxy).
 */
import { Agent, EnvHttpProxyAgent, getGlobalDispatcher, ProxyAgent, setGlobalDispatcher, type Dispatcher } from "undici";
import { afterEach, describe, expect, it, vi } from "vitest";
import { childProxyEnvironment, declaredProxyOptions, installDeclaredProxy, LOOPBACK_NO_PROXY, routesThroughProxy } from "./proxy.js";

describe("declaredProxyOptions (PL-34, DEC-0902)", () => {
  it("[CLI-AC-011] HTTPS_PROXY declares the proxy; loopback is always direct", () => {
    expect(declaredProxyOptions({ HTTPS_PROXY: "http://proxy:3128" })).toEqual({ httpsProxy: "http://proxy:3128", noProxy: LOOPBACK_NO_PROXY });
  });

  it("[CLI-AC-011] lower-case https_proxy alone declares it; upper case wins when both are set", () => {
    expect(declaredProxyOptions({ https_proxy: "http://lower:1" })?.httpsProxy).toBe("http://lower:1");
    expect(declaredProxyOptions({ HTTPS_PROXY: "http://upper:1", https_proxy: "http://lower:1" })?.httpsProxy).toBe("http://upper:1");
  });

  it("[CLI-AC-011] NO_PROXY (or no_proxy) is honoured, with the loopback entries added", () => {
    expect(declaredProxyOptions({ HTTPS_PROXY: "http://p:1", NO_PROXY: "internal.example,.corp" })?.noProxy).toBe(`internal.example,.corp,${LOOPBACK_NO_PROXY}`);
    expect(declaredProxyOptions({ HTTPS_PROXY: "http://p:1", no_proxy: "svc.local" })?.noProxy).toBe(`svc.local,${LOOPBACK_NO_PROXY}`);
  });

  it("[CLI-AC-011] NO_PROXY=* (never proxy) is kept as written: undici reads the wildcard only as the whole value", () => {
    expect(declaredProxyOptions({ HTTPS_PROXY: "http://p:1", NO_PROXY: "*" })?.noProxy).toBe("*");
    expect(declaredProxyOptions({ HTTPS_PROXY: "http://p:1", no_proxy: " * " })?.noProxy).toBe("*");
  });

  it("HTTP_PROXY is passed on with a declared HTTPS proxy, for http: URLs", () => {
    expect(declaredProxyOptions({ HTTPS_PROXY: "http://p:1", http_proxy: "http://h:2" })).toEqual({ httpsProxy: "http://p:1", httpProxy: "http://h:2", noProxy: LOOPBACK_NO_PROXY });
  });

  it("[CLI-AC-011] nothing is declared when HTTPS_PROXY is unset, empty or blank, or only HTTP_PROXY is set", () => {
    for (const env of [{}, { HTTPS_PROXY: "" }, { https_proxy: "  " }, { HTTP_PROXY: "http://h:2" }, { NO_PROXY: "x" }]) expect(declaredProxyOptions(env)).toBeUndefined();
  });

  it("the loopback entries name localhost, 127.0.0.1 and [::1] in the form undici matches", () => {
    expect(LOOPBACK_NO_PROXY.split(",")).toEqual(["localhost", "127.0.0.1", "[::1]"]);
  });
});

describe("installDeclaredProxy (PL-34, DEC-0902)", () => {
  it("[CLI-AC-011] with a declared proxy it installs an EnvHttpProxyAgent and says so", () => {
    const set = vi.fn<(d: Dispatcher) => void>();
    expect(installDeclaredProxy({ HTTPS_PROXY: "http://proxy:3128" }, set)).toBe(true);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0]?.[0]).toBeInstanceOf(EnvHttpProxyAgent);
  });

  it("[CLI-AC-011] with no proxy it installs nothing (an owner machine)", () => {
    const set = vi.fn<(d: Dispatcher) => void>();
    expect(installDeclaredProxy({}, set)).toBe(false);
    expect(installDeclaredProxy({ HTTP_PROXY: "http://h:1" }, set)).toBe(false);
    expect(set).not.toHaveBeenCalled();
  });

  it("with NODE_USE_ENV_PROXY=1 also set it still installs (one routing for every request)", () => {
    const set = vi.fn<(d: Dispatcher) => void>();
    expect(installDeclaredProxy({ HTTPS_PROXY: "http://p:1", NODE_USE_ENV_PROXY: "1" }, set)).toBe(true);
  });

  describe("on the real global dispatcher", () => {
    const before = getGlobalDispatcher();
    afterEach(() => setGlobalDispatcher(before));

    it("[CLI-AC-011] the installed dispatcher is the one Node's fetch reads, and routes through the proxy", () => {
      installDeclaredProxy({ HTTPS_PROXY: "http://proxy.invalid:3128" });
      expect(getGlobalDispatcher()).toBeInstanceOf(EnvHttpProxyAgent);
      expect(routesThroughProxy(getGlobalDispatcher())).toBe(true);
    });
  });
});

describe("routesThroughProxy", () => {
  it("is true for undici's proxy agents and false for a plain Agent", () => {
    expect(routesThroughProxy(new EnvHttpProxyAgent({ httpsProxy: "http://p:1" }))).toBe(true);
    expect(routesThroughProxy(new ProxyAgent("http://p:1"))).toBe(true);
    expect(routesThroughProxy(new Agent())).toBe(false);
  });
});

describe("childProxyEnvironment (DEC-0902: Node child processes keep NODE_USE_ENV_PROXY=1)", () => {
  it("[CLI-AC-011] with a declared proxy a Node child (smoke's Vitest workers) gets NODE_USE_ENV_PROXY=1, the resolved proxy in both cases, and the same NO_PROXY list, loopback included", () => {
    const resolved = { NODE_USE_ENV_PROXY: "1", NODE_OPTIONS: "--disable-warning=UNDICI-EHPA", HTTPS_PROXY: "http://p:1", https_proxy: "http://p:1", NO_PROXY: LOOPBACK_NO_PROXY, no_proxy: LOOPBACK_NO_PROXY };
    expect(childProxyEnvironment({ HTTPS_PROXY: "http://p:1" })).toEqual(resolved);
    expect(childProxyEnvironment({ https_proxy: "http://p:1" })).toEqual(resolved);
    const listed = `svc.local,${LOOPBACK_NO_PROXY}`;
    expect(childProxyEnvironment({ HTTPS_PROXY: "http://p:1", no_proxy: "svc.local" })).toEqual({ ...resolved, NO_PROXY: listed, no_proxy: listed });
  });

  it("[CLI-AC-011] a blank lower-case variable beside the upper-case one (unset for the command) is overwritten with the resolved value, as is HTTP_PROXY", () => {
    expect(childProxyEnvironment({ HTTPS_PROXY: "http://p:1", https_proxy: "", HTTP_PROXY: "http://h:2", http_proxy: " " })).toMatchObject({ HTTPS_PROXY: "http://p:1", https_proxy: "http://p:1", HTTP_PROXY: "http://h:2", http_proxy: "http://h:2" });
  });

  it("PL-33: the child keeps the process's own NODE_OPTIONS and gets the experimental proxy-agent warning turned off once", () => {
    expect(childProxyEnvironment({ HTTPS_PROXY: "http://p:1", NODE_OPTIONS: "--max-old-space-size=4096" }).NODE_OPTIONS).toBe("--max-old-space-size=4096 --disable-warning=UNDICI-EHPA");
  });

  it("with no declared proxy it adds nothing", () => {
    expect(childProxyEnvironment({})).toEqual({});
    expect(childProxyEnvironment({ HTTP_PROXY: "http://h:1" })).toEqual({});
  });
});
