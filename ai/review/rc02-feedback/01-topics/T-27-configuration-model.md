# T-27 Configuration model: key names and fixed-per-deploy values

- **Topic ID:** T-27
- **Source IDs:** SRC-97 (S4), SRC-108 (S15), SRC-113 (S20)
- **Framework area:** setup/CLI (assumed; the area list has no configuration value, see Questions)
- **Related topics:** T-18 (test hooks that work around fixed config), T-08 (`publicOrigin` config key)

## Merged content

Advisory only (spec feedback):
- S15: "The framework only accepts lowerCamelCase config keys in committed
  `config/<target>/<stage>.json` files (no env vars), so `PLANNER_PUBLIC_ORIGIN` → `publicOrigin`,
  etc. The spec anticipates this ('documents the mapping in HANDOFF.md'). Config also can't change
  without a redeploy, which matters for S4 (test clock)." (SRC-108)
- S4: with the server clock as a config value, "the only way to change it is to change config and
  restart, which the spec does not describe" (SRC-97).
- S20: "The SE environment says notices default to none and are set per scenario, but this
  framework's config is fixed per deploy." (SRC-113)

## Forced compromise (illustrative example)

- A test-hook override `PUT /api/__test/notices` because "this framework's config is fixed per
  deploy" (SRC-113). (The mapping of spec environment variables to lowerCamelCase keys,
  `PLANNER_PUBLIC_ORIGIN` → `publicOrigin`, is one the spec anticipates: "documents the mapping in
  HANDOFF.md" (SRC-108).)

## Questions and assumptions

- The framework-area list has no configuration value. Assumed "setup/CLI". Commented on G1
  (`ca-qoi`), topic-list.md Q1.
