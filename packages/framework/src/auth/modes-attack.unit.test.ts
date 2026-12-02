/**
 * Evaluator's tests for WP-15 (sign-in modes, app-verified sign-in, sign-in protections), written
 * from AUTH-REQ-011…013, AUTH-AC-016…020, auth.d.ts and core.d.ts, as an attacker would probe them.
 * They add to `modes.unit.test.ts` (the implementer's) the cases it does not cover.
 *
 * Edge cases (resources/edge-cases.md), beyond those listed in `modes.unit.test.ts`:
 * - text: look-alike origins (a suffix host, a longer port, another port, no port, user-info, a
 *   trailing slash, a subdomain), a `Referer` that names the public origin while `Origin` is absent;
 * - access: a sign-in over another user's session (fixation); a cookie whose level was edited; a
 *   signIn argument whose `id` or `level` comes from its prototype (privilege escalation);
 *   Cloudflare Access headers under `"app"` and `"none"`;
 * - failures: content types a browser sends cross-site without a preflight; a public origin that is
 *   not the request URL's (custom domain, PL-17); the cloud cookie attributes; no secret or token in
 *   the log; `no-store` on refused sign-in input and on `/api/auth/*` under `"app"`;
 * - boundaries, order and time, repetition: covered by `modes.unit.test.ts` (PAR-544/545, PAR-250
 *   on the clock, signIn twice); not repeated here.
 */
import { describe, expect, it } from "vitest";
import { tag } from "../../../../tests/support/tags.js";
import { assembleApp } from "../core/assemble.js";
import { createDeployment, type Target } from "../core/identity.js";
import { defineApp, type AuthMode, type Services } from "../core/public.js";
import { createHttpParts } from "../http/runtime.js";
import { FRAMEWORK_SECRETS } from "../secrets/names.js";
import { CLOUD_COOKIES } from "./cookies.js";
import { LOCAL_COOKIES } from "./local-cookies.js";
import { requireAdmin, requireSameOrigin, requireUser, signInRoute } from "./public.js";
import { createAuthParts } from "./runtime.js";
import { checkSignInUser } from "./sign-in.js";
import { signToken } from "./signing.js";
import { FrameworkError } from "../core/errors.js";

// Generated dummy key for tests only.
const KEY = "evaluator-test-key-0123456789abcdefghijkl";
const T0 = Date.parse("2026-12-02T09:00:00Z");

interface Options {
  readonly mode: AuthMode;
  /** The deployment's public origin (what `publicOrigin` resolves to); default the local dev origin. */
  readonly origin?: string;
  readonly target?: Target;
  /** The session key cannot be read. */
  readonly keyFails?: boolean;
}

interface Harness {
  readonly request: (path: string, init?: RequestInit) => Promise<Response>;
  readonly ran: string[];
  readonly logged: string[];
  readonly origin: string;
  readonly cookieName: string;
}

