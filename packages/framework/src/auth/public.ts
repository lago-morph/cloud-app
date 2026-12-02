/**
 * AUTH public names, server side (contract: docs/contracts/ts/auth.d.ts). Behavior:
 * docs/components/auth.md. Framework-internal parts: `runtime.ts` (current-user middleware,
 * forgery check, `/api/auth/*` routes), `mock.ts` (authentication mock), `stub-provider.ts`
 * (test-only stub login provider), `login-provider.ts` (internal provider interface).
 */
import type { Context, MiddlewareHandler } from "hono";
import { FrameworkError } from "../core/errors.js";
import { fromPublicOrigin, markNoStore, STATE_CHANGING } from "./sign-in.js";

export type AccessLevel = "anonymous" | "user" | "admin";

/** The only identity information app code receives. */
export type CurrentUser =
  | { readonly level: "anonymous" }
  | {
      readonly level: "user" | "admin";
      /** Stable, opaque user ID. */
      readonly id: string;
      readonly displayName: string | null;
    };

/** A logged-in user: level `user` or `admin`. */
export type LoggedInUser = Extract<CurrentUser, { level: "user" | "admin" }>;

/**
 * Who signed in, as the app established it after checking the credentials itself (AUTH-REQ-012).
 * `id` is the app's own stable user ID: 1 to PAR-544 characters of letters, digits and `. _ : @ + -`.
 */
export interface SignInUser {
  readonly id: string;
  readonly level: "user" | "admin";
  /** At most PAR-545 characters, no control characters; default `null`. */
  readonly displayName?: string | null;
}

/**
 * `c.var.session` (AUTH-REQ-012, AUTH-REQ-013): starts and ends the framework's signed session for
 * an app with `auth: "app"`. Both may run only while handling a POST, PUT, PATCH or DELETE whose
 * `Origin` is the deployment's public origin (else `AUTH.REQUEST_FORGERY`), and both make the
 * response `Cache-Control: no-store`. Under any other mode both are `CORE.MISCONFIGURED`.
 */
export interface SessionService {
  /** Issues the session cookie (PAR-250) for `user`; `c.var.user` is that user from now on. Returns it. */
  signIn(user: SignInUser): Promise<LoggedInUser>;
  /** Clears the session cookie; `c.var.user` is anonymous from now on. */
  signOut(): void;
}

function currentUserOf(c: Context): CurrentUser {
  const user = c.get("user") as CurrentUser | undefined;
  return user ?? { level: "anonymous" };
}

function loggedIn(c: Context): LoggedInUser {
  const user = currentUserOf(c);
  if (user.level === "anonymous") throw new FrameworkError("AUTH.UNAUTHENTICATED", "this route requires a logged-in user");
  return user;
}

/** Rejects anonymous requests with AUTH.UNAUTHENTICATED; narrows `c.var.user` to LoggedInUser. */
export function requireUser(): MiddlewareHandler<{ Variables: { user: LoggedInUser } }> {
  return async (c, next) => {
    loggedIn(c);
    await next();
  };
}

/** Rejects anonymous requests with AUTH.UNAUTHENTICATED and users with AUTH.FORBIDDEN. */
export function requireAdmin(): MiddlewareHandler<{ Variables: { user: LoggedInUser } }> {
  return async (c, next) => {
    if (loggedIn(c).level !== "admin") throw new FrameworkError("AUTH.FORBIDDEN", "this route requires an admin");
    await next();
  };
}

/** The request's `Origin` must be the public origin (CORE-REQ-003), else `AUTH.REQUEST_FORGERY`. */
function checkOrigin(c: Context, what: string): void {
  const deployment = c.get("deployment") as { readonly publicOrigin: string };
  if (!fromPublicOrigin(c, deployment.publicOrigin)) throw new FrameworkError("AUTH.REQUEST_FORGERY", `${what} came from another origin`);
}

/**
 * Marks an app's sign-in route (AUTH-REQ-013, DEC-0936): the response is `Cache-Control: no-store`,
 * success or failure, and a POST, PUT, PATCH or DELETE whose `Origin` is not the public origin is
 * refused with `AUTH.REQUEST_FORGERY` before the handler runs, session or not. Put it on every
 * route that receives credentials, so a wrong password is never checked for another site.
 */
export function signInRoute(): MiddlewareHandler {
  return async (c, next) => {
    markNoStore(c);
    if (STATE_CHANGING.has(c.req.method)) checkOrigin(c, "a request to a sign-in route");
    await next();
    c.res.headers.set("Cache-Control", "no-store");
  };
}

/**
 * The request forgery check for routes of the app's own choosing (AUTH-REQ-013): a POST, PUT, PATCH
 * or DELETE whose `Origin` is not the public origin is refused with `AUTH.REQUEST_FORGERY`, session
 * or not. For an app that keeps its own cookie (for example with `auth: "none"`).
 */
export function requireSameOrigin(): MiddlewareHandler {
  return async (c, next) => {
    if (STATE_CHANGING.has(c.req.method)) checkOrigin(c, "a state-changing request");
    await next();
  };
}

/** Returns the logged-in user, or throws AUTH.UNAUTHENTICATED for an anonymous request. */
export function requireCurrentUser(c: Context): LoggedInUser {
  return loggedIn(c);
}
