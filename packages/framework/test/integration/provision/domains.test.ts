/**
 * Per-stage custom domains through PROV `deploy` and `remove` on the Cloudflare target, locally
 * (PL-15, PL-16; DEC-0942…DEC-0946): the stage databases on real local D1, the rest of the account
 * in the fake Cloudflare API (support.ts), whose fake SST attaches and detaches the program's Worker
 * custom domains as SST state. Expectations come from cloudflare.md §2 "Custom domains", PROV-REQ-002
 * and the work package's acceptance list (attach, keep across a data-copy deploy, detach), not from
 * the implementation.
 *
 * Fake-API runs are not evidence for CF-AC-004 (Where = Cloud; plan-v0.2.0 §7a.1.4), so nothing here
 * is tagged.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StageDomains } from "../../../src/config/schema.js";
import { FULL_POLICIES } from "../../../src/provision/cloudflare/fake-cloud.test-support.js";
import { runDeploy, type DeployRequest } from "../../../src/provision/core/deploy.js";
import type { Histories } from "../../../src/mig/apply.js";
import { runRemove } from "../../../src/provision/core/remove.js";
import { ACCOUNT, cleanTempDirs, histories, io, openWorld, stageDatabases, workerOf, type World } from "./support.js";

const STAGE = { app: "reference", stage: "test-dom" };
const request = (migrations: Histories): DeployRequest => ({ stage: STAGE, migrations, requiredSecrets: [] });
const ZONE_POLICY = { id: "pz", effect: "allow", resources: { [`com.cloudflare.api.account.${ACCOUNT}`]: { "com.cloudflare.api.account.zone.*": "*" } }, permission_groups: [{ id: "z1", name: "Zone Read" }, { id: "z2", name: "Zone Settings Read" }] };

let world: World;
let declared: StageDomains | undefined;
let h: Awaited<ReturnType<typeof histories>>;
beforeEach(async () => {
  h ??= await histories();
  declared = { hostnames: ["ref.domains.example", "www.ref.domains.example"], canonical: "ref.domains.example" };
  world = await openWorld({ domains: () => declared });
  world.cloud.addZone("domains.example");
  world.cloud.tokenPolicies = [FULL_POLICIES[0]!, ZONE_POLICY];
}, 60_000);
afterEach(async () => {
  await world?.d1.close();
});
afterAll(cleanTempDirs);

const attached = (): string[] => [...world.cloud.workerDomains.values()].filter((d) => d.service === workerOf(STAGE)).map((d) => d.hostname).sort();

describe("custom domains through deploy and remove on the Cloudflare target with local D1", { timeout: 120_000 }, () => {
  it("attach on the first deploy, keep across a data-copy deploy, detach one that leaves the list, detach all on remove", async () => {
    const out = io();
    const first = await runDeploy(world.target, request(h.v1), out);
    expect(first.status, out.err).toBe(0);
    expect(attached()).toEqual(["ref.domains.example", "www.ref.domains.example"]);
    expect(first.publicOrigin).toBe("https://ref.domains.example");
    expect(out.out).toContain("custom domains: ref.domains.example, www.ref.domains.example");
    // The health check reached the Worker through the canonical domain.
    expect(world.events).toContain(`health ${workerOf(STAGE)}`);
    const ids = [...world.cloud.workerDomains.values()].map((d) => d.id);

    // A schema-changing deploy: database copied and migrated, then the code deployed against the copy.
    const second = await runDeploy(world.target, request(h.v2), io());
    expect(second.status).toBe(0);
    expect((await stageDatabases(world, STAGE)).map((d) => d.name)).toEqual([`${workerOf(STAGE)}-db-2`]);
    expect([...world.cloud.workerDomains.values()].map((d) => d.id), "the same custom domains, never re-created").toEqual(ids);

    declared = { hostnames: ["ref.domains.example"], canonical: "ref.domains.example" };
    expect((await runDeploy(world.target, request(h.v2), io())).status).toBe(0);
    expect(attached()).toEqual(["ref.domains.example"]);

    const removed = await runRemove(world.target, STAGE, io());
    expect(removed.status).toBe(0);
    expect(removed.leftovers).toEqual([]);
    expect(world.cloud.workerDomains.size).toBe(0);
  });

  it("a page-altering zone feature is a warning on the deploy that attaches the domain and on the next; the zone is not changed", async () => {
    const zone = world.cloud.zones.get("domains.example")!;
    zone.settings.set("email_obfuscation", "on");
    const out = io();
    const result = await runDeploy(world.target, request(h.v1), out);
    expect(result.status).toBe(0);
    expect(out.err).toMatch(/warning: zone domains\.example has Email Address Obfuscation on/);
    const again = io();
    await runDeploy(world.target, request(h.v1), again);
    expect(again.err).toMatch(/warning: zone domains\.example has Email Address Obfuscation on/);
    expect(zone.settings.get("email_obfuscation")).toBe("on");
    expect(world.events.filter((e) => /\/zones\/[^/]+\/settings\//.test(e)).every((e) => e.startsWith("api GET "))).toBe(true);
  });

  it("a hostname another Worker holds stops the deploy at step 1, before any change, and leaves that Worker's domain", async () => {
    world.cloud.workers.set("other-prod", { secrets: new Map(), enabled: true, previews: false, bindings: [] });
    world.cloud.attachDomain("www.ref.domains.example", "other-prod", world.cloud.zones.get("domains.example")!.id);
    const out = io();
    const result = await runDeploy(world.target, request(h.v1), out);
    expect(result.failure?.step).toBe("preflight");
    expect(out.err).toContain("custom domain www.ref.domains.example is attached to another Worker, other-prod");
    expect(world.events.some((e) => e.startsWith("sst deploy"))).toBe(false);
    expect(world.cloud.workerDomains.get("www.ref.domains.example")?.service).toBe("other-prod");
  });
});
