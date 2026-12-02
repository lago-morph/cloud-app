/**
 * Fuzz target F-SIGNIN (WP-15 acceptance evidence; resources/fuzzing.md): the input of
 * `c.var.session.signIn` (AUTH-REQ-012, DEC-0935). Reason: it is the one place where app data, often
 * from a sign-in form, becomes the framework's signed session, and its checks (PAR-544, PAR-545, the
 * ID's characters, no extra fields, plain objects only: B-1) are hand-written. Runs: 1,000 (PAR-412).
 * Seed: 2026120215 (the WP-15 date and a counter, as F1's seed is). Reviewed list: F9.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FrameworkError } from "../core/errors.js";
import { checkSignInUser, SIGN_IN_DISPLAY_NAME_MAX, SIGN_IN_ID_MAX } from "./sign-in.js";

const RUNS = 1_000;
const SEED = 2026120215;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:@+-]*$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

const anyValue = fc.oneof(fc.string({ unit: "binary", maxLength: 140 }), fc.constantFrom("user", "admin", "anonymous", null, undefined, 0, true, [], {}), fc.integer());
const record = fc.record({ id: anyValue, level: anyValue, displayName: anyValue }, { requiredKeys: [] });
const candidate = fc.oneof(
  record,
  fc.dictionary(fc.constantFrom("id", "level", "displayName", "mockLevel", "provider", "subject", "__proto__", "role"), anyValue),
  anyValue,
  // B-1: fields inherited from a prototype, alone or under own fields.
  fc.tuple(record, record).map(([inherited, own]) => Object.assign(Object.create(inherited) as object, own)),
  // B-1: a "__proto__" key in parsed JSON, kept as an own key or merged into a prototype by Object.assign.
  fc.tuple(record, record).map(([own, proto]) => JSON.parse(JSON.stringify({ ...own, ["__proto__"]: proto })) as unknown),
  fc.tuple(record, record).map(([own, proto]) => Object.assign({ ...own }, JSON.parse(`{"__proto__":${JSON.stringify(proto)}}`) as object)),
);

const validId = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$/);
const validName = fc.oneof(fc.constant(null), fc.string({ unit: "grapheme", maxLength: 30 }).filter((s) => !CONTROL.test(s) && s.length <= SIGN_IN_DISPLAY_NAME_MAX));

describe("F-SIGNIN: signIn input (AUTH-AC-019) fuzz", () => {
  it(`accepts only an ID of PAR-544 safe characters, user or admin, and a short clean name; returns exactly those (${RUNS} runs, seed ${SEED})`, () => {
    fc.assert(
      fc.property(candidate, (input) => {
        let out: ReturnType<typeof checkSignInUser>;
        try {
          out = checkSignInUser(input);
        } catch (error) {
          expect(error).toBeInstanceOf(FrameworkError);
          expect((error as FrameworkError).code).toBe("CORE.MISCONFIGURED");
          return;
        }
        expect(Object.keys(out).sort()).toEqual(["displayName", "id", "level"]);
        expect(out.id).toMatch(ID);
        expect(out.id.length).toBeLessThanOrEqual(SIGN_IN_ID_MAX);
        expect(["user", "admin"]).toContain(out.level);
        if (out.displayName !== null) {
          expect(typeof out.displayName).toBe("string");
          expect(out.displayName.length).toBeLessThanOrEqual(SIGN_IN_DISPLAY_NAME_MAX);
          expect(CONTROL.test(out.displayName)).toBe(false);
        }
        // Accepted only from a plain object that owns id and level, with nothing else of its own.
        const given = input as Record<string, unknown>;
        expect([Object.prototype, null]).toContain(Object.getPrototypeOf(given));
        expect(Reflect.ownKeys(given).every((k) => typeof k === "string" && ["id", "level", "displayName"].includes(k))).toBe(true);
        expect(Object.hasOwn(given, "id") && Object.hasOwn(given, "level")).toBe(true);
        expect(out.id).toBe(given["id"]);
        expect(out.level).toBe(given["level"]);
      }),
      { seed: SEED, numRuns: RUNS },
    );
  });

  it(`every valid input is accepted unchanged (${RUNS} runs, seed ${SEED})`, () => {
    fc.assert(
      fc.property(validId, fc.constantFrom("user" as const, "admin" as const), validName, (id, level, displayName) => {
        expect(checkSignInUser({ id, level, displayName })).toStrictEqual({ id, level, displayName });
      }),
      { seed: SEED, numRuns: RUNS },
    );
  });
});
