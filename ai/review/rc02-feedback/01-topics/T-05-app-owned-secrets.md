# T-05 App-owned secrets: generate if absent, exists check, local values

- **Topic ID:** T-05
- **Source IDs:** SRC-06 (F6), SRC-11 (F11), SRC-18 (F18), SRC-34 (F34), SRC-42 (F42), SRC-52 (F52 step 2), SRC-53 (F53), SRC-59 (FF retrospective item 5), SRC-67 (FF retrospective "Suggested priorities" (c)), SRC-73 (FI-5), SRC-107 (S14), SRC-138 (SF retrospective item 4)
- **Framework area:** secrets
- **Related topics:** T-20 (deploy's missing-secret message), T-26 (local secrets in a fresh checkout)

## Merged content

Primary:
- Local setup wrote `.dev.vars` automatically ("set a random local value for
  frameworkSessionKey, frameworkAuthSecret, frameworkLocalTicketKey, apiKey in .dev.vars").
  "Nice. Need to verify `.dev.vars` is gitignored before committing." (SRC-06)
- The references don't mention app-written secrets; the spec needs a self-generated signing key
  (SRC-11).
- "App code cannot create a secret, and the CLI can't tell you whether one exists."
  `SecretsService` has only `get`; the CLI has only `secrets set`. Deploy auto-generates the
  framework's own keys (`ensureFrameworkSecrets`) but not app secrets. "The framework already has
  the exact mechanism internally but doesn't offer it to apps." Suggests a
  `secrets: [{ name, generate: "random32" }]` declaration option. (SRC-18)
- The first-deploy secret stop names the missing secret precisely, so the wrapper
  `scripts/deploy-stage.sh` catches that message, generates 32 random bytes, runs `secrets set`
  from stdin and deploys again. "Still a workaround for F18; it relies on parsing human-readable
  output that could change." (SRC-34)
- The signing key persisted across the redeploy; the wrapper did not regenerate it (SRC-42).
- Fresh checkout: `npm run dev` generates only the framework's own keys; "an **app-declared**
  secret is not generated", so `plannerTokenSecret` must be set by hand with
  `secrets set … --target local --stage local`. The starter did it once at creation time, "which
  hides the need until the second machine". Unverified whether `cloudflare-setup` fills missing
  local app secrets. Suggestion (a) includes "every declared secret generated into `.dev.vars`
  when missing (it already knows how)" (superseded by F53, see T-26). (SRC-52)
- F53's readiness check includes "are the framework's and the app's declared local secrets
  present in `.dev.vars`", and the explicit setup procedure "generate[s] missing local secrets
  into `.dev.vars`" (SRC-53).
- Retrospective item 5: app code can only `get`, the CLI can only `set`, "with no list or exists
  command"; the spec's "generate the key if absent, never regenerate it" lifecycle "is exactly
  what the framework already does for its *own* keys"; built a shell wrapper that parses the
  deploy's failure message; "it works, but it breaks if that wording changes." (SRC-59)
- Suggested priority (c): "declared generated secrets" (SRC-67).
- FI-5 (open, handled by a deploy wrapper): first deploy → `required secrets are not set:
  plannerTokenSecret`; expected "a way to declare a generated secret (the framework already does
  this for its own keys)"; workaround not taken: storing the key in SQL/KV (SRC-73).

Advisory (spec feedback):
- S14: the key is a declared framework secret `plannerTokenSecret`; create-if-absent happens in
  the deploy step via the wrapper; locally the framework's setup writes a random value. "Refuse to
  start when shorter than 32 bytes" became a per-request failure with a logged error, because "a
  Worker has no start-up hook to refuse at" (SRC-107).
- SF retrospective item 4: §12.3 requires the app to generate, store and never regenerate its own
  key and to "refuse to start" on a short key; "on a platform with no app-writable secrets and no
  process start, I could only meet this in a deploy script plus a per-request check" (SRC-138).

## Forced compromise (illustrative example)

- `scripts/deploy-stage.sh` parses the deploy's "required secrets are not set:
  plannerTokenSecret" message, generates the key, sets it and redeploys (SRC-34, SRC-73).
- The "refuse to start when shorter than 32 bytes" rule became "every request that needs a token
  fails with a logged error naming PLANNER_TOKEN_SECRET": "a Worker has no start-up hook to
  refuse at" (S14, SRC-107); "I could only meet this in a deploy script plus a per-request
  check" (SRC-138).

## Questions and assumptions

None.
