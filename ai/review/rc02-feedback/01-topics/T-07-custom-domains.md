# T-07 Custom domains

- **Topic ID:** T-07
- **Source IDs:** SRC-11 (F11), SRC-17 (F17), SRC-37 (F37), SRC-38 (F38), SRC-41 (F41), SRC-44 (F44), SRC-50 (F50), SRC-60 (FF retrospective item 6), SRC-67 (FF retrospective "Suggested priorities" (b)), SRC-72 (FI-4), SRC-76 (DP §1), SRC-89 (DP §5 item 6, B-4), SRC-131 (S38)
- **Framework area:** domains/origin
- **Related topics:** T-08 (public origin follows the domain), T-03 (`/api/auth/*` Origin check), T-20 (Worker name not printed), T-02 (meta CSP blocked the injected script)

## Merged content

Primary:
- The references don't mention custom domains (SRC-11).
- "No custom domain support. The public origin is hard-wired as
  `https://<worker>.<subdomain>.workers.dev` (`provision/cloudflare/names.js:12`), and the
  framework's forgery check compares `Origin` with that `FRAMEWORK_PUBLIC_ORIGIN`. Not only is
  there no option, but adding a custom domain by hand will likely make the framework's own
  `/api/auth/*` POSTs fail with `AUTH.REQUEST_FORGERY` from the custom host (unverified; inferred
  from `auth/runtime.js:154-167`)." (SRC-17)
- "Custom domain: done outside the framework (confirms F17)." Used Cloudflare's Worker custom
  domain API (`GET /zones?name=…`, `PUT /accounts/{id}/workers/domains`); it succeeded first try
  with the framework's own `CLOUDFLARE_API_TOKEN`; the certificate was live within seconds. "I had
  to know the Worker's name is `<app>-<stage>` (`cloudapptest-prod`), which I got from deploying.md
  §1 …, not from any explicit 'worker name' output. Suggest: `deploy` print the Worker name, and
  offer `"customDomain"` in the stage values file." (SRC-37)
- "Unknown yet: does a later `deploy` keep the custom domain?" The framework provisions via SST
  with `url: true` and a `setRoute` that toggles workers.dev; a redeploy that reconciles routes or
  domains could drop it (SRC-38).
- Follow-up: "the custom domain survives a framework redeploy" (code unchanged). "So attaching a
  domain outside the framework is stable, at least for code redeploys. Untested: a
  schema-changing deploy (the framework copies the database and 'switches'; it may or may not
  recreate the Worker)." (SRC-41)
- Certificate detail: later the issuer was Google Trust Services `WE1` instead of Let's Encrypt
  `YE1`; "Both valid; just noting that F37's issuer isn't the final one." (SRC-44)
- "The custom domain brought a third-party script the framework knows nothing about (ledger
  B-4)": Cloudflare's zone-level Web Analytics automatic injection, only for browser user agents on
  the custom domain. "The framework's meta-CSP workaround (KD-2) happened to block it, but the
  injection breaks spec §11.6 and produces a CSP error on every page. This is a consequence of
  F17/F37: because the framework has no custom-domain support, the domain was attached outside it
  and inherited zone settings nobody reviewed. A framework-managed custom domain could check or
  disable such zone features (Web Analytics auto-install, Rocket Loader, email obfuscation and
  similar HTML rewriting) as part of deploy." The RUM site-info API returned an empty list with
  the framework's token. (SRC-50)
- Retrospective item 6: custom domain "attached with raw Cloudflare API calls, outside the
  framework. I had to infer the Worker name (`<app>-<stage>`) from a sentence in deploying.md";
  "the framework still believes the public origin is workers.dev" (SRC-60).
- Suggested priority (b): "expose `publicOrigin` and support a per-stage custom domain" (SRC-67).
- FI-4 (open, done with Cloudflare directly): expected "a custom domain option per stage, with
  the framework's public origin following it"; blocked requirements: none remaining (SRC-72).

Evidence of the consequences:
- DP §1: canonical URL is the custom domain; the workers.dev hostname "serves the same app, but
  only the canonical URL may write (POSTs from the workers.dev origin get 403)" (SRC-76).
- DP §5 B-4: Cloudflare injects a Web Analytics script on the custom domain for browser user
  agents; the meta CSP blocks it and a CSP error appears; "a deployment defect, not a KD"
  (SRC-89).

Advisory (spec feedback):
- S38: §11.6 is "a property of the whole delivery chain, not just the app"; the CDN-injected
  beacon "no app code produced"; a plain `curl` doesn't see the injection (SRC-131).

## Forced compromise (illustrative example)

- The production domain was attached with raw Cloudflare API calls outside the framework, using
  the Worker name inferred from deploying.md (SRC-37, SRC-72); the domain then inherited zone-level
  analytics injection (ledger B-4) (SRC-50, SRC-89).

## Questions and assumptions

None.
