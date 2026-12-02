/**
 * A Cloudflare stage's custom domains (PL-15, PL-16; DEC-0942…DEC-0946; cloudflare.md §2 "Custom
 * domains"). The stage's values file lists them (`framework.domains`, CFG); this module reads
 * what deploy needs from Cloudflare, with the user's token:
 *
 * - **Zones** (`resolveDomainZones`): each hostname's zone in the account, found by asking for its
 *   suffixes from the longest (`GET /zones?name=<suffix>&account.id=<account>`, "Zone Read"), so
 *   `www.app.example.co.uk` finds `example.co.uk`. A hostname with no zone is a preflight problem:
 *   Cloudflare attaches a Worker custom domain only in a zone of the account.
 * - **Token** (`domainPermissionProblems`): the token's own policies (`token-policies.ts`) must grant
 *   the opt-in zone groups (`DOMAIN_ZONE_GROUPS`, permissions.ts) on each zone. Attaching itself
 *   needs only "Workers Scripts Write" (Cloudflare's API reference, read 2026-12-02).
 * - **Owners** (`domainOwnerProblems`): a hostname attached to another Worker is refused, naming it,
 *   so a deploy never moves a domain away from another app (`GET …/workers/domains?hostname=`).
 * - **Attached** (`attachedDomains`) and **detach** (`detachDomains`): the stage Worker's custom
 *   domains, for the leftover listing and `remove`'s fallback after `sst remove`
 *   (`DELETE …/workers/domains/<id>`).
 * - **Page-altering zone features** (`pageAlteringWarnings`, PL-16, DEC-0945): the zone settings that
 *   rewrite the HTML the app serves (`ZONE_HTML_SETTINGS`) and Web Analytics' automatic injection
 *   for the zone, each reported as a warning with the fix; never changed (DEC-0946: warnings only).
 *   A read the token is refused, or that fails, is itself a warning; it never fails a deploy.
 * Messages name hostnames and zones, never the account ID or a token.
 */
import type { StageDomains } from "../../config/schema.js";
import { describeFailure, succeeded, type CloudflareApi } from "./api.js";
import { DOMAIN_ZONE_GROUPS, dashboardName } from "./permissions.js";
import { missingPermissions, tokenPolicies } from "./token-policies.js";
import type { WorkerDomain } from "./sst.js";

/** The stage's public origin with custom domains: the canonical hostname's (DEC-0944). */
export const canonicalOrigin = (domains: StageDomains): string => `https://${domains.canonical}`;

/** One hostname with the zone that holds it. */
export interface DomainZone extends WorkerDomain {
  readonly zoneName: string;
}

/** The suffixes of a hostname that could be a zone, longest first (at least two labels). */
export function zoneCandidates(hostname: string): string[] {
  const labels = hostname.split(".");
  const out: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) out.push(labels.slice(i).join("."));
  return out;
}

/** Each hostname's zone, or a problem naming the hostname. Reads only. */
export async function resolveDomainZones(api: CloudflareApi, accountId: string, domains: StageDomains): Promise<{ readonly zones: readonly DomainZone[]; readonly problems: readonly string[] }> {
  const zones: DomainZone[] = [];
  const problems: string[] = [];
  const known = new Map<string, { id: string; name: string } | null>();
  for (const hostname of domains.hostnames) {
    let found: { id: string; name: string } | undefined;
    for (const candidate of zoneCandidates(hostname)) {
      if (!known.has(candidate)) {
        const r = await api("GET", `/zones?name=${encodeURIComponent(candidate)}&account.id=${encodeURIComponent(accountId)}`);
        if (!succeeded(r)) throw new Error(`looking up the zone of custom domain ${hostname} failed: ${describeFailure(r)}`);
        const list = (r.body as { result?: { id?: unknown; name?: unknown }[] }).result ?? [];
        const zone = list.find((z) => z.name === candidate && typeof z.id === "string");
        known.set(candidate, zone ? { id: String(zone.id), name: candidate } : null);
      }
      const hit = known.get(candidate);
      if (hit) {
        found = hit;
        break;
      }
    }
    if (found) zones.push({ hostname, zoneId: found.id, zoneName: found.name });
    else
      problems.push(
        `custom domain ${hostname}: no zone of this Cloudflare account holds it, or the token cannot see that zone ("Zone Read"); add the domain's zone to the account, or give the token the zone permissions (run npm run cloudflare-setup for the link)`,
      );
  }
  return { zones, problems };
}

