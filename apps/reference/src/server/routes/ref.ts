import { AppError, FrameworkError, jsonBody, queryParams, z } from "@lago-morph/prototype-framework";
import type { ConfigValues } from "../../shared/types";
import { fromBase64, sha256Hex } from "../encoding";
import type { Api } from "../env";
import { SCHEMA_VERSION } from "../evolution";
import { HEARTBEAT_KEY } from "../schedules";

const logRequest = z.object({ severity: z.enum(["debug", "info", "warn", "error"]), message: z.string() });
const echoBody = z.object({ text: z.string() });
const echoQuery = z.object({ text: z.string().min(1) });
const heartbeat = z.object({ runId: z.string(), scheduledTime: z.string(), stage: z.string() });

const COOKIE_ATTRIBUTES = "Path=/; HttpOnly; SameSite=Lax";

/** Core, HTTP, LOG, CFG, SEC and AUTH fixtures (ROUTES.md "Core and HTTP fixtures"). */
export function refRoutes(api: Api): void {
  api.get("/ref/deployment", (c) => c.json({ deployment: c.var.deployment }));

  api.get("/ref/request-id", (c) => c.json({ requestId: c.var.requestId }));

  api.get("/ref/clock", (c) => c.json({ now: c.var.clock.now() }));

  api.get("/ref/throw-plain", () => {
    throw new Error("reference plain error");
  });

  api.get("/ref/throw-secret", async (c) => {
    const value = await c.var.secrets.get("apiKey");
    throw new Error(`reference error carrying the secret ${value}`);
  });

  api.get("/ref/throw-secret-app", async (c) => {
    const value = await c.var.secrets.get("apiKey");
    throw new FrameworkError("HTTP.CONFLICT", `reference conflict carrying the secret ${value}`);
  });

  // App errors (DEC-0846): the app's own status and JSON body; the framework adds requestId.
  api.get("/ref/app-error", () => {
    throw new AppError(502, { message: "reference upstream unavailable", retryAfter: 30 }, { message: "reference upstream failed" });
  });

  api.get("/ref/app-error-own-id", () => {
    throw new AppError(422, { requestId: "reference-chosen-id", fields: ["title"] });
  });

  api.get("/ref/app-error-secret", async (c) => {
    const value = await c.var.secrets.get("apiKey");
    throw new AppError(400, { message: `reference app error carrying the secret ${value}` });
  });

  api.post("/ref/log", jsonBody(logRequest), (c) => {
    const { severity, message } = c.req.valid("json");
    c.var.log.write("reference", severity, message);
    return c.json({ requestId: c.var.requestId });
  });

  api.get("/ref/two-cookies", (c) => {
    c.header("Set-Cookie", `refOne=1; ${COOKIE_ATTRIBUTES}`, { append: true });
    c.header("Set-Cookie", `refTwo=2; ${COOKIE_ATTRIBUTES}`, { append: true });
    return c.json({ cookies: ["refOne", "refTwo"] });
  });

  api.post("/ref/echo", jsonBody(echoBody), (c) => c.json({ length: c.req.valid("json").text.length }));

  api.get("/ref/echo", queryParams(echoQuery), (c) => c.json({ text: c.req.valid("query").text }));

  api.get("/ref/config", (c) => {
    const body: ConfigValues = {
      greeting: c.var.config.get("greeting"),
      pageSize: c.var.config.get("pageSize"),
      featureOn: c.var.config.get("featureOn"),
      tags: c.var.config.get("tags"),
    };
    return c.json(body);
  });

  api.get("/ref/secret", async (c) => c.json({ sha256: await sha256Hex(await c.var.secrets.get("apiKey")) }));

  // The generated secret's length in bytes (its value is base64url) and its digest, never its value.
  api.get("/ref/generated-secret", async (c) => {
    const value = await c.var.secrets.get("signingKey");
    return c.json({ bytes: fromBase64(value.replace(/-/g, "+").replace(/_/g, "/")).length, sha256: await sha256Hex(value) });
  });

  api.get("/ref/schema-version", (c) => c.json({ version: SCHEMA_VERSION }));

  api.get("/ref/me", (c) => c.json({ user: c.var.user }));

  api.get("/ref/schedule", async (c) => {
    const stored = await c.var.kv.get(HEARTBEAT_KEY);
    return c.json({ heartbeat: stored === null ? null : heartbeat.parse(JSON.parse(stored)) });
  });
}
