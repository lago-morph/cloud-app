/**
 * A local npm registry for the framework package (E2E-020, DEC-0816; first written for the retired
 * E2E-019, DEC-0767). It serves `@lago-morph/prototype-framework` releases so that `npm view` and
 * `npm install` of a build that is not published behave as they will once it is:
 * - local tarballs (the packed build), served from here;
 * - published manifests (read from the public registry with `npm view`), whose tarball URLs stay
 *   the public registry's, and made-up manifests with no tarball, for lookups only;
 * - dist-tags that the test sets and may change between steps (`setDistTags`).
 * An app points the scope at it with `.npmrc` (`@lago-morph:registry=<url>`); every other package
 * still comes from the public registry. `version-check` reads `<registry><package>/<tag>` from
 * `npm_config_registry`, which this serves too.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { basename } from "node:path";

export const FRAMEWORK_PACKAGE = "@lago-morph/prototype-framework";

export interface LocalRegistry {
  readonly url: string;
  /** Replaces the dist-tags served from now on. Every tag must name a version the registry has. */
  setDistTags(tags: Readonly<Record<string, string>>): void;
  close(): Promise<void>;
}

/** The package.json inside a tarball. */
function manifestOf(tarball: string): Record<string, unknown> {
  // Synchronous: tar reads no standard input, which `run` would write to (EPIPE).
  return JSON.parse(execFileSync("tar", ["xzOf", tarball, "package/package.json"], { encoding: "utf8" })) as Record<string, unknown>;
}

export async function startLocalRegistry(options: {
  /** Packed framework tarballs, served from here. */
  readonly tarballs: readonly string[];
  /** Published framework manifests (`npm view <package>@<version> --json`), served as they are. */
  readonly published?: readonly Record<string, unknown>[];
  readonly distTags: Readonly<Record<string, string>>;
}): Promise<LocalRegistry> {
  const files = new Map<string, Buffer>();
  const versions: Record<string, Record<string, unknown>> = {};
  let distTags: Record<string, string> = {};
  const json = (res: import("node:http").ServerResponse, status: number, body: unknown): void => {
    // No caching: the tests change the dist-tags between npm runs.
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
    if (path === `/${FRAMEWORK_PACKAGE}`) return json(res, 200, { name: FRAMEWORK_PACKAGE, "dist-tags": distTags, versions });
    if (path.startsWith(`/${FRAMEWORK_PACKAGE}/`)) {
      const spec = path.slice(FRAMEWORK_PACKAGE.length + 2);
      const one = versions[distTags[spec] ?? spec];
      return one === undefined ? json(res, 404, { error: "not found" }) : json(res, 200, one);
    }
    const file = files.get(basename(path));
    if (path.startsWith("/-/") && file !== undefined) {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      return res.end(file);
    }
    json(res, 404, { error: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
  for (const manifest of options.published ?? []) {
    const version = String(manifest.version);
    versions[version] = { ...manifest, name: FRAMEWORK_PACKAGE, version, _id: `${FRAMEWORK_PACKAGE}@${version}` };
  }
  for (const tarball of options.tarballs) {
    const bytes = readFileSync(tarball);
    const manifest = manifestOf(tarball);
    if (manifest.name !== FRAMEWORK_PACKAGE) throw new Error(`${tarball} is not ${FRAMEWORK_PACKAGE}`);
    const version = String(manifest.version);
    files.set(basename(tarball), bytes);
    versions[version] = {
      ...manifest,
      _id: `${FRAMEWORK_PACKAGE}@${version}`,
      dist: {
        tarball: `${url}-/${basename(tarball)}`,
        shasum: createHash("sha1").update(bytes).digest("hex"),
        integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
      },
    };
  }
  const setDistTags = (tags: Readonly<Record<string, string>>): void => {
    for (const [tag, version] of Object.entries(tags)) if (versions[version] === undefined) throw new Error(`dist-tag ${tag}: the registry has no ${version}`);
    distTags = { ...tags };
  };
  setDistTags(options.distTags);
  return { url, setDistTags, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
