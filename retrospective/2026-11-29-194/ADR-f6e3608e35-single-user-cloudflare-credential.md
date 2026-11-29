# ADR: One user-supplied Cloudflare credential, read from the environment then a home-directory file, never modified by the framework

- **ID**: ADR-f6e3608e35
- **Status**: Draft (not yet adopted to docs/adr/)
- **Date**: 2026-11-29
- **Source retrospective**: ../2026-11-29-194.md
- **PRs covered**: #180, #189, #190, #193

## Context

The owner tried to build a real app and found starting far too hard. Through 0.2.0-rc01, Cloudflare setup required a short-lived "bootstrap" token, created from a deep link. That token minted a scoped "everyday" token and then deleted itself, and the user then had to manage `.env.cloudflare`. The owner wanted to paste one key and have everything set up.

Two facts constrained the design:
- **No agent-writable secret store.** Claude Code has no secret store an agent can write and later sessions can read. Cloud environments offer plain environment variables, plus "network secrets" that only the UI can create.
- **The old setup would have destroyed a token.** A read-only check of the owner's real setup found that it would have treated the owner's broad, non-expiring admin token as the self-deleting bootstrap token and deleted it.

## Decision

The framework reads a single Cloudflare API token and account ID from CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, falling back to ~/.secrets/cloudflare (overridable by CLOUDFLARE_SECRETS_FILE), and never writes, rolls or deletes that token.

- **Precedence:** environment variables win per setting. Setup reports which source it used, never the value.
- **One template:** when nothing is found, setup prints the same two-line template (`CLOUDFLARE_API_TOKEN=`, `CLOUDFLARE_ACCOUNT_ID=`) for both the file and the session's environment variables, plus a pre-filled token link.
- **Permission check:** a token with more permissions than needed is accepted silently. A token missing permissions gets the exact list and the link.
- **Group-readable file:** a secrets file readable by group or others gets a warning, never a failure.
- **Framework-made tokens:** the framework manages only tokens it created itself, such as `prototype-r2-signing`.
- **No compatibility layer:** `.env.cloudflare` and `CLOUDFLARE_BOOTSTRAP_TOKEN` are no longer read, and a notice says to move them.

Recorded in the repository as DEC-0795…0801, with the setup lock in DEC-0811 and DEC-0819.

## Alternatives considered

- **Bootstrap token that mints a scoped token and deletes itself** (the old flow). Rejected: it was the main source of friction, and run against a broad user token it would delete that token.
- **A Claude-account secret store.** Rejected: none exists that an agent can write. Network secrets are UI-only, and the value never reaches the session.
- **GitHub Actions secrets only** (push to deploy). Rejected as the sole mechanism: sessions could not run `wrangler` or setup directly. It stays possible for CI.
- **A repo-relative `.secrets/` file.** Rejected: worktrees and other sessions would not see it, and it risks being committed.

## Consequences

- **Easier:** startup is one token in one of two places. Every session and worktree on a machine shares it. Cloud sessions use environment variables.
- **Accepted:** every project of a Linux user shares one Cloudflare credential, by the owner's design. The token is often far broader than the framework needs, and the framework deliberately does not complain.
- **Harder:** the framework can no longer guarantee least privilege. Account-wide setup must be safe against concurrent runs, which needed the D1-backed setup lock (DEC-0811, DEC-0819).
- **Live-pass changes:** the live-pass runner must point every command at its own `CLOUDFLARE_SECRETS_FILE`, so the machine's real file is never read (DEC-0813).

## References

- [`../2026-11-29-194.md`](../2026-11-29-194.md): the source retrospective (Phases 1, 2 and 6).
- [`./SKILL-SPEC-1dbc80bc27-independent-review-merge-loop.md`](./SKILL-SPEC-1dbc80bc27-independent-review-merge-loop.md): the review loop that hardened the lock and the live-pass checks.
- PRs: #180 (one-token setup), #189 (setup lock, OAuth lookup by ID), #190 (live pass), #193 (lock on all setup paths).
- Code: `packages/framework/src/provision/cloudflare/token-sources.ts`, `setup-lock.ts`, `cloudflare-setup.ts`.