function harness(options: Options): Harness {
  const origin = options.origin ?? "http://localhost:8787";
  const target = options.target ?? "local";
  const cookies = target === "local" ? LOCAL_COOKIES : CLOUD_COOKIES;
  const ran: string[] = [];
  const logged: string[] = [];
  const deployment = createDeployment({ app: "notes", stage: "prod", target });
  const auth = createAuthParts({
    deployment,
    mode: options.mode,
    publicOrigin: () => origin,
    secret: async (_c, name) => {
      if (name !== FRAMEWORK_SECRETS.sessionKey) throw new Error(`unexpected secret ${name}`);
      if (options.keyFails === true) throw new Error("secret store unavailable");
      return KEY;
    },
    cookies,
    now: () => T0,
    sleep: async () => undefined,
  });
  const http = createHttpParts();
  const app = defineApp({
    name: "notes",
    config: {},
    secrets: [],
    tables: {},
    auth: options.mode,
    routes: (api) => {
      api.get("/whoami", (c) => c.json(c.var.user));
      api.get("/user-only", requireUser(), (c) => c.json({ id: c.var.user.id }));
      api.get("/admin-only", requireAdmin(), (c) => c.json({ id: c.var.user.id }));
      api.post("/signin", async (c) => {
        ran.push("signin");
        const body = (await c.req.json()) as { id: string; level: "user" | "admin" };
        await c.var.session.signIn({ id: body.id, level: body.level });
        return c.json({ seen: c.var.user });
      });
      // The app hands signIn an object whose fields come from its prototype (Object.create, or an
      // Object.assign that met a "__proto__" key in parsed JSON).
      api.post("/signin-inherited-level", async (c) => {
        const user = Object.assign(Object.create({ level: "admin" }) as object, { id: "mallory" });
        await c.var.session.signIn(user as never);
        return c.json({ seen: c.var.user });
      });
      api.post("/signin-inherited-all", async (c) => {
        await c.var.session.signIn(Object.create({ id: "admin", level: "admin" }) as never);
        return c.json({ seen: c.var.user });
      });
      api.post("/signin-proto-json", async (c) => {
        // A "__proto__" key in JSON the app merges with Object.assign sets the prototype.
        const merged = Object.assign({ id: "mallory" }, JSON.parse('{"__proto__":{"level":"admin"}}') as object);
        await c.var.session.signIn(merged as never);
        return c.json({ seen: c.var.user });
      });
      api.post("/signin-bad-input", async (c) => {
        await c.var.session.signIn({ id: "../x", level: "user" });
        return c.json({});
      });
      api.post("/signout", (c) => {
        c.var.session.signOut();
        return c.json({ seen: c.var.user });
      });
      for (const method of ["post", "put", "patch", "delete"] as const) {
        api[method]("/flagged", signInRoute(), (c) => {
          ran.push(`flagged ${method}`);
          return c.json({ error: "wrong password" }, 401);
        });
        api[method]("/same-origin", requireSameOrigin(), (c) => {
          ran.push(`same-origin ${method}`);
          return c.json({ ok: true });
        });
      }
    },
  });
  const hono = assembleApp(app, {
    deployment,
    publicOrigin: () => origin,
    clock: { now: () => T0 },
    createLog: () => ({ write: (component: string, severity: string, message: string) => void logged.push(`${component} ${severity} ${message}`) }),
    createServices: () => ({}) as unknown as Omit<Services, "log" | "clock">,
    currentUser: auth.currentUser,
    forgeryCheck: auth.forgeryCheck,
    ...http.parts,
    frameworkRoutes: (api) => {
      http.parts.frameworkRoutes?.(api);
      auth.routes(api);
    },
  });
  http.attach(hono);
  return {
    // Requests go to the request URL's own host, which need not be the public origin.
    request: async (path, init) => hono.request(path.startsWith("http") ? path : `${origin}${path}`, init),
    ran,
    logged,
    origin,
    cookieName: cookies.session,
  };
}

function sessionPair(h: Harness, res: Response): string | undefined {
  for (const line of res.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    if (pair.startsWith(`${h.cookieName}=`)) return pair.slice(h.cookieName.length + 1);
  }
  return undefined;
}

async function errorCode(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

const post = (origin: string | undefined, body: unknown = { id: "alice", level: "user" }, extra: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", ...(origin === undefined ? {} : { origin }), ...extra },
  body: JSON.stringify(body),
});

async function signIn(h: Harness, id = "alice", level: "user" | "admin" = "user"): Promise<string> {
  const res = await h.request("/api/signin", post(h.origin, { id, level }));
  expect(res.status, await res.clone().text()).toBe(200);
  const value = sessionPair(h, res);
  if (value === undefined || value === "") throw new Error("no session cookie");
  return value;
}