/** The opt-in zone groups the token lacks on each zone (DEC-0942), as preflight problems. */
export async function domainPermissionProblems(api: CloudflareApi, accountId: string, zones: readonly DomainZone[]): Promise<string[]> {
  if (zones.length === 0) return [];
  let policies;
  try {
    policies = await tokenPolicies(api, accountId);
  } catch {
    // A token that cannot read its own policies (a user token, DEC-0795) is not stopped here: the zone
    // lookup already needed Zone Read, and a refused zone-settings read is a warning (DEC-0945).
    return [];
  }
  const required = DOMAIN_ZONE_GROUPS.map((g) => ({ name: g.name, scope: "zone" as const, alsoSatisfiedBy: g.alsoSatisfiedBy }));
  const problems: string[] = [];
  const checked = new Set<string>();
  for (const z of zones) {
    if (checked.has(z.zoneId)) continue;
    checked.add(z.zoneId);
    const missing = missingPermissions(policies, required, accountId, z.zoneId);
    if (missing.length > 0) {
      problems.push(
        `CLOUDFLARE_API_TOKEN lacks ${missing.map((m) => `"${dashboardName({ id: "", name: m.name, scope: "zone" })}"`).join(" and ")} on zone ${z.zoneName}, which custom domains need (opt-in zone permissions); add them to the token in the dashboard, or run npm run cloudflare-setup for a link that makes a token with them`,
      );
    }
  }
  return problems;
}

/** A Worker custom domain as `GET …/workers/domains` lists it. */
export interface AttachedDomain {
  readonly id: string;
  readonly hostname: string;
  readonly service: string;
  readonly zoneId?: string;
}

async function listDomains(api: CloudflareApi, accountId: string, query: string, what: string): Promise<AttachedDomain[]> {
  const r = await api("GET", `/accounts/${accountId}/workers/domains?${query}`);
  if (!succeeded(r)) throw new Error(`listing ${what} failed: ${describeFailure(r)}`);
  const list = (r.body as { result?: { id?: unknown; hostname?: unknown; service?: unknown; zone_id?: unknown }[] }).result ?? [];
  return list
    .filter((d) => typeof d.id === "string" && typeof d.hostname === "string")
    .map((d) => ({ id: String(d.id), hostname: String(d.hostname), service: String(d.service ?? ""), ...(typeof d.zone_id === "string" ? { zoneId: d.zone_id } : {}) }));
}

/** The custom domains attached to the Worker `service`. */
export async function attachedDomains(api: CloudflareApi, accountId: string, service: string): Promise<AttachedDomain[]> {
  return (await listDomains(api, accountId, `service=${encodeURIComponent(service)}`, `the custom domains of Worker ${service}`)).filter((d) => d.service === service);
}

/** Hostnames already attached to a Worker other than `service`, as preflight problems. */
export async function domainOwnerProblems(api: CloudflareApi, accountId: string, service: string, hostnames: readonly string[]): Promise<string[]> {
  const problems: string[] = [];
  for (const hostname of hostnames) {
    const owners = (await listDomains(api, accountId, `hostname=${encodeURIComponent(hostname)}`, `the Worker of custom domain ${hostname}`)).filter((d) => d.hostname === hostname && d.service !== service);
    for (const o of owners) problems.push(`custom domain ${hostname} is attached to another Worker, ${o.service}; detach it there first (a deploy never moves a domain away from another Worker)`);
  }
  return problems;
}

/** Detaches every custom domain of the Worker `service`; returns the hostnames detached. */
export async function detachDomains(api: CloudflareApi, accountId: string, service: string): Promise<string[]> {
  const detached: string[] = [];
  for (const d of await attachedDomains(api, accountId, service)) {
    const r = await api("DELETE", `/accounts/${accountId}/workers/domains/${d.id}`);
    if (!succeeded(r) && r.status !== 404) throw new Error(`detaching custom domain ${d.hostname} from Worker ${service} failed: ${describeFailure(r)}`);
    detached.push(d.hostname);
  }
  return detached;
}

/**
 * The zone settings that change the HTML a page serves (DEC-0945): each is "on" or "off" at
 * `GET /zones/<zone>/settings/<id>` ("Zone Settings Read"); a setting the zone does not have (an
 * error other than a refusal) is skipped. `fix` is where the owner turns it off.
 */
