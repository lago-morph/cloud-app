# Step 2 dispositions (task 2.1)

Every topic T-01..T-36 from `01-topics/topic-list.md` (approved at G1, `ca-qoi`) is judged
against the goal statement:

> The framework should be able to host apps built to a wide range of specs, including externally
> fixed ones (fixed paths, headers, auth, error bodies, schedules), without forcing deviations,
> while keeping the guarantees it exists to provide.

and the neutrality rule (a change must be useful to a class of apps, not to the conference
planner in particular). Spec feedback (S-items, SF retrospective) can support a pair but never be
its only source.

## Disposition values

- **accepted → P-xx**: the topic is the lead topic of pair P-xx.
- **merged into P-xx**: the topic has no pair of its own; its content joins P-xx (as part of the
  problem, or as supporting evidence only, as stated in the reason).
- **rejected**: no pair, with the reason. "Spec problem" rejections are listed with their trace in
  `spec-side-notes.md` for the owner to pass to the spec program.

A pair marked **G3** states a conflict with a framework guarantee; the conflict is not settled in
step 2 (see the pair's Justification).

## Dispositions

| T | Title | Disposition | Reason |
|---|---|---|---|
| T-01 | App routes only under /api and the SPA fallback | accepted → P-01 | Primary sources (F14, FI-1, FF retro 1) and evidence (KD-1, KD-3, KD-4) show any app with an externally fixed URL contract cannot be built as specified; fixed paths are named in the goal statement. Useful to every app with fixed URLs (health checks, callbacks, share links, server-rendered pages). |
| T-02 | Security headers on the HTML shell and static assets | accepted → P-02 | F15, FI-2 and KD-2: the shell and assets carry no security headers and the app cannot add them; headers are named in the goal statement, and a secure default supports a guarantee the framework already aims at elsewhere. Useful to every app with an HTML page. |
| T-03 | The built-in authentication model | accepted → P-03 (G3) | FF retro 3 and F11/F17: an app whose users are not the owner's account members cannot use the built-in auth, and its reserved prefix and origin check get in the way. Auth is named in the goal statement. Asking for app-defined authentication conflicts with the framework-owned login model: G3. |
| T-04 | App error bodies and the browser api() helper | accepted → P-04 (G3) | F19, F23, FI-6, KD-6: apps cannot choose error status/body and browser code cannot read them. Error bodies are named in the goal statement. Conflicts with the framework's error envelope, the `onError` ban and the browser `fetch` ban: G3. |
| T-05 | App-owned secrets: generate if absent, exists check, local values | accepted → P-05 | F18, F34, FI-5, FF retro 5: the generate-once lifecycle exists for framework keys but not app keys, forcing a wrapper that parses human-readable output. Useful to every app that signs or encrypts with its own key. |
| T-06 | Scheduled jobs | accepted → P-06 | F16, FI-3, KD-5: no scheduled entry point; schedules are named in the goal statement. Useful to every app with periodic work (refreshes, clean-ups, digests). |
| T-07 | Custom domains | accepted → P-07 | F17, F37, F50, FI-4: no per-stage custom domain; attaching one outside the framework needs inferred names and inherits unreviewed zone features. Useful to every app published on its own domain. |
| T-08 | The app's knowledge of its public origin | accepted → P-08 | F28, F40, FI-7, KD-7: app code cannot read the origin the framework computes, and local dev origins differ, forcing app-written origin security logic. Useful to every app that builds absolute links or checks origins. |
| T-09 | Value imports from src/shared in browser code | accepted → P-09 (G3) | F32, FF retro 8: logic needed in both server and browser must be duplicated with a drift test. Useful to any app with shared validation or formatting. Relaxing the `allowed-imports` boundary changes an enforced framework check: G3. |
| T-10 | Database and portability rules | rejected | No framework change is asked: the source calls each rule "defensible for portability", the lint caught nothing and the runtime worked (F27, F36, kept as positives in T-28). The schema shaping it describes is the cost of the dual-dialect portability guarantee, which no source asks to remove; no requirement for a class of apps follows from the topic alone. See Q2-a. |
| T-11 | Hard rules 6/7 and saying up front what the framework is not for | accepted → P-10 (G3) | F12, FF retro 1 and 11: the framework's limits are discovered halfway through a build, and hard rules 6/7 leave an app with a fixed external contract unfinishable unless the owner chooses adaptation. Useful to anyone deciding whether to build on the framework. An owner-approved adaptation path changes hard rule 7: G3. |
| T-12 | Overall extent of the constraint on the build | merged into P-10 | A cross-cutting measure (F47, F49, F51, FF retro intro), not a separate problem. It is the evidence that the limits in P-01..P-09 matter together, and it supports P-10's need to state them up front. |
| T-13 | Plain vitest runs: default timeout and buried failures | merged into P-11 | F22: a single file run outside `verify` behaves differently and buries the cause. Same subject as T-14: an inner test loop consistent with the gate. |
| T-14 | verify duration and dual-dialect runs | accepted → P-11 | F25, FF retro 10: `verify` is a sound gate but too slow for an edit-test loop, and the builder iterated outside it. The dual-dialect run is kept (F25 says it found a bug). Useful to every app with a non-trivial suite. |
| T-15 | Weight of the test-failure procedure | accepted → P-12 (G3) | F26, FF retro 10: the full multi-subagent procedure for a self-evident failure led the builder to deviate from the skill. Useful to every build. A lighter lane weakens the independent-review guarantee of the failure procedure: G3. |
| T-16 | Pinned Playwright vs preinstalled browsers | accepted → P-13 (G3) | F30, F48, F52: the pinned Playwright cannot use common preinstalled browsers, and the skill's only remedy is to install; the builder edited a gate file. Useful to every app developed in a preinstalled environment. Running against a browser the pin doesn't name touches the version-pin and gate-file guarantees: G3. |
| T-17 | e2e-ui template defaults and the share of UI tests | accepted → P-14 (G3) | F31, FF retro 10: the template assumes desktop Chromium and a mostly-API test mix. Useful to every phone-first or UI-heavy app. Relaxing the skill's API-first test model and letting the app choose the e2e-ui device profile in a gate file (`playwright.config.ts`) touch framework rules: G3. |
| T-18 | Test scaffolding: server clock, upstream fakes, store resets, persistence | accepted → P-15 | F20, FF retro 10, KD-8: time control, upstream fakes, state resets and restart checks had to be built as app hooks. Useful to every app with time-dependent behaviour or upstream dependencies. |
| T-19 | Black-box testing of a deployed production stage | accepted → P-16 | F45, F46, DP §1/§4: nothing supports checking a deployed production stage from outside, and its observable contract had to be written by hand. Useful to every deployed app. |
| T-20 | Cloudflare setup, deploy, smoke and remove: behaviour and output | accepted → P-17 | F34, F35, F37: deploy doesn't report the Worker name, the missing-secret stop is scriptable only by parsing prose, and the evidence-file location is easy to miss. Useful to every app that scripts or audits deploys. |
| T-21 | Proxy environment (NODE_USE_ENV_PROXY) for cloud commands | accepted → P-18 | F9, F52: every cloud command behind an HTTPS proxy needs a manual variable, every time. Useful to every app developed behind a proxy. |
| T-22 | Starter (create): git behaviour, help, app and package naming | accepted → P-19 (possible G3) | F3, F8: app names forbid dashes without a stated reason, and `package.json` doesn't take `--name` though the docs read as if it does. Useful to every new app. (F1 and F4 are positives, kept.) Possible G3: dashes in app names may make the framework's `<app>-<stage>` resource names ambiguous (R2.2-02). |
| T-23 | Node engine pin | accepted → P-20 (G3) | F2: an exact Node patch pin warns on every newer patch, on every install. Useful to every app. Widening the pin may trade the tested-runtime guarantee: G3. |
| T-24 | Noise in install and command output | merged into P-17 | F5, F9, F13: unrelated warnings in framework command output. Same subject as T-20: what the framework's commands print. |
| T-25 | Skill names @latest instead of the release's dist-tag | accepted → P-21 | F7: following the skill's own instruction can silently create an app on an older framework. Useful to every app created from a pre-release. |
| T-26 | Fresh-checkout readiness and development setup | accepted → P-22 | F52, F53 (owner's chosen design): a fresh checkout is not runnable and nothing says what to run. Useful to every app worked on from more than one machine or session. |
| T-27 | Configuration model: key names and fixed-per-deploy values | merged into P-15 (supporting only) | Spec feedback only (S4, S15, S20), so it cannot be the sole source of a pair. Its fixed-per-deploy point supports P-15 (tests need to vary values such as time or notices without a redeploy). The key-name mapping is anticipated by the spec (S15) and asks nothing of the framework. See Q2-c. |
| T-28 | What the framework did well | rejected (no problem) | Positive observations; no problem to solve. Each positive also stays in its subject topic (G1 Q1-03). Pairs whose requirements touch a positive state it as something to keep (P-04 responses a handler returns are not rewritten, P-11 dual dialect and `verify` with no setup, P-17 clear setup/deploy messages, smoke's named results with evidence and remove's clean result, P-15 fast in-process test apps, P-19 `--help` and git behaviour). See Q2-b. |
| T-29 | Spec editorial errors | rejected (spec problem) | A spec problem, not a framework problem: wrong cross-references, numbering gaps, misplaced tests (S1–S3). Advisory only, no framework subject. → `spec-side-notes.md`. |
| T-30 | Spec internal inconsistencies and questionable values | rejected (spec problem) | A spec problem: the spec contradicts itself or its intent (S4–S8, S20, S25, S30). Its framework-related part (config fixed per deploy, steppable clock) is covered by P-15 via T-18/T-27. → `spec-side-notes.md`. |
| T-31 | Spec screenshots and visual references | rejected (spec problem) | A spec problem: screenshots vs text, unstated screenshot states (S9, S21, S22, S31, S32, S34). No framework subject. → `spec-side-notes.md`. |
| T-32 | Unspecified or ambiguous spec details | rejected (spec problem) | A spec problem: choices the spec leaves open (S16, S19, S23, S39). No framework subject. → `spec-side-notes.md`. |
| T-33 | Live data, golden data and time facts of the deployment | rejected (spec problem) | A spec/test-data problem: golden vs live data and tester time facts (DP §5, S16, S26, S33). No framework subject. → `spec-side-notes.md`. |
| T-34 | Spec over-specification and the two-tier proposal | rejected (spec problem) | A spec problem: implementation shape written as MUSTs and exact tests (SF retrospective). The framework side of each item (routes, error bodies, headers, schedules, secrets, test hooks) is already covered by P-01, P-02, P-04, P-05, P-06, P-15 from their framework topics. → `spec-side-notes.md`. |
| T-35 | Acceptance model for deployed and adapted builds | rejected (spec problem) | A spec/acceptance problem: how scenarios apply to an adapted, deployed build (DP §3, §6, §7; S27–S29, S35–S38). The framework side (testing a deployed stage, injected scripts) is covered by P-16 and P-07. → `spec-side-notes.md`. |
| T-36 | Red-first test process required by the spec | rejected (spec problem) | A spec process requirement (S17). Its remark on the `verify` cycle supports P-11 only. → `spec-side-notes.md`. |

## Counts

- Accepted: 22 topics → 22 pairs (P-01..P-22).
- Merged: 4 topics (T-12 → P-10, T-13 → P-11, T-24 → P-17, T-27 → P-15).
- Rejected: 10 topics (T-10; T-28 no problem; T-29..T-36 spec problems, 8 topics).
- Total: 36. Pairs that state a guarantee conflict for G3: P-03, P-04, P-09, P-10, P-12, P-13,
  P-14, P-20 (P-14 added in review fix 2.F1, R2.1-01).
- Possible G3 (step 3 to establish): P-01, if confining app code to `/api` turns out to be a
  framework guarantee (R2.1-11), and because server-rendered page bodies may touch hard rule 2,
  no raw-HTML sinks (R2.2-01); P-19, if unambiguous `<app>-<stage>` resource names are a framework
  guarantee that dashes in app names would break (R2.2-02). See each pair's Justification.

## Pair index

| P | Title | Topics |
|---|---|---|
| P-01 | App routes and page status at any path | T-01 |
| P-02 | Security headers on every response | T-02 |
| P-03 | Authentication models other than the built-in one | T-03 |
| P-04 | App-chosen error responses readable in the browser | T-04 |
| P-05 | App-declared generated secrets | T-05 |
| P-06 | Scheduled jobs | T-06 |
| P-07 | Per-stage custom domains | T-07 |
| P-08 | The app's public origin | T-08 |
| P-09 | Logic shared by server and browser | T-09 |
| P-10 | Stating the framework's limits up front, and a path when a requirement can't be met | T-11, T-12 |
| P-11 | A fast test loop consistent with the gate | T-14, T-13 |
| P-12 | A failure procedure proportionate to the failure | T-15 |
| P-13 | e2e-ui runs with preinstalled browsers | T-16 |
| P-14 | e2e-ui defaults for the app's device class and test mix | T-17 |
| P-15 | Test control of time, upstreams and state | T-18, T-27 |
| P-16 | Checking a deployed production stage from outside | T-19 |
| P-17 | Command output: complete, scriptable and free of noise | T-20, T-24 |
| P-18 | Cloud commands behind a proxy | T-21 |
| P-19 | Starter naming | T-22 |
| P-20 | Node engine range | T-23 |
| P-21 | Skill names the release's own dist-tag | T-25 |
| P-22 | Fresh-checkout readiness and explicit setup | T-26 |

## Questions and assumptions

Each is also commented on the G2 gate bead `ca-wu5`.

- **Q2-a (T-10 rejected).** The portability rules shaped the schema, but the source asks for no
  change and calls each rule defensible. *Assumed:* rejected (no pair). If the owner wants it, the
  schema-shaping consequences could instead join P-10 as one more limit to state up front.
- **Q2-b (T-28 has no pair).** *Assumed:* positives get no pair; the relevant pairs say what to
  keep. Alternative: a "do not regress" pair listing them.
- **Q2-c (spec-only requirements are not adopted).** Some requests rest on spec feedback alone:
  "refuse to start" on a bad secret (S14, SF retro 4), config that can change without a redeploy
  (S4, S15, S20), and checking that state survives a restart (S24, SF retro 8). *Assumed:* they appear only as supporting evidence (P-05, P-15), never
  as requirements. Alternative: the owner names any of them as a framework need.
- **Q2-d (merged vs accepted).** *Assumed:* the lead topic of a pair is "accepted", the others
  "merged into". Only the wording of the disposition differs.