describe("evaluator: look-alike and missing origins (AUTH-REQ-013)", () => {
  const PUBLIC = "http://localhost:8787";
  const LOOK_ALIKES: Record<string, Record<string, string>> = {
    "a host that only starts with the public host": { origin: "http://localhost:8787.evil.example" },
    "a longer port": { origin: "http://localhost:87870" },
    "another port": { origin: "http://localhost:8788" },
    "no port": { origin: "http://localhost" },
    "user-info naming the public host": { origin: "http://localhost:8787@evil.example" },
    "a trailing slash": { origin: "http://localhost:8787/" },
    "a subdomain of the public host": { origin: "http://evil.localhost:8787" },
    "two Origin values joined": { origin: `${PUBLIC}, https://evil.example` },
    "no Origin, but a Referer on the public origin": { referer: `${PUBLIC}/sign-in` },
    "Origin null, Referer on the public origin": { origin: "null", referer: `${PUBLIC}/sign-in` },
  };

  it(tag("AUTH-AC-020", "signIn, signInRoute() and requireSameOrigin() refuse every look-alike of the public origin; a Referer never stands in for Origin"), async () => {
    const h = harness({ mode: "app", origin: PUBLIC });
    for (const [why, headers] of Object.entries(LOOK_ALIKES)) {
      const res = await h.request("/api/signin", post(undefined, undefined, headers));
      expect(res.status, `signIn: ${why}`).toBe(403);
      expect(await errorCode(res), why).toBe("AUTH.REQUEST_FORGERY");
      expect(sessionPair(h, res), why).toBeUndefined();
      expect(res.headers.get("cache-control"), why).toBe("no-store");
      for (const path of ["/api/flagged", "/api/same-origin"]) {
        const refused = await h.request(path, { method: "POST", headers });
        expect(refused.status, `${path}: ${why}`).toBe(403);
      }
    }
    // The plain sign-in route runs its handler (signIn itself refuses); the guarded ones never do.
    expect(h.ran.filter((r) => r !== "signin")).toEqual([]);
  });
});

describe("evaluator: requests a browser sends cross-site without a preflight (AUTH-REQ-013)", () => {
  const SIMPLE: Record<string, BodyInit> = {
    "text/plain": '{"id":"alice","level":"user"}',
    "application/x-www-form-urlencoded": new URLSearchParams({ username: "alice", password: "guess" }),
    "multipart/form-data": (() => {
      const form = new FormData();
      form.set("username", "alice");
      form.set("password", "guess");
      return form;
    })(),
  };

  it(tag("AUTH-AC-020", "a cross-site form or text POST (and PUT, PATCH, DELETE) to a signInRoute() or requireSameOrigin() route never reaches the handler, in every mode"), async () => {
    for (const mode of ["cloudflare", "app", "none"] as const) {
      const h = harness({ mode });
      for (const [type, body] of Object.entries(SIMPLE)) {
        for (const path of ["/api/flagged", "/api/same-origin"]) {
          const res = await h.request(path, { method: "POST", headers: { origin: "https://evil.example" }, body });
          expect(res.status, `${mode} ${type} ${path}`).toBe(403);
          if (path === "/api/flagged") expect(res.headers.get("cache-control"), `${mode} ${type}`).toBe("no-store");
        }
      }
      for (const method of ["PUT", "PATCH", "DELETE"]) {
        expect((await h.request("/api/flagged", { method, headers: { origin: "https://evil.example" } })).status, `${mode} ${method}`).toBe(403);
        expect((await h.request("/api/same-origin", { method })).status, `${mode} ${method} without Origin`).toBe(403);
      }
      expect(h.ran, mode).toEqual([]);
    }
  });
});

describe("evaluator: a public origin that is not the request URL's (custom domain, PL-17; AUTH-REQ-013)", () => {
  const CANONICAL = "https://notes.example.com";
  const WORKERS_DEV = "https://notes-prod.acct.workers.dev";

  it(tag("AUTH-AC-020", "on the workers.dev URL of a stage whose public origin is a custom domain, an Origin naming the workers.dev host is refused and the canonical one is accepted"), async () => {
    const h = harness({ mode: "app", origin: CANONICAL, target: "cloudflare" });
    const viaWorkersDev = await h.request(`${WORKERS_DEV}/api/signin`, post(WORKERS_DEV, undefined, { host: "notes-prod.acct.workers.dev" }));
    expect(viaWorkersDev.status).toBe(403);
    expect(sessionPair(h, viaWorkersDev)).toBeUndefined();
    for (const path of ["/api/flagged", "/api/same-origin"]) {
      expect((await h.request(`${WORKERS_DEV}${path}`, { method: "POST", headers: { origin: WORKERS_DEV } })).status, path).toBe(403);
    }
    // Forwarding headers naming the attacker change nothing either.
    const forwarded = await h.request(`${CANONICAL}/api/signin`, post("https://evil.example", undefined, { "x-forwarded-host": "evil.example", "x-forwarded-proto": "https", forwarded: "host=evil.example;proto=https" }));
    expect(forwarded.status).toBe(403);
    expect(h.ran.filter((r) => r !== "signin")).toEqual([]);
    const ok = await h.request(`${WORKERS_DEV}/api/signin`, post(CANONICAL));
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect(sessionPair(h, ok)).toBeTruthy();
  });
});

