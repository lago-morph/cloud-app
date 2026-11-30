# T-04 App error bodies and the browser api() helper

- **Topic ID:** T-04
- **Source IDs:** SRC-11 (F11), SRC-19 (F19), SRC-21 (F21), SRC-23 (F23), SRC-58 (FF retrospective item 4), SRC-67 (FF retrospective "Suggested priorities" (e)), SRC-74 (FI-6), SRC-77 (DP §2), SRC-84 (KD-6), SRC-106 (S13), SRC-133 (SF mapping preamble), SRC-136 (SF retrospective item 2)
- **Framework area:** errors/client
- **Related topics:** T-12 (KD-6 among the framework-driven deviations), T-34 (spec-side view of exact error bodies)

## Merged content

Primary:
- From the references: error bodies are `{ "error": { "code", "message", "requestId" } }`; the
  spec needs `{"error":"<string>"}` bodies (SRC-11).
- "The client `api()` helper throws away non-framework error bodies." A custom
  `{"error":"Feed \"main\" failed: HTTP 500"}` with status 502 becomes
  `ApiError("response did not come from the app (status 502)")` with code `HTTP.NETWORK_ERROR`,
  and the body is lost. "App code may only throw four codes (404/403/400/409), so there is no way
  to send a meaningful 502 message to the browser. And `fetch` is banned in client code … Any
  'show the server's error text' UX is impossible for 5xx." (SRC-19)
- Audit positives: "handlers can set any status/body/headers and multiple Set-Cookie headers;
  nothing rewrites responses; server-side `fetch` and `AbortSignal.timeout` are allowed; the 1 MB
  body limit is only inside `jsonBody`, so a handler can enforce its own smaller limit." (SRC-21)
  Earlier, F11 listed outbound HTTP among the subjects the references don't mention: "no mention
  of cron/scheduled jobs, custom domains, outbound HTTP, or app-written secrets" (SRC-11).
- "Unclear how app middleware should replace a response after an error." Wanting
  `{"error":"Something went wrong…"}` instead of the framework's 500 envelope, the builder checked
  `c.error` after `next()` and set `c.res = undefined`; Hono's `c.header` then crashed, and the
  framework's error handler crashed the same way several times. "My mistake, really (I fixed it by
  assigning a fresh `Response`), but it shows there is no supported way for an app to choose its
  own error body. `app.onError` is banned by `no-env-access`." Suggests documenting "set
  `c.res = new Response(...)`" or allowing an app error formatter. (SRC-23)
- Retrospective item 4: apps may throw only four codes; any other throw becomes 500 with a
  catalogue message; `app.onError` is banned. The spec requires `{"error":"<string>"}` bodies,
  502 for feed failures and 413 for oversize bodies. `api()` throws away any body that isn't the
  framework's envelope and `fetch` is banned. Built: "a result wrapper around `api()`, a custom
  post-`next()` middleware to restyle 500s (which crashed the first time), and an extra endpoint
  (`/api/import/last-error`) the spec doesn't have, just to get one sentence of error text to the
  screen." (SRC-58)
- Suggested priority (e): "an app error formatter, or `api()` access to the response body"
  (SRC-67).
- FI-6 (open, spec adapted): task §8.2 show `Could not load the schedule: <error>` and
  `Refresh failed: <error>` from a 502 body; `api("/route")` throws
  `ApiError("response did not come from the app (status 502)")`, body lost; `fetch` banned.
  Expected: "access to the response body, or an app-usable 5xx code." Workaround not taken: using
  `fetch` directly. Adapted: `GET /api/import/last-error`. (SRC-74)

Evidence of the consequences:
- DP §2 lists the non-spec `GET /api/import/last-error` → `{"error": string|null}`, "used by the
  client to show feed error text (see KD-6)" (SRC-77).
- KD-6: "The client reads feed-error text from `GET /api/import/last-error`, not from the 502
  body (the framework's browser helper discards it). If you fake a 502 with `page.route(...)`,
  the toast shows the server's *last real* import error, or `Refresh failed: HTTP 502` /
  `Could not load the schedule: HTTP 502` when there is none, rather than the text in your fake
  body." Affects §8.2, SE-11 step 4, SE-24. (SRC-84)

Advisory (spec feedback):
- The framework's browser helper drops non-framework error bodies (SRC-133).
- S13: the API keeps the spec's status codes and `{"error":"…"}` bodies, but the client can't read
  them from a 502; the importer records the last error and the client fetches it after a 502,
  so the UI still shows the exact copy. "Uncertain whether this counts as faithful; it is an extra endpoint the spec doesn't have."
  (SRC-106)
- SF retrospective item 2: the spec prescribes exact error bodies, Content-Type and status codes;
  "A platform with a standard error envelope (as this framework has) cannot comply without
  bypassing it." Suggests categories and user-visible copy. (SRC-136)

## Forced compromise (illustrative example)

- KD-6: feed-error text reaches the UI through an extra endpoint, `GET /api/import/last-error`,
  instead of the 502 response body (SRC-84, SRC-74).
- A post-`next()` middleware restyles the framework's 500 envelope into `{"error":"…"}` (SRC-58,
  SRC-23).

## Questions and assumptions

None.
