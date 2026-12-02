/**
 * E2E-049 — Test controls: the app's clock and its state from an e2e test (Where: Local, cloud).
 *
 * "Locally, run the reference app under `dev` and, through `./testing`'s `localTestControls`, set
 * and step its clock, reset its data and seed it. On a test stage, try the same controls. Pass:
 * locally, the app's clock (`/api/ref/clock`) shows each set and step, a mock-login session ends
 * when the clock passes its lifetime and works again on real time, a reset leaves no rows, KV
 * entries or files, and a seed's rows are what the app then reads; on a test stage, the helper
 * refuses the stage's URL before sending and the stage answers the control routes 404."
 *
 * - Local: a copy of `apps/reference` in the git-ignored `.framework/e2e/` runs under its own
 *   `dev` (the clock and a reset are the whole server's, so the shared local reference app of the
 *   run is never touched). API only (`e2e-api`): no browser.
 * - Cloud (any non-local target): the run's test stage.
 *
 * Edge cases (resources/edge-cases.md):
 * - boundaries: a session just before its lifetime (still signed in) and just past it (anonymous);
 *   advance 0; a reset with no data; an empty seed;
 * - text: a seed naming an unknown table (refused, nothing cleared); the rest: not applicable (no names);
 * - order and time: set back before now; set to a leap day; back to real time; a reset returns the
 *   clock to real time; a seed's child row after its parent;
 * - access: anonymous (the controls need no sign-in locally); a signed-in user's session against
 *   the clock; other users' data: not applicable (a reset clears everyone's, by design);
 * - repetition: two resets in a row; step twice;
 * - failures: invalid input (`HTTP.INVALID_INPUT`); a non-local target (refused by the helper and
 *   404 from the stage); local versus cloud is the scenario's own split.
 */
import { localTestControls } from "@lago-morph/prototype-framework/testing";
import { client, createClient, tag, target } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { copyApp, removeDir, setSecret } from "./support/apps.js";
import { REFERENCE_DIR, startDev, type DevServer } from "./support/process.js";

/** PAR-250: a session lasts 12 hours. */
const SESSION_MS = 12 * 60 * 60 * 1000;
/** Slack for the time a request takes. */
const SLACK_MS = 60_000;