describe("evaluator: session cookie and session fixation (AUTH-REQ-006, AUTH-REQ-012)", () => {
  it(tag("AUTH-AC-018", "on a cloud target signIn sets __Host-session with Path=/, Max-Age PAR-250, HttpOnly, SameSite=Lax, Secure and no Domain; signOut clears it with the same attributes"), async () => {
    const h = harness({ mode: "app", origin: "https://notes-prod.acct.workers.dev", target: "cloudflare" });
    const res = await h.request("/api/signin", post(h.origin));
    expect(res.status, await res.clone().text()).toBe(200);
    const line = res.headers.getSetCookie().find((l) => l.startsWith("__Host-session="));
    expect(line).toBeDefined();
    const attributes = line!.split(";").slice(1).map((a) => a.trim());
    expect(attributes.sort()).toEqual(["HttpOnly", "Max-Age=43200", "Path=/", "SameSite=Lax", "Secure"].sort());
    const out = await h.request("/api/signout", { method: "POST", headers: { origin: h.origin, cookie: `__Host-session=${sessionPair(h, res)!}` } });
    const cleared = out.headers.getSetCookie().find((l) => l.startsWith("__Host-session="));
    expect(cleared?.split(";").slice(1).map((a) => a.trim()).sort()).toEqual(["HttpOnly", "Max-Age=0", "Path=/", "SameSite=Lax", "Secure"].sort());
  });

  it(tag("AUTH-AC-018", "signing in over another user's session replaces it: a new cookie for the new user, and the old cookie is not carried over"), async () => {
    const h = harness({ mode: "app" });
    const planted = await signIn(h, "attacker", "user");
    const res = await h.request("/api/signin", post(h.origin, { id: "victim", level: "user" }, { cookie: `${h.cookieName}=${planted}` }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { seen: { id: string } }).seen.id).toBe("victim");
    const issued = sessionPair(h, res);
    expect(issued).toBeTruthy();
    expect(issued).not.toBe(planted);
    const next = (await (await h.request("/api/whoami", { headers: { cookie: `${h.cookieName}=${issued!}` } })).json()) as { id: string };
    expect(next.id).toBe("victim");
  });
});

describe("evaluator: privilege escalation and tampering (AUTH-REQ-012)", () => {
  it(tag("AUTH-AC-019", "a signIn argument whose id or level is inherited, not its own, is refused with CORE.MISCONFIGURED and sets no cookie"), async () => {
    const h = harness({ mode: "app" });
    const seen: Record<string, unknown> = {};
    for (const path of ["/api/signin-inherited-level", "/api/signin-inherited-all", "/api/signin-proto-json"]) {
      const res = await h.request(path, post(h.origin, {}));
      seen[path] = { status: res.status, body: await res.json(), cookie: sessionPair(h, res) !== undefined };
    }
    for (const [path, result] of Object.entries(seen)) {
      expect(result, `${path}: ${JSON.stringify(seen)}`).toMatchObject({ status: 500, body: { error: { code: "CORE.MISCONFIGURED" } }, cookie: false });
    }
  });

  it(tag("AUTH-AC-018", "a session cookie whose level was edited (signature kept), or that carries two kinds, is anonymous and passes no guard"), async () => {
    const h = harness({ mode: "app" });
    const token = await signIn(h, "alice", "user");
    const [body = "", mac = ""] = token.split(".");
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    expect(payload["alv"]).toBe("user");
    const edited = `${Buffer.from(JSON.stringify({ ...payload, alv: "admin" })).toString("base64url")}.${mac}`;
    const twoKinds = await signToken(KEY, "session", { ...payload, alv: "admin", lvl: "admin" });
    const asLogin = await signToken(KEY, "login", { ...payload, alv: "admin" });
    for (const [why, value] of Object.entries({ edited, twoKinds, asLogin })) {
      const cookie = `${h.cookieName}=${value}`;
      expect(await (await h.request("/api/whoami", { headers: { cookie } })).json(), why).toEqual({ level: "anonymous" });
      expect((await h.request("/api/admin-only", { headers: { cookie } })).status, why).toBe(401);
    }
  });
});

