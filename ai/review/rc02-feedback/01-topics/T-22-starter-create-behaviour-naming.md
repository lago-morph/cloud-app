# T-22 Starter (create): git behaviour, help, app and package naming

- **Topic ID:** T-22
- **Source IDs:** SRC-01 (F1), SRC-03 (F3), SRC-04 (F4), SRC-08 (F8)
- **Framework area:** setup/CLI
- **Related topics:** T-25 (dist-tag in the skill), T-28 (positives)

## Merged content

Primary:
- "No nested git repository was created — good." The starter printed `This folder is inside an
  existing git repository: no new repository, and nothing committed.` "(The task brief
  anticipated a nested `.git`; with 0.2.0-rc02 it didn't happen.)" A probe run in an empty
  `/tmp/probe` does `git init` and a first commit, "which is fine there." (SRC-01)
- "App name rules forbid dashes. `--name <app>: 1-20 lowercase letters and digits`. My target
  hostname is `cloud-app-test`, so I had to pick `cloudapptest`. Not a problem, just a small
  surprise; I'd have expected kebab-case to be allowed since Worker names allow it. Uncertain
  whether there is a reason (D1/KV naming?)." (SRC-03)
- "`--help` is clear and short. Usage line listed every flag; `--no-install` let me probe the
  layout in /tmp first. Positive." (SRC-04)
- "`package.json` name is `app` (the directory), not the `--name` I passed. `npm run` prints
  `> app@0.0.0 ...`. `src/app.ts` correctly has `name: "cloudapptest"`." local-development.md says
  the starter "names the app after the directory (`package.json` and `name` in `src/app.ts`; pass
  `-- --name <name>` to choose)", "which I read as both getting the `--name`. Minor; uncertain
  whether intended." (SRC-08)

## Forced compromise (illustrative example)

- The app is named `cloudapptest` instead of `cloud-app-test` (SRC-03).

## Questions and assumptions

None.
