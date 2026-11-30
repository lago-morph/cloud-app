# T-28 What the framework did well

- **Topic ID:** T-28
- **Source IDs:** SRC-01 (F1), SRC-04 (F4), SRC-06 (F6), SRC-09 (F9), SRC-10 (F10), SRC-13 (F13), SRC-21 (F21), SRC-24 (F24), SRC-25 (F25), SRC-27 (F27), SRC-33 (F33), SRC-34 (F34), SRC-35 (F35), SRC-36 (F36), SRC-39 (F39), SRC-41 (F41), SRC-43 (F43), SRC-47 (F47), SRC-66 (FF retrospective "What the framework did well")
- **Framework area:** cross-cutting (assumed; see Questions)
- **Related topics:** each positive is also in its subject topic (T-04, T-05, T-07, T-10, T-14, T-17, T-18, T-20, T-21, T-22, T-26, T-12)

## Merged content

Primary:
- Retrospective "What the framework did well (so this isn't one-sided)": one-command setup that
  tells you exactly what to do (F9, F10); `verify` that works offline with an in-process Postgres
  (F13); fast in-process test apps (F24); clear deploy errors for missing secrets (F34); a quick
  smoke run with an evidence file (F35); clean stage removal (F43); a live 3 MB import inside a
  Worker that just worked (F36). (SRC-66)
- F1: no nested git repository inside an existing one — "good" (SRC-01).
- F4: "`--help` is clear and short." (SRC-04)
- F6: local setup wrote random local values for the framework's keys and `apiKey` into
  `.dev.vars` automatically. "Nice." (SRC-06)
- F9: `cloudflare-setup` names the missing `NODE_USE_ENV_PROXY=1`: "Excellent error message: it
  told me exactly what to do." (SRC-09)
- F10: account setup check "Fast and clear"; credential sources reported without values (SRC-10).
- F13: baseline `verify` works out of the box, ~44 s; "Nice that Postgres runs in-process with no
  Docker." (SRC-13)
- F21 audit positives: handlers can set any status/body/headers and multiple Set-Cookie; nothing
  rewrites responses; server-side `fetch` and `AbortSignal.timeout` allowed; 1 MB limit only in
  `jsonBody` (SRC-21).
- F24: in-process test apps "fast and pleasant" (~0.8 s import); `vi.stubGlobal("fetch")` works
  (SRC-24).
- F25: "The two-dialect run did its job, though: it exposed a tie-ordering bug in my test"
  (SRC-25).
- F27: the portability lint passed ~1,500 lines first time; rules clear from the references
  (SRC-27).
- F33: the e2e-ui layer "worked very well once running"; no flakiness (SRC-33).
- F34: "The first-deploy secret stop is well designed, and scriptable." It "names the missing
  secret precisely" (SRC-34).
- F35: `smoke` "fast and clear" (SRC-35).
- F36: live 3 MB import inside the Worker ran fine (SRC-36).
- F39: "Production deploy needed nothing new from me" beyond the prod config and the signing-key
  step; "Clear, ~1 m 50 s." (SRC-39)
- F41: "the custom domain survives a framework redeploy" (code unchanged; a schema-changing
  deploy is untested) (SRC-41).
- F43: `remove` "clean and quick" (SRC-43).
- F47: "The deployed framework app held up under black-box testing"; "no instability or errors
  from the platform" (SRC-47).

## Forced compromise (illustrative example)

None: these are positive observations (topic-list.md Q3).

## Questions and assumptions

- Positives have no forced compromise; assumed they stay in their subject topics and are also
  collected here (topic-list.md Q3, commented on G1 `ca-qoi`). Framework area assumed
  "cross-cutting" (topic-list.md Q1).
