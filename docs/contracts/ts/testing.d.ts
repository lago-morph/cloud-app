/**
 * Test helpers (`<package>/testing`). Importable only from app test files.
 * Owners: CORE (test app), AUTH (mock identities, role helpers, the fake auth app).
 * Behavior: docs/components/core.md, docs/components/auth.md.
 * Application concepts only (CORE-REQ-005, AUTH-REQ-001): a person is a subject and a role here,
 * never an email address; v0.2.0 removed MAIL and its test outbox (DEC-0734).
 */
import type { DefinedApp } from "./core";
import type { ConfigDeclaration } from "./config";
import type { CurrentUser } from "./auth";
import type { Severity } from "./log";

/** One log entry, shaped as contracts/schemas/log-entry.schema.json. */
export interface LogEntry {
  readonly time: string;
  readonly app: string;
  readonly stage: string;
  /** One of the log entry schema's target values. */
  readonly target: string;
  readonly component: string;
  readonly severity: Severity;
  readonly message: string;
  /** Present when written during an HTTP request. */
  readonly requestId?: string;
}

/**
 * Options for `createTestApp`. The SQL dialect is not an option: it is fixed per test
 * process, and `verify` runs the suite once per supported dialect (docs/components/core.md).
 */
export interface TestAppOptions {
  /**
   * Identity for every request; default anonymous. Needs the authentication mock: an app with
   * `auth: "none"` has none, so `createTestApp` throws with this option (AUTH-REQ-011).
   */
  readonly user?: CurrentUser;
  /**
   * Config values overriding the app's defaults. A key the app did not declare makes `createTestApp` throw.
   * The reserved key `framework` holds the stage configuration's `framework` section
   * (`{ email? }`, stage-config.schema.json); each `createTestApp` call is one build. It takes no
   * `admins` or `users`: with either, `createTestApp` throws, as the build does (DEC-0521, DEC-0522).
   * Grant roles with `TestApp.grantRole` instead.
   */
  readonly config?: Record<string, unknown>;
  /** Secret values for the test. */
  readonly secrets?: Record<string, string>;
  /**
   * Capabilities that fail as unavailable from creation: every operation of each one named throws
   * its `*.UNAVAILABLE` code (`sql` also makes `kv` unavailable). `TestApp.setUnavailable` changes the set later.
   */
  readonly unavailable?: readonly TestCapability[];
  /**
   * Use the test-only stub login provider instead of the authentication mock. Logins then
   * go through the real login, callback, user-ID derivation, and level code paths
   * (docs/components/auth.md). Each subject logged in gets an in-memory account, verified and
   * with no roles. Only for an app with account sign-in (`auth` absent or `"cloudflare"`). Default false.
   */
  readonly stubLoginProvider?: boolean;
  /**
   * Use the auth-app provider (sign-in through the account's auth app) over the
   * in-memory fake auth-app binding (internal/auth-app.d.ts, `TestApp.authApp`), instead of the
   * authentication mock. Logins then go through `/api/auth/login`, the fake auth app's `/start`,
   * the callback's code redemption, the user-ID derivation and the role refresh
   * (docs/components/auth.md; plan-v0.2.0 §4.1). Mutually exclusive with `stubLoginProvider` and
   * with `user`. Only for an app with account sign-in (`auth` absent or `"cloudflare"`). Default false.
   */
  readonly authAppLoginProvider?: boolean;
  /**
   * For the framework's own LOG tests (LOG-AC-001): a log writer whose every write fails, or
   * whose writes never complete. `logs()` then returns no entries. Default: the in-memory log.
   */
  readonly logWriter?: "failing" | "never-completing";
}

/** A capability that `unavailable` and `TestApp.setUnavailable` can make fail. */
export type TestCapability = "sql" | "kv" | "files" | "secrets";

/**
 * The fake auth app as a test sees it (`TestApp.authApp`; internal/auth-app.d.ts, the in-memory
 * fake). An identity is the subject and the role; the fake's internal record gets an address the
 * test app makes up from the subject on the reserved `auth-app.test` domain, so a test can check
 * that no response carries it (AUTH-AC-013, DEC-0734).
 */
