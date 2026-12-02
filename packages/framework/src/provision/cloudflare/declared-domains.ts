/**
 * The custom domains an app declares on Cloudflare (DEC-0942): every hostname in the
 * `framework.domains` of its stage values files `config/cloudflare/*.json`, each once, in file-name
 * order. `cloudflare-setup` asks for the opt-in zone permissions only when there is one. A file that
 * is not a valid values file is skipped here: the build of its stage names the problem.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseStageConfig } from "../../config/schema.js";

export function declaredDomainHostnames(appDir: string): string[] {
  const dir = join(appDir, "config", "cloudflare");
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const hostnames: string[] = [];
  for (const f of files) {
    try {
      const domains = parseStageConfig(readFileSync(join(dir, f), "utf8"), `config/cloudflare/${f}`).framework.domains;
      for (const h of domains?.hostnames ?? []) if (!hostnames.includes(h)) hostnames.push(h);
    } catch {
      // not a valid values file: its stage's build reports it
    }
  }
  return hostnames;
}
