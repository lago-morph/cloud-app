/**
 * AUTH's runtime parts for `assembleApp` (core.md §2 "Runtime assembly"): the current-user
 * middleware (which also sets `c.var.session`), the request forgery check, and the `/api/auth/*`
 * routes. Framework-internal; the target runtimes (B-16) call `createAuthParts` and register
 * `routes` inside the assembler's `frameworkRoutes` slot. What is registered depends on the app's
 * sign-in mode (AUTH-REQ-011, DEC-0934): `"cloudflare"` everything; `"app"` no login or callback;
 * `"none"` nothing, and every request is anonymous. Workers-compatible.
 */
import type { Hono, MiddlewareHandler } from "hono";
import type { RuntimeContext, RuntimeEnv } from "../core/assemble.js";
import { FrameworkError } from "../core/errors.js";
import type { Deployment } from "../core/identity.js";
import type { AuthMode } from "../core/public.js";
import { authModeOf } from "../core/routes.js";
import { FRAMEWORK_SECRETS } from "../secrets/names.js";
import { deferredCheck } from "../core/deferred.js";
import { clearCookie, cookieSettings, readCookie, setCookie, type CookieSettings } from "./cookies.js";
import { levelFromAccount } from "./levels.js";
import type { AccountStatus, LoginProvider, ProviderContext, ProviderIdentity } from "./login-provider.js";
import { MOCK_DEFAULT_IDS } from "./mock-ids.js";
import type { AuthMock } from "./mock.js";
import type { CurrentUser, LoggedInUser, SessionService } from "./public.js";
import { sanitizeReturnTo } from "./return-to.js";
import { readWithRetries, refreshDue } from "./role-refresh.js";
import { ADMIN_ROLE } from "./roles.js";
import { SESSION_LIFETIME_SECONDS, isAppSession, isMockSession, issueSession, readSession, type ProviderSessionData, type SessionData, type SessionRole } from "./session.js";
import { carrySessionLines, checkSignInUser, fromPublicOrigin, markNoStore, noStoreMarked, setSessionLine, STATE_CHANGING } from "./sign-in.js";
import { LOGIN_LIFETIME_SECONDS, issueTransaction, readTransaction } from "./transaction.js";
import { deriveUserId } from "./user-id.js";

export interface AuthOptions {
  readonly deployment: Deployment;
  /** The app's sign-in mode (`AppDefinition.auth`); default `"cloudflare"`. Anything else than the three is CORE.MISCONFIGURED on the first request. */
  readonly mode?: AuthMode;
  /** The deployment's resolved public origin (never request headers), e.g. `http://localhost:8787`. */
  readonly publicOrigin: string | ((c: RuntimeContext) => string);
  /**
   * The stage's `framework` configuration, read by providers through `getConfig`. It holds no
   * admin or users list (DEC-0521, DEC-0522): the level comes from the account (AUTH-REQ-003).
   */
  readonly framework?: Readonly<Record<string, unknown>>;
  /** Reads a framework-internal secret (SEC) for this request: the session key and provider secrets. */
  readonly secret: (c: RuntimeContext, name: string) => Promise<string>;
  /**
   * The stage's redirect login provider: the auth-app provider on production Cloudflare stages
   * (plan §4.1), the stub in some tests. A function builds it per request, over that request's
   * bindings (`env.AUTH`, DEC-0667).
   */
  readonly provider?: LoginProvider | ((c: RuntimeContext) => LoginProvider);
  /** The authentication mock: only locally and on test stages. */
  readonly mock?: AuthMock;
  /** Cookie settings; default: the cloud settings. The local runtime passes `LOCAL_COOKIES`; non-Secure settings on a cloud target are CORE.MISCONFIGURED. */
  readonly cookies?: CookieSettings;
  /** The clock, in ms; default `Date.now` (tests move it). */
  readonly now?: () => number;
  /** Waits before a role-refresh retry (PAR-427); default a timer (tests record the delays). */
  readonly sleep?: (ms: number) => Promise<void>;
  /**
   * Further path prefixes where every POST needs the public origin, session or not, as under
   * `/api/auth/` (DEC-0516). The local runtime passes the test controls' prefix (DEC-0883), so
   * that path never appears in a cloud bundle.
   */
  readonly originRequiredPrefixes?: readonly string[];
}

