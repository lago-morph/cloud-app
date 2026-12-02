/**
 * The Cloudflare zone the custom-domain criteria may attach domains in (CF-AC-004, E2E-081;
 * DEC-0947). Which zone the tests may use is the owner's decision, still open (owner question OQ-4
 * of 0.2.0-rc03's work packages), so the tests never pick one: the operator names it in
 * `COMPLIANCE_CLOUDFLARE_TEST_ZONE`, a zone of the test account that the token's opt-in zone
 * permissions cover. Without it, or with a value that is not a zone name, the test reports a missing
 * prerequisite and is recorded `blocked`, never skipped or passed, before anything is deployed.
 * The tests attach only `<stage>.<zone>` and `www-<stage>.<zone>` of their own `test-` stage, never
 * the apex or another name, and change no zone setting.
 */
import { prerequisiteMissing } from "../../harness/index.js";

export const TEST_ZONE_ENV = "COMPLIANCE_CLOUDFLARE_TEST_ZONE";

/** A zone name: two or more labels of letters, digits and dashes, the last starting with a letter. */
const ZONE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function requireTestZone(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const raw = (env[TEST_ZONE_ENV] ?? "").trim().toLowerCase();
  if (raw === "") {
    prerequisiteMissing(
      `no Cloudflare test zone for custom domains: set ${TEST_ZONE_ENV} to a zone of the test account that the owner assigned to these tests (owner question OQ-4, DEC-0947), with the token's opt-in zone permissions on it; nothing was deployed`,
    );
  }
  if (!ZONE.test(raw)) prerequisiteMissing(`${TEST_ZONE_ENV}=${raw} is not a zone name (such as tests.example.org); nothing was deployed`);
  return raw;
}

/** The two hostnames a criterion's `test-` stage attaches: the canonical one and a second. */
export function testHostnames(stage: string, zone: string): { readonly canonical: string; readonly second: string } {
  return { canonical: `${stage}.${zone}`, second: `www-${stage}.${zone}` };
}
