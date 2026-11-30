# P-18 Cloud commands behind a proxy

- **Pair ID:** P-18
- **Trace:** T-21; SRC-09 (F9), SRC-13 (F13), SRC-52 (F52 step 4), SRC-53 (F53)
- **Framework area:** setup/CLI

## Problem statement

Behind an HTTPS proxy, every cloud command must be started with `NODE_USE_ENV_PROXY=1`, "every
command, every time" (SRC-09, SRC-52). The command detects the case and says so clearly, rather
than letting requests bypass the proxy (SRC-09), but the user has to repeat the setting by hand,
nothing in the development docs mentions it (SRC-52), and with it set the output gains proxy
warnings (SRC-09, SRC-13). The owner's readiness design checks whether the variable is needed
(SRC-53).

## Requirement-level improvements

1. When the environment declares an HTTPS proxy, the framework's cloud commands use it without the
   user setting anything extra per command.
2. Network requests from framework commands never silently bypass a declared proxy (the guarantee
   the current check gives).

## Justification

Corporate networks, CI runners and agent sandboxes commonly route traffic through a proxy; any app
built there pays this cost on every cloud command (SRC-52). The builder asked directly whether the
CLI could set this up itself when it sees the proxy variable (SRC-09). Requirement 2 keeps the
reason the current check exists. The output noise is in P-17.

No conflict with a framework guarantee.

## Questions and assumptions

None.
