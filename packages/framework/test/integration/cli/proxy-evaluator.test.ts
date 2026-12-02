/**
 * CLI-AC-011 (integration), written by the WP-11 evaluator from CLI-REQ-007, CLI-AC-011 and PL-34's
 * acceptance (not from the implementation): the cases the implementer's proxy.test.ts leaves out.
 * Every proxy here is the real forward-proxy process (tests/compliance/e2e/support/forward-proxy.mjs);
 * nothing reaches the network (`*.invalid` hosts are known only to the proxy, which refuses them).
 *
 * Edge cases listed before writing (resources/edge-cases.md):
 * - child processes: `smoke --target cloudflare` run through the package binary, with `HTTPS_PROXY`
 *   and no `NODE_USE_ENV_PROXY`: a smoke test's own `fetch` (in a Vitest worker, a child process)
 *   goes through the proxy; a host `NO_PROXY` names and the loopback addresses go direct in the
 *   worker too ("the same NO_PROXY list"); the workers pick the same proxy as the command (a blank
 *   lower-case `https_proxy` beside `HTTPS_PROXY`, which the command treats as unset);
 * - the fallback stop as a real process: a program that runs a cloud command without the package
 *   binary (no dispatcher installed), behind a declared proxy, exits 1 before any request and says
 *   so; the proxy sees nothing;
 * - text: `NO_PROXY` forms: a leading-dot domain (subdomains direct, a mere suffix not), `*` (all
 *   direct), an entry with a port (other ports still proxied), upper-case entries, entries separated
 *   by spaces; lower-case `no_proxy` alone; loopback `[::1]` direct;
 * - re-evaluation: every unset/blank/set combination of the upper- and lower-case HTTPS and HTTP
 *   variables, and `NO_PROXY=*` / `no_proxy=*`: the command and a Node child it starts with
 *   `childProxyEnvironment` go to the same proxy (or none);
 * - not applicable: boundaries (no sizes), order and time, access, repetition (one dispatcher per
 *   process; installing twice is the unit test's).
 */
import { spawn } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startForwardProxy, type ForwardProxy } from "../../../../../tests/compliance/e2e/support/forward-proxy.js";
import { cli, runCommand, scratchCopy } from "../../../../../tests/compliance/criteria/core/support/processes.js";
import { TEMPLATE_DIR } from "../../../../../tests/compliance/criteria/core/support/repo.js";
import { tag } from "../../../../../tests/support/tags.js";
import { recordDeployOutput } from "../../../src/cli/commands/smoke.js";
import { installDeclaredProxy } from "../../../src/cli/proxy.js";

let upstream: Server;
let upstreamPort: number;
const upstreamPaths: string[] = [];
let proxy: ForwardProxy;
const original = getGlobalDispatcher();

