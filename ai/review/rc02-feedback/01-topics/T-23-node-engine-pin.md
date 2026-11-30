# T-23 Node engine pin

- **Topic ID:** T-23
- **Source IDs:** SRC-02 (F2), SRC-52 (F52 step 1), SRC-53 (F53)
- **Framework area:** setup/CLI
- **Related topics:** T-26 (fresh-checkout readiness)

## Merged content

Primary:
- "Engine pin is an exact patch version." `npm warn EBADENGINE ... package:
  '@lago-morph/prototype-framework@0.2.0-rc02', required: { node: '22.22.0' }, current: { node:
  'v22.23.5' }`. "An exact pin (`22.22.0`) warns on every newer 22.x patch. Suggest `>=22.22.0
  <23` or `^22.22.0` unless something really breaks on 22.23." (SRC-02)
- Fresh checkout, step 1: after `cd app && npm ci`, "Expect the `EBADENGINE` warning, because the
  framework pins exactly Node 22.22.0 (F2)." (SRC-52)
- F53's readiness check includes "is the Node version compatible" (SRC-53).

## Forced compromise (illustrative example)

None recorded beyond the `EBADENGINE` warning on any newer 22.x patch, expected on every `npm ci`
here (SRC-02, SRC-52).

## Questions and assumptions

None.
