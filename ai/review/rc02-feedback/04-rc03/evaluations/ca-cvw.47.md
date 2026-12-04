# ca-cvw.47 evaluation (PR #244, branch `rc03/one-redaction-module`)

- **Evaluator:** an independent subagent (testing-standards rule 1). It did not write the code or the tests.
- **Commits evaluated:** `d539b570`, `9e052d27` (red tests), `8d56a63c` (the module, docs, DEC-0976).
- **Sources:** bead ca-cvw.47 and its comment; `evaluations/WP-17.md`, `WP-18.md`, `ca-cvw.45.md`; DEC-0964, DEC-0965, DEC-0974, DEC-0976; testing-standards rules 1, 2, 6, 8. The old code was read from `origin/main` (`cli/redact.ts`, `cli/commands/relay-redact.ts`, `cli/commands/stop-start.ts` with `http/errors.ts`'s `redact`), not from the PR body.

## Verdict: FAIL (one blocking finding, a one-line fix; five non-blocking)

The merge is done well: one module (`src/cli/redact.ts`), used by the dispatch, the `--json` object,
`runSst`, `doctor`'s relay and `stop`'s warning; `relay-redact.ts` and stop's name list are gone; every
old test is kept and green; and the module is stricter than each old path almost everywhere. But it is
less strict than WP-17's module in one place that DEC-0976 does not state (it lists it under "stricter
wins"), and the bead's rule is that every such place must be justified. A secret's tail then leaks.

## Checks

### (a) Runs (all in `node:22.22.0-bookworm`, `npm ci`, head `8d56a63c`)

| What | Result |
|---|---|
| `vitest.unit.config.ts packages/framework/src/cli` | 46 files, 578 tests, green |
| `tsc -p packages/framework --noEmit`; eslint on the changed files; `npm run build -w packages/framework` | clean |
| Integration `cli/json-outcome-exit-paths`, `json-outcome`, `child-output`, `readiness`, `readiness-guarantees` | 24 of 24 green. Three `readiness-guarantees` tests first failed with `unshare: unshare failed: Operation not permitted`: the container's default seccomp profile blocks `unshare`, which the offline steps use. Re-run with `--security-opt seccomp=unconfined`: 7 of 7 green. Environment, not the PR |
| CI on `8d56a63c` | `checks` (Node 22.22.0 and 22.x) green; `compliance` pending |

### (b) Old tests kept, none weakened (rule 8)

- `relay-redact.unit.test.ts` → `cli/redact-relay.unit.test.ts`: only the import and a header comment change (7 tests, every assertion identical).
- `redact.unit.test.ts`, `doctor.unit.test.ts`, `stop-start.unit.test.ts`: tests added only.
- `redact-evaluator.unit.test.ts` (WP-17's evaluator) and `doctor-relay-evaluator.unit.test.ts` (WP-18's evaluator): unchanged, green.
- The ca-cvw.45 stop test (`…never a credential, and still exits 0`) is unchanged and green.

### (c) Each old behaviour against the merged module

Read side by side, then checked by a differential script that runs `origin/main`'s two modules and stop's
old masking against the new module on the same inputs (WP-17 path: values registered at start-up; WP-18
path: values passed to `redactSecrets`; stop: the environment).

| Old behaviour | New |
|---|---|
| Secret names: WP-17's list; WP-18's plus `APIKEY`; stop's `KEY`, `AUTH` anywhere | union (`…|CREDENTIAL|KEY|AUTH`) — stricter |
| Path-named variables: WP-17 kept their URL credentials; WP-18 skipped them whole; stop masked them whole | whole value kept, URL credentials taken — stricter than WP-18, **less strict than stop (declared)** |
| Values under 8 characters: never masked by WP-17/WP-18; masked by stop | not masked — **less strict than stop (declared)** |
| URL userinfo, password, Basic base64 (raw, decoded, `+`-decoded) | union — stricter |
| Query values: WP-17 secret-looking names in any value, `?` to `#`/space, split at `&` only; WP-18 every value of a URL, from `?` or `#`, split at `&`, `;`, `#` | every value of a URL and secret-looking ones elsewhere, split at `&`, `;`, `#`, plus a cut at the first space — stricter, **except a value holding `;` (B-1, not declared)** |
| Decoding: WP-17 `%` only; WP-18 `+`-as-space then `%` | both — stricter |
| Forms: WP-17 raw, JSON, `encodeURIComponent`; WP-18 also shell-escaped, `\$`, `+`, `encodeURI`; stop raw only | WP-18's set — stricter |
| Multi-line: WP-17 split at `\r\n`, `\n`, lone `\r`; WP-18 not at lone `\r` | WP-17's — stricter |
| Basic/Bearer: WP-17 from 8 characters; WP-18 any length | any length — stricter |
| Unknown URL userinfo: WP-17 never across `"`; WP-18 across `"` | never across `"` — **less strict than WP-18 (declared, justified: a real userinfo cannot hold a raw `"`)** |
| Values masked: WP-18 and stop only what they were given | also every value the process registered — stricter |

### (d) Leak classes from WP-17 and WP-18 (own adversarial inputs, after start-up registration)

Masked: a percent-encoded proxy password, raw and decoded, and its Basic form; a `DATABASE_URL` password
alone, shell-escaped (`\$\$`) and percent-encoded; a non-secret query value of a URL in the environment;
a secret-named `_URL`'s query token percent-encoded and its fragment value; a PEM key one line at a time,
JSON-escaped and with CRLF; a token holding `"`, `\`, `$`, `+` and a space, as is, JSON-escaped,
shell-escaped, `+`-encoded and `encodeURI`-encoded; a secret with spaces JSON-escaped; unknown URL
userinfo; unknown `Bearer` and short `Basic` values. None of the earlier evaluations' blocking classes
reopens. The residuals they accepted remain (N-5).

### (e) Every CLI output path

`main.ts`'s `redacting(io)` wraps every command's stdout and stderr; `outcome.ts` redacts the `--json`
object before and after serialising; `sst.ts` redacts SST's tail with its environment; `doctor.ts` and
`stop-start.ts` import the module. No other import of `relay-redact` remains anywhere. Two things sit
outside it (N-3), neither introduced by this PR.

### (f) Tests are real (mutations of the module)

15 mutations, each run against the redaction, doctor, stop, outcome and SST unit suites. Killed: names
without `KEY`/`AUTH`; no `+` decoding; split at `&` only; path-named variables skipped whole; no lone-`\r`
split; no `encodeURI` form; no shell forms (6 tests fail); Basic/Bearer from 8; `known` ignored when
`extra` is given; stop without redaction; stop without the environment's values; no Basic base64 of a
userinfo. Survived: the cut at the first white space (untested) and the userinfo rule crossing `"`
(N-1); "a non-URL value takes every parameter" survives too, but that mutation only masks more.

### (g) DEC-0976, docs

DEC-0976 is free: on no branch but this one; DEC-0975 is on open PR #242 (`rc03/probe-hardening`). The
entry only adds. cli.md's `doctor` bullet matches the code. DEC-0976's "Stricter wins" list is wrong for
`;` (B-1).

## Findings

### Blocking

- **B-1. A query value holding `;` is cut at the `;`, so its tail is printed: less strict than WP-17, and not declared.**
  - **Old:** WP-17's `urlSecrets` split the query at `&` only, so `CALLBACK_PATH=/cb?token=abcdefgh;ijklmnop` (or `HOOK_URL=https://h/x?token=abcdefgh;ijklmnop`) registered `abcdefgh;ijklmnop` whole, and "value abcdefgh;ijklmnop" printed as `value [redacted]`.
  - **New:** the split at `[&;#]` registers only `abcdefgh`; `ijklmnop` has no `=` and is dropped. The same text prints `value [redacted];ijklmnop`. Reproduced on the dispatch path (start-up registration) for both the non-URL and the URL case.
  - **Why blocking:** the bead requires the stricter behaviour wherever the old paths diverged, or a justification. DEC-0976 lists this split under "Stricter wins" and states no exception for it.
  - **Fix direction:** also push each `&`-split value up to `#` (WP-17's form), beside the `[&;#]`-split ones; add a red test with a `;` in a secret-looking query value, a URL's and a non-URL's.

### Non-blocking

- **N-1. Two DEC-0976 rules are not pinned by any test.** The cut of a query value at the first white space survives its removal. The JSON-validity test ("a URL and an e-mail address share it") passes with the `"` exclusion removed, because its URL has a path, so the userinfo rule stops at `/` first; a URL with no path (`{"url":"https://example.test","contact":"owner@example.test"}`) would pin it.
- **N-2. The over-masking cost now applies to every command.** `KEY`/`AUTH` names (`SSH_AUTH_SOCK`, `GIT_AUTHOR_NAME` in git hooks), every query value of every URL in the environment (WP-18's N-11), and any word after "Basic"/"Bearer" (DEC-0976 states the last) are now registered at start-up for every command, not only for doctor or stop. Harmless for secrecy; it can hide ordinary output, including a `--json` field or key that equals such a value.
- **N-3. Outside the module, not from this PR:** `provision/cloudflare/cloudflare-setup.ts`'s own `redactor()` (DEC-0590, 4-character minimum, `[hidden]`) still runs before the dispatch's pass; and children with inherited stdio (`setup`'s `npm install` and browser install, `setup:app` when inherited) print without redaction (as WP-17's T-3).
- **N-4. Wording and merge order.** The CHANGELOG says "the strictest of the three", but DEC-0976 keeps three exceptions; "the union of what each masked, with the exceptions in DEC-0976" would be exact. PR #242 (DEC-0975) also appends at the end of `decision-log.md`; whichever merges second resolves a textual conflict.
- **N-5. Residuals still open (none reopened by this PR):** an unknown URL's query token (`?access_token=…` of a URL not in the environment), lowercase percent-encoding, unpadded base64 of a known pair, the tail of two overlapping secrets, secrets under 8 characters.

## For the next check

Fix B-1 with a red test first. Then every suite in (a) and (b) must be green unchanged.

---

# Re-evaluation (head `49be7662`)

- **Commits reviewed:** `90cf6622` (red test for B-1, tests pinning N-1), `49be7662` (fix, DEC-0976 text).
- **Runs** (`node:22.22.0-bookworm`): `vitest.unit.config.ts packages/framework/src/cli` plus `provision/cloudflare/sst.unit.test.ts`: 47 files, 602 tests, green. `tsc --noEmit` and eslint on the changed files: clean.

## Verdict: PASS (B-1 resolved; N-1 resolved; N-2 to N-5 stand, non-blocking)

| Check | Result |
|---|---|
| **B-1** a query value holding `;` | **Resolved.** `urlSecrets` now takes pairs from both the `[&;#]` split (WP-18's) and the `&`-only split up to `#` (WP-17's), so the whole value is registered as well as its parts. The same differential check against `origin/main`'s WP-17 module, on the dispatch path, now shows no regression on 9 `;` variants: non-URL and URL values; `;` before a later `=`; `%3B` beside a raw `;`; a URL inside a sentence (cut at a space); several `;`; `#` before `?` in a non-URL value; `+` in the value; the JSON-escaped and percent-encoded forms. One case is now stricter than WP-17 (the `+`-decoded form of a value with `;`) |
| Red test real | Reverting the fix to the `[&;#]` split alone fails only the new B-1 test |
| **N-1** pins | Removing the cut at the first white space fails the new N-1 test. Letting the userinfo rule cross `"` fails the strengthened JSON test (a URL with no path). Both rules are now pinned |
| Rule 8 | Tests are only added. The existing JSON-validity test gains one assertion (strengthened). No once-green assertion changed |
| DEC-0976 | Only its own entry changes: the `;` rule moves out of the undeclared gap and into "Stricter wins", and its Tests bullet names the new tests. The remaining less-strict places are still the three declared ones: under 8 characters and path-named variables (compared with stop), and the userinfo rule not crossing `"` (compared with WP-18) |

N-2 to N-5 stand as written above.