beforeAll(async () => {
  upstream = createServer((req, res) => {
    upstreamPaths.push(req.url ?? "");
    res.writeHead(200, { "content-type": "text/plain" }).end("from upstream");
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  upstreamPort = (upstream.address() as AddressInfo).port;
  proxy = await startForwardProxy({});
});

afterEach(async () => {
  setGlobalDispatcher(original);
  await proxy.clear();
  upstreamPaths.length = 0;
});

afterAll(async () => {
  await proxy.stop();
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

const seen = async (): Promise<string[]> => (await proxy.log()).map((e) => `${e.method} ${e.target} ${e.outcome}`);
const attempt = async (url: string): Promise<void> => {
  await fetch(url).catch(() => undefined);
};

/**
 * The child's environment: the declared values, plus each lower-case twin this run already has set
 * to the same value (so an ambient variable of the enclosing run cannot change the routing), and no
 * `NODE_USE_ENV_PROXY`.
 */
function proxyEnvironment(declared: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = { NODE_USE_ENV_PROXY: "" };
  for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "ALL_PROXY"]) {
    const lower = name.toLowerCase();
    if (process.env[name] !== undefined) env[name] = "";
    if (process.env[lower] !== undefined) env[lower] = "";
  }
  if (env.https_proxy !== undefined && declared.HTTPS_PROXY !== undefined) env.https_proxy = declared.HTTPS_PROXY;
  if (env.no_proxy !== undefined && declared.NO_PROXY !== undefined) env.no_proxy = declared.NO_PROXY;
  return { ...env, ...declared };
}

/**
 * Runs `smoke --target cloudflare --stage test-proxy` through the package binary on a scratch copy
 * of the template whose only smoke test fetches `proxied.svc.invalid` and `named.svc.invalid` over
 * https and the local upstream over loopback, with `env` added to the run's environment.
 */
async function smokeBehindProxy(label: string, env: Record<string, string>): Promise<void> {
  const copy = await scratchCopy(TEMPLATE_DIR, label, { git: true });
  try {
    for (const name of readdirSync(join(copy.dir, "tests", "smoke"))) rmSync(join(copy.dir, "tests", "smoke", name), { recursive: true, force: true });
    await copy.write(
      "tests/smoke/proxy.test.ts",
      [
        'import { expect, test } from "vitest";',
        'test("a smoke test\'s fetch behind the declared proxy", async () => {',
        '  await fetch("https://proxied.svc.invalid/").catch(() => undefined);',
        '  await fetch("https://named.svc.invalid/").catch(() => undefined);',
        `  for (const host of ["127.0.0.1", "localhost"]) expect(await (await fetch(\`http://\${host}:${String(upstreamPort)}/worker-loopback\`)).text()).toBe("from upstream");`,
        "});",
        "",
      ].join("\n"),
    );
    const git = async (args: string[]): Promise<void> => {
      const r = await runCommand("git", args, { cwd: copy.dir, timeoutMs: 60_000 });
      expect(r.status, r.output).toBe(0);
    };
    await git(["add", "-A"]);
    await git(["-c", "user.name=eval", "-c", "user.email=eval@example.invalid", "commit", "-q", "-m", "proxy smoke test"]);
    recordDeployOutput(copy.dir, "cloudflare", "test-proxy", "https://app-test-proxy.svc.invalid");

    const result = await cli(["smoke", "--target", "cloudflare", "--stage", "test-proxy"], { cwd: copy.dir, timeoutMs: 10 * 60_000, env });
    const shown = result.output.slice(-3000);
    expect(result.output, shown).not.toContain("would bypass the proxy");
    expect(result.output, shown).toContain("1 passed, 0 failed");
    expect(result.status, shown).toBe(0);
    // The worker's https: request went to the proxy; the NO_PROXY host and loopback did not.
    expect(await seen()).toEqual(["CONNECT proxied.svc.invalid:443 refused"]);
    expect(upstreamPaths).toEqual(["/worker-loopback", "/worker-loopback"]);
  } finally {
    await copy.remove();
  }
}

describe(tag(["CLI-AC-011"], "declared proxy: smoke's test workers (evaluator)"), () => {
  it("[CLI-AC-011] smoke --target cloudflare through the package binary: a smoke test's own fetch goes through the proxy, while NO_PROXY hosts and loopback go direct, with no NODE_USE_ENV_PROXY", async () => {
    await smokeBehindProxy("wp11-eval-smoke", proxyEnvironment({ HTTPS_PROXY: proxy.url, NO_PROXY: "named.svc.invalid" }));
  }, 15 * 60_000);

  it("[CLI-AC-011] the workers use the same proxy as the command: with HTTPS_PROXY set and a blank https_proxy (which the command treats as unset), a smoke test's fetch still goes through the proxy", async () => {
    await smokeBehindProxy("wp11-eval-smoke-blank", proxyEnvironment({ HTTPS_PROXY: proxy.url, https_proxy: "", NO_PROXY: "named.svc.invalid" }));
  }, 15 * 60_000);
});

describe(tag(["CLI-AC-011"], "declared proxy: the fallback stop as a real process (evaluator)"), () => {
  it("[CLI-AC-011] a program that runs a cloud command without the package binary, behind a declared proxy, exits 1 before any request and says so", async () => {
    const mainJs = join(import.meta.dirname, "../../../dist/cli/main.js");
    const program = [
      `const { runCommand } = await import(${JSON.stringify(mainJs)});`,
      "let err = '';",
      "const status = await runCommand(['setup-account', '--target', 'cloudflare'], { cwd: process.cwd(), stdout: () => {}, stderr: (t) => { err += t; }, stdin: process.stdin });",
      "process.stdout.write(JSON.stringify({ status, err }));",
    ].join("\n");
    // Asynchronous, so this process keeps answering its own sockets while the program runs.
    const run = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", program], {
        cwd: import.meta.dirname,
        env: { ...process.env, ...proxyEnvironment({ HTTPS_PROXY: proxy.url }), CLOUDFLARE_API_TOKEN: "wp11-eval-not-a-token", CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (c: Buffer) => (stdout += c.toString("utf8")));
      child.stderr.on("data", (c: Buffer) => (stderr += c.toString("utf8")));
      child.on("error", reject);
      child.on("exit", (status) => resolve({ status, stdout, stderr }));
    });
    expect(run.status, run.stderr).toBe(0);
    const out = JSON.parse(run.stdout) as { status: number; err: string };
    expect(out.status, out.err).toBe(1);
    expect(out.err).toContain("would bypass the proxy");
    expect(out.err).not.toContain("wp11-eval-not-a-token");
    expect(await seen()).toEqual([]);
  });
});

