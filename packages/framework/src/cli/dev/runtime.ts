/**
 * `dev`'s real dependencies: the local build (B-16), SEC's `ensureDevSecrets`, MIG's
 * `migrateLocal` over the persisted local D1 (through Wrangler's `getPlatformProxy`, the same
 * configuration and state as `wrangler dev`), Wrangler (PAR-101) as a child process, and Vite
 * (PAR-113) in this process. Node only.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ViteDevServer } from "vite";
import { buildApp } from "../../build/build.js";
import { LOCAL_CLIENT_PAGE_HEADER } from "../../targets/local/client-page.js";
import { d1MigrationDatabase, migrateLocal, type D1Like } from "../../mig/apply.js";
import { ensureDevSecrets } from "../../secrets/local.js";
import { quietNodeOptions } from "../child-output.js";
import { ClientPortInUseError, type ClientServer, type DevDeps, type WorkerProcess } from "../commands/dev.js";
import { createDevLogCapture } from "./logs.js";
import { clientServerHeaders, HOP_BY_HOP, workerHeadersToSend } from "./headers.js";
import { ADJUSTABLE_HEADERS } from "../../http/headers.js";
import { devPaths, devServerReadyPort, isAllowedHost, LOOPBACK, readyLinePort } from "./plan.js";

const require = createRequire(import.meta.url);

/** Vite's proxy key for the Worker's routes; `API_PATH` matches the same request URLs. */
const API_PROXY_KEY = "^/api(/|$|\\?)";
const API_PATH = new RegExp(API_PROXY_KEY);

function wranglerBin(): string {
  return join(dirname(require.resolve("wrangler/package.json")), "bin", "wrangler.js");
}

function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: LOOPBACK, port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

async function migrate(appDir: string): Promise<readonly string[]> {
  const { getPlatformProxy } = await import("wrangler");
  const paths = devPaths(appDir);
  const proxy = await getPlatformProxy<{ DB: D1Like }>({ configPath: paths.wranglerConfig, persist: { path: paths.platformProxyPersist } });
  try {
    return (await migrateLocal(d1MigrationDatabase(proxy.env.DB), join(appDir, "migrations"))).applied;
  } finally {
    await proxy.dispose();
  }
}

/**
 * Wrangler's environment under `dev`: the process's, no metrics, no colour, and without Node's
 * experimental proxy-agent warning (PL-33, DEC-0954). Its lines are forwarded as `[wrangler] …`.
 */
export function wranglerEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, NODE_OPTIONS: quietNodeOptions(env.NODE_OPTIONS), WRANGLER_SEND_METRICS: "false", NO_COLOR: "1", FORCE_COLOR: "0" };
}

const startWorker: DevDeps["startWorker"] = async ({ appDir, args, io }) => {
  // The `ipc` channel makes wrangler send `DEV_SERVER_READY` with the port its Worker bound (it is
  // started on port 0, so no port is picked here and released before workerd binds it).
  const child = spawn(process.execPath, [wranglerBin(), ...args], {
    cwd: appDir,
    env: wranglerEnvironment(process.env),
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let port: number | undefined;
  child.on("message", (message: unknown) => {
    port ??= devServerReadyPort(message);
  });
  const forward = (line: string) => {
    port ??= readyLinePort(line);
    if (line.trim() !== "") io.stderr(`[wrangler] ${line}\n`);
  };
  // Log lines go to .logs/, everything else is forwarded.
  const out = createDevLogCapture(appDir, forward);
  const err = createDevLogCapture(appDir, forward);
  const { stdout, stderr } = child;
  if (stdout === null || stderr === null) throw new Error("wrangler was started without output pipes");
  stdout.setEncoding("utf8").on("data", (d: string) => out.push(d));
  stderr.setEncoding("utf8").on("data", (d: string) => err.push(d));
  let status: number | null | undefined;
  const exited = new Promise<number | null>((resolve) => {
    child.once("close", (code) => {
      out.end();
      err.end();
      status = code;
      resolve(code);
    });
  });
  const stop = async (): Promise<void> => {
    if (status !== undefined) return;
    child.kill("SIGINT");
    const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
    await exited;
    clearTimeout(timer);
  };
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (port !== undefined && (await accepts(port))) break;
    if (status !== undefined) throw new Error(`wrangler exited with status ${String(status)} before serving`);
    if (Date.now() > deadline) {
      await stop();
      throw new Error("wrangler did not start serving within 120 s");
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const worker: WorkerProcess = { port, exited, stop };
  return worker;
};

/** The real path of this framework package's root: the nearest directory above this module with a package.json. */
function frameworkRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "package.json"))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error("prototype-framework: package root not found");
    dir = parent;
  }
  return realpathSync(dir);
}

