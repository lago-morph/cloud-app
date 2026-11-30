# P-07 Per-stage custom domains

- **Pair ID:** P-07
- **Trace:** T-07; SRC-11 (F11), SRC-17 (F17), SRC-37 (F37), SRC-38 (F38), SRC-41 (F41), SRC-44 (F44), SRC-50 (F50), SRC-60 (FF retro 6), SRC-67 (FF priorities (b)), SRC-72 (FI-4), SRC-76 (DP §1), SRC-89 (DP §5 B-4); supporting (advisory): SRC-131 (S38)
- **Framework area:** domains/origin

## Problem statement

There is no way to give a stage a custom domain: the public origin is hard-wired to the
workers.dev address, and the references don't mention domains (SRC-11, SRC-17). The builder
attached the domain with raw platform API calls outside the framework, inferring the Worker name
from a sentence in the docs (SRC-37, SRC-60, SRC-72). Whether a later deploy keeps the domain was
unknown; a code redeploy kept it, a schema-changing deploy is untested (SRC-38, SRC-41). The
domain inherited zone settings nobody reviewed: the platform injected an analytics script into
pages on the custom domain, which the page's CSP then blocked with an error on every page
(SRC-50, SRC-89). Cosmetic certificate details changed after issue (SRC-44).

## Requirement-level improvements

1. A stage can be given one or more custom domains through the framework, and the framework's
   public origin for that stage follows the chosen canonical domain (see P-08).
2. A custom domain stays attached across every kind of deploy the framework performs, schema
   changes included, until it is removed through the framework.
3. When the framework attaches a domain, the operator is told about (or the framework controls)
   platform features on that domain that change what the app serves, such as injected scripts or
   HTML rewriting.

## Justification

Publishing an app on its own domain is ordinary for any app with real users. Doing it outside the
framework needed internal knowledge (the Worker name), left its stability across deploys unknown,
and let platform features alter the delivered page, breaking a requirement the app itself met
(SRC-50, SRC-89). Requirement 3 is chosen because the source proposes it directly: "A
framework-managed custom domain could check or disable such zone features (Web Analytics
auto-install, Rocket Loader, email obfuscation and similar HTML rewriting) as part of deploy"
(SRC-50); the framework is the only party that sees both the app and the deploy. S38 (what users
receive is a property of the whole delivery chain) supports this only. Requirement 1 ties in P-08 so the forgery check works on the custom domain
(SRC-17).

No conflict with a framework guarantee.

## Questions and assumptions

None.
