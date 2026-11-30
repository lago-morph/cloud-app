# T-25 Skill names @latest instead of the release's dist-tag

- **Topic ID:** T-25
- **Source IDs:** SRC-07 (F7)
- **Framework area:** docs/skill
- **Related topics:** T-22 (starter)

## Merged content

Primary:
- "The skill tells you to use `@latest`, but this release is on `@next`." SKILL.md ("A new app
  starts from the template: `npm create @lago-morph/prototype-app@latest <dir>`") and
  reference/local-development.md both say `@latest`. "`latest` is 0.1.1 while the skill I'm
  reading is 0.2.0-rc02. Someone following the skill's own instruction for a second app would
  silently get the old 0.1.x framework with a different auth model. Suggest: the skill copied by
  an `@next` starter should say `@next`, or say 'the same dist-tag you used'." (SRC-07)

## Forced compromise (illustrative example)

None recorded in the sources (the builder used `@next` directly).

## Questions and assumptions

None.