export interface AuthParts {
  readonly currentUser: MiddlewareHandler<RuntimeEnv>;
  readonly forgeryCheck: MiddlewareHandler<RuntimeEnv>;
  /** Registers `/auth/*` on the framework's `/api` router. */
  readonly routes: (api: Hono<RuntimeEnv>) => void;
}

const ANONYMOUS: CurrentUser = Object.freeze({ level: "anonymous" });
/** Every POST under this path needs the public origin, session or not (AUTH-REQ-007, DEC-0516). */
const AUTH_PREFIX = "/api/auth/";

/** Only codes of this shape are logged (`SQL.UNAVAILABLE`, `SQLITE_ERROR`, ...); never an error's text. */
const ERROR_CODE = /^[A-Z][A-Z0-9_.]{0,63}$/;

/** The code named by `role lookup failed (<code>)`: the error's code, or `unknown`. */
export function lookupErrorCode(thrown: unknown): string {
  const code = typeof thrown === "object" && thrown !== null ? (thrown as { code?: unknown }).code : undefined;
  return typeof code === "string" && ERROR_CODE.test(code) ? code : "unknown";
}

/** Dotted-path read for the provider's `getConfig` (e.g. `framework.email.senderName`). */
function lookup(root: unknown, key: string): unknown {
  let value = root;
  for (const part of key.split(".")) {
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, part)) return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

/**
 * The wiring checks for AUTH (also callable by the build): the sign-in mode is one of the three
 * (AUTH-REQ-011); the mock is allowed only locally and on test stages (AUTH-REQ-009) and never
 * under mode `"none"`; a login provider only under mode `"cloudflare"`; and the local cookie
 * settings only on the local target (LOCAL-REQ-004). Throws CORE.MISCONFIGURED; returns the cookie settings.
 */
export function checkAuthSettings(options: Pick<AuthOptions, "deployment" | "mock" | "cookies" | "mode" | "provider">): CookieSettings {
  const { deployment } = options;
  const mode = authModeOf({ auth: options.mode });
  if (mode === "none" && options.mock !== undefined) throw new FrameworkError("CORE.MISCONFIGURED", 'an app with auth "none" has no authentication mock');
  if (mode !== "cloudflare" && options.provider !== undefined) throw new FrameworkError("CORE.MISCONFIGURED", `an app with auth "${mode}" has no login provider`);
  if (options.mock !== undefined && deployment.target !== "local" && !deployment.isTestStage) {
    throw new FrameworkError("CORE.MISCONFIGURED", `the authentication mock is not allowed on production stage "${deployment.stage}"`);
  }
  return cookieSettings(deployment.target, options.cookies);
}

