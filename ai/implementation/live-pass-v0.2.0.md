# Live pass — v0.2.0 runbook

The once-per-release live pass (plan `plan-v0.2.0-testing-auth.md` §7 "Live") of the published release candidate **`0.2.0-rc03`** (npm dist-tag `next`; another version with `start --version <v>`), in a brand-new, empty **test Cloudflare account** that is set up for the first time during the pass. Since `0.2.0-rc02` the framework's Cloudflare setup takes **one token, supplied by the user** (DEC-0795…DEC-0800, `docs/components/setup.md`): `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from the environment, else from the secrets file (`~/.secrets/cloudflare`, or the file `CLOUDFLARE_SECRETS_FILE` names), and `npm run cloudflare-setup` does the whole account setup in one run and never changes the token. The pass meets that setup as a new user does (DEC-0813). It also settles the points the v0.2.0 run left *unverified* (section 4).

**Two accounts, two logins.** In this runbook, and in every prompt of the runner:
- the **primary Cloudflare account** is the Cloudflare account the owner already has (the one this sandbox's own token belongs to). The login that owns it is the **primary account login**. During the pass the runner invites the primary account login into the test Cloudflare account with the role "HTTP Applications Read"; nothing in the primary Cloudflare account changes.
- the **test Cloudflare account** is the new free account made for the pass. The **test account login** is the new login, made with a new email, whose sign-up created the test Cloudflare account. It is the Super Administrator there: it makes the two tokens and signs in to the admin app.

Each login works in its own browser profile: "the test account login's browser profile" and "the primary account login's browser profile". Every prompt starts by naming which one it is for.

**Two tokens, each with one job.**
- **`live-pass-owner`** is the runner's own token, made before the session. The runner uses it for everything that needs no human Cloudflare login, by API: it invites the primary account login, changes that login's role and back, takes a snapshot of the account after every step, reads the logs and keeps the records. It never reaches a framework command.
- **The user's token, `prototype-framework-cli`**, is the one token the framework uses, as any user's would be. The test account login makes it during the pass, from the link `npm run cloudflare-setup` prints when there is no credential, and its value is pasted into the chat once. The framework never deletes, rolls or changes it (DEC-0796), and the runner checks that after every setup run and at the end. There is no bootstrap token, no starter token and no everyday token any more.

**Who does what (owner decision DEC-0793).** The owner makes the test Cloudflare account and `live-pass-owner`, then starts one Claude session and pastes one message. The agent runs the runner, `scripts/live-pass/live-pass.mjs`, which runs every command itself, passes the user's token only to the framework's commands, waits on its own, and records everything. Whenever a human step is needed, the agent gives **one link**, names the login whose browser profile it is for, says in one to three sentences what to do there and what should be seen, and names the exact reply. Nobody describes what happened: after the run an analyst works it out from the records alone (`ai/implementation/live-pass-analysis.md`).

**The owner's manual steps** are marked **[owner, browser]** below: four before the session, then twelve short ones during it (one token, three admin-app pages, the rest sign-ins and sign-outs). Everything else is the runner's.

**Time:** about 10 minutes before the session; then about 1½ hours in one session.

---

## 1. For the owner

### Before the session

1. **[owner, browser] Make the test Cloudflare account.** Open a new browser profile (or another browser), so that the usual profile stays signed in as the primary account login. In the new profile, sign up with a **new email address** (the Free plan is enough). This creates the test account login and the test Cloudflare account, and the new profile is the test account login's browser profile:
   `https://dash.cloudflare.com/sign-up`
2. **[owner, browser] Turn on R2** in the test Cloudflare account, in the test account login's browser profile (no API can do it):
   `https://dash.cloudflare.com/?to=/:account/r2/overview`
   Press the button that enables R2 (Cloudflare may ask for a payment method; the pass stays within the free allowances). Create no bucket.
3. **[owner, browser] Make the runner's token, `live-pass-owner`,** in the test account login's browser profile, from this pre-filled link:
   ```
   https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%225bc3f8b21c554832afc660159ab75fa4%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%221af1fa2adc104452b74a9a3364202f20%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%2209b2857d1c31407795e75e3fed8617a1%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%2250fc2f43318f40e4855a35d8de5bf643%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22adc8fa2bc6124928a8b3314dc63a1235%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%2282c075da3f4647a2a03becd0fe240f8a%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22bf7481a1826f439697cb59a20b22293e%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22e086da7e2179491d91ee5f35b3ca210a%22%2C%22type%22%3A%22edit%22%7D%5D&name=live-pass-owner
   ```
   The link fills in the token's name and all eight permissions. Set only the end date, **a week from today** (the one thing the link cannot fill in), then press "Continue to summary", then "Create Token", and copy the value.
4. **[owner, browser] Copy the test Cloudflare account's ID**: the address bar shows it, `dash.cloudflare.com/<account ID>/…`.

### The session

Start **one** Claude cloud session on this repository's `main` branch, in an environment that can reach `api.cloudflare.com`, `dash.cloudflare.com`, `*.workers.dev` and `registry.npmjs.org`. Paste this message, with the three values filled in (pasting the token here is fine: it is for the empty test Cloudflare account only, and is deleted at the end):

```
Run the v0.2.0 live pass. Read only the section "For the agent in the session" of ai/implementation/live-pass-v0.2.0.md and follow it exactly. In this live-pass session you, the main agent, run the runner's commands yourself and relay its owner prompts to me live, word for word: this is an exception to the orchestrator rule in CLAUDE.md, for the live-pass sessions only (owner decisions DEC-0789 and DEC-0793).
Test Cloudflare account ID: <the ID>
Token live-pass-owner: <the value>
Primary account login's email: <the email>
```

From then on **the agent gives a link each time** a human step is needed **[owner, browser]**. Each prompt first names the login whose browser profile it is for, then gives the link, says what to do there and what should be seen, and names the reply: `ok`, a word such as `user` or `admin`, or a pasted value. If what shows differs, say so in a few words instead. Once, early on, it asks for **the user's token** (step TOK): the link is the one `npm run cloudflare-setup` printed when it found no credential; it fills in the name `prototype-framework-cli` and the six permissions, you set the end date (a week from today), create the token in the test account login's browser profile and paste its value into the chat (Cloudflare lets only a token made in the dashboard hold "Account API Tokens Edit", so the runner cannot make it). The runner works on its own in between, for up to 20 minutes during the setup and the deploys.

At the end the agent says **"THE LIVE PASS IS FINISHED"** and prints the records' R2 bucket and prefix. To have the run analysed and the test Cloudflare account cleaned up, start an analysis session (section 3) and give it those lines, the test Cloudflare account's ID and the **same token** `live-pass-owner`. No new token is needed.

### If something goes wrong

- **The agent says BLOCKED:** a step the rest depends on failed; the message says what to do. When it is fixed, the agent runs `retry`; if you decide to go on without the step, tell the agent and it runs `skip <step> "<your reason>"`.
- **The session or its container ended** in the middle: start a new session and paste the same message, with `resume` instead of `start` (the agent knows). The runner continues where it stopped and asks a waiting question again. The user's token pasted in the lost container went with it, and Cloudflare shows a token's value only once, so when a framework command needs it again the runner asks for a **new one from the same link** **[owner, browser]**; the old token stays until the analyst's cleanup deletes it. Nobody rolls or edits a token.
- **The admin app asks the test account login to sign in again** (its session lasts 15 minutes): sign in, then repeat the page.
- **You replied something wrong:** tell the agent; it records your correction (`note`).

---

## 2. What the runner does, and which login is needed when

All in one session, in this order. **[owner, browser]** marks each human step.

| Step | The runner, by API and the framework's commands | The human step, from one link |
|---|---|---|
| P1, P2 | checks tools, network, the owner token's eight permissions and that the test Cloudflare account is empty; makes the app `livepass` from `npm create @lago-morph/prototype-app@0.2.0-rc03` | — |
| P3 | invites the primary account login's email with the role "HTTP Applications Read" | **[owner, browser]** primary account login: accepts the invitation from its email |
| S1 | runs `cloudflare-setup` with no credential at all: the two template lines, where they go, the token link; keeps the link | — |
| S2 | runs it with a value that is not a token in `CLOUDFLARE_API_TOKEN` | — |
| TOK | checks the pasted token: active, named `prototype-framework-cli`, exactly the six permissions the link pre-fills; records its ID, policies and change time | **[owner, browser]** test account login: makes the user's token from the link S1 kept, sets the end date; its value is pasted |
| S4 | runs `cloudflare-setup` with the token in the framework's secrets file: the whole account setup in one run; checks everything it made, and that the token is unchanged | — |
| S5 | runs it again: nothing to do, nothing changed, the token unchanged | — |
| S6 | reads the admin app's log | **[owner, browser]** test account login: signs in to the admin app; primary account login: is refused |
| S10 | reads the auth app's database | **[owner, browser]** test account login: opens Status (no app, no sign-in yet) |
| CP, R1, R2, S9, S11, S12 | collects the logs; checks the user's token; runs "continue prototype setup" with the token in the environment; deploys `test-live` and `prodcheck` | — (R1 asks for a new user's token only if a lost container took it) |
| S13 | checks the auth app's records and the uploaded file | **[owner, browser]** test account login: logs in to the app and uploads an image; primary account login: logs in |
| S14 | **changes the primary account login's role** to Administrator, later **sets it back** (also if S14 fails or is skipped partway) | **[owner, browser]** primary account login: logs out and in twice |
| S15, S16 | — | **[owner, browser]** test account login: logs out of the app and the admin app, then opens Status again |
| S17, FIN | removes both stages, checks the user's token a last time, collects every log, uploads the records to R2 | — |

