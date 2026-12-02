/**
 * Where app routes may live (DEC-0831): reserved prefixes and page routes under `/api` refused,
 * the fallback option's patterns checked.
 *
 * Edge cases: a reserved prefix exactly (`/auth`) and below it; a name that only starts like a
 * reserved segment (`/authors`, `/__frameworks`); parameters and wildcards after a literal
 * reserved segment and before one (`/:x/auth`); middleware (`use`); page paths `/api`, `/api/x`,
 * `/apix`, `/:slug`; fallback patterns empty, without a leading slash, under `/api`, with a query.
 */
import type { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { FrameworkError } from "./errors.js";
import { tag } from "../../../../tests/support/tags.js";
import { checkAppRoutes, isApiPath, reservedPrefixOf, reservedPrefixes, type RouteDeclarations } from "./routes.js";

function refusal(definition: RouteDeclarations): string | undefined {
  try {
    checkAppRoutes(definition);
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(FrameworkError);
    expect((error as FrameworkError).code).toBe("CORE.MISCONFIGURED");
    return (error as Error).message;
  }
}

type Register = (app: Hono) => void;
const api = (register: Register): RouteDeclarations => ({ routes: register as unknown as (api: never) => void });
const pages = (register: Register): RouteDeclarations => ({ routes: () => {}, pages: register as unknown as (app: never) => void });

describe("isApiPath", () => {
  it("is /api and everything below it, nothing else", () => {
    expect(["/api", "/api/", "/api/x"].map(isApiPath)).toEqual([true, true, true]);
    expect(["/", "/apix", "/x/api", "/API"].map(isApiPath)).toEqual([false, false, false, false]);
  });
});

describe("reservedPrefixOf", () => {
  it("finds /api/auth and /api/__framework by literal segments only", () => {
    expect(reservedPrefixOf("/api/auth")).toBe("/api/auth");
    expect(reservedPrefixOf("/api/auth/login")).toBe("/api/auth");
    expect(reservedPrefixOf("/api/auth/:x")).toBe("/api/auth");
    expect(reservedPrefixOf("/api/__framework/health")).toBe("/api/__framework");
    expect(reservedPrefixOf("/api/authors")).toBeUndefined();
    expect(reservedPrefixOf("/api/__frameworks")).toBeUndefined();
    expect(reservedPrefixOf("/api/:x/auth")).toBeUndefined();
    expect(reservedPrefixOf("/api/*")).toBeUndefined();
  });
});

describe("checkAppRoutes", () => {
  it("accepts ordinary API routes, page routes and fallback patterns", () => {
    expect(
      refusal({
        routes: ((a: Hono) => {
          a.use("*", async (_c, next) => next());
          a.get("/authors", (c) => c.text(""));
          a.get("/:id", (c) => c.text(""));
        }) as unknown as (api: never) => void,
        pages: ((a: Hono) => {
          a.get("/", (c) => c.text(""));
          a.get("/apix", (c) => c.text(""));
          a.get("/:slug/*", (c) => c.text(""));
        }) as unknown as (app: never) => void,
        fallback: { include: ["/files/*", "/report.pdf"], exclude: ["/admin/*"] },
      }),
    ).toBeUndefined();
    expect(refusal({ routes: () => {}, fallback: false })).toBeUndefined();
  });

  it("refuses an API route inside a reserved prefix, naming the route and the prefix", () => {
    expect(refusal(api((a) => a.get("/auth/extra", (c) => c.text(""))))).toMatch(/GET \/api\/auth\/extra is inside \/api\/auth\/, which the framework reserves/);
    expect(refusal(api((a) => a.post("/auth", (c) => c.text(""))))).toMatch(/POST \/api\/auth is inside \/api\/auth\//);
    expect(refusal(api((a) => a.get("/__framework/x", (c) => c.text(""))))).toMatch(/inside \/api\/__framework\//);
    expect(refusal(api((a) => a.use("/auth/*", async (_c, next) => next())))).toMatch(/inside \/api\/auth\//);
  });

  it("refuses a page route under /api and points to routes", () => {
    expect(refusal(pages((a) => a.get("/api/page", (c) => c.text(""))))).toMatch(/page route GET \/api\/page is under \/api; register it in routes/);
    expect(refusal(pages((a) => a.get("/api", (c) => c.text(""))))).toMatch(/page route GET \/api is under \/api/);
  });

  it("refuses malformed fallback patterns", () => {
    for (const bad of ["", "help", "/x?y", "/a*", "/api/*", "/api/x", "/api"]) {
      expect(refusal({ routes: () => {}, fallback: { include: [bad] } }), bad).toMatch(/fallback\.include entry/);
    }
    expect(refusal({ routes: () => {}, fallback: { exclude: "/x" as unknown as string[] } })).toMatch(/fallback\.exclude must be a list/);
    expect(refusal({ routes: () => {}, fallback: true as unknown as false })).toMatch(/fallback must be false or an object/);
  });
});

describe("reserved paths per sign-in mode (AUTH-REQ-011, DEC-0934)", () => {
  const withAuth = (auth: unknown, register: Register): RouteDeclarations => ({ ...api(register), auth }) as RouteDeclarations;

  it("cloudflare (the default) and app reserve /api/auth and /api/__framework", () => {
    for (const auth of [undefined, "cloudflare", "app"]) {
      expect(refusal(withAuth(auth, (a) => a.post("/auth/signin", (c) => c.text("")))), String(auth)).toMatch(/inside \/api\/auth\//);
      expect(refusal(withAuth(auth, (a) => a.get("/__framework/x", (c) => c.text("")))), String(auth)).toMatch(/inside \/api\/__framework\//);
    }
  });

  it("none reserves only /api/__framework: the app may use /api/auth/* itself", () => {
    expect(refusal(withAuth("none", (a) => a.post("/auth/signin", (c) => c.text(""))))).toBeUndefined();
    expect(refusal(withAuth("none", (a) => a.get("/auth", (c) => c.text(""))))).toBeUndefined();
    expect(refusal(withAuth("none", (a) => a.get("/__framework/x", (c) => c.text(""))))).toMatch(/inside \/api\/__framework\//);
  });

  it(tag("AUTH-AC-016", "an auth value other than cloudflare, app or none is refused, naming the three"), () => {
    for (const auth of ["password", "Cloudflare", "", null, true, { mode: "app" }]) {
      expect(refusal(withAuth(auth, () => {})), JSON.stringify(auth)).toMatch(/auth must be "cloudflare", "app" or "none"/);
    }
  });

  it("reservedPrefixes lists the prefixes of each mode", () => {
    expect(reservedPrefixes("cloudflare")).toEqual(["/api/auth", "/api/__framework"]);
    expect(reservedPrefixes("app")).toEqual(["/api/auth", "/api/__framework"]);
    expect(reservedPrefixes("none")).toEqual(["/api/__framework"]);
  });
});
