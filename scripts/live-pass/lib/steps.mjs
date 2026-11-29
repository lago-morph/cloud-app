// The live pass's steps, in order, all in one Claude session (DEC-0793, DEC-0813): part 1 (the setup
// as a new user meets it: no credential, a bad paste, the one token made from the link setup prints,
// the whole account setup in one run, the re-run; the admin app's sign-in and Status page), the
// checkpoint, part 2 (stages, sign-ins, role change, removal), the finish. In the state and the records
// a part is a "session" (1 or 2).
// Step and check IDs keep the runbook's (ai/implementation/live-pass-v0.2.0.md): S1–S17 are its
// steps, the others (A-, C-, E-, F-) its checks of points the run left unverified; TOK is the user's
// token, the one token the framework uses (DEC-0795).
//
// The runner does by API everything that needs no human Cloudflare login: the tester's invitation and
// role changes, the snapshots, the checks. It never changes the user's token (DEC-0796): it only reads
// it with the owner's token, and checks after every setup run that it is unchanged (SETUP-AC-011).
// Each owner prompt is one link, one to three sentences on what to do there and what the owner should
// see, and the exact reply. Every step records observations: what was expected, what was observed,
// pass true/false, or null for a fact recorded without a verdict. After a reply the runner verifies
// what it can through the API, the auth app's database and the Workers logs.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linkGroups, OWNER_GROUPS, USER_TOKEN_GROUPS, USER_TOKEN_NAME } from "./groups.mjs";
import { SECRET } from "./secrets.mjs";
import { RewindRequest } from "./engine.mjs";
import { find } from "./snapshot.mjs";

// ---- Fixed names (framework constants this pass checks against) ----
export const ADMIN_ROLES = ["Super Administrator - All Privileges", "Administrator"]; // PAR-413
export const SUPER_ADMIN = "Super Administrator - All Privileges";
export const TEST_STAGE = "test-live";
export const PROD_STAGE = "prodcheck";
const ADMIN_SCRIPT = "prototype-admin";
const AUTH_SCRIPT = "prototype-auth";
const STORE = "prototype-framework"; // PAR-437
const CLIENTS = { admin: "prototype-framework-admin", signin: "prototype-framework-sign-in" };
const CLIENT_SECRETS = { admin: ["PROTOTYPE_ADMIN_CLIENT_ID", "PROTOTYPE_ADMIN_CLIENT_SECRET"], signin: ["PROTOTYPE_SIGNIN_CLIENT_ID", "PROTOTYPE_SIGNIN_CLIENT_SECRET"] };
const SIGNING_SECRETS = ["PROTOTYPE_R2_ACCESS_KEY_ID", "PROTOTYPE_R2_SECRET_ACCESS_KEY"];
const SETUP_VERSION = 2; // ACCOUNT_SETUP_VERSION, PAR-332
export const TESTER_ROLE = "HTTP Applications Read";
// Every prompt names its login (`who`): "test" is the test account login (the new login whose sign-up made
// the test Cloudflare account; its Super Administrator), "primary" the primary account login (the login
// that owns the primary Cloudflare account, invited into the test Cloudflare account). In the records the
// two are `facts.owner` and `facts.tester`.
const SHARED_BUCKETS = ["prototype-logs", "sst-state", "prototype-backups"];
/** Text that belongs to the removed two-token flow (DEC-0796): no setup output may hold it. */
const TWO_TOKEN_TEXT = ["CLOUDFLARE_BOOTSTRAP_TOKEN", "bootstrap token", "everyday token"];
/** The token link in setup's output: the dashboard's token page, pre-filled. */
const TOKEN_LINK = /https:\/\/dash\.cloudflare\.com\/\S*api-tokens\S*/;
// ---- Small helpers ----
const out = (rec) => `${rec.stdout}\n${rec.stderr}`;
const sorted = (a) => [...a].sort();
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const ok = (answer) => /^\s*ok\b/i.test(answer);
const appUrl = (ctx, stage) => `https://${ctx.state.appName}-${stage}.${ctx.facts.subdomain}.workers.dev`;
const workerOf = (ctx, stage) => `${ctx.state.appName}-${stage}`;
const groupsOf = (token) => sorted((token?.policies ?? []).flatMap((p) => p.groups));

function expectExit(ctx, rec, code, check) {
  ctx.observe("exit code", { check, expected: code, observed: rec.exitCode, pass: rec.exitCode === code });
}
function expectText(ctx, rec, texts, check) {
  for (const t of texts) ctx.observe(`output has "${t}"`, { check, expected: `output contains: ${t}`, observed: out(rec).includes(t) ? "present" : "absent", pass: out(rec).includes(t) });
}
function expectNoText(ctx, rec, texts, check) {
  for (const t of texts) ctx.observe(`output lacks "${t}"`, { check, expected: `output does not contain: ${t}`, observed: out(rec).includes(t) ? "present" : "absent", pass: !out(rec).includes(t) });
}
function expectNoSecret(ctx, rec, check) {
  const hits = Object.keys(rec.rawSecretHits ?? {});
  ctx.observe("no token value in output", { check, expected: "no known token value in the command's output", observed: hits.length === 0 ? "none" : `found: ${hits.join(", ")}`, pass: hits.length === 0 });
}
const replyCheck = (ctx, answer, what) => ctx.observe("owner reply", { expected: `"ok": ${what}`, observed: answer, pass: ok(answer) });
const levelOf = (answer) => (/admin/i.test(answer) ? "admin" : /user/i.test(answer) ? "user" : answer);

/** The user's token as the owner's token reads it (never with the user's own token): what SETUP-AC-011 compares before and after. */
async function userTokenNow(ctx, id) {
  const t = await ctx.tokenDetails(id);
  return t.ok ? { id, name: t.name, status: t.status, modified_on: t.modified_on, expires_on: t.expires_on ?? null, policies: t.policies } : { id, error: t.error };
}

/** The owner part that asks for the user's token, made from the link setup printed (S1), pasted into the chat and saved. */
function userTokenPart({ when, again = false } = {}) {
  return {
    ...(when ? { when } : {}),
    saveAs: SECRET.user,
    prompt: (ctx) => ({
      link: ctx.facts.tokenLink,
      who: "test",
      text: [
        ...(again ? ["The user's token was pasted in a container that is gone, and Cloudflare shows a token's value only once, so make a new one from the same link (the analyst deletes the old one)."] : []),
        `This is the link cloudflare-setup printed: it fills in the name ${USER_TOKEN_NAME} and the six permissions; keep them all, and set the end date to a week from today, as for live-pass-owner.`,
        "Then press \"Continue to summary\" and \"Create Token\", and copy the token's value.",
      ],
      reply: "paste the value into this chat",
    }),
    async verify(ctx) {
      const value = ctx.secretValue(SECRET.user);
      if (!value) {
        ctx.observe("user's token saved", { check: "TOK", expected: `the pasted value saved as ${ctx.vault.dir}/${SECRET.user}`, observed: "not saved", pass: false });
        return;
      }
      ctx.secret(SECRET.user, value);
      const v = await ctx.verify(value);
      ctx.observe("user's token", { check: "TOK", expected: "an active account token of the test Cloudflare account", observed: v.ok ? { id: v.id, status: v.status, kind: v.kind, expiresOn: v.expiresOn } : v.error, pass: v.ok && v.status === "active" && v.kind === "account" });
      if (!v.ok) return;
      const t = await userTokenNow(ctx, v.id);
      const groups = (t.policies ?? []).flatMap((p) => p.groups ?? []).sort();
      ctx.observe("its name", { check: "TOK", expected: USER_TOKEN_NAME, observed: t.name ?? t.error, pass: t.name === USER_TOKEN_NAME });
      ctx.observe("its groups", { check: "TOK", expected: USER_TOKEN_GROUPS, observed: groups, pass: same(groups, USER_TOKEN_GROUPS) });
      const fromLink = linkGroups(ctx.facts.tokenLink ?? "");
      ctx.observe("the link pre-filled every group", { check: "TOK", expected: fromLink ?? "the groups of the link setup printed", observed: groups, pass: fromLink !== null && same(groups, fromLink) });
      const earlier = ctx.facts.userToken && ctx.facts.userToken.id !== v.id ? [...(ctx.facts.replacedUserTokenIds ?? []), ctx.facts.userToken.id] : ctx.facts.replacedUserTokenIds;
      ctx.setFacts({ userToken: { id: v.id, before: t }, ...(earlier ? { replacedUserTokenIds: earlier } : {}) });
    },
  };
}