export interface TestAuthApp {
  issueCode(identity: { readonly sub: string; readonly role: "admin" | "user" }, options: { readonly app: string; readonly returnUrl?: string }): string;
  setRole(sub: string, role: "admin" | "user" | null): void;
  unregisterApp(app: string): void;
  failNext(n: number): void;
  setUnavailable(unavailable: boolean): void;
  readonly calls: { readonly redeem: number; readonly role: number };
}

/**
 * A test app's clock (`TestApp.clock`): the app's `c.var.clock` (core.d.ts `ClockService`) and
 * AUTH's time. It reads the runner's `Date`, so fake timers still move it.
 */
export interface TestClock {
  /** The current time, in ms since the epoch. */
  now(): number;
  /** Moves the clock forward by `ms` (a finite number, 0 or more; a negative step throws). */
  advance(ms: number): void;
  /** Moves the clock to `time` (ms since the epoch, or a `Date`, within `Date`'s range ±8.64e15 ms), forward or back; it runs on from there. */
  set(time: number | Date): void;
}

export interface TestApp {
  /**
   * Sends a request to the app's API and returns the response. State-changing requests
   * (any method other than GET, HEAD, and OPTIONS) carry the deployment's origin in
   * `Origin` unless `init` sets one, so they pass the request forgery check.
   * `path` is a path on the app's origin, or a URL on that origin; a URL on any other origin
   * (including `//host`, `/\host`, another protocol on the app's host, and `blob:`) is refused
   * before anything is sent, on both test apps. Send requests to other hosts, such as a cloud
   * ticket's `url`, with `fetch`.
   * In-process, a request comes from the client address 127.0.0.1 unless `init` sets the
   * `CF-Connecting-IP` header, so login rate limits apply per test client.
   * With `auth: "app"`, the session cookie the app's `c.var.session.signIn` sets is kept and sent
   * on later requests that set no `Cookie`, and `signOut` (or an expired session) clears it, as in
   * a browser (DEC-0938); `as()` and the `user` option still choose a fixed identity, which wins.
   * Page routes outside `/api` answer as on a stage. In-process there is no built client: a
   * request the app's fallback gives the client page gets a stand-in HTML page (200,
   * `text/html`), and an unclaimed path the fallback does not cover gets 404.
   */
  request(path: string, init?: RequestInit): Promise<Response>;
  /**
   * Returns a test app that sends subsequent requests as `user`. It shares storage with
   * the original. On a connected stage it logs in as `user` through mock-login. A test app
   * created with `stubLoginProvider` or `authAppLoginProvider`, or for an app with `auth: "none"`,
   * has no authentication mock, so `as` throws there.
   */
  as(user: CurrentUser): TestApp;
  /**
   * Entries written so far by this test app, in order. Framework `error` entries are also
   * echoed to stderr as they are written. A connected stage's entries are in its log
   * location, so on a connected stage this throws.
   */
  logs(): readonly LogEntry[];
  /**
   * With `stubLoginProvider`: completes a login through the stub provider as `subject`
   * (the provider's identifier for the person) and keeps the resulting session for later
   * requests. Optional `stubFailure` makes the stub's login fail in the named way.
   */
  loginWithStub(subject: string, options?: { readonly displayName?: string; readonly stubFailure?: "refused" | "replayed" }): Promise<void>;
  /**
   * With `authAppLoginProvider`: signs in as the user `identity` (its `sub` and the
   * role the fake auth app records for it) through `/api/auth/login`, the fake auth app and the
   * callback, and keeps the resulting session for later requests. Throws otherwise and on a
   * connected stage.
   */
  loginWithAuthApp(identity: { readonly sub: string; readonly role: "admin" | "user" }): Promise<void>;
  /**
   * With `authAppLoginProvider`: the fake auth app. `setRole(sub, role | null)` changes (or, with
   * `null`, removes) the user record the next role refresh reads; `failNext(n)` and
   * `setUnavailable(b)` make binding calls fail as an outage would; `calls` counts `redeem` and
   * `role` calls, failed ones included; `issueCode` and `unregisterApp` are as in the fake.
   * Throws otherwise and on a connected stage.
   */
  readonly authApp: TestAuthApp;
  /**
   * In-process: the app's clock, `c.var.clock` (CORE-REQ-008), which AUTH also reads for session
   * times and the role refresh (PAR-425), and the fake auth app for code lifetimes. `advance(ms)`
   * moves it forward and `set(time)` to any time; a role-refresh retry delay (PAR-427) moves it
   * instead of waiting. Throws on a connected stage (use `localTestControls` on the local server).
   */
  readonly clock: TestClock;
  /**
   * With `stubLoginProvider` or `authAppLoginProvider`: adds `role` to the roles of the account
   * whose user ID (as `/api/auth/me` shows it) is `userId`: the stub's in-memory account, or the
   * fake auth app's record (`admin`). A session keeps the level it has until its next role refresh (PAR-425; move
   * `clock` past it), so the change shows then, with no new login (AUTH-REQ-003, DEC-0525,
   * DEC-0672). Granting a role already held changes nothing.
   * Rejects when no account has that user ID. Throws on a test app with the authentication mock
   * (choose the level with `user` or `as` instead) and on a connected stage (test stages sign in
   * with the mock only: use `as`).
   */
  grantRole(userId: string, role: TestRole): Promise<void>;
  /**
   * The reverse of `grantRole`: removes `role` from the account's roles. With no role left the
   * account has none (the `role` column is NULL), never a "user" role. Revoking a role not held
   * changes nothing. Same availability as `grantRole`.
   */
  revokeRole(userId: string, role: TestRole): Promise<void>;
  /**
   * In-process only: replaces the set of unavailable capabilities (initially the `unavailable`
   * option), from the next operation on. It applies to this test app and every test app made from
   * it with `as`, since they share one app. `[]` makes every capability available again. Stored
   * data is kept: a test can store a file, call `setUnavailable(["files"])`, and see a later
   * files operation fail with `FILES.UNAVAILABLE` (DEC-0537). Throws for an unknown capability,
   * after `dispose`, and on a connected stage.
   */
  setUnavailable(capabilities: readonly TestCapability[]): void;
  /**
   * In-process only: runs the app's scheduled job `name` once, now, with the services a cron run
   * gets (no user; `setUnavailable` applies) and its run ID on every log entry (CORE-REQ-010).
   * Runs whatever the job's cron. A job that throws resolves with outcome `"failed"` and its
   * `error` entry in `logs()`; an undeclared name rejects, listing the declared ones.
   * `scheduledTime` defaults to `clock.now()`. Rejects after `dispose` and on a connected stage.
   */
  runSchedule(name: string, options?: { readonly scheduledTime?: Date }): Promise<TestScheduleRun>;
  /**
   * Discards all state created by this test app. In-process, the original and every test
   * app made from it with `as` share one app: disposing any of them disposes all, and later
   * requests through any of them reject. On a connected stage it only logs that test app
   * out; stage data is kept.
   */
  dispose(): Promise<void>;
}

