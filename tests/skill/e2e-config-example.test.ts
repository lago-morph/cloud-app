/**
 * The skill's inline `defineE2eConfig` example matches the template's `playwright.config.ts`
 * (WP-07 evaluation; plan SK-19 "e2e config with options (PL-25, in tests.md)", DEC-0874).
 *
 * DEC-0874 gives the config's one line inline in `examples/tests.md`, not as a fenced
 * `example-source` copy, because the file sits at the app's root, outside what `verify` type-checks
 * (DEC-0739), so `example-copies.test.ts` cannot hold it. Inline code is not compared by that test,
 * so this one does it: the call and the import path the skill shows are the template's, and every
 * device-class value the skill names is one the framework accepts. An example that drifts from the
 * template, or names a class the framework refuses, fails here.
 * Untagged: it guards the skill text, it is not a criterion's evidence.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEVICE_CLASSES } from "../../packages/framework/src/testing/e2e-config.js";
import { EXAMPLES_DIR, REPO_ROOT, TESTING_REFERENCE_DIR } from "./support.js";

const TEMPLATE_CONFIG = readFileSync(join(REPO_ROOT, "apps", "template", "playwright.config.ts"), "utf8");
const TESTS_EXAMPLE = readFileSync(join(EXAMPLES_DIR, "tests.md"), "utf8");
const E2E_REFERENCE = readFileSync(join(TESTING_REFERENCE_DIR, "e2e.md"), "utf8");

/** Inline code spans of a Markdown text. */
function spans(text: string): string[] {
  return [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1] ?? "");
}

describe("SKILL: the inline e2e config example is the template's", () => {
  it("examples/tests.md shows the template's exact export line", () => {
    const shown = spans(TESTS_EXAMPLE).filter((s) => s.startsWith("export default defineE2eConfig("));
    expect(shown, "examples/tests.md shows the export line").toHaveLength(1);
    expect(TEMPLATE_CONFIG.split("\n")).toContain(shown[0]);
  });

  it("examples/tests.md and testing/e2e.md name the import path the template uses", () => {
    const imported = /import \{ defineE2eConfig \} from "([^"]+)";/.exec(TEMPLATE_CONFIG)?.[1];
    expect(imported, "the template imports defineE2eConfig").toBeDefined();
    expect(spans(TESTS_EXAMPLE)).toContain(imported);
    expect(spans(E2E_REFERENCE)).toContain(imported);
  });

  it("testing/e2e.md shows the template's call", () => {
    const call = /export default (defineE2eConfig\([^\n]*\));/.exec(TEMPLATE_CONFIG)?.[1];
    expect(call, "the template's config is one defineE2eConfig call").toBeDefined();
    expect(spans(E2E_REFERENCE)).toContain(call);
  });

  it("every uiDevices list the skill shows names only classes the framework accepts", () => {
    const lists = [...`${TESTS_EXAMPLE}\n${E2E_REFERENCE}`.matchAll(/`(?:[^`\n]*uiDevices: )?(\[[^\]`\n]*\])`/g)].map((m) => m[1] ?? "");
    const classes = lists.flatMap((l) => [...l.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? ""));
    expect(classes.length, "the skill shows at least the default and the phone lists").toBeGreaterThanOrEqual(3);
    for (const c of classes) expect(DEVICE_CLASSES as readonly string[], c).toContain(c);
  });
});
