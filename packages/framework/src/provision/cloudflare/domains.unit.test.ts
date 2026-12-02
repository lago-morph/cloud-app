/**
 * A Cloudflare stage's custom domains (PL-15, PL-16; DEC-0942…DEC-0946): zones, the opt-in zone
 * permissions, other Workers' domains, detaching, and the page-altering zone feature warnings, on
 * the in-memory account (no network).
 */
import { describe, expect, it } from "vitest";
import {
  attachedDomains,
  canonicalOrigin,
  detachDomains,
  domainOwnerProblems,
  domainPermissionProblems,
  pageAlteringWarnings,
  resolveDomainZones,
  ZONE_HTML_SETTINGS,
  zoneCandidates,
} from "./domains.js";
import { ACCOUNT, FakeCloud, FULL_POLICIES } from "./fake-cloud.test-support.js";

const withZone = (name: string) => {
  const cloud = new FakeCloud();
  const zone = cloud.addZone(name);
  return { cloud, zone };
};

describe("the canonical origin and zone candidates", () => {
  it("the public origin is https:// and the canonical hostname (DEC-0944)", () => {
    expect(canonicalOrigin({ hostnames: ["www.example.com", "example.com"], canonical: "example.com" })).toBe("https://example.com");
  });

  it("a hostname's zone candidates are its suffixes of two labels or more, longest first", () => {
    expect(zoneCandidates("a.b.example.co.uk")).toEqual(["a.b.example.co.uk", "b.example.co.uk", "example.co.uk", "co.uk"]);
    expect(zoneCandidates("example.com")).toEqual(["example.com"]);
  });
});

describe("resolveDomainZones", () => {
  it("finds each hostname's zone, the apex and deep subdomains, asking for each suffix once", async () => {
    const { cloud, zone } = withZone("notes.example");
    const r = await resolveDomainZones(cloud.api, ACCOUNT, { hostnames: ["notes.example", "app.notes.example", "www.app.notes.example"], canonical: "notes.example" });
    expect(r.problems).toEqual([]);
    expect(r.zones).toEqual([
      { hostname: "notes.example", zoneId: zone.id, zoneName: "notes.example" },
      { hostname: "app.notes.example", zoneId: zone.id, zoneName: "notes.example" },
      { hostname: "www.app.notes.example", zoneId: zone.id, zoneName: "notes.example" },
    ]);
    const lookups = cloud.requests.filter((q) => q.startsWith("GET /zones?"));
    expect(lookups.length).toBe(new Set(lookups).size);
    // The account is named in the query, so a zone of another account the token sees is not taken.
    expect(lookups.every((q) => q.includes(`account.id=${ACCOUNT}`))).toBe(true);
  });

  it("a hostname in no zone of the account is a problem naming it, and the others still resolve", async () => {
    const { cloud } = withZone("notes.example");
    const r = await resolveDomainZones(cloud.api, ACCOUNT, { hostnames: ["app.notes.example", "app.elsewhere.example"], canonical: "app.notes.example" });
    expect(r.zones.map((z) => z.hostname)).toEqual(["app.notes.example"]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain("custom domain app.elsewhere.example");
    expect(r.problems[0]).toContain("Zone Read");
    expect(r.problems[0]).toContain("npm run cloudflare-setup");
  });

  it("a failed zone lookup throws naming the hostname", async () => {
    const { cloud } = withZone("notes.example");
    cloud.override.set(`GET /zones?name=app.notes.example&account.id=${ACCOUNT}`, { status: 500, body: { success: false, errors: [{ code: 1, message: "boom" }] } });
    await expect(resolveDomainZones(cloud.api, ACCOUNT, { hostnames: ["app.notes.example"], canonical: "app.notes.example" })).rejects.toThrow(/custom domain app\.notes\.example.*boom/);
  });
});

describe("domainPermissionProblems (opt-in zone permissions, DEC-0942)", () => {
  const zones = [{ hostname: "app.notes.example", zoneId: "zoneA", zoneName: "notes.example" }];
  const accountPolicy = FULL_POLICIES[0]!;

  it("a token with Zone Read and Zone Settings Read on all zones passes", async () => {
    const cloud = new FakeCloud();
    cloud.tokenPolicies = [accountPolicy, { id: "pz", effect: "allow", resources: { [`com.cloudflare.api.account.${ACCOUNT}`]: { "com.cloudflare.api.account.zone.*": "*" } }, permission_groups: [{ id: "a", name: "Zone Read" }, { id: "b", name: "Zone Settings Read" }] }];
    expect(await domainPermissionProblems(cloud.api, ACCOUNT, zones)).toEqual([]);
  });

  it("a token with only the account groups lacks both, named with the zone and the setup command", async () => {
    const cloud = new FakeCloud();
    cloud.tokenPolicies = [accountPolicy];
    const problems = await domainPermissionProblems(cloud.api, ACCOUNT, zones);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/lacks "Zone Read" and "Zone Settings Read" on zone notes\.example/);
    expect(problems[0]).toContain("npm run cloudflare-setup");
    expect(problems[0]).not.toContain(ACCOUNT);
  });

  it("a token scoped to another zone lacks them on this one; one problem per zone", async () => {
    const cloud = new FakeCloud();
    cloud.tokenPolicies = [accountPolicy, { id: "pz", effect: "allow", resources: { "com.cloudflare.api.account.zone.zoneB": "*" }, permission_groups: [{ id: "a", name: "Zone Read" }, { id: "b", name: "Zone Settings Write" }] }];
    const two = [...zones, { hostname: "www.notes.example", zoneId: "zoneA", zoneName: "notes.example" }, { hostname: "b.other.example", zoneId: "zoneB", zoneName: "other.example" }];
    const problems = await domainPermissionProblems(cloud.api, ACCOUNT, two);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("zone notes.example");
  });

  it("no zones, no reads; a token that cannot read its own policies is one problem", async () => {
    const cloud = new FakeCloud();
    expect(await domainPermissionProblems(cloud.api, ACCOUNT, [])).toEqual([]);
    expect(cloud.requests).toEqual([]);
    cloud.override.set(`GET /accounts/${ACCOUNT}/tokens/selftoken`, { status: 403, body: { success: false, errors: [{ code: 9109, message: "Unauthorized" }] } });
    expect((await domainPermissionProblems(cloud.api, ACCOUNT, zones))[0]).toMatch(/could not be checked/);
  });
});