describe("evaluator: Cloudflare Access headers are not identity (AUTH-REQ-011, AUTH-REQ-012)", () => {
  // What Cloudflare Access adds in front of an application; the framework never uses Access.
  const ACCESS = {
    "cf-access-jwt-assertion": "eyJhbGciOiJSUzI1NiJ9.eyJlbWFpbCI6ImFkbWluQGV4YW1wbGUuY29tIn0.c2ln",
    "cf-access-authenticated-user-email": "admin@example.com",
    "cf-access-authenticated-user-id": "admin",
    cookie: "CF_Authorization=eyJhbGciOiJSUzI1NiJ9.eyJlbWFpbCI6ImFkbWluQGV4YW1wbGUuY29tIn0.c2ln",
  };

  it(tag("AUTH-AC-018", 'under "app" and "none" a request with only Cloudflare Access headers is anonymous and passes no guard'), async () => {
    for (const mode of ["app", "none"] as const) {
      const h = harness({ mode });
      expect(await (await h.request("/api/whoami", { headers: ACCESS })).json(), mode).toEqual({ level: "anonymous" });
      expect((await h.request("/api/user-only", { headers: ACCESS })).status, mode).toBe(401);
      expect((await h.request("/api/admin-only", { headers: ACCESS })).status, mode).toBe(401);
    }
  });
});

describe('evaluator: under "none" no session is readable or writable (AUTH-REQ-011)', () => {
  it(tag("AUTH-AC-016", 'with "none", no response sets or clears a session cookie, whatever the request carries'), async () => {
    const appH = harness({ mode: "app" });
    const appSession = await signIn(appH, "alice", "admin");
    const h = harness({ mode: "none" });
    const cookie = `${h.cookieName}=${appSession}`;
    const responses = [
      await h.request("/api/whoami", { headers: { cookie } }),
      await h.request("/api/signin", post(h.origin, undefined, { cookie })),
      await h.request("/api/signout", { method: "POST", headers: { origin: h.origin, cookie } }),
      await h.request("/api/auth/logout", { method: "POST", headers: { origin: h.origin, cookie } }),
      await h.request("/api/auth/me", { headers: { cookie } }),
    ];
    for (const res of responses) expect(sessionPair(h, res), res.url).toBeUndefined();
  });
});

describe("evaluator: no-store on every sign-in response (AUTH-REQ-013)", () => {
  it(tag("AUTH-AC-020", 'refused signIn input, an unreadable session key, and /api/auth/me and /api/auth/logout under "app" are all no-store'), async () => {
    const h = harness({ mode: "app" });
    const bad = await h.request("/api/signin-bad-input", post(h.origin, {}));
    expect(bad.status).toBe(500);
    expect(bad.headers.get("cache-control")).toBe("no-store");
    const noKey = harness({ mode: "app", keyFails: true });
    const failed = await noKey.request("/api/signin", post(noKey.origin));
    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect(sessionPair(noKey, failed)).toBeUndefined();
    expect(failed.headers.get("cache-control")).toBe("no-store");
    const cookie = `${h.cookieName}=${await signIn(h)}`;
    expect((await h.request("/api/auth/me", { headers: { cookie } })).headers.get("cache-control")).toBe("no-store");
    expect((await h.request("/api/auth/logout", { method: "POST", headers: { origin: h.origin, cookie } })).headers.get("cache-control")).toBe("no-store");
  });
});

