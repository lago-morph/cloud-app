# ADR: Test-only services run from pinned Docker images, not host installs

- **ID**: ADR-e0aa3ddf61
- **Status**: Draft (not yet adopted to docs/adr/)
- **Date**: 2026-11-29
- **Source retrospective**: ../2026-11-29-194.md
- **PRs covered**: #182, #191

## Context

The auth tests need an OAuth2/OIDC server, `navikt/mock-oauth2-server`, a Kotlin program. CI already ran it as a Docker service, `ghcr.io/navikt/mock-oauth2-server:6.1.4`, pinned by digest. Locally, though, `tests/support/mock-oauth2/launcher.ts` ran it on Java 21, with a classpath that Maven resolved and cached under the home directory. PR #177 had just fixed a race in that cache.

The sandbox host had no Java or Maven. The owner said they did not want to install and manage Java and Maven on hosts shared by many sessions. More broadly, every host software install needs their approval.

## Decision

Test-only services such as mock-oauth2-server run from a digest-pinned Docker image started by the test harness, both locally and in CI, instead of being installed on the host.

- **When it starts:** when `MOCK_OAUTH2_URL` is unset, the launcher starts the pinned image with `docker run --rm` on a Docker-chosen port on 127.0.0.1.
- **One per run:** since #191 there is one container per test run, through Vitest and Playwright global setup.
- **Cleanup:** the container is removed on teardown and on exit, SIGINT, SIGTERM and SIGHUP.
- **No Docker:** the launcher fails with a clear "install or start Docker, or set `MOCK_OAUTH2_URL`".
- **One pin:** a single source of truth for the image and digest is shared with `ci.yml` and `release.yml`, and enforced by a unit test.
- **Helpers:** `npm run docker:start` and `docker:stop` manage a long-lived local container.
- **What was removed:** the Java/Maven path, `pom.xml` and its tests.

Recorded as DEC-0805, DEC-0814 and DEC-0815.

## Alternatives considered

- **Keep the Java/Maven launcher and install Java 21 and Maven on hosts.** Rejected: it's host software the owner would have to manage on every shared machine, and it differed from CI.
- **Support both, Docker preferred and Java as fallback.** Rejected: two paths to test and maintain. The classpath-race code was the most complex part.
- **One container per test file** (#182's first form). Superseded by one per run (#191): faster, and never more than one container.

## Consequences

- **Easier:**
  - local runs match CI;
  - nothing to install but Docker, which these hosts already have;
  - parallel runs are isolated by unique names and ports.
- **Accepted:** Docker becomes a requirement for the auth test suites on developer machines.
- **Harder:** the release workflow's explicit mock-oauth2 step can't be rehearsed without a real tag. Its first live test is the next release run.
- **Follow-on:** Chromium's system libraries for browser tests were a separate host install, done only after the owner's explicit approval. A Playwright Docker image would be the consistent next step, if wanted.

## References

- [`../2026-11-29-194.md`](../2026-11-29-194.md): the source retrospective (Phase 3).
- [`./ADR-f6e3608e35-single-user-cloudflare-credential.md`](./ADR-f6e3608e35-single-user-cloudflare-credential.md): the other host-level decision this session.
- PRs: #182 (Docker launcher, DEC-0805), #191 (shared container, `docker:start`, release step, DEC-0814 and DEC-0815).
- Code: `tests/support/mock-oauth2/launcher.ts`, `tests/support/mock-oauth2/global-setup.ts`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`.
