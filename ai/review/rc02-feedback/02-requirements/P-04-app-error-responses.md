# P-04 App-chosen error responses readable in the browser

- **Pair ID:** P-04
- **Trace:** T-04; SRC-11 (F11), SRC-19 (F19), SRC-21 (F21), SRC-23 (F23), SRC-58 (FF retro 4), SRC-67 (FF priorities (e)), SRC-74 (FI-6), SRC-77 (DP §2), SRC-84 (KD-6); supporting (advisory): SRC-106 (S13), SRC-133 (SF preamble), SRC-136 (SF retro 2)
- **Framework area:** errors/client

## Problem statement

App code may throw only four error codes (404, 403, 400, 409); anything else becomes a 500 with a
catalogue message in the framework's own envelope (SRC-19, SRC-58). There is no supported way for
an app to choose its own error body or status for those cases (a 502 for an upstream failure, a
413 for an oversize body), and `app.onError` is banned (SRC-23, SRC-58). The browser `api()`
helper discards any body that isn't the framework's envelope, so a server's 5xx message can't reach
the user, and browser code may not use `fetch` (SRC-19, SRC-74). The builder wrote a result
wrapper, a post-`next()` middleware that crashed at first, and an extra endpoint just to get one
sentence of error text to the screen (SRC-23, SRC-58, SRC-77, SRC-84). A handler can already set
any status, body and headers on a response it returns itself (SRC-21).

## Requirement-level improvements

1. An app can choose the HTTP status (4xx and 5xx statuses beyond the four codes included) and
   the body format of the error responses its own code produces.
2. There is one supported, documented way for an app to shape error responses, unexpected failures
   included, that does not break the framework's own error handling.
3. Browser code using the framework's client can read the status and body of any response the app
   sent, error responses included.
4. Unexpected failures still never expose internal details to the client, and every error stays
   traceable in the logs (request ID), whatever body format the app chooses.

## Justification

Error bodies are named in the goal statement. The sources show a requirement met only through an
extra endpoint (FI-6, KD-6) and a fragile middleware (F23). Apps that implement an existing API
contract, proxy an upstream, or show server messages to users form a broad class. Requirement 2 is
there because the builder's attempt crashed the framework's handler several times (SRC-23);
requirement 4 keeps the safety properties the envelope exists for while the format may change.
What already works is kept: a response a handler returns itself, with any status, body and
headers, is not rewritten by the framework (SRC-21, a positive in T-28).

**Conflict with a framework guarantee (for G3, not settled here).** The framework currently
guarantees one error envelope (`code`, `message`, `requestId`) with catalogue messages, bans
`app.onError` (through `no-env-access`) and bans `fetch` in browser code. Requirements 1–3 ask to
relax each of these. G3 decides how far: for example an app error formatter within limits, more
throwable codes, body access in `api()` only, and whether the browser `fetch` ban stays.

## Questions and assumptions

None.
