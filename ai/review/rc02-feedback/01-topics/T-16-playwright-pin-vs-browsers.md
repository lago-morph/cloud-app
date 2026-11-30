# T-16 Pinned Playwright vs preinstalled browsers

- **Topic ID:** T-16
- **Source IDs:** SRC-30 (F30), SRC-45 (F45), SRC-48 (F48), SRC-52 (F52 step 3), SRC-53 (F53), SRC-64 (FF retrospective item 10)
- **Framework area:** testing/tooling
- **Related topics:** T-19 (black-box testers can't reuse the framework's setup), T-26 (fresh-checkout setup)

## Merged content

Primary:
- "The pinned `@playwright/test` 1.64.1 wants a Chromium build that isn't installed, and the
  skill's answer is 'install it'." `browserType.launch: Executable doesn't exist at
  /opt/pw-browsers/chromium_headless_shell-1255/...` (the sandbox has build 1243). testing/e2e.md
  says `npm exec --no -- playwright install chromium` "once, when the user agrees". Told not to
  install browsers, the builder added an optional `PW_CHROMIUM_EXECUTABLE` to the e2e-ui project's
  `launchOptions` in `playwright.config.ts`. "That's a gate-file change; it doesn't run fewer
  tests. Suggest the template read such an env var itself, since pinned Playwright versions will
  often disagree with preinstalled browsers." (SRC-30)
- Two Playwrights in one sandbox: the app's pinned 1.64.1 and a global `playwright` 1.63.0 that
  launches the preinstalled Chromium; the global one works only from CommonJS (`import` fails with
  `ERR_MODULE_NOT_FOUND`, ESM ignores `NODE_PATH`). "Not the framework's fault, but the
  framework's testing story (pinned Playwright, its own runner config) can't be reused by a
  black-box tester, so the kit ships its own small CommonJS harness." (SRC-45)
- A pinned `@playwright/test@1.63.0` in a scratch folder works with the preinstalled browsers
  (`PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`, revision 1243). "The framework template pins
  1.64.1, so its own e2e config cannot use these browsers without `executablePath`; matching the
  template's Playwright pin to commonly preinstalled builds, or documenting the override, would
  remove a class of setup friction." (SRC-48)
- Fresh checkout, step 3: 1.64.1 wants Chromium build 1255, cloud sandboxes ship 1243. Options:
  `PW_CHROMIUM_EXECUTABLE=… npm run test:e2e:ui`, or `npx playwright install chromium`, "which the
  skill only allows 'when the user agrees' and the sandbox discourages. `npm run verify` itself
  needs no browser, so this only bites on the e2e-ui step." (SRC-52)
- F53's readiness check includes "does a browser the pinned Playwright can launch exist (or is
  `PW_CHROMIUM_EXECUTABLE` set)", and the setup procedure "resolve[s] the browser question"; the
  setup must not change "shared browser installs without naming each such change and getting a
  separate yes" (SRC-53).
- Retrospective item 10: "the pinned Playwright didn't match the sandbox's browsers, and the
  skill's remedy is to install browsers." (SRC-64)

## Forced compromise (illustrative example)

- A `PW_CHROMIUM_EXECUTABLE` override added to the template's gate file `playwright.config.ts`
  (SRC-30).

## Questions and assumptions

None.
