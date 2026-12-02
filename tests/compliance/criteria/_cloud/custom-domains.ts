/**
 * Helpers of the custom-domain cloud tests (CF-AC-004, E2E-081; DEC-0947): give a criterion's
 * `test-` stage custom domains in the operator's test zone (`test-zone.ts`), deploy it, and read
 * what Cloudflare holds. Reads only through the API (Workers Scripts and the opt-in zone groups);
 * the tests never change a zone setting.
 */
import { CLOUD_WAITS, createClient, waitFor, type ComplianceClient } from "../../harness/index.js";
import type { CloudStage, CommandResult } from "../prov/support/stage.js";
import { tail } from "../prov/support/stage.js";
import { accountId, cfOk } from "./api.js";

/** Writes `framework.domains` into the copy's test values file (`config/cloudflare/test.json`), keeping its values. */
export async function declareDomains(stage: CloudStage, hostnames: readonly string[], canonical: string): Promise<void> {
  const file = "config/cloudflare/test.json";
  const config = JSON.parse(await stage.copy.read(file)) as { values: unknown; framework: Record<string, unknown> };
  config.framework = { ...config.framework, domains: { hostnames: [...hostnames], canonical } };
  await stage.copy.write(file, `${JSON.stringify(config, null, 2)}\n`);
}

/** The `public origin:` line of deploy's output (a custom domain's or workers.dev). */
export function printedOrigin(output: string): string | undefined {
  return /public origin: (https:\/\/[a-z0-9.-]+)/.exec(output)?.[1];
}

/** The `custom domains:` line of deploy's output, as a list. */
export function printedDomains(output: string): string[] | undefined {
  return /custom domains: ([^\n]+)/.exec(output)?.[1]?.split(", ").map((s) => s.trim());
}

/** Deploys, setting the declared secrets when the first deploy names them (as `deployReady` does), and asserts success. */
export async function deployWithSecrets(stage: CloudStage, secrets: Readonly<Record<string, string>>): Promise<CommandResult> {
  let r = await stage.deploy();
  if (r.status !== 0 && Object.keys(secrets).some((n) => r.output.includes(n))) {
    for (const [name, value] of Object.entries(secrets)) {
      const s = await stage.setSecret(name, value);
      if (s.status !== 0) throw new Error(`secrets set ${name} failed:\n${tail(s.output)}`);
    }
    r = await stage.deploy();
  }
  if (r.status !== 0) throw new Error(`deploy of ${stage.stage} failed with status ${String(r.status)}:\n${tail(r.output)}`);
  return r;
}

/** The hostnames Cloudflare has attached to the stage's Worker. */
export async function attachedHostnames(stage: CloudStage): Promise<string[]> {
  const worker = `${stage.app}-${stage.stage}`;
  const list = await cfOk<{ hostname: string; service: string }[]>(`the custom domains of ${worker}`, "GET", `/accounts/${accountId()}/workers/domains?service=${encodeURIComponent(worker)}`);
  return list.filter((d) => d.service === worker).map((d) => d.hostname).sort();
}

/** The stage's `workers.dev` origin, from the account's subdomain. */
export async function workersDevOrigin(stage: CloudStage): Promise<string> {
  const { subdomain } = await cfOk<{ subdomain: string }>("the account's workers.dev subdomain", "GET", `/accounts/${accountId()}/workers/subdomain`);
  return `https://${stage.app}-${stage.stage}.${subdomain}.workers.dev`;
}

/** A client of `origin` once the app answers there (a new custom domain's certificate takes a while). */
export async function answeringAt(origin: string): Promise<ComplianceClient> {
  const c = createClient({ baseUrl: origin });
  await waitFor(
    async () => {
      try {
        return (await c.get("/api/__framework/health")).status === 204 ? true : undefined;
      } catch {
        return undefined;
      }
    },
    { what: `the app answering at ${origin}`, timeoutMs: Math.max(CLOUD_WAITS.routeToggleMs, 10 * 60_000), intervalMs: 5_000 },
  );
  return c;
}

/**
 * The zone's page-altering settings, read the way deploy reads them (PL-16, DEC-0945): `read` names
 * those the zone answered for, `on` those that are on.
 */
export async function zoneSettingsOn(zone: string, ids: readonly string[]): Promise<{ readonly read: string[]; readonly on: string[] }> {
  const zones = await cfOk<{ id: string; name: string }[]>(`zone ${zone}`, "GET", `/zones?name=${encodeURIComponent(zone)}&account.id=${accountId()}`);
  const z = zones.find((x) => x.name === zone);
  if (z === undefined) throw new Error(`the test zone ${zone} is not a zone of the test account`);
  const on: string[] = [];
  const read: string[] = [];
  for (const id of ids) {
    try {
      const s = await cfOk<{ value?: unknown }>(`zone setting ${id}`, "GET", `/zones/${z.id}/settings/${id}`);
      read.push(id);
      if (s.value === "on") on.push(id);
    } catch {
      // a setting the zone does not have, as deploy skips it
    }
  }
  return { read, on };
}