/** Why the user's token is asked for again: its value was only in a lost container's secrets directory. */
function lostUserToken(ctx) {
  return `the user's token pasted earlier is not in this container's secrets directory (${ctx.vault.dir}/${SECRET.user}): a lost container takes it along, so the runner asks for a new one from the same link`;
}

/** SETUP-AC-011: the user's token still verifies, with the same ID, status, policies and change time as when it was pasted (the framework never changes it, DEC-0796). */
async function checkUserTokenUnchanged(ctx, check) {
  const before = ctx.facts.userToken?.before;
  const now = await userTokenNow(ctx, ctx.facts.userToken?.id);
  const value = ctx.secretValue(SECRET.user);
  const v = value ? await ctx.verify(value) : { ok: false, error: "not in the secrets directory" };
  const unchanged = !!before && !now.error && now.status === "active" && now.modified_on === before.modified_on && now.expires_on === before.expires_on && JSON.stringify(now.policies) === JSON.stringify(before.policies);
  ctx.observe("the user's token unchanged", { check, expected: { status: "active", modified_on: before?.modified_on, expires_on: before?.expires_on, policies: "as when it was pasted" }, observed: now.error ?? { status: now.status, modified_on: now.modified_on, expires_on: now.expires_on, policiesSame: JSON.stringify(now.policies) === JSON.stringify(before?.policies) }, pass: unchanged });
  ctx.observe("the user's token still verifies", { check, expected: `active, ID ${ctx.facts.userToken?.id}`, observed: v.ok ? { id: v.id, status: v.status } : v.error, pass: v.ok && v.id === ctx.facts.userToken?.id, ...(value ? {} : { note: "its value is not in this container: the API record above decides" }) });
}

/** Is the account set up and current (the setup record at SETUP_VERSION, the admin app and both OAuth clients)? */
const setupCurrent = (snap) => find.bucket(snap, "sst-state")?.frameworkRecords?.["framework/account.json"]?.setupVersion === SETUP_VERSION && !!find.worker(snap, ADMIN_SCRIPT) && !!find.oauthClient(snap, CLIENTS.admin) && !!find.oauthClient(snap, CLIENTS.signin);

/** What the one setup run made (DEC-0798): the auth app with its D1 database, the shared buckets, the setup record, the signing token and its entries. */
function checkAccountSetup(ctx, s) {
  const auth = find.worker(s, AUTH_SCRIPT);
  ctx.observe("auth app Worker", { check: "S4", expected: `Worker ${AUTH_SCRIPT}`, observed: auth ? "deployed" : "absent", pass: auth !== undefined });
  const db = find.d1(s, AUTH_SCRIPT);
  ctx.observe("auth app D1", { check: "S4", expected: `D1 database ${AUTH_SCRIPT}`, observed: db ? db.uuid : "absent", pass: db !== undefined });
  for (const b of SHARED_BUCKETS) ctx.observe(`bucket ${b}`, { check: "S4", expected: "exists", observed: find.bucket(s, b) ? "exists" : "absent", pass: find.bucket(s, b) !== undefined });
  const backups = find.bucket(s, "prototype-backups");
  ctx.observe("backup lifecycle rule", { check: "S4", expected: "a lifecycle rule on prototype-backups (PAR-311)", observed: backups?.lifecycle ?? "absent", pass: Array.isArray(backups?.lifecycle?.rules) && backups.lifecycle.rules.length > 0 });
  const record = find.bucket(s, "sst-state")?.frameworkRecords?.["framework/account.json"];
  ctx.observe("setup record", { check: "S4", expected: `framework/account.json with setupVersion ${SETUP_VERSION}`, observed: record ?? "absent", pass: record?.setupVersion === SETUP_VERSION });
  const signing = find.tokens(s, "prototype-r2-signing");
  ctx.observe("signing token", { check: "S4", expected: "one token prototype-r2-signing, made by setup", observed: signing.map((t) => ({ id: t.id, status: t.status, groups: groupsOf(t) })), pass: signing.length === 1 });
  const a = find.secret(s, STORE, SIGNING_SECRETS[0]);
  const b = find.secret(s, STORE, SIGNING_SECRETS[1]);
  ctx.observe("signing entries' comment", { check: "F-6", expected: `${SIGNING_SECRETS.join(" and ")} carry the same comment, the ID of prototype-r2-signing`, observed: { [SIGNING_SECRETS[0]]: a?.comment ?? "(missing)", [SIGNING_SECRETS[1]]: b?.comment ?? "(missing)", tokenId: signing[0]?.id }, pass: !!a && !!b && a.comment === b.comment && a.comment === signing[0]?.id });
  if (auth) {
    const dbb = find.binding(auth, "DB");
    ctx.observe("auth DB binding", { check: "E-9", expected: "DB as d1", observed: dbb ?? "absent", pass: dbb?.type === "d1" });
    ctx.observe("D1 binding's ID field", { check: "F-3", expected: "record whether it carries id or database_id", observed: dbb ? { id: dbb.id ?? null, database_id: dbb.database_id ?? null } : "absent", pass: dbb ? (dbb.id ?? dbb.database_id) !== undefined : false });
    for (const n of ["AUTH_APP_CLIENT_ID", "AUTH_APP_CLIENT_SECRET"]) ctx.observe(`binding ${n}`, { check: "E-9", expected: "secrets_store_secret", observed: find.binding(auth, n)?.type ?? "absent", pass: find.binding(auth, n)?.type === "secrets_store_secret" });
    for (const n of ["AUTH_APP_ACCOUNT_ID", "AUTH_APP_ORIGIN"]) ctx.observe(`binding ${n}`, { check: "E-9", expected: "plain_text", observed: find.binding(auth, n)?.type ?? "absent", pass: find.binding(auth, n)?.type === "plain_text" });
  }
  ctx.setFacts({ authDbId: db?.uuid ?? null, signingTokenId: signing[0]?.id ?? null });
}

/** The two lines of the credential's sources (SETUP-REQ-002). */
const sourceLines = (from) => [`CLOUDFLARE_API_TOKEN: from ${from("CLOUDFLARE_API_TOKEN")}`, `CLOUDFLARE_ACCOUNT_ID: from ${from("CLOUDFLARE_ACCOUNT_ID")}`];

/** The user's token for a setup step, or back to TOK when a lost container took it. */
function needUserToken(ctx) {
  if (!ctx.secretValue(SECRET.user)) throw new RewindRequest(["TOK"], lostUserToken(ctx));
}

/** "Nothing created": no resource added or changed between two snapshots (a token's use time is not compared). */
function nothingCreated(ctx, before, after, check) {
  const diff = ctx.diff(before, after);
  ctx.observe("nothing created", { check, expected: "no resource added, removed or changed", observed: diff, pass: diff.added.length === 0 && diff.removed.length === 0 && diff.changed.length === 0 });
}

/** Sets the primary account login's role back to its first role (S14), and records it. */
async function restoreRole(ctx) {
  const t = ctx.facts.tester;
  const r = await ctx.setMemberRoles(t?.memberId, t?.roleIds ?? []);
  ctx.observe("role set back", { check: "S14", expected: t?.roles, observed: r.ok ? { status: r.status, roles: r.roles } : r.error, pass: r.ok });
  const m = await eventually(ctx, (s) => {
    const x = find.member(s, t?.email);
    return x && same(x.roles, t?.roles ?? []) ? x : undefined;
  });
  if (r.ok && m) ctx.setFacts({ roleRestored: true, roleRestoredAt: new Date().toISOString() });
}


/** The owner and the tester from the members list: owner = Super Administrator, tester = the other accepted member. */
export function people(snapshot) {
  const accepted = (snapshot.members?.items ?? []).filter((m) => m.status === "accepted");
  const owner = accepted.find((m) => m.roles.includes(SUPER_ADMIN));
  const others = accepted.filter((m) => m !== owner);
  return { owner, tester: others.length === 1 ? others[0] : undefined, others, pending: (snapshot.members?.items ?? []).filter((m) => m.status !== "accepted") };
}

