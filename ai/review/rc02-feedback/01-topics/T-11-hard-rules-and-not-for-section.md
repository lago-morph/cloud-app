# T-11 Hard rules 6/7 and saying up front what the framework is not for

- **Topic ID:** T-11
- **Source IDs:** SRC-11 (F11), SRC-12 (F12), SRC-55 (FF retrospective item 1), SRC-65 (FF retrospective item 11), SRC-67 (FF retrospective "Suggested priorities" (g))
- **Framework area:** hard rules
- **Related topics:** T-01, T-02, T-03, T-05, T-06, T-07 (the requirement kinds the "not for" list would name), T-12 (overall measure)

## Merged content

Primary:
- "Big one, first impression: the framework's model of an app is very different from what this
  spec needs." "Not sure yet whether these are framework gaps or just my unfamiliarity." (SRC-11)
- "Hard rules 6/7 ('Never work around the framework' … 'stop work on the blocked requirement')
  are in tension with a fixed external spec. If the framework can't serve `/healthz`, the rule
  says record an issue and stop that requirement. That's sensible for a greenfield app but means
  an app with a fixed URL contract can't be finished on this framework at all. It would help if
  the skill said up front what kinds of apps it is NOT for (fixed non-`/api` URLs, own auth, cron,
  custom domains), so someone can decide before starting." (SRC-12)
- "Hard to discover: nothing in the skill says up front 'your app cannot own any URL outside
  `/api`'. I learned it from a subagent reading `dist/core/assemble.js`." (SRC-55)
- Retrospective item 11: "Read literally, they would have left the app unfinished (no sign-in
  URLs, no export, no admin, no health check). I stopped and asked the owner. They chose 'adapt
  the spec to the framework', and that decision is the only reason the app exists. The skill
  should tell builders *before they start* which kinds of requirements it cannot meet: fixed
  non-`/api` URLs; own authentication; response headers on the page; cron; custom domains;
  app-generated secrets. That way someone with an external spec can decide in minutes instead of
  discovering it halfway through." (SRC-65)
- Suggested priority (g): "a 'what this framework is not for' section at the top of SKILL.md"
  (SRC-67).

## Forced compromise (illustrative example)

- The builder stopped and asked the owner; the owner chose "adapt the spec to the framework", the
  only reason the app exists (SRC-65). The resulting deviations are counted in T-12.

## Questions and assumptions

None.
