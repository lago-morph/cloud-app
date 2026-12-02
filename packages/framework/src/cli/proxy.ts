/**
 * The declared proxy, used automatically (PL-34; DEC-0902, amending DEC-0349's mechanism; CLI-REQ-007).
 *
 * Node's `fetch` ignores `HTTPS_PROXY` unless the process was started with `NODE_USE_ENV_PROXY=1`,
 * which a running process cannot turn on for itself. Instead, when the environment declares an HTTPS
 * proxy (`HTTPS_PROXY`, or `https_proxy`), the package binary installs undici's `EnvHttpProxyAgent`
 * as the global dispatcher before it dispatches any command (`main` in `public.ts`). Node's `fetch`
 * reads the same global dispatcher, so every request of every command goes through the proxy, except
 * the hosts `NO_PROXY` (or `no_proxy`) names and the loopback addresses: a remote proxy cannot reach
 * this machine's own servers (`dev`, a local `smoke`). Nothing re-executes the process.
 *
 * The cloud commands' process check (`cloudProcessProblems` in `commands/smoke-cloud.ts`) stays as
 * the fallback: it still stops a command when a proxy is declared and requests would bypass it.
 * Child processes (SST) keep getting `NODE_USE_ENV_PROXY=1` (`sstEnvironment`, DEC-0107).
 */
import { EnvHttpProxyAgent, ProxyAgent, setGlobalDispatcher, type Dispatcher } from "undici";
import { quietNodeOptions } from "./child-output.js";

type Environment = Readonly<Record<string, string | undefined>>;

/** Hosts that always go direct, in the form undici's `NO_PROXY` matching compares (an IPv6 host keeps its brackets). */
export const LOOPBACK_NO_PROXY = "localhost,127.0.0.1,[::1]";

const value = (v: string | undefined): string | undefined => (v === undefined || v.trim() === "" ? undefined : v.trim());

export interface DeclaredProxyOptions {
  readonly httpsProxy: string;
  readonly httpProxy?: string;
  readonly noProxy: string;
}

/** The proxy the environment declares for HTTPS, as `EnvHttpProxyAgent` options; undefined when none is. */
export function declaredProxyOptions(env: Environment): DeclaredProxyOptions | undefined {
  const httpsProxy = value(env.HTTPS_PROXY) ?? value(env.https_proxy);
  if (httpsProxy === undefined) return undefined;
  const httpProxy = value(env.HTTP_PROXY) ?? value(env.http_proxy);
  const declared = value(env.NO_PROXY) ?? value(env.no_proxy);
  return {
    httpsProxy,
    ...(httpProxy === undefined ? {} : { httpProxy }),
    // `*` means "never proxy" only as the whole value (undici, Node), so it is kept as written (DEC-0902).
    noProxy: declared === undefined ? LOOPBACK_NO_PROXY : declared === "*" ? "*" : `${declared},${LOOPBACK_NO_PROXY}`,
  };
}

/**
 * Installs the declared proxy as the global dispatcher (`set`, undici's `setGlobalDispatcher` by
 * default). Returns whether one was installed; with no declared proxy nothing changes.
 */
export function installDeclaredProxy(env: Environment = process.env, set: (dispatcher: Dispatcher) => void = setGlobalDispatcher): boolean {
  const options = declaredProxyOptions(env);
  if (options === undefined) return false;
  set(new EnvHttpProxyAgent(options));
  return true;
}

/**
 * What a Node child process of the CLI (smoke's Vitest workers) adds to its environment: the
 * in-process dispatcher does not reach a child, so with a declared proxy the child gets
 * `NODE_USE_ENV_PROXY=1` (DEC-0085), and its own `fetch` uses the same proxy with the same
 * exceptions as this process. Node's built-in proxy reads the lower-case variables first and counts a
 * blank one as set, so both cases of each variable get the value this process resolved:
 * `HTTPS_PROXY`/`https_proxy`, `HTTP_PROXY`/`http_proxy` when one was resolved, and
 * `NO_PROXY`/`no_proxy` (the declared list plus loopback).
 */
export function childProxyEnvironment(env: Environment): Record<string, string> {
  const options = declaredProxyOptions(env);
  if (options === undefined) return {};
  return {
    NODE_USE_ENV_PROXY: "1",
    NODE_OPTIONS: quietNodeOptions(env.NODE_OPTIONS),
    HTTPS_PROXY: options.httpsProxy,
    https_proxy: options.httpsProxy,
    ...(options.httpProxy === undefined ? {} : { HTTP_PROXY: options.httpProxy, http_proxy: options.httpProxy }),
    NO_PROXY: options.noProxy,
    no_proxy: options.noProxy,
  };
}

/** Whether `dispatcher` sends requests through a proxy (one of undici's proxy agents). */
export function routesThroughProxy(dispatcher: Dispatcher): boolean {
  return dispatcher instanceof EnvHttpProxyAgent || dispatcher instanceof ProxyAgent;
}