export const ZONE_HTML_SETTINGS: readonly { readonly id: string; readonly label: string; readonly effect: string; readonly fix: string }[] = Object.freeze([
  { id: "rocket_loader", label: "Rocket Loader", effect: "rewrites the page's script tags and loads them itself, which a content security policy blocks and which can change script order", fix: "Speed, Optimization, Content Optimization, Rocket Loader: off" },
  { id: "email_obfuscation", label: "Email Address Obfuscation", effect: "rewrites email addresses in the page and injects a script to decode them", fix: "Scrape Shield, Email Address Obfuscation: off" },
  { id: "server_side_exclude", label: "Server-side Excludes", effect: "removes the parts of the page marked for exclusion for some visitors", fix: "Scrape Shield, Server-side Excludes: off" },
  { id: "mirage", label: "Mirage", effect: "rewrites the page's image tags and injects a script", fix: "Speed, Optimization, Image Optimization, Mirage: off" },
]);

const WEB_ANALYTICS_FIX = "Analytics & Logs, Web Analytics, the site, Manage site: turn automatic setup off (or Enable with JS Snippet installation)";

/**
 * Warnings for each page-altering feature on the zones of `zones` (PL-16, DEC-0945): one line per
 * feature and zone, naming the hostnames it affects, what it does and the fix. Reads only; never fails.
 */
export async function pageAlteringWarnings(api: CloudflareApi, accountId: string, zones: readonly DomainZone[]): Promise<string[]> {
  const warnings: string[] = [];
  const byZone = new Map<string, { name: string; hostnames: string[] }>();
  for (const z of zones) {
    const entry = byZone.get(z.zoneId) ?? { name: z.zoneName, hostnames: [] };
    entry.hostnames.push(z.hostname);
    byZone.set(z.zoneId, entry);
  }
  for (const [zoneId, { name, hostnames }] of byZone) {
    const on = hostnames.join(", ");
    const refused: string[] = [];
    for (const s of ZONE_HTML_SETTINGS) {
      let r;
      try {
        r = await api("GET", `/zones/${zoneId}/settings/${s.id}`);
      } catch (error) {
        refused.push(`${s.label} (${error instanceof Error ? error.message : String(error)})`);
        continue;
      }
      if (succeeded(r)) {
        if ((r.body as { result?: { value?: unknown } }).result?.value === "on")
          warnings.push(`zone ${name} has ${s.label} on, which ${s.effect} on ${on}; to serve the app's pages unchanged, turn it off in the dashboard (zone ${name}, ${s.fix})`);
      } else if (r.status === 401 || r.status === 403) refused.push(s.label);
      // Any other answer: the zone has no such setting (a retired one, or not on its plan).
    }
    if (refused.length > 0)
      warnings.push(`could not read these settings of zone ${name} (the token needs "Zone Settings Read" on it): ${refused.join(", ")}; check in the dashboard that none of them is on, since each changes the pages served on ${on}`);
  }
  // Web Analytics: a site with automatic setup injects its script into every HTML page of the zone.
  if (byZone.size > 0) {
    let r;
    try {
      r = await api("GET", `/accounts/${accountId}/rum/site_info/list?per_page=100`);
    } catch {
      r = undefined;
    }
    if (r && succeeded(r)) {
      const sites = (r.body as { result?: { auto_install?: unknown; ruleset?: { zone_tag?: unknown; enabled?: unknown } }[] }).result ?? [];
      for (const [zoneId, { name, hostnames }] of byZone) {
        if (sites.some((site) => site.auto_install === true && site.ruleset?.zone_tag === zoneId && site.ruleset?.enabled !== false))
          warnings.push(`zone ${name} has Web Analytics with automatic setup, which injects a script into every page on ${hostnames.join(", ")} (a content security policy blocks it); turn it off in the dashboard (${WEB_ANALYTICS_FIX})`);
      }
    } else {
      warnings.push(`could not check whether Web Analytics injects its script into the pages of zone${byZone.size === 1 ? "" : "s"} ${[...byZone.values()].map((z) => z.name).join(", ")}${r ? ` (${describeFailure(r)})` : ""}; check in the dashboard (${WEB_ANALYTICS_FIX})`);
    }
  }
  return warnings;
}
