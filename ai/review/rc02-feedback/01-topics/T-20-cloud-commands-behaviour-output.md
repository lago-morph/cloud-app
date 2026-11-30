# T-20 Cloudflare setup, deploy, smoke and remove: behaviour and output

- **Topic ID:** T-20
- **Source IDs:** SRC-09 (F9), SRC-10 (F10), SRC-34 (F34), SRC-35 (F35), SRC-37 (F37), SRC-39 (F39), SRC-43 (F43)
- **Framework area:** setup/CLI
- **Related topics:** T-05 (missing-secret stop), T-07 (Worker name for the custom domain), T-19 (`smoke` scope), T-21 (proxy), T-28 (positives)

## Merged content

Primary:
- `cloudflare-setup` behind a proxy: "Excellent error message: it told me exactly what to do."
  (SRC-09; the proxy requirement itself is in T-21.)
- "`cloudflare-setup` said the account was already set up (`Everything is already set up and
  current: nothing to do.` / `account setup: current (setup version 2)`). Fast and clear. It
  reported where each credential came from without printing values. Positive." (SRC-10)
- "The first-deploy secret stop is well designed, and scriptable." `deploy failed at step 5
  (code): required secrets are not set: plannerTokenSecret` / `stage state: code deployed; the app
  is stopped` / `next action: set them with secrets set …`. Total ~2 min. "Still a workaround for
  F18; it relies on parsing human-readable output that could change." (SRC-34)
- "`smoke` against the stage was fast and clear. 9 s, four named passes, the day's log prefix, and
  an evidence file `validation/cloudflare/<runId>.json` written at the top of the *enclosing* git
  repository (here the repo root, not `app/`). The skill does say that, but I nearly missed it
  because I looked in `app/` first." (SRC-35)
- "I had to know the Worker's name is `<app>-<stage>` (`cloudapptest-prod`), which I got from
  deploying.md §1 …, not from any explicit 'worker name' output. Suggest: `deploy` print the
  Worker name …" (SRC-37)
- "Production deploy needed nothing new from me beyond `config/cloudflare/prod.json` (copied from
  the template) and the same signing-key step as F34. Clear, ~1 m 50 s." (SRC-39)
- "`remove` of the test stage was clean and quick: `deleted database cloudapptest-test-cat1-db-1`
  / `removed stage test-cat1 … its log entries stay in the shared log bucket`. No leftovers
  printed. Positive." (SRC-43)

## Forced compromise (illustrative example)

- The Worker name `<app>-<stage>` had to be inferred from deploying.md because deploy doesn't
  print it (SRC-37); the deploy wrapper parses the human-readable missing-secret message (SRC-34).

## Questions and assumptions

None.