if (target().target === "local") {
  test.describe("E2E-049 local", () => {
    let copy: string | undefined;
    let dev: DevServer | undefined;

    test.beforeAll(async () => {
      test.setTimeout(10 * 60_000);
      copy = copyApp(REFERENCE_DIR, "e2e049");
      await setSecret(copy, "local", "local", "apiKey", "e2e049-not-a-real-secret");
      dev = await startDev(copy);
    });

    test.afterAll(async () => {
      await dev?.stop();
      if (copy !== undefined) removeDir(copy);
    });

    const origin = (): string => {
      if (dev === undefined) throw new Error("dev did not start");
      return dev.origin;
    };
    const appNow = async (): Promise<number> => {
      const api = createClient({ baseUrl: origin() });
      return api.expectStatus(await api.get("/api/ref/clock"), 200).json<{ now: number }>().now;
    };

    test(tag("E2E-049", "local: set and step the app's clock and see it in the app; a session ends when the clock passes its lifetime"), async () => {
      const controls = localTestControls(origin());
      await controls.clock.useRealTime();
      expect(Math.abs((await appNow()) - Date.now())).toBeLessThan(SLACK_MS);

      const leapDay = Date.UTC(2028, 1, 29, 12, 0, 0);
      expect(Math.abs((await controls.clock.set(leapDay)) - leapDay)).toBeLessThan(SLACK_MS);
      expect(Math.abs((await appNow()) - leapDay)).toBeLessThan(SLACK_MS);
      const stepped = await controls.clock.advance(86_400_000);
      expect(stepped - leapDay).toBeGreaterThanOrEqual(86_400_000);
      expect(await controls.clock.advance(0)).toBeGreaterThanOrEqual(stepped);
      const back = Date.UTC(2001, 0, 1);
      await controls.clock.set(new Date(back));
      expect(Math.abs((await appNow()) - back)).toBeLessThan(SLACK_MS);
      expect(Math.abs((await controls.clock.now()) - back)).toBeLessThan(SLACK_MS);

      // AUTH reads the same clock: a mock-login session ends when the clock passes its lifetime.
      await controls.clock.useRealTime();
      const user = await createClient({ baseUrl: origin() }).as("user", { id: "e2e049-clock" });
      const me = async (): Promise<unknown> => user.expectStatus(await user.get("/api/ref/me"), 200).json<{ user: unknown }>().user;
      expect(await me()).toMatchObject({ level: "user", id: "e2e049-clock" });
      await controls.clock.advance(SESSION_MS - SLACK_MS);
      expect(await me(), "just before the session's lifetime").toMatchObject({ level: "user", id: "e2e049-clock" });
      await controls.clock.advance(2 * SLACK_MS);
      expect(await me(), "just past the session's lifetime").toEqual({ level: "anonymous" });
      await controls.clock.useRealTime();
      expect(Math.abs((await appNow()) - Date.now())).toBeLessThan(SLACK_MS);
    });

    test(tag("E2E-049", "local: reset leaves no rows, KV entries or files, and returns the clock to real time; a seed is what the app then reads"), async () => {
      const controls = localTestControls(origin());
      const user = await createClient({ baseUrl: origin() }).as("user", { id: "e2e049-state" });
      user.expectStatus(await user.post("/api/fixture/load"), 201);
      user.expectStatus(await user.request("PUT", "/api/kv/value", { json: { key: "e2e049", value: "kept" } }), 204);
      const dump = async () => user.expectStatus(await user.get("/api/fixture/dump"), 200).json<{ parents: unknown[]; children: unknown[]; files: unknown[] }>();
      const kv = async () => user.expectStatus(await user.get("/api/kv/value?key=e2e049"), 200).json<{ value: unknown }>().value;
      expect((await dump()).parents.length).toBe(3);
      expect(await kv()).toBe("kept");

      await controls.clock.advance(3_600_000);
      await controls.resetState();
      expect(await dump()).toMatchObject({ parents: [], children: [], files: [] });
      expect(await kv()).toBeNull();
      expect(Math.abs((await appNow()) - Date.now()), "a reset returns the clock to real time").toBeLessThan(SLACK_MS);
      await controls.resetState();
      await controls.resetState({ seed: {} });

      const parentId = "0f8fad5b-d9cb-469f-a165-70867728950e";
      await controls.resetState({
        seed: {
          parents: [{ id: parentId, name: "Seeded", note: null, createdAt: Date.UTC(2020, 0, 1) }],
          children: [{ id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", parentId, label: "first" }],
        },
      });
      const seeded = await dump();
      expect(seeded.parents).toEqual([{ name: "Seeded", note: null }]);
      expect(seeded.children).toEqual([{ parent: "Seeded", label: "first" }]);

      await expect(controls.resetState({ seed: { parent: [] } })).rejects.toThrow(/400 HTTP\.INVALID_INPUT.*unknown table key/);
      expect((await dump()).parents, "a refused seed clears nothing").toEqual([{ name: "Seeded", note: null }]);
      await controls.resetState();
    });

    test(tag("E2E-049", "local: invalid clock input is refused with HTTP.INVALID_INPUT and leaves the clock as it was"), async () => {
      const api = createClient({ baseUrl: origin() });
      await localTestControls(origin()).clock.useRealTime();
      for (const body of [{}, { advance: -1 }, { set: "tomorrow" }, { advance: 1, set: 2 }, { real: false }]) {
        api.expectError(await api.post("/api/__framework/test/clock", body), 400, "HTTP.INVALID_INPUT");
      }
      expect(Math.abs((await appNow()) - Date.now())).toBeLessThan(SLACK_MS);
    });
  });
} else {
  test(tag("E2E-049", "cloud: the helper refuses the test stage's URL before sending, and the stage answers the control routes 404"), async () => {
    const api = client();
    expect(() => localTestControls(api.baseUrl)).toThrow(/only against the local `dev` server/);
    api.expectStatus(await api.get("/api/__framework/test/clock"), 404);
    api.expectStatus(await api.post("/api/__framework/test/clock", { advance: 1 }), 404);
    api.expectStatus(await api.post("/api/__framework/test/reset", {}), 404);
    // The app's clock is real time on a deployed stage.
    const now = api.expectStatus(await api.get("/api/ref/clock"), 200).json<{ now: number }>().now;
    expect(Math.abs(now - Date.now())).toBeLessThan(5 * SLACK_MS);
  });
}