describe("attached domains, other Workers' domains, detaching", () => {
  it("lists only the Worker's own domains; a hostname on another Worker is a problem naming that Worker", async () => {
    const { cloud, zone } = withZone("notes.example");
    for (const w of ["notes-prod", "other-prod"]) cloud.workers.set(w, { secrets: new Map(), enabled: true, previews: false, bindings: [] });
    cloud.attachDomain("app.notes.example", "notes-prod", zone.id);
    cloud.attachDomain("taken.notes.example", "other-prod", zone.id);
    expect((await attachedDomains(cloud.api, ACCOUNT, "notes-prod")).map((d) => d.hostname)).toEqual(["app.notes.example"]);
    const problems = await domainOwnerProblems(cloud.api, ACCOUNT, "notes-prod", ["app.notes.example", "taken.notes.example", "free.notes.example"]);
    expect(problems).toEqual([expect.stringContaining("custom domain taken.notes.example is attached to another Worker, other-prod")]);
  });

  it("detaches every domain of the Worker and nothing of another; a second run detaches nothing", async () => {
    const { cloud, zone } = withZone("notes.example");
    for (const w of ["notes-prod", "other-prod"]) cloud.workers.set(w, { secrets: new Map(), enabled: true, previews: false, bindings: [] });
    cloud.attachDomain("app.notes.example", "notes-prod", zone.id);
    cloud.attachDomain("www.notes.example", "notes-prod", zone.id);
    cloud.attachDomain("taken.notes.example", "other-prod", zone.id);
    expect((await detachDomains(cloud.api, ACCOUNT, "notes-prod")).sort()).toEqual(["app.notes.example", "www.notes.example"]);
    expect([...cloud.workerDomains.keys()]).toEqual(["taken.notes.example"]);
    expect(await detachDomains(cloud.api, ACCOUNT, "notes-prod")).toEqual([]);
  });

  it("a failed detach throws naming the hostname", async () => {
    const { cloud, zone } = withZone("notes.example");
    cloud.workers.set("notes-prod", { secrets: new Map(), enabled: true, previews: false, bindings: [] });
    const id = (cloud.attachDomain("app.notes.example", "notes-prod", zone.id).body as { result: { id: string } }).result.id;
    cloud.override.set(`DELETE /accounts/${ACCOUNT}/workers/domains/${id}`, { status: 500, body: { success: false, errors: [{ code: 1, message: "boom" }] } });
    await expect(detachDomains(cloud.api, ACCOUNT, "notes-prod")).rejects.toThrow(/app\.notes\.example.*boom/);
  });
});