/**
 * The roles a test can grant. `admin` is the only role defined (DEC-0521); "user" is an access
 * level that every verified account has, not a role.
 */
export type TestRole = "admin";

/** The outcome of `TestApp.runSchedule`. */
export interface TestScheduleRun {
  readonly name: string;
  /** The run ID: the `requestId` of every log entry of this run. */
  readonly runId: string;
  readonly outcome: "succeeded" | "failed";
  /** For a failed run: the error code logged (`CORE.INTERNAL` for anything not a `FrameworkError`). */
  readonly code?: string;
}

/** In-process app with fresh local storage, migrations applied, and the authentication mock. */
export declare function createTestApp<C extends ConfigDeclaration, S extends string>(
  app: DefinedApp<C, S>,
  options?: TestAppOptions,
): Promise<TestApp>;

/**
 * Connects to the deployed stage that the running `smoke` command targets (CLI), or to
 * the local `dev` server when `smoke` runs locally. The base URL comes from the stage's
 * recorded deploy output. It logs in through mock-login, keeps the session cookie, and
 * sets `Origin` on state-changing requests. It rejects a stage that is not a test stage
 * (a stage whose name does not start with `test-`).
 * If connecting or logging in gets an unexpected response, it rejects with a message
 * naming the method, path, status, error code, and requestId.
 */
export declare function connectTestStage(): Promise<TestApp>;

/** The methods the observe-only probe client sends (PL-30, DEC-0910). */
export type ProbeMethod = "GET" | "HEAD";