const isAdminRole = (roles) => roles.some((r) => ADMIN_ROLES.includes(r));


/** Polls a condition on fresh snapshots (Cloudflare lists can lag a few seconds). */
async function eventually(ctx, fn, { tries = 6, waitMs = 5000 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    last = await fn(await ctx.freshSnapshot());
    if (last) return last;
    await new Promise((r) => setTimeout(r, waitMs));
  }
  return last;
}

async function checkSecretsStore(ctx, snap) {
  const store = find.store(snap, STORE);
  ctx.observe("Secrets Store store", { check: "C-3", expected: `one store named ${STORE} (PAR-437), created by setup`, observed: (snap.secretsStore.items ?? []).map((s) => s.name), pass: store !== undefined && snap.secretsStore.items.length === 1 });
  for (const kind of ["admin", "signin"]) {
    const [idName, secretName] = CLIENT_SECRETS[kind];
    const a = find.secret(snap, STORE, idName);
    const b = find.secret(snap, STORE, secretName);
    const client = find.oauthClient(snap, CLIENTS[kind]);
    const clientId = client?.client_id ?? client?.id;
    ctx.observe(`${kind} client's entries`, {
      check: "C-3",
      expected: `${idName} and ${secretName} exist and carry the same non-empty comment, the ${CLIENTS[kind]} client's ID`,
      observed: { [idName]: a?.comment ?? "(missing)", [secretName]: b?.comment ?? "(missing)", clientId: clientId ?? "(client not listed)" },
      pass: a !== undefined && b !== undefined && !!a.comment && a.comment === b.comment && (clientId === undefined || a.comment === clientId),
    });
  }
  if (store) ctx.setFacts({ storeId: store.id });
}

function checkAdminWorker(ctx, snap) {
  const w = find.worker(snap, ADMIN_SCRIPT);
  ctx.observe("admin app Worker", { check: "S4", expected: `Worker ${ADMIN_SCRIPT} deployed`, observed: w ? `deployed, modified ${w.modified_on}` : "absent", pass: w !== undefined });
  if (!w) return;
  ctx.observe("nodejs_compat", { check: "E-2", expected: "compatibility flag nodejs_compat", observed: w.compatibility_flags, pass: (w.compatibility_flags ?? []).includes("nodejs_compat") });
  for (const n of ["ADMIN_CLIENT_ID", "ADMIN_CLIENT_SECRET"]) {
    const b = find.binding(w, n);
    ctx.observe(`binding ${n}`, { check: "C-4", expected: "secrets_store_secret", observed: b ? { type: b.type, store_id: b.store_id, secret_name: b.secret_name } : "absent", pass: b?.type === "secrets_store_secret" });
  }
  for (const n of ["ADMIN_ACCOUNT_ID", "ADMIN_APP_ORIGIN"]) {
    const b = find.binding(w, n);
    ctx.observe(`binding ${n}`, { check: "E-2", expected: "plain_text", observed: b ? { type: b.type } : "absent", pass: b?.type === "plain_text" });
  }
}

function checkClients(ctx, snap) {
  for (const kind of ["admin", "signin"]) {
    const c = find.oauthClient(snap, CLIENTS[kind]);
    ctx.observe(`OAuth client ${CLIENTS[kind]}`, {
      check: "C-2",
      expected: "listed by name, with its client ID (the list's fields), redirect URI and scopes",
      observed: c ? { client_id: c.client_id ?? c.id, redirect_uris: c.redirect_uris, scopes: c.scopes, optional_scopes: c.optional_scopes, response_types: c.response_types, grant_types: c.grant_types, token_endpoint_auth_method: c.token_endpoint_auth_method } : snap.oauthClients.ok === false ? `not readable: ${snap.oauthClients.error}` : "absent",
      pass: c !== undefined,
    });
  }
}

// ---- The steps ----