describe(tag(["CLI-AC-011"], "declared proxy: NO_PROXY forms (evaluator)"), () => {
  it("[CLI-AC-011] a leading-dot entry sends its subdomains direct, but not a host that merely ends in the same letters", async () => {
    installDeclaredProxy({ HTTPS_PROXY: proxy.url, NO_PROXY: ".svc.invalid" });
    await attempt("https://api.svc.invalid/");
    await attempt("https://xsvc.invalid/");
    expect(await seen()).toEqual(["CONNECT xsvc.invalid:443 refused"]);
  });

  it("[CLI-AC-011] NO_PROXY=* sends every host direct", async () => {
    installDeclaredProxy({ HTTPS_PROXY: proxy.url, NO_PROXY: "*" });
    await attempt("https://svc.invalid/");
    expect(await seen()).toEqual([]);
  });

  it("[CLI-AC-011] an entry with a port exempts that port only", async () => {
    installDeclaredProxy({ HTTPS_PROXY: proxy.url, NO_PROXY: "svc.invalid:8443" });
    await attempt("https://svc.invalid:8443/");
    await attempt("https://svc.invalid/");
    expect(await seen()).toEqual(["CONNECT svc.invalid:443 refused"]);
  });

  it("[CLI-AC-011] upper-case entries and entries separated by spaces are honoured", async () => {
    installDeclaredProxy({ HTTPS_PROXY: proxy.url, NO_PROXY: "ONE.svc.invalid two.svc.invalid, three.svc.invalid" });
    for (const host of ["one", "two", "three", "four"]) await attempt(`https://${host}.svc.invalid/`);
    expect(await seen()).toEqual(["CONNECT four.svc.invalid:443 refused"]);
  });

  it("[CLI-AC-011] lower-case no_proxy alone is honoured", async () => {
    installDeclaredProxy({ HTTPS_PROXY: proxy.url, no_proxy: "named.svc.invalid" });
    await attempt("https://named.svc.invalid/");
    await attempt("https://other.svc.invalid/");
    expect(await seen()).toEqual(["CONNECT other.svc.invalid:443 refused"]);
  });

  it("[CLI-AC-011] loopback [::1] goes direct, with no NO_PROXY", async () => {
    const v6 = createServer((req, res) => {
      upstreamPaths.push(req.url ?? "");
      res.end("v6");
    });
    const listening = await new Promise<boolean>((resolve) => {
      v6.once("error", () => resolve(false));
      v6.listen(0, "::1", () => resolve(true));
    });
    expect(listening, "this machine has an IPv6 loopback to listen on").toBe(true);
    try {
      installDeclaredProxy({ HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url });
      const res = await fetch(`http://[::1]:${String((v6.address() as AddressInfo).port)}/v6`);
      expect(await res.text()).toBe("v6");
      expect(await seen()).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => v6.close(() => resolve()));
    }
  });
});

