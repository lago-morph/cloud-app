/**
 * Current user (AUTH), server side. Behavior: docs/components/auth.md.
 * HTTP routes: contracts/http/framework.openapi.yaml. Browser helpers: client.d.ts.
 */
import type { Context, MiddlewareHandler } from "hono";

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
 * Who signed in, as the app established it after checking the credentials itself (AUTH-REQ-012,
 * `auth: "app"`). `id` is the app's own stable user ID, used as given: 1 to PAR-544 characters of
 * letters, digits and `. _ : @ + -`, starting with a letter or digit.
 */
export interface SignInUser {
  readonly id: string;
  readonly level: "user" | "admin";
  /** `null` (the default) or at most PAR-545 characters with no control characters. */
  readonly displayName?: string | null;
}

/**
 * `c.var.session` (AUTH-REQ-012, AUTH-REQ-013). Only with `auth: "app"`; under another mode both
 * methods throw CORE.MISCONFIGURED. Both run only while handling a POST, PUT, PATCH or DELETE
 * (else CORE.MISCONFIGURED) whose `Origin` is the deployment's public origin (else
 * AUTH.REQUEST_FORGERY, and nothing is set), and both make the response `Cache-Control: no-store`.
 */
export interface SessionService {
  /**
   * Issues the framework's signed session cookie for `user` (the cookie, lifetime PAR-250 and
   * levels of AUTH-REQ-006; stateless, DEC-0028) and makes `c.var.user` that user for the rest of
   * the request. An invalid `user` (see SignInUser; unknown fields too, and anything but a plain
   * object's own fields) is CORE.MISCONFIGURED.
   */
  signIn(user: SignInUser): Promise<LoggedInUser>;
  /** Clears the session cookie; `c.var.user` is anonymous for the rest of the request. */
  signOut(): void;
}

/**
 * Marks a route that receives credentials or renders a sign-in form (AUTH-REQ-013): its response
 * is `Cache-Control: no-store`, success or failure, and a POST, PUT, PATCH or DELETE whose `Origin`
 * is not the public origin is refused with AUTH.REQUEST_FORGERY before the handler runs. Any mode.
 */
export declare function signInRoute(): MiddlewareHandler;
/**
 * Refuses with AUTH.REQUEST_FORGERY a POST, PUT, PATCH or DELETE whose `Origin` is not the public
 * origin, session or not (AUTH-REQ-013). For routes an app protects with its own cookie. Any mode.
 */
export declare function requireSameOrigin(): MiddlewareHandler;

/** Rejects anonymous requests with AUTH.UNAUTHENTICATED; narrows `c.var.user` to LoggedInUser. */
export declare function requireUser(): MiddlewareHandler<{ Variables: { user: LoggedInUser } }>;
/** Rejects anonymous requests with AUTH.UNAUTHENTICATED and users with AUTH.FORBIDDEN; narrows `c.var.user` to LoggedInUser. */
export declare function requireAdmin(): MiddlewareHandler<{ Variables: { user: LoggedInUser } }>;
/**
 * Returns the logged-in user, or throws AUTH.UNAUTHENTICATED for an anonymous request.
 * For handlers whose protection comes from middleware registered with `use()`, which does not narrow types.
 */
export declare function requireCurrentUser(c: Context): LoggedInUser;
