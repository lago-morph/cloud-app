/**
 * CF-AC-004 (cloudflare.md §4; PL-15, DEC-0942…DEC-0944, DEC-0947): a test stage with custom
 * domains in the operator's test zone. Deploy attaches both; the app answers on the canonical
 * domain and its `publicOrigin` names it; a mock sign-in through the canonical domain works, and one
 * through the `workers.dev` address is refused as a forgery (the forgery check and the sign-in
 * routes use the canonical origin); a schema-changing (data-copy) deploy keeps both; a deploy
 * without the second hostname detaches it; `remove` detaches the rest.
 *
 * The zone is explicit configuration (`COMPLIANCE_CLOUDFLARE_TEST_ZONE`, `_cloud/test-zone.ts`):
 * which zone the tests may use is the owner's open question OQ-4, so without it the test is
 * `blocked` before anything is deployed. Only `<stage>.<zone>` and `www-<stage>.<zone>` are attached,
 * and no zone setting is changed.
 *
 * Cloud usage (estimate): one further stage (2 D1 databases at the data-copy deploy, ≈ 60 rows
 * written by migrations and records), four deploys and one remove, ≈ 15 HTTP requests to the stage
 * and ≈ 10 Cloudflare API reads (domains, subdomain). Needs D1 (blocked while DEC-0317 holds).
 */
import { describe, expect, it } from "vitest";
import { tag, target } from "../../harness/index.js";
import { answeringAt, attachedHostnames, declareDomains, deployWithSecrets, printedDomains, printedOrigin, workersDevOrigin } from "../_cloud/custom-domains.js";
import { requireCloudD1 } from "../_cloud/d1.js";
import { requireTestZone, testHostnames } from "../_cloud/test-zone.js";
import { isLocal, REFERENCE_DIR, uniqueValue } from "../core/support/repo.js";
import { tail, withCloudStage } from "../prov/support/stage.js";

if (!isLocal()) {
  describe("CF-AC-004 custom domains (cloud)", () => {
    it(
      tag("CF-AC-004", "custom domains of a test stage: attached by deploy, the canonical one is the public origin and signs in, kept by a data-copy deploy, detached when listed no more and by remove"),
      async () => {
        const zone = requireTestZone();
        requireCloudD1(target().target);
        const secrets = { apiKey: uniqueValue("cfac004") };
        await withCloudStage({ appDir: REFERENCE_DIR, app: "reference", secrets, databases: 2 }, async (stage) => {
          const { canonical, second } = testHostnames(stage.stage, zone);
          await declareDomains(stage, [canonical, second], canonical);

          const first = await deployWithSecrets(stage, secrets);
          expect(printedOrigin(first.output), "deploy prints the canonical domain as the public origin").toBe(`https://${canonical}`);
          expect(printedDomains(first.output), "deploy lists the custom domains").toEqual([canonical, second]);
          expect(await attachedHostnames(stage), "Cloudflare holds both on the stage Worker").toEqual([canonical, second].sort());

          const c = await answeringAt(`https://${canonical}`);
          expect(c.expectStatus(await c.get("/api/ref/deployment"), 200).json(), "publicOrigin names the canonical domain").toEqual({ deployment: { app: "reference", stage: stage.stage, publicOrigin: `https://${canonical}` } });
          await c.loginAs("user");
          expect(c.expectStatus(await c.get("/api/ref/me"), 200).json<{ user: { level: string } }>().user.level, "signed in through the canonical domain").toBe("user");
          const dev = await answeringAt(await workersDevOrigin(stage));
          dev.expectError(await dev.post("/api/auth/mock-login", { level: "user" }), 403, "AUTH.REQUEST_FORGERY");

          // A schema-changing deploy copies the database; the domains stay attached.
          stage.applyOverlay("v2");
          const copied = await stage.deploy();
          expect(copied.status, tail(copied.output)).toBe(0);
          expect(await attachedHostnames(stage), "after the data-copy deploy").toEqual([canonical, second].sort());
          const after = await answeringAt(`https://${canonical}`);
          expect(after.expectStatus(await after.get("/api/ref/schema-version"), 200).json(), "the new version answers on the canonical domain").toEqual({ version: "v2" });

          await declareDomains(stage, [canonical], canonical);
          const fewer = await stage.deploy();
          expect(fewer.status, tail(fewer.output)).toBe(0);
          expect(await attachedHostnames(stage), "the hostname no longer listed is detached").toEqual([canonical]);

          const removed = await stage.remove();
          expect(removed.status, tail(removed.output)).toBe(0);
          expect(await attachedHostnames(stage), "remove detaches the rest").toEqual([]);
        });
      },
      60 * 60_000,
    );
  });
} else {
  // Untagged, so never selected as evidence: keeps the file a valid suite on local runs.
  describe("CF-AC-004 (cloud only)", () => {
    it("has nothing to run on local", () => undefined);
  });
}