describe(tag(["CLI-AC-011"], "declared proxy: the command and its Node children pick the same proxy (evaluator, re-evaluation)"), () => {
  // Two real proxies: "A" is given in the upper-case variables, "B" in the lower-case ones.
  let lowerProxy: ForwardProxy;
  beforeAll(async () => {
    lowerProxy = await startForwardProxy({});
  });
  afterAll(async () => {
    await lowerProxy.stop();
  });

  type Slot = "unset" | "blank" | "set";
  const SLOTS: readonly Slot[] = ["unset", "blank", "set"];
  /** `NAME`/`name` filled per slot: `set` gives the upper-case variable proxy A and the lower-case one proxy B. */
  function pair(name: string, upper: Slot, lower: Slot): Record<string, string | undefined> {
    const fill = (slot: Slot, url: string): string | undefined => (slot === "unset" ? undefined : slot === "blank" ? "" : url);
    return { [name.toUpperCase()]: fill(upper, proxy.url), [name.toLowerCase()]: fill(lower, lowerProxy.url) };
  }

  /**
   * Runs a Node program as the CLI process would be (only `env`'s proxy variables, the dispatcher
   * installed by `installDeclaredProxy(process.env)`), fetching `https://parent-s.invalid/` and
   * `http://parent-h.invalid/`; it then starts a Node child with `childProxyEnvironment(process.env)`
   * added, as smoke does for its workers, which fetches `child-s`/`child-h`. Returns, for parent and
   * child, which proxy (A, B or none) each scheme went to.
   */
  async function routes(env: Record<string, string | undefined>): Promise<{ parent: string[]; child: string[] }> {
    const proxyJs = join(import.meta.dirname, "../../../dist/cli/proxy.js");
    const childProgram = 'for (const u of ["https://child-s.invalid/", "http://child-h.invalid/"]) await fetch(u).catch(() => {});';
    const program = [
      `const { installDeclaredProxy, childProxyEnvironment } = await import(${JSON.stringify(proxyJs)});`,
      'const { spawn } = await import("node:child_process");',
      "installDeclaredProxy(process.env);",
      'for (const u of ["https://parent-s.invalid/", "http://parent-h.invalid/"]) await fetch(u).catch(() => {});',
      `await new Promise((r) => spawn(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(childProgram)}], { env: { ...process.env, ...childProxyEnvironment(process.env) }, stdio: "ignore" }).on("exit", r));`,
    ].join("\n");
    const base: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(https?|no|all)_proxy$/i.test(k) && k !== "NODE_USE_ENV_PROXY") base[k] = v;
    for (const [k, v] of Object.entries(env)) if (v !== undefined) base[k] = v;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", program], { env: base, stdio: "ignore" });
      child.on("error", reject);
      child.on("exit", () => resolve());
    });
    const entries = [...(await proxy.log()).map((e) => ({ via: "A", target: e.target })), ...(await lowerProxy.log()).map((e) => ({ via: "B", target: e.target }))];
    await lowerProxy.clear();
    await proxy.clear();
    const pick = (who: string): string[] =>
      ["s", "h"].map((scheme) => {
        const hit = entries.filter((e) => e.target.includes(`${who}-${scheme}.invalid`)).map((e) => e.via);
        return `${scheme === "s" ? "https" : "http"}:${hit.length === 0 ? "direct" : [...new Set(hit)].join("+")}`;
      });
    return { parent: pick("parent"), child: pick("child") };
  }

  it("[CLI-AC-011] every unset/blank/set combination of HTTPS_PROXY and https_proxy: the child uses the command's proxy (or none) for https:", async () => {
    for (const upper of SLOTS)
      for (const lower of SLOTS) {
        const r = await routes(pair("https_proxy", upper, lower));
        const label = `HTTPS_PROXY ${upper}, https_proxy ${lower}`;
        expect(r.child, label).toEqual(r.parent);
        // The command's own rule: upper case wins, blank counts as unset.
        const expected = upper === "set" ? "A" : lower === "set" ? "B" : "direct";
        expect(r.parent[0], label).toBe(`https:${expected}`);
      }
  }, 180_000);

  it("[CLI-AC-011] with an HTTPS proxy declared, every unset/blank/set combination of HTTP_PROXY and http_proxy: the child uses the command's proxy (or none) for http:", async () => {
    for (const upper of SLOTS)
      for (const lower of SLOTS) {
        const r = await routes({ HTTPS_PROXY: proxy.url, ...pair("http_proxy", upper, lower) });
        const label = `HTTP_PROXY ${upper}, http_proxy ${lower}`;
        expect(r.child, label).toEqual(r.parent);
        const expected = upper === "set" ? "A" : lower === "set" ? "B" : "direct";
        expect(r.parent[1], label).toBe(`http:${expected}`);
      }
  }, 180_000);

  it("[CLI-AC-011] NO_PROXY=* (and no_proxy=* alone) sends the command and its children direct", async () => {
    for (const extra of [{ NO_PROXY: "*" }, { no_proxy: " * " }]) {
      const r = await routes({ HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url, ...extra });
      expect(r, JSON.stringify(extra)).toEqual({ parent: ["https:direct", "http:direct"], child: ["https:direct", "http:direct"] });
    }
  }, 60_000);
});
