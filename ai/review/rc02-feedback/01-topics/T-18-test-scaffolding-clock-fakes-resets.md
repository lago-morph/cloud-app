# T-18 Test scaffolding: server clock, upstream fakes, store resets, persistence

- **Topic ID:** T-18
- **Source IDs:** SRC-20 (F20), SRC-24 (F24), SRC-64 (FF retrospective item 10), SRC-86 (KD-8), SRC-97 (S4), SRC-108 (S15), SRC-113 (S20), SRC-117 (S24), SRC-142 (SF retrospective item 8)
- **Framework area:** testing/tooling
- **Related topics:** T-19 (no test hooks on a deployed stage), T-27 (config fixed per deploy), T-30 (S4, S20 as spec inconsistencies)

## Merged content

Primary:
- "Testing clock: `t.clock` only drives auth; app time is `Date.now()`. Fine with vi fake timers,
  but the doc for `t.clock` could say so: I assumed at first it was a general clock." (SRC-20)
- "In-process test apps are fast and pleasant. The whole 857-session import through
  `createTestApp` (Miniflare D1) took about 0.8 s. `vi.stubGlobal("fetch")` works as the feed fake,
  because the framework's `t.request` doesn't go through global fetch. Positive." (SRC-24)
- Retrospective item 10: "The spec's model: 25 browser scenarios that need a steppable server
  clock, a fake feed server with failure switches, and store resets. None of these exist in the
  framework, so I built them all as app-level test hooks." (SRC-64)

Evidence of the consequences:
- KD-8: "A `test` stage concept, test hooks (`/api/__test/*`), and the frozen-feed server exist
  only in local mode; in production `/api/__test/*` → 404 `{"error":"not found"}` for everyone."
  Affects §12.2 item 4. (SRC-86)

Advisory (spec feedback):
- S4: the scenarios need a steppable server clock; with a config value "the only way to change it
  is to change config and restart". Builder's choice: when test hooks are enabled, a test-only
  endpoint to set the clock, 404 otherwise. (SRC-97)
- S15: config "can't change without a redeploy, which matters for S4 (test clock)" (SRC-108).
- S20: "this framework's config is fixed per deploy. I added a test-hook override
  (`PUT /api/__test/notices`) and local mode defaults to `[]`." (SRC-113)
- S24: IT-SEL-10 ("after restarting the server process, selections are intact") "has no
  in-process equivalent on this platform. Each framework test app has fresh storage, and a Worker
  has no process to restart." The e2e suite covers it implicitly; "Uncertain how an evaluator
  would check it on a serverless target." (SRC-117)
- SF retrospective item 8: tests such as IT-REF-04 (scheduler registry), IT-KEY-06 (no new files),
  IT-SEL-10 (restart the process), IT-HTTP-06 / IT-API-09 (StoreError injection), IT-FEED-05
  (timeout) "assume a particular runtime shape (a process, a registry, a filesystem, separable
  stores), which a serverless or framework-managed stack doesn't have" (SRC-142).

## Forced compromise (illustrative example)

- App-level test hooks for a steppable server clock, a fake feed server with failure switches,
  store resets and a notices override (`PUT /api/__test/notices`), available only in local mode
  (SRC-64, SRC-113, SRC-86).

## Questions and assumptions

None.