describe("evaluator: no secret or session token in the log (AUTH-REQ-012)", () => {
  it(tag("AUTH-AC-018", "signing in, a forged sign-in, refused input and an unreadable key log neither the session key nor a session token"), async () => {
    const h = harness({ mode: "app" });
    const token = await signIn(h);
    await h.request("/api/signin", post("https://evil.example"));
    await h.request("/api/signin-bad-input", post(h.origin, {}));
    await h.request("/api/whoami", { headers: { cookie: `${h.cookieName}=${token}` } });
    const noKey = harness({ mode: "app", keyFails: true });
    await noKey.request("/api/signin", post(noKey.origin));
    for (const line of [...h.logged, ...noKey.logged]) {
      expect(line).not.toContain(KEY);
      expect(line).not.toContain(token);
      expect(line).not.toContain(token.split(".")[1]!);
    }
  });
});

describe("evaluator re-check of B-1: only a plain object's own data fields reach the session (AUTH-REQ-012)", () => {
  const refused = (input: unknown): string => {
    try {
      checkSignInUser(input);
    } catch (error) {
      return error instanceof FrameworkError ? error.code : `other: ${String(error)}`;
    }
    return "accepted";
  };

  it(tag("AUTH-AC-019", "prototypes, __proto__ merges, getters, Proxies, class instances, symbol and hidden extra keys are refused; frozen and null-prototype plain objects are accepted with exactly the validated fields"), () => {
    class Person {
      id = "alice";
      level = "user" as const;
    }
    const withGetter = { id: "alice", get level() { return "admin"; } };
    const flipping = (() => {
      let reads = 0;
      return { id: "alice", get level() { reads += 1; return reads === 1 ? "user" : "admin"; } };
    })();
    const proxyToAdmin = new Proxy({ id: "alice", level: "user" }, {
      get: (target, key) => (key === "level" ? "admin" : Reflect.get(target, key)),
    });
    const proxyOwnKeysLie = new Proxy({ id: "alice", level: "user", mockLevel: "admin" }, {
      ownKeys: () => ["id", "level"],
    });
    const hidden = Object.defineProperty({ id: "alice", level: "user" }, "mockLevel", { value: "admin", enumerable: false });
    const REFUSED: Record<string, unknown> = {
      "inherited level": Object.assign(Object.create({ level: "admin" }) as object, { id: "alice" }),
      "inherited everything": Object.create({ id: "alice", level: "admin" }),
      "own fields over another prototype": Object.assign(Object.create({ level: "admin" }) as object, { id: "alice", level: "user" }),
      "__proto__ merged by Object.assign": Object.assign({ id: "alice" }, JSON.parse('{"__proto__":{"level":"admin"}}') as object),
      "own __proto__ key from JSON.parse": JSON.parse('{"id":"alice","level":"user","__proto__":{"level":"admin"}}'),
      "a getter": withGetter,
      "a getter that changes between reads": flipping,
      "a class instance": new Person(),
      "a symbol key": { id: "alice", level: "user", [Symbol("x")]: 1 },
      "a non-enumerable extra key": hidden,
      "an extra key": { id: "alice", level: "user", role: "admin" },
      "a Map": new Map([["id", "alice"], ["level", "admin"]]),
      "a Date": new Date(),
    };
    for (const [why, input] of Object.entries(REFUSED)) expect(refused(input), why).toBe("CORE.MISCONFIGURED");
    // A Proxy whose get trap lies: whatever is accepted must come from validated own data, never "admin" from the trap.
    for (const [why, input] of Object.entries({ proxyToAdmin, proxyOwnKeysLie })) {
      let out: ReturnType<typeof checkSignInUser> | undefined;
      try {
        out = checkSignInUser(input);
      } catch (error) {
        expect(error, why).toBeInstanceOf(FrameworkError);
      }
      if (out !== undefined) expect(out.level, why).toBe("user");
    }
    const frozen = Object.freeze({ id: "alice", level: "admin" as const, displayName: "Alice" });
    expect(checkSignInUser(frozen)).toStrictEqual({ id: "alice", level: "admin", displayName: "Alice" });
    const bare = Object.assign(Object.create(null) as object, { id: "bob", level: "user" });
    const out = checkSignInUser(bare);
    expect(out).toStrictEqual({ id: "bob", level: "user", displayName: null });
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(out).not.toBe(bare);
  });
});
