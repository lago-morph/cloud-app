// Test support for scripts/live-pass/run.unit.test.ts: a stand-in for the framework CLI
// (`prototype-framework`) that reads its one credential as the real one does (the environment, then
// the secrets file; DEC-0795), changes the fake world (fake-world.mjs) the way the real commands change
// a Cloudflare account, and prints the lines the live-pass steps look for.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { addEvent, addToken, idOf, load, save } from "./fake-world.mjs";

const [cmd, ...args] = process.argv.slice(2);
const w = load();
const arg = (n) => args[args.indexOf(n) + 1];
const env = process.env;
const say = (t) => process.stdout.write(`${t}\n`);
const done = (code) => {
  save(w);
  process.exit(code);
};
// The credential as the framework reads it (DEC-0795, SETUP-REQ-002): each setting from the environment
// first, then from the secrets file, CLOUDFLARE_SECRETS_FILE or else ~/.secrets/cloudflare in the home directory.
// As token-sources.ts resolves it: `~` and `~/…` are the home directory, another relative path is read
// from the home directory, and a value of only whitespace counts as unset (here and for the two settings).
const home = (env.HOME ?? "").trim() || "/";
const defaultFile = join(home, ".secrets", "cloudflare");
const override = (env.CLOUDFLARE_SECRETS_FILE ?? "").trim();
const secretsFile = override === "" ? defaultFile : override === "~" ? home : override.startsWith("~/") ? join(home, override.slice(2)) : isAbsolute(override) ? override : resolve(home, override);
const fileValues = {};
// The file's syntax as token-sources.ts reads it: an optional `export `, optional quotes, a later line wins.
if (existsSync(secretsFile)) for (const line of readFileSync(secretsFile, "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*(?:export\s+)?(CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S*))\s*(?:#.*)?$/);
  if (m) fileValues[m[1]] = m[2] ?? m[3] ?? m[4] ?? "";
}
const setting = (n) => ((env[n] ?? "").trim() !== "" ? { value: env[n], from: `the environment variable ${n}` } : fileValues[n] ? { value: fileValues[n], from: `the file ${secretsFile}` } : undefined);
const tokenSetting = setting("CLOUDFLARE_API_TOKEN");
const accountSetting = setting("CLOUDFLARE_ACCOUNT_ID");
const tokenOf = (v) => w.tokens.find((x) => x.value === v);
// What each command was given: which token it would use (by the world's ID, "primary" for the sandbox's
// own, "other" for a value that is no token) and from where, which secrets file it read, and whether the
// account is the test Cloudflare account's. `tokenEnv`: every variable whose value is a token of the
// world or the sandbox's own, whatever its name.
const tokenEnv = {};
for (const [k, v] of Object.entries(env)) {
  if (k === "FAKE_PRIMARY_TOKEN" || !v) continue;
  const t = tokenOf(v);
  if (t) tokenEnv[k] = t.id;
  else if (v === env.FAKE_PRIMARY_TOKEN) tokenEnv[k] = "primary";
}
const tokenId = (v) => (v === undefined ? undefined : tokenOf(v)?.id ?? (v === env.FAKE_PRIMARY_TOKEN ? "primary" : "other"));
w.frameworkCalls = [...(w.frameworkCalls ?? []), { cmd, args, accountIsTest: accountSetting?.value === w.accountId, secretsFile, defaultFileRead: resolve(secretsFile) === resolve(defaultFile), token: tokenId(tokenSetting?.value), tokenFrom: tokenSetting?.from, accountFrom: accountSetting?.from, tokenEnv }];

const TOKEN_GROUPS = ["Workers Scripts Write", "Workers R2 Storage Write", "D1 Write", "Secrets Store Write", "OAuth Client Write", "Account API Tokens Write"];
const LINK = `https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=${encodeURIComponent(JSON.stringify(TOKEN_GROUPS.map((g) => ({ key: idOf(g), type: "edit" }))))}&name=prototype-framework-cli`;
/** The user's token, checked as every Cloudflare command checks it; stops the command when it is not usable. */
function credential() {
  if (!tokenSetting || !accountSetting) {
    say(`${!tokenSetting && !accountSetting ? "No Cloudflare credential was found" : `${!tokenSetting ? "CLOUDFLARE_API_TOKEN" : "CLOUDFLARE_ACCOUNT_ID"} is not set`}. The framework needs one Cloudflare API token and your account ID; setup never prints either.\n`);
    say("Copy these two lines and fill in the values:\n\nCLOUDFLARE_API_TOKEN=\nCLOUDFLARE_ACCOUNT_ID=\n");
    say(`Where the two lines go (filled in), either:\n  - on this machine, in the file ${secretsFile}, shared by every project; or\n  - as environment variables, the same two NAME=value lines.\n`);
    say(`Make the token from this pre-filled dashboard link (name prototype-framework-cli):\n  ${LINK}\n`);
    say("Then tell Claude: continue prototype setup");
    done(1);
  }
  say(`CLOUDFLARE_API_TOKEN: from ${tokenSetting.from}`);
  say(`CLOUDFLARE_ACCOUNT_ID: from ${accountSetting.from}`);
  const t = tokenOf(tokenSetting.value);
  if (!t || t.status !== "active") {
    say(`CLOUDFLARE_API_TOKEN (from ${tokenSetting.from}): Cloudflare does not accept it as an API token. Make one here: ${LINK}`);
    done(1);
  }
  if (accountSetting.value !== w.accountId) {
    say("CLOUDFLARE_ACCOUNT_ID names an account the token cannot see.");
    done(1);
  }
  const held = t.policies.flatMap((p) => p.permission_groups.map((g) => g.name));
  const missing = TOKEN_GROUPS.filter((g) => !held.includes(g));
  if (missing.length > 0) {
    say(`CLOUDFLARE_API_TOKEN lacks: ${missing.join(", ")} ${LINK}`);
    done(1);
  }
  return t;
}

if (cmd === "cloudflare-setup") {
  const t = credential();
  say("CLOUDFLARE_API_TOKEN: has every permission the framework needs");
  const current = (() => {
    try {
      return JSON.parse(w.buckets["sst-state"]?.objects["framework/account.json"]?.body ?? "{}").setupVersion === 2;
    } catch {
      return false;
    }
  })();
  if (!current) {
    // The whole account setup in one run (DEC-0798): what is missing is made; what exists is kept.
    w.subdomain ??= "fake-sub";
    if (w.oauthClients.length !== 2) {
      w.oauthClients = [
        { client_id: "cid-admin", name: "prototype-framework-admin", redirect_uris: [`https://prototype-admin.${w.subdomain}.workers.dev/callback`] },
        { client_id: "cid-signin", name: "prototype-framework-sign-in", redirect_uris: [`https://prototype-auth.${w.subdomain}.workers.dev/callback`] },
      ];
    }
    if (w.stores.length === 0) w.stores = [{ id: "store1", name: "prototype-framework", secrets: [] }];
    const store = w.stores[0];
    const entry = (name, comment) => {
      if (!store.secrets.some((x) => x.name === name)) store.secrets.push({ id: `s${store.secrets.length + 1}`, name, comment });
    };
    for (const [n, c] of [["PROTOTYPE_ADMIN_CLIENT_ID", "cid-admin"], ["PROTOTYPE_ADMIN_CLIENT_SECRET", "cid-admin"], ["PROTOTYPE_SIGNIN_CLIENT_ID", "cid-signin"], ["PROTOTYPE_SIGNIN_CLIENT_SECRET", "cid-signin"]]) entry(n, c);
    w.workers["prototype-admin"] ??= {
      created_on: "2026-11-03T00:00:00Z", modified_on: new Date().toISOString(), compatibility_flags: ["nodejs_compat"], observability: null, secrets: [],
      bindings: [{ type: "secrets_store_secret", name: "ADMIN_CLIENT_ID", store_id: "store1", secret_name: "PROTOTYPE_ADMIN_CLIENT_ID" }, { type: "secrets_store_secret", name: "ADMIN_CLIENT_SECRET", store_id: "store1", secret_name: "PROTOTYPE_ADMIN_CLIENT_SECRET" }, { type: "plain_text", name: "ADMIN_ACCOUNT_ID" }, { type: "plain_text", name: "ADMIN_APP_ORIGIN" }],
    };
    const db = "db-auth-0001";
    if (!w.d1.some((d) => d.name === "prototype-auth")) {
      w.d1.push({ uuid: db, name: "prototype-auth" });
      w.d1Rows[db] = { users: [], registry: [], codes: [], sign_ins: [] };
    }
    w.workers["prototype-auth"] ??= { created_on: "x", modified_on: "x", compatibility_flags: ["nodejs_compat"], observability: null, secrets: [], bindings: [{ type: "d1", name: "DB", id: db }, { type: "secrets_store_secret", name: "AUTH_APP_CLIENT_ID" }, { type: "secrets_store_secret", name: "AUTH_APP_CLIENT_SECRET" }, { type: "plain_text", name: "AUTH_APP_ACCOUNT_ID" }, { type: "plain_text", name: "AUTH_APP_ORIGIN" }] };
    for (const b of ["prototype-logs", "sst-state", "prototype-backups"]) w.buckets[b] ??= { objects: {}, lifecycle: b === "prototype-backups" ? { rules: [{ id: "expire" }] } : null };
    if (!w.tokens.some((x) => x.name === "prototype-r2-signing")) addToken(w, { name: "prototype-r2-signing", groups: ["Workers R2 Storage Write"] });
    const signingId = w.tokens.find((x) => x.name === "prototype-r2-signing").id;
    entry("PROTOTYPE_R2_ACCESS_KEY_ID", signingId);
    entry("PROTOTYPE_R2_SECRET_ACCESS_KEY", signingId);
    // The container is lost in the middle of setup, before the setup record is written.
    if (w.loseContainerOnSetup) {
      delete w.loseContainerOnSetup;
      save(w);
      process.kill(process.ppid, "SIGKILL");
      process.exit(137);
    }
    w.buckets["sst-state"].objects["framework/account.json"] = { body: JSON.stringify({ setupVersion: 2, frameworkVersion: "0.2.0-rc03" }) };
  }
  // A framework that edits the user's token (what DEC-0796 forbids): Cloudflare records the edit's time.
  if (w.editUserTokenOnSetup) {
    delete w.editUserTokenOnSetup;
    t.modified_on = new Date(Date.parse(t.modified_on) + 60_000).toISOString();
  }
  w.setupTokensUsed = [...(w.setupTokensUsed ?? []), t.id];
  say("");
  say(current ? "Everything is already set up and current: nothing to do." : "Cloudflare setup is complete.");
  say("  account: Live pass test account");
  say("  account setup: current (setup version 2)");
  if (!current) say(`  admin app (optional; status and cleanup pages): https://prototype-admin.${w.subdomain}.workers.dev`);
  say("\nNext step: deploy a test stage: npm run deploy -- --target cloudflare --stage test-first (or ask Claude to deploy a test stage).");
  // The container is lost just after setup finished, before the runner recorded it.
  if (w.loseContainerAfterSetup) {
    delete w.loseContainerAfterSetup;
    save(w);
    process.kill(process.ppid, "SIGKILL");
    process.exit(137);
  }
  done(0);
}

credential();
const stage = arg("--stage");
const app = "livepass";
const name = `${app}-${stage}`;

if (cmd === "deploy") {
  if (!w.workers[name]) {
    w.workers[name] = { created_on: new Date().toISOString(), modified_on: new Date().toISOString(), compatibility_flags: ["nodejs_compat"], observability: null, secrets: [], bindings: [] };
    w.d1.push({ uuid: randomUUID(), name: `${name}-db` });
    w.buckets[`${name}-files`] = { objects: {}, lifecycle: null };
  }
  if (!w.stageSecrets[name]) {
    say(`deploy stopped: set the secret apiKey with: npm run secrets -- set apiKey --target cloudflare --stage ${stage}`);
    done(1);
  }
  if (!stage.startsWith("test-")) {
    w.buckets["prototype-logs"].objects[`${app}/${stage}/2026/11/03/000000.000-error-r1.json`] = { body: JSON.stringify({ severity: "error", requestId: "r1" }) };
    w.workers[name].bindings = [{ type: "service", name: "AUTH", service: "prototype-auth", entrypoint: "AuthApp" }];
    const db = w.d1.find((d) => d.name === "prototype-auth").uuid;
    w.d1Rows[db].registry.push({ app: name, return_url: `https://${name}.${w.subdomain}.workers.dev/api/auth/callback` });
  }
  say(`deployed https://${name}.${w.subdomain}.workers.dev`);
  done(0);
}

if (cmd === "secrets") {
  let input = "";
  process.stdin.on("data", (d) => (input += d));
  process.stdin.on("end", () => {
    w.stageSecrets[name] = input.length > 0;
    say(`set apiKey on ${name}`);
    done(0);
  });
} else if (cmd === "remove") {
  if (!stage.startsWith("test-")) {
    if (arg("--confirm-production") !== stage) done(2);
    w.buckets["prototype-backups"].objects[`${app}/${stage}/20261103T000000Z/manifest.json`] = { body: "{}", type: "application/json" };
    say(`backup: prototype-backups/${app}/${stage}/20261103T000000Z/`);
    const db = w.d1.find((d) => d.name === "prototype-auth").uuid;
    w.d1Rows[db].registry = w.d1Rows[db].registry.filter((r) => r.app !== name);
  }
  delete w.workers[name];
  w.d1 = w.d1.filter((d) => d.name !== `${name}-db`);
  delete w.buckets[`${name}-files`];
  addEvent(w, name, "removed");
  say(`removed ${name}`);
  done(0);
} else if (cmd !== "deploy" && cmd !== "cloudflare-setup") {
  say(`fake framework: unknown command ${cmd}`);
  done(2);
}
