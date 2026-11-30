# P-01 App routes and page status at any path

- **Pair ID:** P-01
- **Trace:** T-01; SRC-11 (F11), SRC-145 (FF audit lead-in), SRC-14 (F14), SRC-29 (F29), SRC-55 (FF retro 1), SRC-67 (FF priorities (a)), SRC-69 (FI-1), SRC-77 (DP §2), SRC-79 (KD-1), SRC-81 (KD-3), SRC-82 (KD-4); supporting (advisory): SRC-103 (S10), SRC-111 (S18), SRC-122 (S29), SRC-130 (S37), SRC-133 (SF preamble), SRC-135 (SF retro 1)
- **Framework area:** routing

## Problem statement

App code can only answer requests under `/api` (SRC-14, SRC-69). Every other path, including an
unknown static file, gets the single-page shell with status 200 (SRC-29, SRC-79). An app whose
URL contract is fixed from outside (a health-check path, sign-in and sign-out URLs, a token link,
a server-rendered page that must answer with a status such as 403) therefore cannot be built as
specified: its routes move under `/api`, a sign-out link becomes a JSON call, and a page can't
return the status its contract requires (SRC-77, SRC-81, SRC-82). A mistyped asset URL silently
returns HTML instead of 404 (SRC-29). The skill doesn't state the limit; the builder found it in
the compiled source (SRC-55, SRC-145).

## Requirement-level improvements

1. An app can serve its own routes at any path it chooses, not only under `/api`, apart from
   paths the framework reserves for itself, which are documented.
2. An app can answer a browser navigation (a page request) with a status, headers and body of its
   choosing, including redirects and error statuses.
3. A request for a path that matches no route, page or static file gets a not-found response, not
   the shell with 200; an app can still choose which paths fall back to its client-side shell.
4. The framework's protections for app routes (request-forgery check, error handling, request
   IDs, redaction, logging) apply to app routes wherever they are mounted.

## Justification

Fixed paths are the first example in the goal statement, and the sources show the cost: five spec
routes moved, the logout and admin-status contracts changed, and three of the five
framework-driven known deviations of the first public run come from this one limit (KD-1, KD-3,
KD-4; SRC-79, SRC-81, SRC-82; F47/F49 in T-12). The need is not specific to the conference
planner: health checks at a fixed path, OAuth or SSO callbacks, share links and server-rendered
status pages are common to many apps. Requirement 3 is chosen because a 200 for an unknown file
hides errors in every app (SRC-29). Requirement 4 is there so that widening where routes live
doesn't narrow what the framework guarantees for them.

No feedback item asks to remove a framework guarantee. Two possible conflicts are left for step 3
to establish; each becomes a G3 decision if it is one:

- If confining app code to `/api` is itself a guarantee (for example that app code never serves
  the shell).
- Requirement 2 lets app code produce page bodies on the server. Hard rule 2 ("Never insert user
  text as HTML. Build elements and set `textContent`; no `innerHTML` or other raw-HTML sinks",
  `skill/SKILL.md`) is written for browser code, and server-rendered HTML bodies are outside that
  mechanism; the sources count the raw-HTML protection among the framework's guarantees (F15,
  SRC-15; FF retro 2, SRC-56; both in T-02, see P-02). Whether, and how, the protection extends to
  server-rendered pages is a G3 question.

Spec feedback (S10, S18, S29, S37, SF retro 1) only illustrates the cost; the pair rests on F11,
F14, F29, FI-1, the KD rows and the FF retrospective.

## Questions and assumptions

None.