**Where the tokens go.** Every token value stays in the mode-700 secrets directory `~/.live-pass-secrets`, outside the repository. `live-pass-owner` reaches no command. The user's token reaches only the framework's commands, the way a user's would: in S4 and S5 through the framework's secrets file, which the runner writes there (`~/.live-pass-secrets/cloudflare`, mode 600) and names in `CLOUDFLARE_SECRETS_FILE`; in part 2 as the environment variables `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Every other command's `CLOUDFLARE_SECRETS_FILE` names a path of the runner's that does not exist, so no command ever reads this sandbox's own `~/.secrets/cloudflare`, and no `CLOUDFLARE_*` variable of the sandbox reaches a command: both belong to the primary Cloudflare account.

## 3. After the run: analysis and cleanup

An agent in a new session follows `ai/implementation/live-pass-analysis.md`, with the records' bucket and prefix, the test Cloudflare account's ID and the token `live-pass-owner`. It reads the records, records its findings, then deletes everything the run made (the user's token included), removes the primary account login from the test Cloudflare account, and last deletes `live-pass-owner` itself.

## 4. What the run checks

Every step records expected against observed; IDs are kept from the previous runbook where the check is the same. Results go to `results.md` in the records. Human steps are marked (browser); section 2 says which login does each.

| ID | What is expected |
|---|---|
| P1 | Tools and network; `live-pass-owner` holds its eight groups (Workers Observability optional); the test Cloudflare account empty. |
| P2 | `npm create @lago-morph/prototype-app@0.2.0-rc03` makes the app `livepass`; the installed framework is that version; a committed `config/cloudflare/prodcheck.json`. |
| P3 (browser) | The runner's invitation is sent; the test account login (Super Administrator) and the primary account login (no administrator role) are accepted members. |
| S1 | No credential in the environment or the secrets file: the two lines `CLOUDFLARE_API_TOKEN=` and `CLOUDFLARE_ACCOUNT_ID=` exactly; the secrets file's path and a session's environment variables as where they go; the token link with the name `prototype-framework-cli` and the six permissions of the framework's `TOKEN` list; "continue prototype setup"; nothing about a bootstrap or an everyday token; exit 1; no file written, nothing created (SETUP-AC-001, live). |
| S2 | A non-token value in `CLOUDFLARE_API_TOKEN`: names the setting and that it came from the environment variable, says Cloudflare does not accept it, gives the link; exit 1, nothing created (SETUP-AC-003, live). |
| TOK (browser) | The pasted token is an active account token named `prototype-framework-cli` holding exactly the six groups the link pre-fills (so the dashboard pre-fills the framework's link). Its ID, policies and change time are recorded. |
| S4 | Setup from the secrets file: both settings "from the file …", "has every permission the framework needs", "Cloudflare setup is complete.", setup version 2, the admin app's URL and the next step, exit 0, no token value in the output. Made in that one run: the `workers.dev` subdomain, both OAuth clients (C-2), Secrets Store `prototype-framework` with the clients' four entries (C-3) and the signing token's two (F-6), Worker `prototype-admin` with its bindings (C-4, E-2), Worker `prototype-auth` with its D1 database and bindings (E-9, F-3), buckets `prototype-logs`, `sst-state` and `prototype-backups` with its lifecycle rule, the setup record version 2, one token `prototype-r2-signing`. The user's token unchanged (SETUP-AC-011, DEC-0796). |
| S5 | Re-run: "Everything is already set up and current: nothing to do.", exit 0; no resource added, removed or changed; both client IDs kept; the admin app not redeployed; the user's token unchanged (SETUP-AC-002, live). |
| S6 (browser) | The test account login admitted, the primary account login refused with 403; the admin app logs "admin signed in". |
| S10 (browser) | Status before any sign-in: no app registered, no sign-in. |
| CP | Logs, records and a snapshot collected; the checkpoint stored; part 2 begins in the same session. |
| R1, R2 | The user's token verifies as the one TOK recorded; the app is there. |
| S9 | "continue prototype setup" with the token in the environment: both settings "from the environment variable …", nothing to do, no email-domain question, exit 0; the user's token unchanged; A-1 part a (the role names, read across every page of the role list); A-2 (the issuer). |
| S11 | Test stage `test-live`: deploys, health 200, mock login gives level `user`. |
| S12 | Production stage `prodcheck`: no email-domain stop, exit 0; F-1; F-4; `/start` 302 for the registered return, 400 for a foreign one; no mock login; F-5 n/a. |
| S13 (browser) | The auth app records the test account login as `admin` and the primary account login as `user`; F-8 (an uploaded object in the stage's bucket). |
| S14 (browser) | The runner sets the primary account login's role to Administrator; after signing out and in, `admin` (A-1 part b, DEC-0703); the runner sets the role back, and the next sign-in gives `user`. The role is set back even if S14 fails or is skipped partway. There is no wait for the role-refresh interval (owner decision on PR #171, option B): that a re-check does not pick up a role change is covered locally by E2E-007, and a configurable re-check interval goes to the 0.2.0 cleanup. |
| S15 (browser) | Signed out of the app and the admin app. |
| S16 (browser) | Status again: the registered app and both sign-ins (E-4). |
| S17 | Both stages removed (production after its backup); `/start` 400 and no registry row; no stage resource left; the shared resources kept. |
| FIN | All logs and records uploaded; the user's token still unchanged after every command of the run (SETUP-AC-011); the bucket and prefix printed; `live-pass-owner` covers the analysis and the cleanup. |

**No longer in the pass** (DEC-0813), with the two-token flow they checked (DEC-0796, DEC-0798): the old S1 (a starter token with no expiry; S1 is now the run with no credential), TOK-S4, TOK-S5 and C-1 (the starter tokens and their 1-day expiry, PAR-435), the bootstrap runs of the old S4 and S5, S7 and E-1 (the admin app's Account setup page in the browser: the command now does the account setup, and the page is optional), S8 and U2 (the everyday token, its four groups and the runner's roll of its value), and U3 and F-7 (whether a deploy needs Secrets Store Read, which mattered for the everyday token's groups only; the one token holds Secrets Store Write). E-8 (the signing token is made) is now part of S4.

Recorded throughout, without any human step: every command with its arguments, exit code, timing and output (secrets scrubbed); an API snapshot of the test Cloudflare account after every step; every API call's method, path and status; the Workers logs of the admin app, the auth app and the stages (the runner turns on Workers Logs for every Worker, DEC-0789); the shared log bucket; the auth app's records of who signed in with which role.

**Verified live on 2026-11-08**, on the primary Cloudflare account with temporary tokens only (each deleted afterwards; nothing else was created there):
- `GET …/tokens/permission_groups` lists every group above, with the IDs the link uses (Account Settings Write `1af1fa2a…`, Workers Observability Write `82c075da…`).
- An API-made token cannot hold "Account API Tokens Write": creating one, or adding the group to one in place, is refused with code 1001, "sub-token is not allowed to have permissions to manage other tokens". So the runner cannot make the user's token, which needs that group (the framework's `TOKEN` list); the test account login makes it in the dashboard.
- An API-made token can hold every other group the runner needs: one with Account Settings Write, D1, OAuth Client, Secrets Store, Workers Observability, Workers R2 Storage and Workers Scripts (all Write) was made, verified, listed members (Write covers Read), roles, OAuth clients and stores, and ran a Workers Observability query.
- Members: with Account Settings Read, `PUT …/members/<id>` and `POST …/members` are refused (10000); with Account Settings Write, `PUT` of an unknown member answers 1003 "Member not found for account" and `POST` without an email answers 1001 "Value required for parameter 'email'", so both accept an account token with that group.
- The role list has 184 roles on 4 pages of 50; "Administrator" (on page 4), "Super Administrator - All Privileges" and "HTTP Applications Read" exist. The previous runner read only the first page in S9; it now reads every page.

**Verified live on 2026-11-29**, read-only, with the owner's token on the primary Cloudflare account: `GET …/tokens/permission_groups` names the six IDs of the framework's token link (`deepLink("token")`) Workers Scripts Write, Workers R2 Storage Write, D1 Write, Secrets Store Write, OAuth Client Write and Account API Tokens Write, as `lib/groups.mjs` reads them; `GET …/tokens/<id>` of a token without an end date returns `modified_on` and `policies` and no `expires_on`, which TOK and the unchanged-token checks compare. On 2026-11-27 the one-token setup ran end to end on the primary Cloudflare account (`single-cloudflare-token.md` §8, SETUP-AC-011): the token's ID, status, change time and policies were the same afterwards.

**Not verified** (the pass itself shows them): that R2 cannot be enabled by API, and whether a new free account needs a payment method for it; the R2 overview link above; that the dashboard pre-fills Account Settings and Workers Observability from their IDs (DEC-0563's check covered the other six); that the framework's token link, `dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=…&name=prototype-framework-cli`, pre-fills its name and six groups for a new account's login (TOK); the whole account setup on a new, empty account rather than one that already had some of it (S4); and an invitation actually sent to and accepted by a real email, and a role change of a real member (the request bodies `{"email","roles":[<id>]}` and `{"roles":[{"id"}]}` follow Cloudflare's API reference).

Already confirmed, so not an open point of this pass: a token holding only Secrets Store Read lists the stores and a store's secrets and is refused writes (DEC-0788). Not in this pass (owner decisions on PR #171): U1, whether the admin app's grant updates an everyday token it did not create (the name matching it probed is being redesigned in the 0.2.0 cleanup), and E-10, the "Clean up v0.1.x email" page (the owner has no v0.1.x installs). Also not checked: F-5 (needs a 0.1.x stage) and the removal of a member at the next sign-in (E2E-007 step 4 covers it locally).

## 5. Cost and cleanup

**Made by the pass and kept for the analyst:** OAuth clients `prototype-framework-admin` and `prototype-framework-sign-in`; Workers `prototype-admin` and `prototype-auth`; D1 `prototype-auth`; R2 buckets `prototype-logs`, `sst-state`, `prototype-backups` (with the `prodcheck` backup) and `live-pass-records`; Secrets Store `prototype-framework` with six entries; API tokens `prototype-framework-cli` (the user's; more than one if a lost container made the owner make another), `prototype-r2-signing` and `live-pass-owner`; the primary account login's membership in the test Cloudflare account. All within the Free plan's allowances at this scale.

**Removed by the pass itself:** both stages (S17). The runner makes no token and no Worker of its own.

**Cleanup** is the analyst's, with `live-pass-owner`, after the records are read (`live-pass-analysis.md` §4). What remains in the test Cloudflare account afterwards: the test account login (its Super Administrator), its `workers.dev` subdomain and Workers Logs history, which expire on their own.

---

## For the agent in the session

You run the live pass's runner for the owner. Read only this section.

**Exception to `CLAUDE.md` (owner decisions DEC-0789 and DEC-0793).** In the live-pass session only, you, the session's main agent, run `scripts/live-pass/` yourself and relay its prompts to the owner live. This overrides the orchestrator rule in `CLAUDE.md` (the main agent runs nothing and delegates) for this purpose only: do not spawn subagents for the runner, and do nothing else that the rule forbids.

1. **Save the owner's first message, then start.** The message holds the test Cloudflare account's ID, the token `live-pass-owner` and the primary account login's email. With your file-writing tool (never a shell command that holds the value), write the ID as the only content of `~/.live-pass-secrets/CLOUDFLARE_ACCOUNT_ID` and the token as the only content of `~/.live-pass-secrets/LIVE_PASS_OWNER_TOKEN`. Then run `chmod 700 ~/.live-pass-secrets && chmod 600 ~/.live-pass-secrets/*`, and start with `node scripts/live-pass/live-pass.mjs start --primary-login <the email>` (after an interruption: save the same two files, then run `node scripts/live-pass/live-pass.mjs resume`). The runner reads nothing from this sandbox's own `CLOUDFLARE_*` variables or its `~/.secrets/cloudflare`, and gives neither to any command: they belong to the primary Cloudflare account. Do not create, edit or read `~/.secrets/cloudflare` yourself either.
2. **Run the runner's commands yourself**, from the repository root, with the Bash tool's timeout at its maximum (600000 ms). They are the pass's procedure, not a test suite: run them directly, do not delegate them, and change no file in the repository.
3. **Act on the exit code:**
   - **10**: an owner step. Relay the runner's prompt (the text between `=== OWNER STEP … ===` and the line that starts "When the owner replies") to the owner **word for word**, and wait for the reply. Then do what that line says: usually `node scripts/live-pass/live-pass.mjs answer "<the reply, word for word>"`. When it asks for a pasted value, write the value the owner pasted, and nothing else, with your file-writing tool to the file it names (if that file already exists, delete it first with `rm`, so that you never read it), run the `chmod 600` it names, then run `answer saved`; if the owner replied `skip`, run `answer skip`.
   - **11**: the runner's time budget is used. Run `node scripts/live-pass/live-pass.mjs next`.
   - **1**: BLOCKED. Relay the message to the owner word for word. On their decision run `retry`, or `skip <step> "<their reason>"`. Never skip on your own.
   - **3**: the secrets directory is not as step 1 says. Fix what the message names (a missing file, a file others can read) from the owner's message, or ask the owner for the value it names; then run the same command again.
   - **0**: "THE LIVE PASS IS FINISHED". Relay the closing text to the owner word for word, then run `rm -rf ~/.live-pass-secrets` and stop.
   - Any other exit, or the Bash tool timed out: run `node scripts/live-pass/live-pass.mjs next` once; if it fails again, relay the output and stop.
4. If the owner corrects an earlier reply or tells you something the records should hold, run `node scripts/live-pass/live-pass.mjs note "<their words>"`.
5. **Never print, echo, log or commit a token's value**, and never put one in a command (`answer`, `note`, `echo`, `cat`, `env`, `printenv`, `set`). Do not read the secrets directory's files back. The owner may paste tokens for the test Cloudflare account into this chat (DEC-0793); a value of any other account is exposed, so tell the owner to make a new one.
6. Do not diagnose or fix anything during the pass. The runner records everything for the analyst.
7. `node scripts/live-pass/live-pass.mjs status` prints where the run is, at any time.