/** @type {any[]} */
export const STEPS = [
  // ===================== Part 1: setup as a new user meets it, and the admin app =====================
  {
    id: "P1",
    session: 1,
    title: "Preflight: tools, network, the owner's token, and an empty test Cloudflare account",
    expected: ["Node and npm present", "api.cloudflare.com, the npm registry and dash.cloudflare.com reachable", "the owner's token live-pass-owner holds every group the runner needs", "the test Cloudflare account holds nothing but the records bucket and the owner's token"],
    blocking: true,
    async run(ctx) {
      ctx.observe("runner", { expected: null, observed: { node: process.version, platform: process.platform, runnerSha: ctx.state.runnerSha, version: ctx.state.version, app: ctx.state.appName }, pass: null });
      const npm = await ctx.exec(["npm", "--version"], { cwd: ctx.repoDir, label: "npm-version" });
      ctx.observe("npm", { expected: "npm runs", observed: npm.stdout.trim(), pass: npm.exitCode === 0 });
      for (const url of ["https://api.cloudflare.com/client/v4/ips", "https://registry.npmjs.org/-/ping", "https://dash.cloudflare.com/.well-known/openid-configuration"]) {
        const r = await ctx.http(url);
        ctx.observe(`reach ${new URL(url).host}`, { expected: "HTTP 200", observed: r.status, pass: r.status === 200 });
      }
      const missing = await ctx.ownerGroupsMissing();
      ctx.observe("owner token groups", { expected: OWNER_GROUPS, observed: missing.required.length === 0 ? "all required present" : `missing: ${missing.required.join(", ")}`, pass: missing.required.length === 0 });
      ctx.observe("owner token: Workers Observability", { expected: "present (without it no Workers log is collected)", observed: missing.optional.length === 0 ? "present" : "missing: the run goes on without the Workers logs", pass: missing.optional.length === 0 ? true : null });
      if (missing.required.length > 0) throw new Error(`The token live-pass-owner lacks: ${missing.required.map((g) => g.replace(/ Write$/, " Edit")).join(", ")}. In the test Cloudflare account's dashboard, edit the token live-pass-owner and add them (the runbook's section 1 ("For the owner"), step 3), then tell the agent to retry.`);
      const snap = await ctx.freshSnapshot();
      const ours = new Set([ctx.facts.ownerTokenId]);
      const otherTokens = (snap.tokens.items ?? []).filter((t) => !ours.has(t.id));
      const buckets = (snap.r2.items ?? []).map((b) => b.name).filter((n) => n !== ctx.state.bucket);
      const empty = { workers: (snap.workers.items ?? []).map((w) => w.name), d1: (snap.d1.items ?? []).map((d) => d.name), buckets, stores: (snap.secretsStore.items ?? []).map((s) => s.name), oauthClients: (snap.oauthClients.items ?? []).map((c) => c.name), otherTokens: otherTokens.map((t) => t.name) };
      ctx.observe("test Cloudflare account empty", { expected: "no Workers, D1, other buckets, stores, OAuth clients or other tokens", observed: empty, pass: Object.values(empty).every((l) => l.length === 0) });
      for (const sec of ["members", "tokens", "oauthClients", "workers", "d1", "r2", "secretsStore"]) {
        ctx.observe(`snapshot section ${sec} readable`, { expected: "readable with the owner's token", observed: snap[sec].ok === false ? snap[sec].error : "readable", pass: snap[sec].ok !== false });
      }
      ctx.observe("workers.dev subdomain before setup", { expected: null, observed: snap.subdomain, pass: null });
    },
  },
  {
    id: "P2",
    session: 1,
    title: "A new app from the published release candidate",
    expected: ["npm create @lago-morph/prototype-app@<version> makes the app and installs it", "the installed framework is the release candidate", "a committed config/cloudflare/prodcheck.json for the production stage"],
    blocking: true,
    async run(ctx) {
      await ctx.ensureProject({ force: true });
    },
  },
  {
    id: "P3",
    session: 1,
    title: "The primary account login is invited into the test Cloudflare account and accepts",
    expected: ["the runner invites the primary account login's email with the role \"HTTP Applications Read\" (POST …/members, DEC-0793)", "two accepted members: the test account login (Super Administrator - All Privileges) and the primary account login with a role that is not an administrator role"],
    blocking: true,
    async run(ctx) {
      const email = ctx.facts.testerEmail;
      if (!email) throw new Error("The runner does not know the primary account login's email. Start the run with: node scripts/live-pass/live-pass.mjs start --primary-login <email>");
      const snap = await ctx.freshSnapshot();
      ctx.observe("members before", { expected: null, observed: (snap.members.items ?? []).map((m) => ({ email: m.email, userId: m.userId, status: m.status, roles: m.roles })), pass: null });
      const existing = find.member(snap, email);
      if (existing?.status === "accepted" && !isAdminRole(existing.roles)) {
        ctx.setFacts({ skipInvite: true });
        ctx.observe("invitation", { expected: "sent, or not needed", observed: "not needed: the primary account login is already an accepted member without an administrator role", pass: true });
        return;
      }
      if (existing) {
        ctx.observe("invitation", { expected: "sent, or not needed", observed: `an invitation is already ${existing.status}; none sent`, pass: existing.status === "pending" ? true : null });
        return;
      }
      const roles = await ctx.roles();
      const role = roles.items.find((r) => r.name === TESTER_ROLE);
      if (!role) throw new Error(`The test Cloudflare account offers no role "${TESTER_ROLE}" (${roles.ok ? `${roles.items.length} roles listed` : roles.error}).`);
      const inv = await ctx.invite(email, [role.id]);
      ctx.observe("invitation", { check: "P3", expected: `invited ${email} with ${TESTER_ROLE}`, observed: inv.ok ? { status: inv.status, memberId: inv.id } : inv.error, pass: inv.ok });
      if (!inv.ok) throw new Error(`Inviting ${email} failed: ${inv.error}. The token live-pass-owner needs Account Settings Edit.`);
    },
    owner: [
      {
        when: (ctx) => !ctx.facts.skipInvite,
        prompt: (ctx) => ({
          link: `the invitation link in the email Cloudflare just sent to ${ctx.facts.testerEmail}`,
          who: "primary", text: [`Open that email and press its link; sign in if asked, and accept the invitation to the test Cloudflare account.`, "Nothing in the primary Cloudflare account changes."],
          reply: "ok",
        }),
        async verify(ctx, answer) {
          replyCheck(ctx, answer, "the primary account login accepted the invitation");
          await eventually(ctx, (s) => (find.member(s, ctx.facts.testerEmail)?.status === "accepted" ? s : undefined));
        },
      },
    ],
    async after(ctx) {
      const found = people(await ctx.freshSnapshot());
      const tester = found.tester?.email === ctx.facts.testerEmail ? found.tester : undefined;
      ctx.observe("test account login", { expected: `an accepted member with ${SUPER_ADMIN}`, observed: found.owner ? { email: found.owner.email, userId: found.owner.userId, roles: found.owner.roles } : "none", pass: found.owner !== undefined });
      ctx.observe("primary account login", { expected: `${ctx.facts.testerEmail}, accepted, with no administrator role`, observed: tester ? { email: tester.email, userId: tester.userId, roles: tester.roles } : { others: found.others.map((m) => m.email), pending: found.pending.map((m) => m.email) }, pass: tester !== undefined && !isAdminRole(tester.roles) });
      if (found.owner && tester) {
        ctx.setFacts({ owner: { email: found.owner.email, userId: found.owner.userId, memberId: found.owner.id }, tester: { email: tester.email, userId: tester.userId, memberId: tester.id, roles: tester.roles, roleIds: tester.roleIds } });
      }
    },
  },
  {
    id: "S1",
    session: 1,
    check: "SETUP-AC-011",
    title: "No credential: the two template lines, where they go, and the token link",
    expected: ["the two lines CLOUDFLARE_API_TOKEN= and CLOUDFLARE_ACCOUNT_ID= exactly, one after the other", "where they go: the secrets file's path (CLOUDFLARE_SECRETS_FILE) or a cloud session's environment variables", "the token link, pre-filled with the name prototype-framework-cli and the framework's six permissions", "\"continue prototype setup\"", "nothing about a bootstrap or an everyday token", "exit 1", "no file written, nothing created in the account"],
    blocking: true,
    async run(ctx) {
      const before = await ctx.freshSnapshot();
      const rec = await ctx.fw(["cloudflare-setup"], { credential: "none", label: "no-credential" });
      expectExit(ctx, rec, 1, "S1");
      const template = /^CLOUDFLARE_API_TOKEN=\r?\nCLOUDFLARE_ACCOUNT_ID=\r?$/m.test(rec.stdout);
      ctx.observe("the two template lines", { check: "S1", expected: "CLOUDFLARE_API_TOKEN= and CLOUDFLARE_ACCOUNT_ID=, alone on two lines, one after the other", observed: template ? "present" : "absent", pass: template });
      expectText(ctx, rec, [ctx.absentFile, "environment variables", "continue prototype setup"], "S1");
      expectNoText(ctx, rec, TWO_TOKEN_TEXT, "S1");
      expectNoSecret(ctx, rec, "S1");
      const link = out(rec).match(TOKEN_LINK)?.[0];
      const groups = link ? linkGroups(link) : null;
      const name = link ? new URL(link).searchParams.get("name") : null;
      ctx.observe("token link", { check: "S1", expected: { name: USER_TOKEN_NAME, groups: USER_TOKEN_GROUPS }, observed: link ? { link, name, groups } : "no dashboard token link in the output", pass: name === USER_TOKEN_NAME && groups !== null && same(groups, USER_TOKEN_GROUPS) });
      ctx.observe("no secrets file written", { check: "S1", expected: `${ctx.absentFile} still absent`, observed: existsSync(ctx.absentFile) ? "present" : "absent", pass: !existsSync(ctx.absentFile) });
      nothingCreated(ctx, before, await ctx.freshSnapshot(), "S1");
      if (!link) throw new Error("cloudflare-setup printed no token link (the output is in this step's command record), so the user's token cannot be made from it. Tell the owner.");
      ctx.setFacts({ tokenLink: link });
    },
  },
  {
    id: "S2",
    session: 1,
    check: "SETUP-AC-011",
    title: "Bad paste: a value that is not a token",
    expected: ["names CLOUDFLARE_API_TOKEN, where it came from (the environment variable), says Cloudflare does not accept it, and gives the token link", "exit 1", "nothing created"],
    async run(ctx) {
      const before = await ctx.freshSnapshot();
      const rec = await ctx.fw(["cloudflare-setup"], { credential: "none", set: { CLOUDFLARE_API_TOKEN: "not-a-token", CLOUDFLARE_ACCOUNT_ID: ctx.state.accountId }, label: "bad-paste" });
      expectExit(ctx, rec, 1, "S2");
      expectText(ctx, rec, ["the environment variable CLOUDFLARE_API_TOKEN", "does not accept", "https://dash.cloudflare.com/"], "S2");
      expectNoText(ctx, rec, TWO_TOKEN_TEXT, "S2");
      nothingCreated(ctx, before, await ctx.freshSnapshot(), "S2");
    },
  },
  {
    id: "TOK",
    session: 1,
    title: "The test account login makes the user's token from the link setup printed",
    expected: [`an active account token named ${USER_TOKEN_NAME} holding exactly the framework's six permissions, as the link pre-fills them; pasted by the owner and saved in the secrets directory`, "its ID, policies and change time recorded, to show at the end that the framework never changed it (DEC-0796)"],
    blocking: true,
    async run(ctx) {
      if (!ctx.facts.tokenLink) throw new RewindRequest(["S1"], "the token link S1 recorded is missing");
    },
    owner: [userTokenPart()],
    async after(ctx) {
      if (!ctx.facts.userToken?.id || !ctx.secretValue(SECRET.user)) throw new Error(`the user's token is not usable (see the observations above). Ask the owner for a new one from the same link: run retry.`);
    },
  },
  {
    id: "S4",
    session: 1,
    check: "SETUP-AC-011",
    title: "Setup with the user's token from the secrets file: the whole account setup in one run",
    expected: ["both settings named \"from the file <the secrets file>\", never their values", "\"has every permission the framework needs\"", "\"Cloudflare setup is complete.\", \"account setup: current (setup version 2)\", the admin app's URL and the next step (--stage test-first)", "exit 0, no token value in the output, nothing about a bootstrap or an everyday token", "both OAuth clients, Secrets Store prototype-framework with six entries, Worker prototype-admin (C-2, C-3, C-4, E-2)", "the auth app with its D1 database, the three shared buckets, the setup record version 2, the signing token (E-9, F-3, F-6)", "the user's token unchanged: same ID, status, policies and change time (SETUP-AC-011, DEC-0796)"],
    blocking: true,
    async run(ctx) {
      needUserToken(ctx);
      const before = await ctx.freshSnapshot();
      // A container lost after setup finished but before S4 was recorded: the re-run finds everything current.
      const already = setupCurrent(before);
      const rec = await ctx.fw(["cloudflare-setup"], { credential: "file", label: "setup" });
      expectExit(ctx, rec, 0, "S4");
      expectText(ctx, rec, [...sourceLines(() => `the file ${ctx.frameworkFile}`), "has every permission the framework needs", "account setup: current (setup version 2)", "--stage test-first"], "S4");
      if (already) {
        ctx.observe("setup already finished", { check: "S4", expected: "the account set up in this step", observed: "the account was already set up and current: setup finished in a container that was lost before S4 was recorded", pass: null });
        expectText(ctx, rec, ["Everything is already set up and current"], "S4");
      } else expectText(ctx, rec, ["Cloudflare setup is complete."], "S4");
      expectNoText(ctx, rec, TWO_TOKEN_TEXT, "S4");
      expectNoSecret(ctx, rec, "S4");
      const m = out(rec).match(/https:\/\/prototype-admin\.([a-z0-9-]+)\.workers\.dev/);
      if (!already) ctx.observe("admin app URL printed", { check: "S4", expected: "the summary names the admin app's URL", observed: m ? m[0] : "absent", pass: !!m });
      const after = (await eventually(ctx, (s) => (find.worker(s, AUTH_SCRIPT) && find.d1(s, AUTH_SCRIPT) ? s : undefined))) ?? (await ctx.freshSnapshot());
      ctx.observe("what setup changed", { expected: null, observed: ctx.diff(before, after), pass: null });
      const subdomain = after.subdomain?.subdomain ?? m?.[1];
      ctx.observe("workers.dev subdomain", { check: "S4", expected: "registered, and the printed URL uses it", observed: { api: after.subdomain?.subdomain, printed: m?.[1] }, pass: !!subdomain && (!m || m[1] === subdomain) });
      if (subdomain) ctx.setFacts({ subdomain, adminUrl: `https://prototype-admin.${subdomain}.workers.dev`, authUrl: `https://prototype-auth.${subdomain}.workers.dev`, clientIds: Object.fromEntries(["admin", "signin"].map((k) => [k, find.oauthClient(after, CLIENTS[k])?.client_id ?? find.oauthClient(after, CLIENTS[k])?.id ?? null])) });
      checkClients(ctx, after);
      await checkSecretsStore(ctx, after);
      checkAdminWorker(ctx, after);
      checkAccountSetup(ctx, after);
      if (subdomain) {
        const page = await ctx.http(ctx.facts.adminUrl);
        ctx.observe("admin app answers", { check: "S4", expected: "HTTP 200 sign-in page", observed: page.status, pass: page.status === 200 });
      }
      await checkUserTokenUnchanged(ctx, "SETUP-AC-011");
      if (rec.exitCode !== 0) throw new Error("cloudflare-setup did not finish (exit code and output in this step's command record). Setup does only what is missing, so run retry once; if it blocks again, tell the owner.");
      if (!subdomain) throw new Error("setup printed no admin app URL and the test Cloudflare account has no workers.dev subdomain");
    },
  },
  {
    id: "S5",
    session: 1,
    check: "SETUP-AC-011",
    title: "Setup again: nothing to do, nothing changed",
    expected: ["\"Everything is already set up and current: nothing to do.\"", "exit 0", "no resource added, removed or changed; both OAuth clients keep their IDs; the admin app is not redeployed", "the user's token unchanged"],
    async run(ctx) {
      needUserToken(ctx);
      const before = await ctx.freshSnapshot();
      const rec = await ctx.fw(["cloudflare-setup"], { credential: "file", label: "setup-again" });
      expectExit(ctx, rec, 0, "S5");
      expectText(ctx, rec, ["Everything is already set up and current: nothing to do."], "S5");
      expectNoText(ctx, rec, ["Cloudflare setup is complete.", ...TWO_TOKEN_TEXT], "S5");
      expectNoSecret(ctx, rec, "S5");
      const after = await ctx.freshSnapshot();
      nothingCreated(ctx, before, after, "S5");
      for (const k of ["admin", "signin"]) {
        const c = find.oauthClient(after, CLIENTS[k]);
        const id = c?.client_id ?? c?.id ?? null;
        ctx.observe(`${CLIENTS[k]} kept`, { check: "C-2", expected: ctx.facts.clientIds?.[k], observed: id, pass: id !== null && id === ctx.facts.clientIds?.[k] });
      }
      const w0 = find.worker(before, ADMIN_SCRIPT);
      const w1 = find.worker(after, ADMIN_SCRIPT);
      ctx.observe("admin app not redeployed", { check: "S5", expected: "modified_on unchanged", observed: { before: w0?.modified_on, after: w1?.modified_on }, pass: !!w1 && w0?.modified_on === w1?.modified_on });
      await checkUserTokenUnchanged(ctx, "SETUP-AC-011");
    },
  },
  {
    id: "S6",
    session: 1,
    check: "SETUP-AC-011",
    title: "Admin app sign-in: the test account login is admitted, the primary account login refused",
    expected: ["consent names client prototype-framework-admin with fixed rows Profile Information, User Details Read, Memberships Read", "test account login: \"Signed in as <its email>\", links Account setup, Everyday token, Status, Clean up v0.1.x email, and Sign out", "primary account login: 403 \"Only an administrator of this Cloudflare account can use the admin app.\"", "admin app log: \"admin signed in\""],
    owner: [
      {
        prompt: (ctx) => ({
          link: ctx.facts.adminUrl,
          who: "test", text: [`Press "Sign in with Cloudflare" and approve (the consent page names prototype-framework-admin).`, `You should see "Signed in as ${ctx.facts.owner?.email ?? "<the test account login's email>"}" and the links Account setup, Everyday token, Status and Clean up v0.1.x email.`],
          reply: "ok",
        }),
        verify(ctx, answer) {
          replyCheck(ctx, answer, "the test account login admitted");
        },
      },
      {
        prompt: (ctx) => ({
          link: ctx.facts.adminUrl,
          who: "primary", text: [`Press "Sign in with Cloudflare" and approve.`, "You should see \"Only an administrator of this Cloudflare account can use the admin app.\""],
          reply: "ok",
        }),
        async verify(ctx, answer) {
          replyCheck(ctx, answer, "the primary account login refused");
          const ev = await ctx.logsSince(["admin signed in"], { scripts: [ADMIN_SCRIPT] });
          ctx.observe("admin app log", { check: "S6", expected: "an \"admin signed in\" event", observed: `${ev.matched.length} matching of ${ev.total} events`, pass: ev.ok ? ev.matched.length >= 1 : null, note: ev.ok ? undefined : ev.error });
          const refused = ev.events.filter((e) => /\b403\b/.test(JSON.stringify(e)) && JSON.stringify(e).includes(ADMIN_SCRIPT));
          ctx.observe("the primary account login's refusal in the logs", { check: "S6", expected: "a 403 from the admin app", observed: `${refused.length} event(s)`, pass: ev.ok ? refused.length >= 1 : null });
        },
      },
    ],
  },
  {
    id: "S10",
    session: 1,
    check: "SETUP-AC-011",
    title: "Page 3, Status, before any sign-in",
    expected: ["sections Workers (prototype-admin, prototype-auth deployed), Account setup (version 2, framework version, applied time), Registered apps (none yet), Recent sign-ins (none yet)", "no section shows a warning"],
    owner: [
      {
        prompt: (ctx) => ({
          link: ctx.facts.adminUrl,
          who: "test", text: [`Open "Status", press "Continue at Cloudflare", keep the toggles ticked and approve.`, "You should see four sections, Workers, Account setup (version 2), Registered apps (none yet) and Recent sign-ins (none yet), and no warning."],
          reply: "ok",
        }),
        async verify(ctx, answer) {
          replyCheck(ctx, answer, "four sections, no warning");
          const rows = await ctx.authDb();
          ctx.observe("auth app database", { check: "S10", expected: "no registered app and no sign-in yet", observed: { registry: rows.registry.rows.length, users: rows.users.rows.length }, pass: rows.registry.ok ? rows.registry.rows.length === 0 && rows.users.rows.length === 0 : null });
        },
      },
    ],
  },
  {
    id: "CP",
    session: 1,
    checkpoint: true,
    title: "Checkpoint: part 1 done (the run goes on in the same session)",
    expected: ["server logs, the auth app's records and a snapshot collected", "the checkpoint stored in the records bucket"],
    async run(ctx) {
      await ctx.collectServer("checkpoint");
      ctx.observe("facts for part 2", { expected: "admin app URL, subdomain, the user's token's ID, both logins", observed: { adminUrl: ctx.facts.adminUrl, subdomain: ctx.facts.subdomain, userTokenId: ctx.facts.userToken?.id, owner: ctx.facts.owner?.email, tester: ctx.facts.tester?.email }, pass: !!(ctx.facts.adminUrl && ctx.facts.userToken?.id && ctx.facts.owner && ctx.facts.tester) });
    },
  },

  // ===================== Part 2: stages, sign-ins and the hand-over (same session) =====================
  {
    id: "R1",
    session: 2,
    title: "Part 2 preflight: the user's token, and the network",
    expected: ["the user's token in the secrets directory verifies as the token TOK recorded (a new one from the same link if a lost container took it)", "network reachable"],
    blocking: true,
    async run(ctx) {
      const value = ctx.secretValue(SECRET.user);
      const v = value ? await ctx.verify(value) : { ok: false, error: `no value in ${ctx.vault.dir}/${SECRET.user}: asked for below` };
      ctx.observe("user's token", { expected: `active, ID ${ctx.facts.userToken?.id}`, observed: v.ok ? { id: v.id, status: v.status, kind: v.kind } : v.error, pass: value ? v.ok && v.status === "active" && v.id === ctx.facts.userToken?.id : null });
      for (const url of ["https://api.cloudflare.com/client/v4/ips", "https://registry.npmjs.org/-/ping", `${ctx.facts.adminUrl}/`]) {
        const r = await ctx.http(url);
        ctx.observe(`reach ${new URL(url).host}`, { expected: "HTTP 200", observed: r.status, pass: r.status === 200 });
      }
      if (value && (!v.ok || v.id !== ctx.facts.userToken?.id)) throw new Error(`The user's token in ${ctx.vault.dir}/${SECRET.user} is ${v.ok ? `a different token (ID ${v.id}) than the one TOK recorded (${ctx.facts.userToken?.id})` : "not usable"}. Run retry; if it blocks again, tell the owner.`);
    },
    owner: [userTokenPart({ when: (ctx) => !ctx.secretValue(SECRET.user), again: true })],
  },
  {
    id: "R2",
    session: 2,
    title: "The app is there (made again from the release candidate in a new container)",
    expected: ["the same app from the same release candidate"],
    blocking: true,
    async run(ctx) {
      await ctx.ensureProject({ force: false });
    },
  },
  {
    id: "S9",
    session: 2,
    check: "SETUP-AC-011",
    title: "\"continue prototype setup\" with the user's token from the environment; A-1a, A-2",
    expected: ["both settings named \"from the environment variable …\", never their values", "\"Everything is already set up and current: nothing to do.\"", "no question about an email domain", "next step npm run deploy -- --target cloudflare --stage test-first", "exit 0", "the user's token unchanged", "A-1a: the role list holds exactly \"Administrator\" and \"Super Administrator - All Privileges\" (every page of it)", "A-2: Cloudflare's issuer string recorded"],
    async run(ctx) {
      const rec = await ctx.fw(["cloudflare-setup"], { label: "continue-setup" });
      expectExit(ctx, rec, 0, "S9");
      expectText(ctx, rec, [...sourceLines((n) => `the environment variable ${n}`), "Everything is already set up and current: nothing to do.", "--stage test-first"], "S9");
      expectNoText(ctx, rec, ["email domain", "CLOUDFLARE_EMAIL_DOMAIN", ...TWO_TOKEN_TEXT], "S9");
      expectNoSecret(ctx, rec, "S9");
      await checkUserTokenUnchanged(ctx, "SETUP-AC-011");
      // The role list has several pages (184 roles on 2026-11-08; "Administrator" is on the last).
      const roles = await ctx.roles();
      const names = roles.items.map((r) => r.name);
      ctx.observe("role names (owner's token)", { check: "A-1", expected: ADMIN_ROLES, observed: roles.ok ? names.filter((n) => ADMIN_ROLES.includes(n) || n === TESTER_ROLE) : roles.error, pass: roles.ok ? ADMIN_ROLES.every((n) => names.includes(n)) : false });
      const issuer = await ctx.http("https://dash.cloudflare.com/.well-known/openid-configuration", { json: true });
      ctx.observe("issuer", { check: "A-2", expected: "recorded (DEC-0653)", observed: issuer.json?.issuer ?? issuer.status, pass: null });
    },
  },
  {
    id: "S11",
    session: 2,
    title: "Test stage with mock login",
    expected: ["deploy --target cloudflare --stage test-live exits 0 (after setting apiKey when the first deploy names it)", "the stage answers its health route", "mock login works: /api/auth/me shows level user (no auth app involved)"],
    async run(ctx) {
      await deployStage(ctx, TEST_STAGE);
      const base = appUrl(ctx, TEST_STAGE);
      const login = await ctx.http(`${base}/api/auth/mock-login`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify({ level: "user" }) });
      ctx.observe("mock login", { check: "S11", expected: "204 with a session cookie", observed: { status: login.status, cookies: login.cookieNames }, pass: login.status === 204 && login.cookieNames.length > 0 });
      const me = await ctx.http(`${base}/api/auth/me`, { headers: { cookie: login.cookieHeader }, json: true });
      ctx.observe("me after mock login", { check: "S11", expected: "level user", observed: me.json ?? me.status, pass: me.json?.level === "user" });
    },
  },
  {
    id: "S12",
    session: 2,
    check: "F-1",
    title: "Production stage prodcheck: registered with the auth app",
    expected: ["the first v0.2.0-only production deploy: no email-domain stop, exit 0", "F-1: binding AUTH is a service binding to prototype-auth with entrypoint AuthApp", "F-4: the registry row <app>-prodcheck → <APP>/api/auth/callback", "/start with the registered return: 302 to https://dash.cloudflare.com/oauth2/auth…; with a foreign return: 400, no redirect", "no mock login on a production stage", "F-5: n/a (no 0.1.x stage on a new account)"],
    async run(ctx) {
      const rec = await deployStage(ctx, PROD_STAGE);
      expectNoText(ctx, rec, ["email domain", "CLOUDFLARE_EMAIL_DOMAIN"], "S12");
      const app = appUrl(ctx, PROD_STAGE);
      ctx.setFacts({ appUrl: app, testUrl: appUrl(ctx, TEST_STAGE) });
      const s = await ctx.freshSnapshot();
      const w = find.worker(s, workerOf(ctx, PROD_STAGE));
      const auth = find.binding(w, "AUTH");
      ctx.observe("AUTH binding", { check: "F-1", expected: { type: "service", service: AUTH_SCRIPT, entrypoint: "AuthApp" }, observed: auth ?? "absent", pass: auth?.type === "service" && auth?.service === AUTH_SCRIPT && auth?.entrypoint === "AuthApp" });
      const reg = await ctx.d1With(ctx.api, ctx.facts.authDbId, "SELECT app, return_url FROM registry");
      const want = { app: workerOf(ctx, PROD_STAGE), return_url: `${app}/api/auth/callback` };
      ctx.observe("registry", { check: "F-4", expected: want, observed: reg.ok ? reg.rows : reg.error, pass: reg.ok && reg.rows.some((r) => r.app === want.app && r.return_url === want.return_url) });
      const ret = encodeURIComponent(`${app}/api/auth/callback`);
      const start = await ctx.http(`${ctx.facts.authUrl}/start?app=${want.app}&return=${ret}&state=x`);
      ctx.observe("/start, registered return", { check: "S12", expected: "302 to https://dash.cloudflare.com/oauth2/auth", observed: { status: start.status, location: start.location }, pass: start.status === 302 && (start.location ?? "").startsWith("https://dash.cloudflare.com/oauth2/auth") });
      const foreign = await ctx.http(`${ctx.facts.authUrl}/start?app=${want.app}&return=${encodeURIComponent("https://example.com/api/auth/callback")}&state=x`);
      ctx.observe("/start, foreign return", { check: "S12", expected: "400, no redirect", observed: { status: foreign.status, location: foreign.location }, pass: foreign.status === 400 && !foreign.location });
      const login = await ctx.http(`${app}/api/auth/login`);
      ctx.observe("/api/auth/login", { check: "S12", expected: `302 to ${ctx.facts.authUrl}/start?app=${want.app}…`, observed: { status: login.status, location: login.location }, pass: login.status === 302 && (login.location ?? "").startsWith(`${ctx.facts.authUrl}/start`) });
      const mock = await ctx.http(`${app}/api/auth/mock-login`, { method: "POST", headers: { origin: app, "content-type": "application/json" }, body: JSON.stringify({ level: "admin" }) });
      ctx.observe("no mock login in production", { check: "S12", expected: "not 204 (no mock route)", observed: mock.status, pass: mock.status !== 204 });
      ctx.observe("delete-then-bind on a 0.1.x stage", { check: "F-5", expected: "n/a: a new account has no 0.1.x stage with Worker secrets", observed: "n/a", pass: null });
    },
  },
  {
    id: "S13",
    session: 2,
    check: "F-8",
    title: "Real sign-ins: the test account login is admin, the primary account login user; a file upload (F-8)",
    expected: ["consent names client prototype-framework-sign-in, fixed rows only", "test account login: \"Logged in as u_… (admin)\"", "F-8: the test account login uploads a small image and opens it", "primary account login: (user)", "the auth app records the test account login as admin and the primary account login as user"],
    owner: [
      {
        prompt: (ctx) => ({
          link: ctx.facts.appUrl,
          who: "test", text: [`Press "Log in" and approve (the consent page names prototype-framework-sign-in); then on the Files page upload a small PNG or JPEG and open it from the list.`, "You should see \"Logged in as u_… (admin)\", then \"Uploaded.\" and the image."],
          reply: "ok",
        }),
        async verify(ctx, answer) {
          replyCheck(ctx, answer, "the test account login admin, upload works");
          const s = await ctx.freshSnapshot();
          const files = find.bucket(s, `${workerOf(ctx, PROD_STAGE)}-files`);
          ctx.observe("uploaded object", { check: "F-8", expected: "at least one object in the stage's files bucket", observed: Array.isArray(files?.objects) ? files.objects.length : files ? files.objects : "bucket absent", pass: Array.isArray(files?.objects) && files.objects.length >= 1 });
        },
      },
      {
        prompt: (ctx) => ({
          link: ctx.facts.appUrl,
          who: "primary", text: [`Press "Log in" and approve, and stay signed in for the next steps.`, "You should see \"Logged in as u_… (user)\"."],
          reply: "ok",
        }),
        async verify(ctx, answer) {
          replyCheck(ctx, answer, "the primary account login user");
          const rows = await ctx.authDb();
          const users = rows.users.rows;
          const o = users.find((u) => u.email === ctx.facts.owner?.email);
          const t = users.find((u) => u.email === ctx.facts.tester?.email);
          ctx.observe("test account login recorded", { check: "S13", expected: { email: ctx.facts.owner?.email, sub: ctx.facts.owner?.userId, role: "admin" }, observed: o ?? "absent", pass: o?.role === "admin" });
          ctx.observe("primary account login recorded", { check: "S13", expected: { email: ctx.facts.tester?.email, sub: ctx.facts.tester?.userId, role: "user" }, observed: t ?? "absent", pass: t?.role === "user" });
          const ev = await ctx.logsSince(["/callback"], { scripts: [AUTH_SCRIPT], wait: true });
          ctx.observe("auth app callbacks in the logs", { check: "S13", expected: "invocations of /callback", observed: `${ev.matched.length} event(s)`, pass: ev.ok ? ev.matched.length >= 1 : null });
        },
      },
    ],
  },
  {
    id: "S14",
    session: 2,
    check: "A-1",
    title: "A role change takes effect at the next sign-in (DEC-0703, DEC-0791); the runner changes the role and sets it back",
    expected: ["the runner changes the primary account login's role to exactly \"Administrator\" through the API (PUT …/members/<id>, DEC-0793)", "after signing out and in, the primary account login is admin (A-1 part b)", "the runner sets the first role back; the next sign-in gives user", "the role is set back even when S14 fails or is skipped partway", "no wait for the role-refresh interval: that a refresh does not pick up a role change is covered locally by E2E-007 (owner decision on #171, option B)"],
    async run(ctx) {
      if (ctx.facts.roleChangedAt) return;
      const roles = await ctx.roles();
      const admin = roles.items.find((r) => r.name === "Administrator");
      if (!admin) throw new Error(`the test Cloudflare account offers no role "Administrator" (${roles.ok ? `${roles.items.length} roles listed` : roles.error})`);
      const r = await ctx.setMemberRoles(ctx.facts.tester?.memberId, [admin.id]);
      ctx.observe("role change", { check: "A-1", expected: "the primary account login's role set to Administrator", observed: r.ok ? { status: r.status, roles: r.roles } : r.error, pass: r.ok });
      const m = await eventually(ctx, (s) => {
        const x = find.member(s, ctx.facts.tester?.email);
        return x && same(x.roles, ["Administrator"]) ? x : undefined;
      });
      ctx.observe("primary account login's role", { check: "A-1", expected: ["Administrator"], observed: m?.roles ?? "unchanged", pass: m !== undefined });
      ctx.setFacts({ roleChangedAt: new Date().toISOString() });
    },
    /** Whatever happens to S14 (a failure, a skip partway), the primary account login gets its first role back. */
    async cleanup(ctx) {
      if (ctx.facts.roleChangedAt && !ctx.facts.roleRestored) await restoreRole(ctx);
    },
    owner: [
      {
        prompt: (ctx) => ({
          link: ctx.facts.appUrl,
          who: "primary", text: [`Press "Log out", then "Log in" and approve.`, "You should see \"Logged in as u_… (admin)\"."],
          reply: "the level shown: user or admin",
        }),
        async verify(ctx, answer) {
          const level = levelOf(answer);
          ctx.observe("after a new sign-in", { check: "A-1", expected: "admin (\"Administrator\" is an admin role, PAR-413)", observed: level, pass: level === "admin" });
          const t = (await ctx.authDb()).users.rows.find((u) => u.email === ctx.facts.tester?.email);
          ctx.observe("auth app's recorded role", { check: "A-1", expected: "admin", observed: t?.role ?? "absent", pass: t?.role === "admin" });
          await restoreRole(ctx);
        },
      },
      {
        prompt: (ctx) => ({
          link: ctx.facts.appUrl,
          who: "primary", text: [`Press "Log out", then "Log in" again.`, `The runner has set the primary account login's role back to ${(ctx.facts.tester?.roles ?? []).join(", ") || "its first role"}; you should see "Logged in as u_… (user)".`],
          reply: "the level shown: user or admin",
        }),
        async verify(ctx, answer) {
          const level = levelOf(answer);
          ctx.observe("after the role is set back", { check: "S14", expected: "user", observed: level, pass: level === "user" });
          const m = find.member(await ctx.freshSnapshot(), ctx.facts.tester?.email);
          ctx.observe("primary account login's role restored", { check: "S14", expected: ctx.facts.tester?.roles, observed: m?.roles, pass: m !== undefined && same(m.roles, ctx.facts.tester?.roles ?? []) });
          const t = (await ctx.authDb()).users.rows.find((u) => u.email === ctx.facts.tester?.email);
          ctx.observe("auth app's recorded role", { check: "S14", expected: "user", observed: t?.role ?? "absent", pass: t?.role === "user" });
        },
      },
    ],
  },
  {
    id: "S15",
    session: 2,
    title: "Sign-out",
    expected: ["test account login: \"Log out\" → \"You are not logged in.\", /api/auth/me level anonymous, no __Host-session cookie", "admin app: \"Sign out\" → the sign-in page", "the Cloudflare dashboard session stays (no end_session, DEC-0660)"],
    owner: [
      {
        prompt: (ctx) => ({ link: ctx.facts.appUrl, who: "test", text: [`Press "Log out".`, "You should see \"You are not logged in.\"; the Cloudflare dashboard stays signed in."], reply: "ok" }),
        verify(ctx, answer) {
          replyCheck(ctx, answer, "signed out of the app");
        },
      },
      {
        prompt: (ctx) => ({ link: ctx.facts.adminUrl, who: "test", text: [`Press "Sign out" (sign in first if the admin app asks, then sign out).`, "You should see the admin app's sign-in page."], reply: "ok" }),
        verify(ctx, answer) {
          replyCheck(ctx, answer, "signed out of the admin app");
        },
      },
    ],
  },
  {
    id: "S16",
    session: 2,
    check: "E-4",
    title: "Page 3 again: registered app and recent sign-ins (E-4)",
    expected: ["Registered apps lists <app>-prodcheck → <APP>/api/auth/callback", "Recent sign-ins lists the test account login (admin) and the primary account login (user)", "both D1 sections show rows, not a warning"],
    owner: [
      {
        prompt: (ctx) => ({
          link: ctx.facts.adminUrl,
          who: "test", text: [`Sign in again, open "Status", press "Continue at Cloudflare" and approve.`, `You should see ${ctx.state.appName}-${PROD_STAGE} under Registered apps, and the test account login (admin) and the primary account login (user) under Recent sign-ins, with no warning.`],
          reply: "ok",
        }),
        async verify(ctx, answer) {
          replyCheck(ctx, answer, "both sections show rows");
          const rows = await ctx.authDb();
          ctx.observe("auth app database", { check: "E-4", expected: "the registry row and both logins", observed: { registry: rows.registry.rows, users: rows.users.rows.map((u) => ({ email: u.email, role: u.role })) }, pass: rows.registry.rows.length >= 1 && rows.users.rows.length >= 2 });
        },
      },
    ],
  },
  {
    id: "S17",
    session: 2,
    title: "Remove both stages; the registry is cleared",
    expected: ["remove test-live: exit 0", "remove prodcheck --confirm-production prodcheck: backup to prototype-backups, exit 0", "/start for the removed app: 400 (DEC-0725)", "no <app>-test-… Worker, no stage database or bucket left", "the shared account resources stay"],
    async run(ctx) {
      const r1 = await ctx.fw(["remove", "--target", "cloudflare", "--stage", TEST_STAGE], { label: "remove-test" });
      expectExit(ctx, r1, 0, "S17");
      const r2 = await ctx.fw(["remove", "--target", "cloudflare", "--stage", PROD_STAGE, "--confirm-production", PROD_STAGE], { label: "remove-prod" });
      expectExit(ctx, r2, 0, "S17");
      expectText(ctx, r2, ["prototype-backups"], "S17");
      const want = workerOf(ctx, PROD_STAGE);
      const start = await ctx.http(`${ctx.facts.authUrl}/start?app=${want}&return=${encodeURIComponent(`${ctx.facts.appUrl}/api/auth/callback`)}&state=x`);
      ctx.observe("/start after removal", { check: "S17", expected: 400, observed: start.status, pass: start.status === 400 });
      const reg = await ctx.authDb();
      ctx.observe("registry after removal", { check: "S17", expected: "no row for the removed app", observed: reg.registry.rows, pass: reg.registry.ok && !reg.registry.rows.some((r) => r.app === want) });
      const s = await ctx.freshSnapshot();
      const left = { workers: (s.workers.items ?? []).map((w) => w.name).filter((n) => n.startsWith(`${ctx.state.appName}-`)), d1: (s.d1.items ?? []).map((d) => d.name).filter((n) => n.startsWith(`${ctx.state.appName}-`)), buckets: (s.r2.items ?? []).map((b) => b.name).filter((n) => n.startsWith(`${ctx.state.appName}-`)) };
      ctx.observe("stage resources left", { check: "S17", expected: "none", observed: left, pass: Object.values(left).every((l) => l.length === 0) });
      const backups = find.bucket(s, "prototype-backups");
      const keys = Array.isArray(backups?.objects) ? backups.objects.filter((o) => o.key.startsWith(`${ctx.state.appName}/${PROD_STAGE}/`)) : [];
      ctx.observe("production backup", { check: "S17", expected: `objects under prototype-backups/${ctx.state.appName}/${PROD_STAGE}/ including manifest.json`, observed: keys.map((k) => k.key), pass: keys.some((k) => k.key.endsWith("manifest.json")) });
      const shared = [...SHARED_BUCKETS.map((b) => find.bucket(s, b)), find.worker(s, ADMIN_SCRIPT), find.worker(s, AUTH_SCRIPT), find.d1(s, AUTH_SCRIPT)];
      ctx.observe("shared account resources kept", { check: "S17", expected: "the three buckets, both apps, the auth database", observed: shared.map((x) => (x ? x.name : "absent")), pass: shared.every(Boolean) });
    },
  },
  {
    id: "FIN",
    session: 2,
    final: true,
    title: "Finish: collect everything and hand over",
    expected: ["all Workers logs of the run, the log bucket, the auth app's records and a final snapshot in the records bucket", "the user's token still unchanged after every command of the run (SETUP-AC-011, DEC-0796)", "the records' bucket and prefix printed; the analysis and the cleanup use the owner's token, no new token"],
    async run(ctx) {
      await ctx.collectServer("final");
      await checkUserTokenUnchanged(ctx, "SETUP-AC-011");
      await ctx.finalInstructions();
    },
  },
];

