# Example: a probe test

Every file below is copied unchanged from the framework's app template (`apps/template`). The framework's CI type-checks and tests it (`npm run verify` runs the template's `verify`), so this code compiles and passes as shown. Do not copy code from any other app.

What it shows:

- `tests/probe/probe.test.ts`: one file that runs in-process under `verify` (`probeTestApp` over an anonymous `createTestApp`) and against any stage, production included, under `probe` (`connectProbeStage()`). It reads only what a signed-out visitor can: the health route, an open route with `GET` and `HEAD`, and that a signed-in route answers 401 `AUTH.UNAUTHENTICATED`. The probe client refuses any other method, a body, and cookie or authorization headers ([testing/probe.md](../reference/testing/probe.md)).

## `apps/template/tests/probe/probe.test.ts`

<!-- example-source: apps/template/tests/probe/probe.test.ts -->
```ts
import { connectProbeStage, createTestApp, probeTestApp, type ProbeClient, type TestApp } from "@lago-morph/prototype-framework/testing";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import app from "../../src/app";
import type { Greeting } from "../../src/shared/types";

declare module "vitest" {
  interface ProvidedContext {
    /** Set by the `probe` command: observe the stage it targets instead of running in-process. */
    prototypeFrameworkProbe: boolean;
  }
}

// One file, two ways: in-process during `verify`, against any stage (production too) under `probe`.
// The probe sends only GET and HEAD, signed out: it reads what any visitor can, and changes nothing.
let local: TestApp | undefined;
let probe: ProbeClient;

beforeAll(async () => {
  if (inject("prototypeFrameworkProbe") === true) {
    probe = await connectProbeStage();
  } else {
    local = await createTestApp(app, { secrets: { apiKey: "probe-test-api-key" } });
    probe = probeTestApp(local);
  }
});

afterAll(async () => {
  await local?.dispose();
});

it("the app is healthy", async () => {
  const res = await probe.request("/api/__framework/health");
  expect(res.status).toBe(204);
});

it("anyone can read the greeting", async () => {
  const res = await probe.request("/api/hello");
  expect(res.status).toBe(200);
  const body: Greeting = await res.json();
  expect(typeof body.greeting).toBe("string");
});

it("the greeting answers HEAD without a body", async () => {
  const res = await probe.request("/api/hello", { method: "HEAD" });
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("");
});

it("a signed-out visitor cannot read notes", async () => {
  const res = await probe.request("/api/notes");
  expect(res.status).toBe(401);
  const body: { error: { code: string } } = await res.json();
  expect(body.error.code).toBe("AUTH.UNAUTHENTICATED");
});
```