/**
 * The client HTML file a `GET`/`HEAD` asks for, as the Cloudflare assets layer serves it: `/` and
 * `/<dir>/` → `<dir>/index.html`, `/<name>.html`, `/<name>` → `<name>.html`. Undefined when no such
 * file exists under `root` (or the path leaves it).
 */
export function clientHtmlFile(root: string, method: string | undefined, url: string | undefined): string | undefined {
  if (method !== "GET" && method !== "HEAD") return undefined;
  let path: string;
  try {
    path = decodeURIComponent(new URL(url ?? "/", "http://localhost").pathname);
  } catch {
    return undefined;
  }
  const candidates = path.endsWith("/") ? [`${path}index.html`] : path.endsWith(".html") ? [path] : [`${path}.html`];
  const base = resolve(root);
  for (const candidate of candidates) {
    const file = resolve(base, `.${candidate}`);
    if (file !== base && !file.startsWith(base + sep)) continue;
    if (file.split(sep).includes("node_modules")) continue;
    if (existsSync(file) && statSync(file).isFile()) return file;
  }
  return undefined;
}

async function serveClientHtml(vite: ViteDevServer, res: ServerResponse, file: string, url: string, status: number): Promise<void> {
  const html = await vite.transformIndexHtml(url, readFileSync(file, "utf8"));
  res.statusCode = status;
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.end(html);
}

/** Removes the security headers the client server pre-set: the Worker's answer carries its own (HTTP-REQ-009). */
function clearPresetHeaders(res: ServerResponse): void {
  for (const name of ADJUSTABLE_HEADERS) res.removeHeader(name);
}

/**
 * Sends the request to the Worker on its loopback port and pipes the answer back; a response with
 * the client-page marker is replaced by `clientPage()` (false: no entry page, 404), keeping the
 * Worker's headers other than the marker's body headers (security headers, DEC-0929). `Host` names
 * the Worker, as for the `/api` proxy; the Worker sees the URL on the public origin (`onPublicOrigin`).
 */
function forwardToWorker(req: IncomingMessage, res: ServerResponse, port: number, clientPage: () => boolean, fail: (error: unknown) => void): void {
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(req.headers)) if (value !== undefined && !HOP_BY_HOP.has(name)) headers[name] = value;
  headers.host = `${LOOPBACK}:${String(port)}`;
  const upstream = httpRequest({ host: LOOPBACK, port, method: req.method, path: req.url, headers }, (answer) => {
    clearPresetHeaders(res);
    for (const [name, value] of workerHeadersToSend(answer.headers)) res.setHeader(name, value);
    if (answer.headers[LOCAL_CLIENT_PAGE_HEADER] !== undefined) {
      answer.resume();
      if (clientPage()) return;
      res.statusCode = 404;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end("Not found: the client has no index.html\n");
      return;
    }
    res.statusCode = answer.statusCode ?? 502;
    answer.pipe(res);
  });
  upstream.on("error", fail);
  req.pipe(upstream);
}

