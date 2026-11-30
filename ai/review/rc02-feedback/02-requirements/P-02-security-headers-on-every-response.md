# P-02 Security headers on every response

- **Pair ID:** P-02
- **Trace:** T-02; SRC-15 (F15), SRC-29 (F29), SRC-56 (FF retro 2), SRC-67 (FF priorities (a)), SRC-70 (FI-2), SRC-80 (KD-2); supporting (advisory): SRC-104 (S11), SRC-133 (SF preamble), SRC-137 (SF retro 3)
- **Framework area:** response/headers

## Problem statement

The HTML shell and static assets are served without a Content-Security-Policy, X-Frame-Options,
`nosniff` or Referrer-Policy, and the app has no way to add headers to them: static responses
never reach app code and there is no header-file support (SRC-15, SRC-29, SRC-56, SRC-70). The
page can be framed by anyone (SRC-15). The only mitigations available (a meta CSP, a meta
referrer, a script that refuses to render in a frame) are weaker: `frame-ancestors` doesn't work
in a meta tag and a script check runs only after load (SRC-56, SRC-80). Responses under `/api`
do carry the required headers (SRC-80), set by app middleware (SRC-104, advisory).

## Requirement-level improvements

1. Every response the framework serves for an app, including the HTML shell, pages and static
   assets, carries secure default security headers, including protection against framing.
2. An app can set or adjust response headers (for example its content security policy) on its
   pages, its shell and its static assets, not only on its routes.
3. The framework documents which security headers it sets by default, and on which responses.

## Justification

Response headers are named in the goal statement, and the sources show a requirement that could
only be partly mitigated (FI-2, KD-2). The builder notes the framework is otherwise
security-minded (no raw HTML, a forgery check, redaction), so an unprotected shell is a gap in
what it sets out to provide, not a request to loosen it (SRC-15, SRC-56). Every app with a browser
page benefits from a shell protected against framing and script injection; requirement 1 makes it
a default so no app has to know to ask, and requirement 2 covers apps whose policy must differ from
the default (for example a third-party script, or being embedded on purpose). The SF
retrospective (SRC-137) notes that many static hosts can't set headers either; that is advisory
and only supports the problem.

No conflict with a framework guarantee: the pair adds one.

## Questions and assumptions

None.