export interface ProbeRequestInit {
  /** `GET` (the default) or `HEAD`; any other method is refused before anything is sent. */
  readonly method?: ProbeMethod;
  /**
   * Request headers. A `cookie` or `authorization` header is refused: the probe runs signed out.
   * A method-override header (`X-HTTP-Method-Override`, `X-HTTP-Method`, `X-Method-Override`) is
   * refused too, so no app treats the request as another method (DEC-0975).
   */
  readonly headers?: HeadersInit;
  readonly signal?: AbortSignal;
}

/**
 * Observes a stage without changing it (PL-30, DEC-0910, DEC-0911): it sends only `GET` and
 * `HEAD`, signed out (no mock sign-in, no cookie or authorization header, no cookie kept from
 * an answer), follows no redirect, and refuses a body or a URL on another origin, each before
 * anything is sent, rejecting with a message that names the method, the path and why. It cannot
 * prove that an app's `GET` handler changes nothing; that rests on the app never changing state
 * in a `GET` route.
 */
export interface ProbeClient {
  request(path: string, init?: ProbeRequestInit): Promise<Response>;
}

/**
 * The probe client for the stage that the running `probe` command targets (CLI): any stage,
 * production included, or the local `dev` server when `probe` runs locally. The base URL comes
 * from the stage's recorded deploy output. It sends nothing until the first request. Outside a
 * `probe` run it rejects with a message saying how to start one.
 */
export declare function connectProbeStage(): Promise<ProbeClient>;

/**
 * The same client over an in-process test app, so a probe test also runs under `verify`. Pass
 * an anonymous test app; the same requests are refused, and so is every request while the test
 * app is signed in (made with `as` or the `user` option for a signed-in user, or holding a session
 * from `loginWithStub`, `loginWithAuthApp` or the app's sign-in), before the app sees it (DEC-0975).
 */
export declare function probeTestApp(app: TestApp): ProbeClient;
/** Rows to insert after a reset, by the app's table keys (`AppDefinition.tables`); values as `insert` takes them. */
export type TestSeed = Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;

/** The local server's clock as an e2e test drives it; each call resolves to the server's new time (ms). */
export interface LocalTestClock {
  now(): Promise<number>;
  /** Forward by `ms` (finite, 0 or more). */
  advance(ms: number): Promise<number>;
  /** To `time` (ms since the epoch, or a `Date`, within `Date`'s range), forward or back. */
  set(time: number | Date): Promise<number>;
  /** Back to real time. */
  useRealTime(): Promise<number>;
}

export interface LocalTestControls {
  /** The local server's `c.var.clock`, which AUTH also reads (sessions expire when it passes their lifetime). */
  readonly clock: LocalTestClock;
  /**
   * Clears the app's local data as `reset-local` does, without stopping `dev`: every app table,
   * KV and every stored file (the local log and the migration record stay). Then it inserts
   * `seed` through the app's tables (their value checks apply; referenced tables first) and
   * returns the clock to real time. A seed naming an unknown table, or rows that are not objects,
   * is refused (`HTTP.INVALID_INPUT`) before anything is cleared.
   */
  resetState(options?: { readonly seed?: TestSeed }): Promise<void>;
}

/**
 * The test controls of the local `dev` server at `baseUrl` (Playwright's `baseURL`), for e2e
 * tests (docs/components/core.md CORE-REQ-009). They live only in the local entry
 * (`/api/__framework/test/*`): a base URL that is not `http://` on localhost, 127.0.0.1 or
 * [::1] throws before anything is sent, and a deployed stage, test stages included, answers 404,
 * which rejects with a message saying so. Every control POST carries `baseUrl`'s origin, which must
 * be the server's public origin (the e2e config's baseURL), else it is refused (`AUTH.REQUEST_FORGERY`,
 * DEC-0883). The clock and the data are the whole server's: every
 * test running against it at the same time sees them (the template's e2e config runs one worker).
 */
export declare function localTestControls(baseUrl: string): LocalTestControls;

export declare const mockUsers: {
  readonly anonymous: CurrentUser;
  readonly user: (id?: string) => CurrentUser;
  readonly admin: (id?: string) => CurrentUser;
};