describe("pageAlteringWarnings (PL-16, DEC-0945, DEC-0946)", () => {
  it("names the settings it reads: Rocket Loader, Email Address Obfuscation, Server-side Excludes, Mirage", () => {
    expect(ZONE_HTML_SETTINGS.map((s) => s.id)).toEqual(["rocket_loader", "email_obfuscation", "server_side_exclude", "mirage"]);
  });

  it("a zone with every feature off gives no warning", async () => {
    const { cloud, zone } = withZone("notes.example");
    expect(await pageAlteringWarnings(cloud.api, ACCOUNT, [{ hostname: "app.notes.example", zoneId: zone.id, zoneName: zone.name }])).toEqual([]);
  });

  it("each feature that is on is one warning naming the zone, the hostnames, what it does and the fix; nothing is changed", async () => {
    const { cloud, zone } = withZone("notes.example");
    zone.settings.set("rocket_loader", "on");
    zone.settings.set("email_obfuscation", "on");
    cloud.rumSites = [{ site_tag: "s1", auto_install: true, ruleset: { zone_tag: zone.id, enabled: true } }];
    const zones = [
      { hostname: "app.notes.example", zoneId: zone.id, zoneName: zone.name },
      { hostname: "www.notes.example", zoneId: zone.id, zoneName: zone.name },
    ];
    const warnings = await pageAlteringWarnings(cloud.api, ACCOUNT, zones);
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toMatch(/^zone notes\.example has Rocket Loader on, .* on app\.notes\.example, www\.notes\.example; .*turn it off .*Rocket Loader: off/);
    expect(warnings[1]).toMatch(/Email Address Obfuscation on/);
    expect(warnings[2]).toMatch(/Web Analytics with automatic setup, which injects a script into every page on app\.notes\.example, www\.notes\.example/);
    expect(cloud.requests.every((q) => q.startsWith("GET "))).toBe(true);
    expect(warnings.join("\n")).not.toContain(ACCOUNT);
  });

  it("a Web Analytics site of another zone, a disabled one, or one without automatic setup gives no warning", async () => {
    const { cloud, zone } = withZone("notes.example");
    cloud.rumSites = [
      { site_tag: "s1", auto_install: true, ruleset: { zone_tag: "other-zone", enabled: true } },
      { site_tag: "s2", auto_install: false, ruleset: { zone_tag: zone.id, enabled: true } },
      { site_tag: "s3", auto_install: true, ruleset: { zone_tag: zone.id, enabled: false } },
    ];
    expect(await pageAlteringWarnings(cloud.api, ACCOUNT, [{ hostname: "app.notes.example", zoneId: zone.id, zoneName: zone.name }])).toEqual([]);
  });

  it("a setting the zone does not have is skipped; refused settings are one warning saying what to check; a refused Web Analytics read is a warning", async () => {
    const { cloud, zone } = withZone("notes.example");
    zone.settings.delete("server_side_exclude");
    const refused = { status: 403, body: { success: false, errors: [{ code: 9109, message: "Unauthorized to access requested resource" }] } };
    cloud.override.set(`GET /zones/${zone.id}/settings/rocket_loader`, refused);
    cloud.override.set(`GET /zones/${zone.id}/settings/email_obfuscation`, refused);
    cloud.override.set(`GET /accounts/${ACCOUNT}/rum/site_info/list?per_page=100`, refused);
    const warnings = await pageAlteringWarnings(cloud.api, ACCOUNT, [{ hostname: "app.notes.example", zoneId: zone.id, zoneName: zone.name }]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/could not read these settings of zone notes\.example \(the token needs "Zone Settings Read" on it\): Rocket Loader, Email Address Obfuscation;/);
    expect(warnings[1]).toMatch(/could not check whether Web Analytics injects its script into the pages of zone notes\.example/);
  });

  it("no zones: no reads and no warning", async () => {
    const cloud = new FakeCloud();
    expect(await pageAlteringWarnings(cloud.api, ACCOUNT, [])).toEqual([]);
    expect(cloud.requests).toEqual([]);
  });
});
