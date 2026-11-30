# T-21 Proxy environment (NODE_USE_ENV_PROXY) for cloud commands

- **Topic ID:** T-21
- **Source IDs:** SRC-09 (F9), SRC-13 (F13), SRC-52 (F52 step 4), SRC-53 (F53)
- **Framework area:** setup/CLI
- **Related topics:** T-20 (cloud commands), T-24 (warning noise), T-26 (fresh-checkout setup)

## Merged content

Primary:
- "`cloudflare-setup` needs `NODE_USE_ENV_PROXY=1` in this sandbox, and says so clearly." First
  run: `cloudflare-setup failed: HTTPS_PROXY is set, but this process was not started with
  NODE_USE_ENV_PROXY=1, so Node's fetch would bypass the proxy: run the command again with
  NODE_USE_ENV_PROXY=1 in its environment`. The rerun printed an `[UNDICI-EHPA] Warning:
  EnvHttpProxyAgent is experimental` twice (npm and the CLI) — noise. "Could the CLI set this up
  itself when it sees HTTPS_PROXY, instead of asking for it on every cloud command?" (SRC-09)
- During the migration checker a wrangler banner leaked: `▲ [WARNING] Proxy environment
  variables detected. We'll use your proxy for fetch requests.` — "harmless but looks like a
  warning about my code" (SRC-13).
- Fresh checkout, step 4: cloud commands need `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` in
  the environment settings "and `NODE_USE_ENV_PROXY=1` behind the sandbox proxy (F9). Every cloud
  command, every time." Nothing documented covers "the proxy variable for development". (SRC-52)
- F53's readiness check: "for cloud commands, are `CLOUDFLARE_API_TOKEN` /
  `CLOUDFLARE_ACCOUNT_ID` set (presence only, never print values) and is `NODE_USE_ENV_PROXY=1`
  needed behind a proxy" (SRC-53).

## Forced compromise (illustrative example)

- Every cloud command is run with `NODE_USE_ENV_PROXY=1` in its environment (SRC-09, SRC-52).

## Questions and assumptions

None.
