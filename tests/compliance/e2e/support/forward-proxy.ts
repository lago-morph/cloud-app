/**
 * Starts `forward-proxy.mjs` (a real HTTP forward proxy, its own process) and reads its request log,
 * for the declared-proxy tests (DEC-0902): CLI-AC-010's integration test and E2E-061. Also makes a
 * throwaway self-signed certificate (with the `openssl` command) for a local HTTPS server that stands
 * in for a named host behind the proxy.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./forward-proxy.mjs", import.meta.url));
const START_MS = 15_000;

export interface ProxyLogEntry {
  readonly method: string;
  readonly target: string;
  readonly outcome: "tunnelled" | "forwarded" | "refused";
}

export interface ForwardProxy {
  /** `http://127.0.0.1:<port>`, the value for `HTTPS_PROXY`. */
  readonly url: string;
  /** Every request so far, in order (read from the proxy, which records each before answering it). */
  log(): Promise<ProxyLogEntry[]>;
  /** Forgets the requests so far. */
  clear(): Promise<void>;
  stop(): Promise<void>;
}

/** `GET` or `DELETE` of the proxy's `/__log` (node:http, so no dispatcher of the test's process is involved; no keep-alive, so a test that blocks its event loop finds no closed socket). */
function logRequest(port: number, method: "GET" | "DELETE"): Promise<ProxyLogEntry[]> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/__log", method, agent: false }, (res) => {
      let body = "";
      res.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
      res.on("end", () => resolve(JSON.parse(body) as ProxyLogEntry[]));
    });
    req.on("error", reject);
    req.end();
  });
}

/** Starts the proxy; `routes` maps `host:port` (as the client names it) to a local `host:port`. */
export function startForwardProxy(routes: Readonly<Record<string, string>> = {}): Promise<ForwardProxy> {
  const child = spawn(process.execPath, [SCRIPT, JSON.stringify(routes)], { stdio: ["ignore", "pipe", "pipe"] });
  let buffered = "";
  let errors = "";
  child.stderr.on("data", (chunk: Buffer) => (errors += chunk.toString("utf8")));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`forward proxy did not start in ${String(START_MS)} ms: ${errors}`));
    }, START_MS);
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`forward proxy exited with ${String(code)}: ${errors}`));
    });
    child.stdout.on("data", (chunk: Buffer) => {
      buffered += chunk.toString("utf8");
      let nl: number;
      while ((nl = buffered.indexOf("\n")) >= 0) {
        const line = JSON.parse(buffered.slice(0, nl)) as ProxyLogEntry | { listening: number };
        buffered = buffered.slice(nl + 1);
        if ("listening" in line) {
          clearTimeout(timer);
          const port = line.listening;
          resolve({
            url: `http://127.0.0.1:${String(port)}`,
            log: () => logRequest(port, "GET"),
            clear: async () => void (await logRequest(port, "DELETE")),
            stop: () =>
              new Promise((done) => {
                child.removeAllListeners("exit");
                if (child.exitCode !== null) return done();
                child.once("exit", () => done());
                child.kill("SIGTERM");
              }),
          });
        }
      }
    });
  });
}

export interface SelfSignedCertificate {
  readonly key: string;
  readonly cert: string;
  /** The certificate's file, for `NODE_EXTRA_CA_CERTS`. */
  readonly certFile: string;
  dispose(): void;
}

/** A one-day self-signed certificate for `host` (CN and subjectAltName). */
export function selfSignedCertificate(host: string): SelfSignedCertificate {
  const dir = mkdtempSync(join(tmpdir(), "forward-proxy-cert-"));
  const keyFile = join(dir, "key.pem");
  const certFile = join(dir, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", `/CN=${host}`, "-addext", `subjectAltName=DNS:${host}`, "-keyout", keyFile, "-out", certFile], { stdio: "pipe" });
  return { key: readFileSync(keyFile, "utf8"), cert: readFileSync(certFile, "utf8"), certFile, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}
