# T-26 Fresh-checkout readiness and development setup

- **Topic ID:** T-26
- **Source IDs:** SRC-06 (F6), SRC-52 (F52), SRC-53 (F53)
- **Framework area:** setup/CLI
- **Related topics:** T-05 (local app secrets), T-16 (browser), T-21 (proxy), T-23 (Node pin)

## Merged content

Primary:
- Local setup wrote `.dev.vars` automatically at creation; "Need to verify `.dev.vars` is
  gitignored before committing." (SRC-06)
- F52 "Nobody does, automatically: a fresh checkout of a framework app is not runnable, and
  nothing says what to run." What the repo ships: no hooks (the starter's
  `app/.claude/settings.json` holds only permission deny rules for Cloudflare secrets); no
  `CLAUDE.md`, `AGENTS.md`, agent definitions or `.mcp.json`; the framework skill loads only under
  `app/`, and its first-session step `npm run version-check` is "explicitly skipped 'if the app is
  not installed yet (no `node_modules`)'. It never says *how* to get from a bare checkout to a
  working one."; `package.json` has no `postinstall`/`prepare`. A developer or agent must know,
  unprompted: (1) `cd app && npm ci` (installs the framework, **wrangler** "as a framework
  dependency, not declared by the app", vite, vitest, `@playwright/test` 1.64.1; `EBADENGINE`
  expected); (2) recreate git-ignored local secrets (app-declared secrets are not generated);
  (3) get a browser the pinned Playwright accepts; (4) cloud credentials and `NODE_USE_ENV_PROXY=1`
  for cloud commands; (5) for this app, `node scripts/feed-server.mjs` for local mode. "What's
  documented today is scattered: HANDOFF.md §7 has steps 1 and 5; README mentions step 3's
  variable; nothing covers step 2 or the proxy variable for development. I learned each of these
  by failing." Suggestions: (a) an
  idempotent `npm run setup` (or `prototype-framework setup-local`): install check, every declared
  secret generated into `.dev.vars` when missing, browser check with a clear fix; (b) the skill's
  "first step of every session" should start with "if `node_modules` is missing, run …" instead of
  "skip the check"; (c) optionally a SessionStart hook in the template's `.claude/settings.json`
  that runs that setup; (d) declare `wrangler` as a direct dev dependency, or say in the skill
  that it comes through the framework, "since troubleshooting.md tells people to run `npx wrangler
  …`". Outstanding app task (agreed to consider, not done): `app/scripts/setup-dev.sh`, a
  "Developer setup" README section, and optionally a SessionStart hook, which "needs the owner's
  approval, because it runs on every session start and costs the install time". (SRC-52)
- F53 (owner's chosen solution; supersedes F52 suggestions (a)–(c) and the outstanding-task
  design): "a read-only readiness check at session start, and setup only on explicit request."
  "A fix is planned for the next rc."
  1. A SessionStart hook that only assesses: `node_modules` installed and matching the lockfile;
     Node version compatible; framework and app declared local secrets present in `.dev.vars`; a
     browser the pinned Playwright can launch (or `PW_CHROMIUM_EXECUTABLE`); for cloud commands,
     `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` presence and whether `NODE_USE_ENV_PROXY=1`
     is needed; for this app's local mode, whether the feed server can start. It writes no
     files, installs nothing, touches no settings, makes no network changes; if anything is
     missing it warns that the environment cannot support development until set up, lists what's
     missing and says how to ask for setup.
  2. A setup procedure in the skill, run only when the user explicitly and unambiguously asks
     (e.g. "run the development setup"): `npm ci`, generate missing local secrets into
     `.dev.vars`, resolve the browser question.
  3. "Permission to set up is never inferred." Build, test, run, deploy or "continue development"
     is not permission; the agent stops, repeats the warning and asks. Reason: in a shared
     environment setup can disturb existing state (global npm/Node tooling, a shared browser
     install, `~/.secrets`, user-level settings, other projects' `.dev.vars`).
  4. Scope discipline: confine writes to the app directory (`node_modules`, `.dev.vars`); never
     change global npm config, global packages, user-level Claude/Cloudflare settings or shared
     browser installs "without naming each such change and getting a separate yes".
  Why better than F52's (c): an auto-running installer hook "would pay the install cost on every
  session and, worse, mutate a shared environment without anyone deciding to." Status for this
  app: not implemented; "the owner does not want interim problems before then." (SRC-53)

## Forced compromise (illustrative example)

- Each step to make a fresh checkout runnable was "learned … by failing" (SRC-52). The F52
  outstanding-task plan (`setup-dev.sh`) was superseded by F53; F53's design is "not
  implemented" for this app and stays "Outstanding until the owner asks for it"; "The
  framework's next rc is expected to address this" (SRC-52, SRC-53).

## Questions and assumptions

None.
