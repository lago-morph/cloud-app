/**
 * E2E-081 — Give a stage its own domain (docs/acceptance/e2e-scenarios.md; Where: Local, cloud;
 * PL-15, PL-16, DEC-0942…DEC-0947). API-first: the CLI, its output and HTTP, no browser.
 *
 * Locally, on a scratch copy of apps/reference: `build --target cloudflare` of a stage whose values
 * file declares custom domains builds; one whose canonical domain is not in its list, or which lists
 * a `workers.dev` address, is refused naming the field; custom domains in `config/local.json` are
 * refused for the local build.
 *
 * On a cloud run, a further `test-` stage with a custom domain in the operator's test zone
 * (`COMPLIANCE_CLOUDFLARE_TEST_ZONE`; blocked without it, owner question OQ-4): deploy prints the
 * canonical public origin and the domain, the app answers on it with `publicOrigin` naming it, and
 * deploy printed a warning for each page-altering feature the zone has on (read by the test the way
 * deploy reads it; the test never changes a zone setting) and none for the others. Expected error: a
 * hostname in no zone of the account stops deploy at step 1, naming it, before anything is created.
 *
 * Edge cases (resources/edge-cases.md): one and two hostnames (boundaries; PAR-548's upper bound is
 * the unit tests'), a canonical outside the list and a workers.dev hostname (invalid input), the
 * local values file (wrong place), a zone with and without altering features (state), a hostname
 * outside the account (access). Not applicable: sizes, paging, time, concurrency (one stage).
 */
import { tag, target } from "../harness/index.js";
import { expect, test } from "../harness/playwright.js";
import { answeringAt, declareDomains, deployWithSecrets, printedDomains, printedOrigin, zoneSettingsOn } from "../criteria/_cloud/custom-domains.js";
import { requireTestZone, testHostnames } from "../criteria/_cloud/test-zone.js";
import { cli, scratchCopy, type ScratchApp } from "../criteria/core/support/processes.js";
import { REFERENCE_DIR, uniqueValue } from "../criteria/core/support/repo.js";
import { tail, withCloudStage } from "../criteria/prov/support/stage.js";
import { ZONE_HTML_SETTINGS } from "../../../packages/framework/src/provision/cloudflare/domains.js";

if (target().target === "local") {
  test(tag("E2E-081", "local: build accepts declared custom domains and refuses a canonical outside the list, a workers.dev hostname and domains in config/local.json"), async () => {
    test.setTimeout(20 * 60_000);
    const copy: ScratchApp = await scratchCopy(REFERENCE_DIR, "e2e-081");
    try {
      const testValues = JSON.parse(await copy.read("config/cloudflare/test.json")) as { values: Record<string, unknown>; framework: Record<string, unknown> };
      const withDomains = (domains: unknown) => `${JSON.stringify({ ...testValues, framework: { ...testValues.framework, domains } }, null, 2)}\n`;
      const build = (stage: string) => cli(["build", "--target", "cloudflare", "--stage", stage], { cwd: copy.dir, timeoutMs: 10 * 60_000 });

      await copy.write("config/cloudflare/test.json", withDomains({ hostnames: ["app.example.com", "www.example.com"], canonical: "app.example.com" }));
      const ok = await build("test-e2e081");
      expect(ok.status, `build with custom domains:\n${tail(ok.output)}`).toBe(0);

      await copy.write("config/cloudflare/test.json", withDomains({ hostnames: ["app.example.com"], canonical: "www.example.com" }));
      const outside = await build("test-e2e081");
      expect(outside.status).toBe(1);
      expect(outside.output).toContain("config/cloudflare/test.json");
      expect(outside.output).toContain("canonical must be one of framework.domains.hostnames");

      await copy.write("config/cloudflare/test.json", withDomains({ hostnames: ["reference-prod.sub.workers.dev"], canonical: "reference-prod.sub.workers.dev" }));
      const dev = await build("test-e2e081");
      expect(dev.status).toBe(1);
      expect(dev.output).toContain("workers.dev");

      const local = JSON.parse(await copy.read("config/local.json")) as { values: Record<string, unknown>; framework: Record<string, unknown> };
      await copy.write("config/local.json", `${JSON.stringify({ ...local, framework: { ...local.framework, domains: { hostnames: ["app.example.com"], canonical: "app.example.com" } } }, null, 2)}\n`);
      const localBuild = await cli(["build", "--target", "local", "--stage", "local"], { cwd: copy.dir, timeoutMs: 10 * 60_000 });
      expect(localBuild.status).toBe(1);
      expect(localBuild.output).toContain('"framework.domains": custom domains belong to a cloud stage');
    } finally {
      await copy.remove();
    }
  });
}

if (target().target !== "local") {
  test(tag("E2E-081", "cloud: a test stage with a custom domain answers on it, publicOrigin names it, deploy warns for each page-altering zone feature that is on; a hostname outside the account stops deploy at step 1"), async () => {
    test.setTimeout(60 * 60_000);
    const zone = requireTestZone();
    const secrets = { apiKey: uniqueValue("e2e081") };
    await withCloudStage({ appDir: REFERENCE_DIR, app: "reference", secrets, databases: 1 }, async (stage) => {
      // Expected error first: nothing of the stage exists yet, and step 1 must leave it so.
      const nowhere = `${stage.stage}.no-zone-of-this-account.invalid`;
      await declareDomains(stage, [nowhere], nowhere);
      const refused = await stage.deploy();
      expect(refused.status).toBe(1);
      expect(refused.output).toMatch(/deploy failed at step 1 \(preflight\)/);
      expect(refused.output).toContain(`custom domain ${nowhere}: no zone of this Cloudflare account holds it`);

      const { canonical } = testHostnames(stage.stage, zone);
      await declareDomains(stage, [canonical], canonical);
      const deployed = await deployWithSecrets(stage, secrets);
      expect(printedOrigin(deployed.output)).toBe(`https://${canonical}`);
      expect(printedDomains(deployed.output)).toEqual([canonical]);

      const c = await answeringAt(`https://${canonical}`);
      expect(c.expectStatus(await c.get("/api/ref/deployment"), 200).json<{ deployment: { publicOrigin: string } }>().deployment.publicOrigin).toBe(`https://${canonical}`);

      // PL-16: a warning for each altering feature the zone has on, none for the others.
      const { read, on } = await zoneSettingsOn(zone, ZONE_HTML_SETTINGS.map((s) => s.id));
      // Not vacuous: the zone's feature states were read, so each "warned iff on" below compares something.
      expect(read.length, `the page-altering settings of zone ${zone} could be read`).toBeGreaterThan(0);
      // A zone with every feature off leaves the warning path without Cloud evidence (unit and fake layers only; DEC-0947).
      test.info().annotations.push({ type: "zone-features-on", description: on.length === 0 ? "none: the warning path has no Cloud evidence in this run" : on.join(", ") });
      for (const s of ZONE_HTML_SETTINGS) {
        const warned = deployed.output.includes(`warning: zone ${zone} has ${s.label} on`);
        expect(warned, `${s.label} is ${on.includes(s.id) ? "on" : "off"} in zone ${zone}`).toBe(on.includes(s.id));
      }
    });
  });
}
