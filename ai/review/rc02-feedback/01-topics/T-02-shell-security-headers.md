# T-02 Security headers on the HTML shell and static assets

- **Topic ID:** T-02
- **Source IDs:** SRC-15 (F15), SRC-29 (F29), SRC-56 (FF retrospective item 2), SRC-67 (FF retrospective "Suggested priorities" (a)), SRC-70 (FI-2), SRC-80 (KD-2), SRC-104 (S11), SRC-133 (SF mapping preamble), SRC-137 (SF retrospective item 3)
- **Framework area:** response/headers
- **Related topics:** T-01 (same Worker-first boundary), T-07 (analytics injection blocked by the meta CSP), T-34 (spec-side view)

## Merged content

Primary:
- "No security headers anywhere, and no way to add them to static responses." No CSP,
  X-Frame-Options, nosniff or Referrer-Policy on `/api` or HTML (the only hits are in the local
  file route and the separate admin app). Static assets never reach the Worker and there's no
  `_headers` support. "I was surprised: the framework is otherwise very security-minded
  (no-raw-html, forgery check, redaction), but the HTML shell can be framed by anyone." Suggests
  "the framework set a strict default CSP and `frame-ancestors 'none'` on the shell." (SRC-15)
- Confirms F15 on the dev HTML: `curl -i http://localhost:<port>/` → `Content-Type`,
  `Cache-Control`, `Etag` only (SRC-29).
- Retrospective: static assets never reach the Worker (`RUN_WORKER_FIRST = ["/api","/api/*"]`),
  no `_headers` support. "I could not send CSP, X-Frame-Options, nosniff or Referrer-Policy on
  the page itself. The mitigation (meta CSP, meta referrer, a JS frame check) is weaker:
  `frame-ancestors` doesn't work in a meta tag, and a JS frame check runs only after load." "For
  a framework this careful about XSS elsewhere … leaving the HTML shell unprotected was the
  biggest surprise." (SRC-56)
- Suggested priority (a): "… and set headers on the shell" (SRC-67).
- FI-2 (open, partially mitigated): task §11.2 headers on every response; `curl -sI` of the
  production `/` shows none of the four headers; static assets never reach the Worker, no
  `_headers`. Expected: "the framework sets (or lets the app set) headers on the shell."
  Workaround not taken: routing all paths through the Worker. Blocked: §11.2 for `/` and assets
  (IT-HTTP-01, SE-21.2/3 for the shell). Mitigation: meta CSP, meta referrer, client-side frame
  refusal. (SRC-70)

Evidence of the consequences:
- KD-2: no security headers on the shell or static assets (`/`, `/admin`, `/assets/*`); "`/api/*`
  responses do carry all four §11.2 headers exactly." Mitigations: meta CSP (same policy minus
  `frame-ancestors`), meta referrer `same-origin`, and the page refuses to render inside a frame.
  Affects §11.2, IT-HTTP-01, SE-21 steps 2 and 3. (SRC-80)

Advisory (spec feedback):
- The framework sets no security headers on the HTML shell (SRC-133).
- S11: all `/api/*` responses carry the four headers "(set by app middleware)"; the shell and
  static assets "can't get response headers on this framework"; `frame-ancestors` and
  `X-Frame-Options` cannot be delivered via meta, so IT-HTTP-01 / SE-21 will fail for `/` and
  static assets (SRC-104).
- SF retrospective item 3: exact headers on every response "excludes any host that serves static
  files directly, which is most CDNs and serverless static hosting"; suggests stating the
  security properties instead (SRC-137).

## Forced compromise (illustrative example)

- KD-2: the shell gets a `<meta http-equiv="Content-Security-Policy">` without `frame-ancestors`,
  a meta referrer, and a script that shows "This page cannot be shown inside a frame." instead of
  response headers (SRC-80, SRC-70).

## Questions and assumptions

None.
