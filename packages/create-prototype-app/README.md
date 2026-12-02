# @lago-morph/create-prototype-app

Starts a new app on [@lago-morph/prototype-framework](https://www.npmjs.com/package/@lago-morph/prototype-framework).

```sh
npm create @lago-morph/prototype-app@latest my-app
cd my-app
npm run dev
```

If you are evaluating a development release (release candidate), use `@next` instead of `@latest`: `npm create @lago-morph/prototype-app@next my-app`.

`npm create @lago-morph/prototype-app` runs this package (npm maps `@scope/name` to `@scope/create-name`). It:

1. copies the framework's template app into `my-app` (the folder must be empty or not exist, unless you pass `--force`, below);
2. names the app after the folder: `package.json` `name`, and the app name in `src/app.ts` and `index.html` (`--name` chooses another name for all three). An app name is 1 to 20 lowercase letters and digits, with no dashes: cloud resources are named `<app>-<stage>` and stage names may contain dashes, so a dash in an app name could give two apps the same resource names;
3. pins `@lago-morph/prototype-framework` at the release that matches this package's version;
4. copies the Claude Code skill for the framework into `.claude/skills/prototype-framework/`, so Claude Code finds it in the app's folder;
5. runs `npm install`;
6. runs `git init` (unless the folder is already inside a git repository);
7. sets a random local value for each of the app's secrets in `.dev.vars` (the Cloudflare token is not kept in the app: `npm run cloudflare-setup` later prints the two-line template `CLOUDFLARE_API_TOKEN=` / `CLOUDFLARE_ACCOUNT_ID=` for `~/.secrets/cloudflare` or the environment);
8. makes the first commit.

It asks for no account. If git is missing or a git step fails, it warns and carries on. It ends with what to do next: `cd my-app`, then `npm run dev`, or open the folder in Claude Code and say what to build.

Later, `npm run upgrade` moves the app to a newer framework release and refreshes its skill copy, and `npm run version-check` says whether that is worth doing. If you are evaluating a development release (release candidate), use `npm run upgrade -- --next` instead of `npm run upgrade`; an app already on a candidate follows `next` with plain `npm run upgrade`.

The framework needs Node.js 22: 22.22.0 or a newer 22.x (`engines`: `>=22.22.0 <23`).

## Options

Pass options after `--` with `npm create`, for example `npm create @lago-morph/prototype-app@latest my-app -- --no-install` (`@next` for a release candidate).

| Option | Does |
| --- | --- |
| `--name <app>` | App name instead of one made from the folder name, also used as the `package.json` name; no dashes (see above) |
| `--framework <spec>` | Another dependency spec for the framework, such as a `file:` tarball path |
| `--no-install` | Skip `npm install`, and the local secrets that need it |
| `--no-skill` | Do not copy the skill (install the plugin instead, below) |
| `--force` | Use a folder that is not empty without overwriting anything: every file already there is kept as it is, only the template files it lacks are added, and the files skipped are listed at the end. An existing `package.json` gains the template's missing `dependencies`, `devDependencies` and `scripts` entries (your values and other keys kept; no other template key, such as `"type": "module"`, is added); a dependency you already list in any dependency section, `peerDependencies` and `optionalDependencies` included, is not added again, and its name is listed at the end. If your `package.json` has no `"type": "module"`, it is not added; a warning gives the line to add (the build may fail without it, and adding it makes your existing `.js` files load as ES modules instead of CommonJS). An existing `.claude/settings.json` and `.gitignore` are merged with the template's (your keys and lines kept, the template's added). An existing skill copy in `.claude/skills/prototype-framework/` is kept; `npm run upgrade` refreshes it. A `package.json` or `.claude/settings.json` that is not valid JSON stops the run with nothing changed |

## The skill as a Claude Code plugin

An app made by this package already carries the skill in `.claude/skills/prototype-framework/`, so it needs no plugin. With `--no-skill`, install the plugin for that project only, not for every session. In a Claude Code session in the app's folder:

```text
/plugin marketplace add lago-morph/cloud-app
/plugin install prototype-framework@lago-morph
```

and choose **Install for all collaborators on this repository (project scope)** (or **Install for you, in this repo only (local scope)**). From a shell:

```sh
claude plugin marketplace add lago-morph/cloud-app
claude plugin install prototype-framework@lago-morph --scope project
```

This package has no runtime dependencies.

## License

MIT