const startClient: DevDeps["startClient"] = async ({ root, cacheDir, headers }) => {
  const { createServer } = await import("vite");
  const pkgRoot = frameworkRoot();
  // Known once Vite has bound its port; no request arrives before that.
  let port = 0;
  // The `/api` proxy's target is set once Wrangler reports its port (`proxyApiTo`). http-proxy reads
  // the options object `configure` receives on every request, so setting `target` on it takes effect.
  let proxyOptions: { target?: unknown } | undefined;
  let apiReady = false;
  // The Worker's loopback port, for paths outside /api that Vite does not serve (page routes, the fallback).
  let workerPort: number | undefined;
  const server = await createServer({
    configFile: false,
    root,
    cacheDir,
    // No SPA fallback in Vite: paths it does not serve go to the Worker, which answers page routes,
    // 404, or the client-page marker (DEC-0831); the middleware below serves the HTML itself.
    appType: "custom",
    clearScreen: false,
    logLevel: "warn",
    plugins: [
      {
        name: "prototype-framework:host-check",
        configureServer(vite) {
          // Runs before Vite's own middlewares, so it also guards the /api proxy (LOCAL-REQ-004).
          vite.middlewares.use((req, res, next) => {
            if (!isAllowedHost(req.headers.host, port)) {
              res.statusCode = 403;
              res.setHeader("content-type", "text/plain; charset=utf-8");
              res.end(`Forbidden: this dev server only answers requests for localhost:${String(port)}\n`);
              return;
            }
            if (!apiReady && API_PATH.test(req.url ?? "")) {
              res.statusCode = 503;
              res.setHeader("content-type", "text/plain; charset=utf-8");
              res.end("The Worker is not running yet\n");
              return;
            }
            // The security headers on what Vite answers (the shell, client files) and what is
            // forwarded to the Worker, as Cloudflare's `_headers` file sets them (HTTP-REQ-009).
            for (const [name, value] of Object.entries(clientServerHeaders(req.url, headers))) res.setHeader(name, value);
            next();
          });
          // Runs after Vite's own middlewares (module transforms, static files): what is left is an
          // HTML file of the client, or a path for the Worker.
          return () => {
            vite.middlewares.use((req, res, next) => {
              const html = clientHtmlFile(root, req.method, req.url);
              if (html !== undefined) {
                void serveClientHtml(vite, res, html, req.url ?? "/", 200).catch(next);
                return;
              }
              if (workerPort === undefined) {
                res.statusCode = 503;
                res.setHeader("content-type", "text/plain; charset=utf-8");
                res.end("The Worker is not running yet\n");
                return;
              }
              forwardToWorker(req, res, workerPort, () => {
                const entry = join(root, "index.html");
                if (!existsSync(entry)) return false;
                void serveClientHtml(vite, res, entry, req.url ?? "/", 200).catch(next);
                return true;
              }, next);
            });
          };
        },
      },
    ],
    server: {
      host: LOOPBACK,
      // Port 0: Vite takes a free port and binds it. Its own pick can still lose the port to another
      // socket, which fails with EADDRINUSE before anything is served; dev then retries (dev.ts).
      port: 0,
      strictPort: true,
      allowedHosts: [],
      // No CORS headers: Vite's default reflects any loopback origin and answers preflights itself,
      // letting other local pages use the app's routes (files.md §2 Local, DEC-0006).
      cors: false,
      // The Worker's own Host, so wrangler's dev proxy does not rewrite header URLs naming the browser's
      // host (it turns `Origin: https://localhost:<port>` into `http://…`, defeating AUTH-REQ-007).
      // Vite's host check above still runs on the browser's Host before the proxy (LOCAL-REQ-004).
      proxy: {
        [API_PROXY_KEY]: {
          changeOrigin: true,
          configure: (_proxy, options) => {
            proxyOptions = options;
          },
        },
      },
      // Do not watch the framework's own files. An installed app has it under node_modules, which Vite
      // ignores; in this monorepo it is a workspace link Vite resolves to packages/framework, and a rebuild
      // of its dist (the scaffolder's `npm pack` → prepack) would reload every page, or buffer a reload for
      // the next one. A function, not a glob, so glob characters in the checkout path cannot break it.
      // Vite appends this to its defaults (.git, node_modules, the cache dir).
      watch: { ignored: [(p: string) => p === pkgRoot || p.startsWith(pkgRoot + sep)] },
    },
  });
  // Vite's listen turns a bind's EADDRINUSE into a plain Error; the structured error reaches the
  // http server's "error" event, which is the only signal a retry is allowed on.
  let bindError: NodeJS.ErrnoException | undefined;
  const onError = (error: NodeJS.ErrnoException) => {
    bindError ??= error;
  };
  server.httpServer?.on("error", onError);
  try {
    await server.listen();
  } catch (error) {
    await server.close().catch(() => undefined);
    const original = error instanceof Error ? error : new Error(String(error));
    if (bindError?.code === "EADDRINUSE") throw new ClientPortInUseError((bindError as { port?: number }).port, original);
    throw original;
  } finally {
    server.httpServer?.off("error", onError);
  }
  const address = server.httpServer?.address();
  port = typeof address === "object" && address !== null ? address.port : 0;
  if (port === 0) {
    await server.close();
    throw new Error("Vite did not report the port it listens on");
  }
  const client: ClientServer = {
    port,
    proxyApiTo(target) {
      if (proxyOptions === undefined) throw new Error("Vite did not create the /api proxy");
      proxyOptions.target = target;
      workerPort = Number(new URL(target).port);
      apiReady = true;
    },
    close: () => server.close(),
  };
  return client;
};

function stopRequested(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    process.once("SIGINT", done);
    process.once("SIGTERM", done);
  });
}

export function realDevDeps(): DevDeps {
  return {
    build: async (appDir) => {
      const built = await buildApp({ appDir, target: "local", stage: "local" });
      return { app: built.deployment.app, generatedSecrets: built.generatedSecrets, ...(built.headers === undefined ? {} : { headers: built.headers }) };
    },
    ensureDevSecrets,
    migrate,
    startWorker,
    startClient,
    stopRequested,
  };
}
