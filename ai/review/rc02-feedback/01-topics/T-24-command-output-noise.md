# T-24 Noise in install and command output

- **Topic ID:** T-24
- **Source IDs:** SRC-05 (F5), SRC-09 (F9), SRC-13 (F13)
- **Framework area:** setup/CLI
- **Related topics:** T-21 (proxy), T-14 (`verify`)

## Merged content

Primary:
- "Deprecation warnings during install: `@esbuild-kit/esm-loader@2.6.5: Merged into tsx` and
  `@esbuild-kit/core-utils`. Probably transitive via drizzle-kit. Cosmetic." (SRC-05)
- The `cloudflare-setup` rerun "printed an `[UNDICI-EHPA] Warning: EnvHttpProxyAgent is
  experimental` twice (once for npm, once for the CLI) — noise." (SRC-09)
- "One stray wrangler banner leaked into the output during the migration checker (`▲ [WARNING]
  Proxy environment variables detected. We'll use your proxy for fetch requests.`) — harmless but
  looks like a warning about my code." (SRC-13)

## Forced compromise (illustrative example)

None recorded in the sources (the items are described as cosmetic or harmless).

## Questions and assumptions

None.