export function createAuthParts(options: AuthOptions): AuthParts {
  const cookies = deferredCheck(() => checkAuthSettings(options));
  const { mock } = options;
  /** The mode, unchecked: every request runs `cookies()` (the check) before anything reads it. */
  const mode: AuthMode = options.mode ?? "cloudflare";
  const now = options.now ?? (() => Date.now());

  /**
   * The session's level for a new sign-in (DEC-0668, DEC-0672): the roles the provider confirmed,
   * now. A provider that confirmed none gets `checkedAt` 0, so the first request reads its account.
   */
  function confirmedRole(identity: ProviderIdentity): Pick<ProviderSessionData, "role"> {
    if (identity.roles === undefined) return { role: { level: "user", checkedAt: 0 } };
    return { role: { level: identity.roles.includes(ADMIN_ROLE) ? "admin" : "user", checkedAt: Math.floor(now() / 1000) } };
  }

  function originOf(c: RuntimeContext): string {
    const configured = typeof options.publicOrigin === "string" ? options.publicOrigin : options.publicOrigin(c);
    return new URL(configured).origin;
  }

  /** The stage's redirect provider for this request, if it has one. */
  function providerFor(c: RuntimeContext): LoginProvider | undefined {
    const { provider } = options;
    return typeof provider === "function" ? provider(c) : provider;
  }

  function sessionKey(c: RuntimeContext): Promise<string> {
    return options.secret(c, FRAMEWORK_SECRETS.sessionKey);
  }

  async function issueSessionCookie(c: RuntimeContext, data: SessionData): Promise<string> {
    const at = now();
    const token = await issueSession(await sessionKey(c), data, at);
    // A re-issued session keeps its expiry (role refresh), so the cookie lives only as long.
    const expiresAt = isMockSession(data) || isAppSession(data) ? undefined : data.expiresAt;
    const maxAge = expiresAt === undefined ? SESSION_LIFETIME_SECONDS : Math.max(0, expiresAt - Math.floor(at / 1000));
    return setCookie(cookies(), cookies().session, token, maxAge);
  }

  /** Ends the request's session: the cookie is cleared before the route runs, so a route's own Set-Cookie still comes last. */
  function endSession(c: RuntimeContext): void {
    c.header("Set-Cookie", clearCookie(cookies(), cookies().session), { append: true });
  }

  /** AUTH-REQ-008: the callback URL comes from the resolved public origin, never from request headers. */
  function providerContext(c: RuntimeContext): ProviderContext {
    const config = { framework: options.framework ?? {} };
    return {
      callbackUrl: `${originOf(c)}/api/auth/callback`,
      getSecret: (name) => options.secret(c, name),
      getConfig: (key) => lookup(config, key),
    };
  }

  async function identify(c: RuntimeContext): Promise<CurrentUser> {
    // AUTH-REQ-011: with no sign-in, nothing is read and every request is anonymous.
    if (mode === "none") return ANONYMOUS;
    const fixed = mock?.fixedUser(c);
    if (fixed !== undefined) return fixed;
    const token = readCookie(c.req.header("cookie"), cookies().session);
    if (token === undefined) return ANONYMOUS;
    const key = await options.secret(c, FRAMEWORK_SECRETS.sessionKey);
    const data = await readSession(key, token, now());
    if (data === undefined) return ANONYMOUS;
    if (isMockSession(data)) {
      // AUTH-REQ-009: the mock's level is used directly, with no read; only where the mock is installed.
      return mock === undefined ? ANONYMOUS : { level: data.mockLevel, id: data.id, displayName: data.displayName };
    }
    if (isAppSession(data)) {
      // AUTH-REQ-012: the level the app gave, honoured only while the app signs people in itself.
      return mode === "app" ? { level: data.appLevel, id: data.id, displayName: data.displayName } : ANONYMOUS;
    }
    return levelOf(c, data);
  }

  /**
   * AUTH-REQ-003, DEC-0672: a valid real-provider session's level, kept for PAR-425 and then
   * refreshed through the session's provider (`refreshedLevel`). A provider the stage does not
   * install is anonymous (fail closed).
   */
  async function levelOf(c: RuntimeContext, session: ProviderSessionData): Promise<CurrentUser> {
    let read: ((subject: string) => Promise<AccountStatus | null>) | undefined;
    const provider = providerFor(c);
    if (provider !== undefined && provider.id === session.provider) read = (subject) => provider.accountStatus(subject);
    if (read === undefined) return ANONYMOUS;
    return refreshedLevel(c, session, session.role, read);
  }

  /**
   * Plan §4.1 step 5, DEC-0668, DEC-0669: a session with a confirmed level keeps it for PAR-425.
   * After that, one read with up to PAR-426 retries: an answer re-issues the session with the new
   * level (same expiry); no account, an unverified one, or every try failing ends the session,
   * and the request is anonymous. It never keeps a level it could not confirm.
   */
  async function refreshedLevel(c: RuntimeContext, session: ProviderSessionData, role: SessionRole, read: (subject: string) => Promise<AccountStatus | null>): Promise<CurrentUser> {
    const nowSeconds = Math.floor(now() / 1000);
    if (!refreshDue(role, nowSeconds)) return { level: role.level, id: session.id, displayName: session.displayName };
    const result = await readWithRetries(() => read(session.subject), options.sleep === undefined ? {} : { sleep: options.sleep });
    if (!result.ok) {
      c.var.log.write("AUTH", "warn", `role refresh failed (${lookupErrorCode(result.error)}); session ended`);
      endSession(c);
      return ANONYMOUS;
    }
    const user = levelFromAccount(session, result.value);
    if (user.level === "anonymous") {
      endSession(c);
      return ANONYMOUS;
    }
    const renewed: ProviderSessionData = { ...session, role: { level: user.level, checkedAt: nowSeconds } };
    c.header("Set-Cookie", await issueSessionCookie(c, renewed), { append: true });
    return user;
  }

  /**
   * AUTH-REQ-012, AUTH-REQ-013: `signIn` and `signOut` run only in a state-changing request from the
   * public origin, and mark the response no-store whatever happens next.
   */
  function sessionCheck(c: RuntimeContext, what: "signIn" | "signOut"): void {
    if (mode !== "app") throw new FrameworkError("CORE.MISCONFIGURED", `c.var.session.${what} needs defineApp({ auth: "app" }); this app's auth is "${mode}"`);
    if (!STATE_CHANGING.has(c.req.method)) throw new FrameworkError("CORE.MISCONFIGURED", `c.var.session.${what} may run only while handling a POST, PUT, PATCH or DELETE, not ${c.req.method}`);
    markNoStore(c);
    if (!fromPublicOrigin(c, originOf(c))) throw new FrameworkError("AUTH.REQUEST_FORGERY", `a ${what === "signIn" ? "sign-in" : "sign-out"} request came from another origin`);
  }

  function sessionService(c: RuntimeContext): SessionService {
    return Object.freeze({
      signIn: async (input: unknown): Promise<LoggedInUser> => {
        sessionCheck(c, "signIn");
        const user = checkSignInUser(input);
        setSessionLine(c, await issueSessionCookie(c, { id: user.id, displayName: user.displayName, appLevel: user.level }));
        const signedIn: LoggedInUser = Object.freeze({ level: user.level, id: user.id, displayName: user.displayName });
        c.set("user", signedIn);
        return signedIn;
      },
      signOut: (): void => {
        sessionCheck(c, "signOut");
        setSessionLine(c, clearCookie(cookies(), cookies().session));
        c.set("user", ANONYMOUS);
      },
    });
  }

  return {
    currentUser: async (c, next) => {
      cookies();
      c.set("user", await identify(c));
      c.set("session", sessionService(c));
      try {
        await next();
      } finally {
        // AUTH-REQ-013: a sign-in route's response, success or error, is never stored.
        if (noStoreMarked(c)) {
          c.res.headers.set("Cache-Control", "no-store");
          carrySessionLines(c);
        }
      }
    },
    forgeryCheck: async (c, next) => {
      // AUTH-REQ-007, DEC-0072: Origin must equal the public origin on a state-changing request
      // that carries a session (any session cookie, valid or not, or the mock's fixed login).
      // DEC-0516: and on every POST under /api/auth/, with or without a session, so that no
      // sign-in, sign-up, verification, reset or resend can be submitted from another site.
      // DEC-0883: likewise every POST under a prefix the runtime names (locally, the test controls),
      // so no other site can reset the local data or move the local clock.
      // DEC-0934: with auth "none" the framework owns no /api/auth/ route and reads no session.
      if (STATE_CHANGING.has(c.req.method)) {
        const authPost = mode !== "none" && c.req.method === "POST" && c.req.path.startsWith(AUTH_PREFIX);
        const controlPost = c.req.method === "POST" && (options.originRequiredPrefixes ?? []).some((prefix) => c.req.path.startsWith(prefix));
        const carriesSession = mode !== "none" && (readCookie(c.req.header("cookie"), cookies().session) !== undefined || c.var.user.level !== "anonymous");
        if ((authPost || controlPost || carriesSession) && c.req.header("origin") !== originOf(c)) {
          throw new FrameworkError(
            "AUTH.REQUEST_FORGERY",
            carriesSession
              ? "a state-changing request with a session came from another origin"
              : controlPost
                ? "a request to a framework control came from another origin"
                : "a login request came from another origin",
          );
        }
      }
      await next();
    },
    routes: (api) => {
      // AUTH-REQ-011: with no sign-in, nothing is registered under /api/auth/.
      if (mode === "none") return;
      api.use("/auth/*", async (c, next) => {
        await next();
        c.res.headers.set("Cache-Control", "no-store");
      });
      if (mode === "cloudflare") registerLogin(api);

      api.post("/auth/logout", (c) => {
        c.header("Set-Cookie", clearCookie(cookies(), cookies().session), { append: true });
        return c.body(null, 204);
      });

      mock?.registerRoutes(api, {
        issue: issueSessionCookie,
        clear: () => clearCookie(cookies(), cookies().session),
      });

      // AUTH-REQ-005: the level and user ID; there is no `unlistedId` (DEC-0522).
      api.get("/auth/me", (c) => {
        c.header("Cache-Control", "no-store");
        return c.json(c.var.user);
      });
    },
  };

  /** The redirect sign-in of mode "cloudflare": `/api/auth/login` and `/api/auth/callback`. */
  function registerLogin(api: Hono<RuntimeEnv>): void {
    api.get("/auth/login", async (c) => {
      const returnTo = sanitizeReturnTo(c.req.query("returnTo"));
      const provider = providerFor(c);
      if (provider === undefined) {
        // Local development and test stages: no real provider, only the mock (plan-v0.2.0 §4.3).
        if (mock === undefined) throw new FrameworkError("CORE.MISCONFIGURED", "no login provider is configured for this deployment");
        // Mock only: log in as the mock's default user (local development and test stages).
        c.header("Set-Cookie", await issueSessionCookie(c, { id: MOCK_DEFAULT_IDS.user, displayName: null, mockLevel: "user" }), { append: true });
        return c.redirect(returnTo, 302);
      }
      const begun = await provider.beginLogin(providerContext(c));
      const key = await sessionKey(c);
      const tx = await issueTransaction(key, { state: begun.transactionState, returnTo }, now());
      // A new login replaces any login in progress (same cookie name).
      c.header("Set-Cookie", setCookie(cookies(), cookies().login, tx, LOGIN_LIFETIME_SECONDS), { append: true });
      return c.redirect(begun.redirectUrl, 302);
    });

    api.get("/auth/callback", async (c) => {
      // The transaction is spent whatever happens.
      c.header("Set-Cookie", clearCookie(cookies(), cookies().login), { append: true });
      const failed = (reason: string) => {
        c.var.log.write("AUTH", "warn", `login failed: ${reason}`);
        const query = new URLSearchParams({ authError: "login_failed", requestId: c.var.requestId });
        return c.redirect(`/?${query.toString()}`, 302);
      };
      const token = readCookie(c.req.header("cookie"), cookies().login);
      const key = await sessionKey(c);
      const tx = token === undefined ? undefined : await readTransaction(key, token, now());
      const provider = providerFor(c);
      if (tx === undefined || provider === undefined) return failed("transaction missing or expired");
      let identity: ProviderIdentity;
      try {
        identity = await provider.completeLogin(providerContext(c), new URL(c.req.url).searchParams, tx.state);
      } catch (thrown) {
        if (thrown instanceof FrameworkError && thrown.code === "AUTH.LOGIN_FAILED") return failed(thrown.message);
        throw thrown;
      }
      const id = await deriveUserId(provider.id, identity.subject);
      const session: ProviderSessionData = { id, displayName: identity.displayName, provider: provider.id, subject: identity.subject, ...confirmedRole(identity) };
      c.header("Set-Cookie", await issueSessionCookie(c, session), { append: true });
      return c.redirect(tx.returnTo, 302);
    });
  }
}
