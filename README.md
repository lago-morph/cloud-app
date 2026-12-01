# Prototype Framework

A small framework for prototype web apps (one or a few users, little data) that run unchanged on your computer and on Cloudflare Workers. It is made to be used with [Claude Code](https://claude.com/claude-code), in a cloud session or on the command line, but works as a normal command line tool too.

Each request handler gets SQL tables, key-value storage, files, configuration, secrets, a log and the signed-in user through one API. App code never sees which platform it runs on. Release 1 targets local development and Cloudflare. AWS is planned for a later release.

## What's in this repository

| Path | What it is |
| --- | --- |
| [`packages/framework`](packages/framework/README.md) | `@lago-morph/prototype-framework`: the framework and its command line tool `prototype-framework` |
| [`packages/create-prototype-app`](packages/create-prototype-app) | `@lago-morph/create-prototype-app`: `npm create @lago-morph/prototype-app` |
| [`packages/prototype-framework-skill`](packages/prototype-framework-skill) | `@lago-morph/prototype-framework-skill`: the Claude Code skill alone, for a cloud environment's setup script |
| [`skill/`](skill/SKILL.md) | The Claude Code skill and plugin `prototype-framework` |
| [`apps/template`](apps/template/README.md) | The app that `npm create` copies |
| `apps/reference`, `apps/demo` | Example apps used by the tests |
| [`docs/`](docs/README.md) | Specification and design documents |
| `tests/compliance` | The compliance tests that check the specification |

## Install

You need Node.js 22 (22.22.0 or a newer 22.x) and git. Local development needs no account of any kind.

### Start a new app

```sh
npm create @lago-morph/prototype-app@latest my-app
cd my-app
npm run dev
```

If you are evaluating a development release (release candidate), use `@next` instead of `@latest`: `npm create @lago-morph/prototype-app@next my-app`.

This makes the folder `my-app` from the template app and installs its dependencies. It copies the Claude Code skill into `.claude/skills/`, gives each secret a random local value and makes a git repository with a first commit. You can also open the folder in Claude Code and say what to build.

### Put it on Cloudflare

You need a Cloudflare account. The Workers Free plan is enough. Setup needs one Cloudflare API token and your account ID, and one command.

1. In the app's folder, run:

   ```sh
   npm run cloudflare-setup
   ```

   In Claude Code, say "set up Cloudflare" instead. With no token yet, setup prints a two-line template (`CLOUDFLARE_API_TOKEN=`, `CLOUDFLARE_ACCOUNT_ID=`) and a pre-filled dashboard link for the token.
2. Make the token from the link (any expiry, or none; a token you already have with more permissions works too). Fill in the two lines and put them in `~/.secrets/cloudflare` in your home directory, which every app and session on the machine shares, or in a cloud session's environment variables. The environment wins over the file.
3. Run setup again (or say "continue prototype setup"). It checks the token's permissions, naming any that are missing, and sets the account up in one run: the account's OAuth clients with their secrets in Cloudflare Secrets Store, the auth app, the shared resources and the admin app. The framework never deletes, rolls or changes your token.

[QUICKSTART.md](QUICKSTART.md) has every step, including the cloud session variant.

### Sign-in

On Cloudflare, people sign in with their Cloudflare account, through the account's auth app. One auth app signs people in for all your apps, and the apps themselves hold no Cloudflare credential. Only members of your Cloudflare account can sign in. A member whose account role is "Super Administrator - All Privileges" or "Administrator" is the app's admin; any other member is a user. To make someone an admin, give them one of those two roles in the Cloudflare account (Manage Account → Members). The change takes effect at their next sign-in, to any app on the account; their other open sessions follow within 5 minutes.

Locally and on `test-` stages, the authentication mock signs people in instead, so development and tests need no real sign-in.

### The Claude Code skill

Before you build an app to an existing specification, check what the framework does not do: [skill/reference/limits.md](skill/reference/limits.md).

- **Apps made with `npm create`** already carry the skill in `.claude/skills/prototype-framework/`.
- **Cloud sessions:** add the setup script in [QUICKSTART.md](QUICKSTART.md#the-skill-in-every-cloud-session-the-setup-script) to your environment's settings.
- **Command line, as a plugin, for one project:** in a Claude Code session in the project's folder, `/plugin marketplace add lago-morph/cloud-app`, then `/plugin install prototype-framework@lago-morph` and choose **Install for all collaborators on this repository (project scope)** (or **Install for you, in this repo only (local scope)**); from a shell, `claude plugin marketplace add lago-morph/cloud-app`, then `claude plugin install prototype-framework@lago-morph --scope project`. Avoid the default user scope, which turns it on in every project. Apps made with `npm create` already carry the skill and need no plugin.

### Upgrade an app

```sh
npm run upgrade
```

This moves the app to the latest framework release, refreshes its skill copy and runs `npm run verify`. If you are evaluating a development release (release candidate), use `npm run upgrade -- --next` instead; an app already on a candidate follows `next` with plain `npm run upgrade`, moving to the newer of `latest` and `next`. `npm run version-check` only reports whether a newer release exists. See [CHANGELOG.md](CHANGELOG.md) for what each release changes.

### Upgrade from 0.1.x

0.2.0 replaces sign-in by email and password with sign-in with Cloudflare. It is a breaking release (before 1.0.0, a minor version may make breaking changes):

- **Password accounts and sessions are dropped.** Everyone signs in again with Cloudflare. New framework migrations drop the old sign-in and test-mail tables; they run with the app's migrations, on the next `dev` or `deploy`.
- **Removed:** the password pages and endpoints, the `mail` command and the mail sink, the email domain and Email Service setup, and the `admins` command, with the template's `mail` and `admins` scripts. Admins are now the account's members with one of its two administrator roles (see [Sign-in](#sign-in)). Cloudflare setup no longer needs Workers Paid or a domain on Cloudflare DNS.
- **Set up again.** `npm run upgrade` to 0.2.0 points you to setup ([Put it on Cloudflare](#put-it-on-cloudflare)): one token with the listed permissions and your account ID in `~/.secrets/cloudflare` (or the environment), then `npm run cloudflare-setup`. `.env.cloudflare` is no longer read: delete it.
- **Cleanup is optional.** The admin app offers to remove the 0.1.x email resources (routing rules, test mailbox, the `prototype-mailsink` Worker and bucket, the sending domain). It never does so on its own.

## Working on the framework

```sh
git clone https://github.com/lago-morph/cloud-app
cd cloud-app
npm ci
npm run verify
```

`npm run verify` builds the framework, then typechecks, lints and runs the unit tests and the template and reference apps' checks. The integration and e2e tests that sign in through the auth app need Docker with its daemon running: they run mock-oauth2-server from its pinned image, one container per test run, started by the first test that needs it and removed at the end (also on Ctrl-C). To keep one running across runs instead, `eval "$(npm run -s docker:start)"` starts it and sets `MOCK_OAUTH2_URL`; `npm run docker:stop` removes it.

Start with [docs/README.md](docs/README.md) for the specification, and [docs/RELEASING.md](docs/RELEASING.md) for how releases are published.

## License

[MIT](LICENSE)