/** Deploys a stage, setting apiKey when the first deploy names it; returns the last deploy's record. */
async function deployStage(ctx, stage) {
  let rec = await ctx.fw(["deploy", "--target", "cloudflare", "--stage", stage], { label: `deploy-${stage}` });
  if (rec.exitCode !== 0 && out(rec).includes("apiKey")) {
    ctx.observe("first deploy names the unset secret", { check: stage === PROD_STAGE ? "S12" : "S11", expected: "stops after creating the Worker, naming apiKey", observed: `exit ${rec.exitCode}`, pass: rec.exitCode === 1 });
    const value = randomBytes(24).toString("hex");
    ctx.secret(`apiKey-${stage}`, value);
    const set = await ctx.fw(["secrets", "set", "apiKey", "--target", "cloudflare", "--stage", stage], { input: value, label: `secret-${stage}` });
    ctx.observe("secrets set apiKey", { expected: "exit 0", observed: set.exitCode, pass: set.exitCode === 0 });
    rec = await ctx.fw(["deploy", "--target", "cloudflare", "--stage", stage], { label: `deploy-${stage}-again` });
  }
  expectExit(ctx, rec, 0, stage === PROD_STAGE ? "S12" : "S11");
  expectNoSecret(ctx, rec, stage === PROD_STAGE ? "S12" : "S11");
  const health = await ctx.http(`${appUrl(ctx, stage)}/api/__framework/health`);
  ctx.observe("health", { check: stage === PROD_STAGE ? "S12" : "S11", expected: 200, observed: health.status, pass: health.status === 200 });
  return rec;
}

/** Writes config/cloudflare/prodcheck.json (a production stage needs its own committed values file). */
export function addProdConfig(projectDir) {
  const target = join(projectDir, "config", "cloudflare", `${PROD_STAGE}.json`);
  if (existsSync(target)) return false;
  const test = join(projectDir, "config", "cloudflare", "test.json");
  writeFileSync(target, existsSync(test) ? readFileSync(test, "utf8") : '{\n  "values": {},\n  "framework": {}\n}\n');
  return true;
}
