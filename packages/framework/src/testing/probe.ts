/**
 * The observe-only probe client (PL-30, G3 Q3-15 (a); testing.d.ts `connectProbeStage`,
 * `probeTestApp`; cli.md `probe`; DEC-0910, DEC-0911).
 *
 * `probe --target <t> --stage <s>` runs `tests/probe/**` against any stage, production included,
 * and passes `{ target, stage, baseUrl }` in `PROTOTYPE_FRAMEWORK_PROBE_CONNECTION`;
 * `connectProbeStage()` reads it. Under `verify` the same test file runs in-process through
 * `probeTestApp(app)`. Both forms refuse, before anything is sent:
 * - any method but `GET` and `HEAD` (in any case), so a probe cannot ask the stage to change;
 * - a body;
 * - a `cookie` or `authorization` header: the probe runs signed out. It has no `as()` and never
 *   calls mock-login (which a production stage does not have, DEC-0052), and keeps no cookie;
 *   `probeTestApp` also refuses a signed-in test app (DEC-0975);
 * - a method-override header (`X-HTTP-Method-Override`, `X-HTTP-Method`, `X-Method-Override`),
 *   which could make an app treat a `GET` as another method (DEC-0975);
 * - a URL on another origin (`appUrl`).
 * Redirects are not followed. The framework cannot prove that an app's `GET` handler changes
 * nothing; the skill's rule "never change state in a `GET` route" is what makes the probe safe.
 */
import { appUrl } from "./connect.js";
import { signedInAs, type TestApp } from "./test-app.js";

/** The environment variable through which `probe` passes the connection to its test run. */
export const PROBE_CONNECTION_ENV = "PROTOTYPE_FRAMEWORK_PROBE_CONNECTION";

/** An explicit User-Agent: Cloudflare refuses some default ones (DEC-0089). */
export const PROBE_USER_AGENT = "prototype-framework-probe/0.2.0";

/** What `probe` passes to the test run. */
export interface ProbeConnection {
  readonly target: string;
  readonly stage: string;
  /** The origin requests go to: the running `dev` server's or the stage's recorded public origin. */
  readonly baseUrl: string;
}

export type ProbeMethod = "GET" | "HEAD";

export interface ProbeRequestInit {
  /** `GET` (the default) or `HEAD`; anything else is refused before it is sent. */
  readonly method?: ProbeMethod;
  /** Request headers; `cookie` and `authorization` are refused (the probe runs signed out). */
  readonly headers?: HeadersInit;
  readonly signal?: AbortSignal;
}

/** Observes a stage: `GET` and `HEAD` only, signed out, no cookie kept, no redirect followed. */
export interface ProbeClient {
  request(path: string, init?: ProbeRequestInit): Promise<Response>;
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const ALLOWED = new Set<string>(["GET", "HEAD"]);
const CREDENTIAL_HEADERS = ["cookie", "authorization"] as const;
/** Headers through which some middleware turns a request into another method (DEC-0975). */
const METHOD_OVERRIDE_HEADERS = ["x-http-method-override", "x-http-method", "x-method-override"] as const;

interface Checked {
  readonly method: ProbeMethod;
  readonly headers: Headers;
  readonly signal: AbortSignal | undefined;
}

/** The request as the probe sends it, or a refusal naming the method, the path and why. */
function checkRequest(path: string, init: ProbeRequestInit | undefined): Checked {
  const method = String(init?.method ?? "GET").toUpperCase();
  if (!ALLOWED.has(method)) {
    throw new Error(`probe: ${method} ${path} refused: the probe client sends only GET and HEAD requests, so a probe cannot change the stage`);
  }
  if ((init as { body?: unknown } | undefined)?.body != null) {
    throw new Error(`probe: ${method} ${path} refused: a probe request has no body`);
  }
  const headers = new Headers(init?.headers);
  for (const name of CREDENTIAL_HEADERS) {
    if (headers.has(name)) throw new Error(`probe: ${method} ${path} refused: the probe runs signed out, so it sends no ${name} header`);
  }
  for (const name of METHOD_OVERRIDE_HEADERS) {
    if (headers.has(name)) throw new Error(`probe: ${method} ${path} refused: the probe sends no ${name} header, which could make the app treat the request as another method`);
  }
  return { method: method as ProbeMethod, headers, signal: init?.signal };
}

function causeOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause instanceof Error ? `: ${error.cause.message}` : "";
  return `${error.message}${cause}`;
}

/** The probe client for a stage, with the connection and `fetch` given (unit tests; `connectProbeStage` passes the environment's). */
export function probeClientWith(connection: ProbeConnection, fetch: Fetch): ProbeClient {
  const origin = new URL(connection.baseUrl).origin;
  return {
    async request(path, init) {
      const { method, headers, signal } = checkRequest(path, init);
      const url = appUrl(path, origin).toString();
      headers.set("user-agent", PROBE_USER_AGENT);
      try {
        return await fetch(url, { method, headers, redirect: "manual", ...(signal === undefined ? {} : { signal }) });
      } catch (error) {
        const hint = connection.target === "local" ? "; is `dev` still running?" : "";
        throw new Error(`${method} ${url}: no response (${causeOf(error)})${hint}`);
      }
    },
  };
}

/** Reads the connection `probe` set; throws a message saying how to start a probe run otherwise. */
export function readProbeConnection(env: Readonly<Record<string, string | undefined>>): ProbeConnection {
  const raw = env[PROBE_CONNECTION_ENV];
  if (raw === undefined || raw === "") {
    throw new Error(
      "connectProbeStage() works only in a test run started by `probe`: run `npm run probe -- --target local` (against the running `dev` server) or `npm run probe -- --target <t> --stage <s>`; under `verify` use probeTestApp(app)",
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    value = undefined;
  }
  const v = value as Partial<Record<keyof ProbeConnection, unknown>> | undefined;
  if (typeof v !== "object" || v === null || typeof v.target !== "string" || typeof v.stage !== "string" || typeof v.baseUrl !== "string") {
    throw new Error(`connectProbeStage(): the connection in ${PROBE_CONNECTION_ENV} is malformed; start the run with the \`probe\` command`);
  }
  return { target: v.target, stage: v.stage, baseUrl: v.baseUrl };
}

/** The probe client for the stage the running `probe` command targets (testing.d.ts). Sends nothing until a request. */
export function connectProbeStage(): Promise<ProbeClient> {
  return Promise.resolve().then(() => probeClientWith(readProbeConnection(process.env), (input, init) => fetch(input, init)));
}

/**
 * The same client over an in-process test app (under `verify`). A signed-in test app (made with
 * `as()` or the `user` option, or with a login session at the time of the request) is refused
 * before it sees the request (DEC-0975).
 */
export function probeTestApp(app: TestApp): ProbeClient {
  return {
    request(path, init) {
      try {
        const { method, headers, signal } = checkRequest(path, init);
        const user = signedInAs(app);
        if (user !== undefined) {
          throw new Error(`probe: ${method} ${path} refused: the probe runs signed out, and this test app is signed in ${user}; pass probeTestApp an anonymous test app`);
        }
        return app.request(path, { method, headers, ...(signal === undefined ? {} : { signal }) });
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
}
