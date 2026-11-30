# T-17 e2e-ui template defaults and the share of UI tests

- **Topic ID:** T-17
- **Source IDs:** SRC-31 (F31), SRC-33 (F33), SRC-64 (FF retrospective item 10)
- **Framework area:** testing/tooling
- **Related topics:** T-16 (browser builds), T-18 (test scaffolding), T-28 (F33 positive)

## Merged content

Primary:
- "The template's e2e-ui project is desktop Chromium; this spec is phone-first. I switched the
  project to `devices["iPhone 13"]` with `browserName: "chromium"`. Mentioning it because the skill
  says e2e-ui should be only 'a few per flow', while this spec's synthetic suite (25 scenarios) is
  almost entirely browser-level." (SRC-31)
- "The e2e-ui layer worked very well once running. 26 Playwright browser tests against `npm run
  dev` plus my feed server, ~42 s, no flakiness in two runs. The template's `webServer.wait` port
  discovery coped with my second web server without trouble." (SRC-33)
- Retrospective item 10: "The skill's model: mostly API e2e tests and 'a few' UI tests. The spec's
  model: 25 browser scenarios …" (SRC-64)

## Forced compromise (illustrative example)

- The e2e-ui project was switched to `devices["iPhone 13"]` (SRC-31).

## Questions and assumptions

None.
