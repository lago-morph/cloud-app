# ca-cvw.39 evaluation (PR #227, branch `rc03/raw-html-shared`)

- **Evaluator:** an independent subagent (test-case author + evaluator, testing-standards rule 1). It did not write the code.
- **Commit evaluated:** `700ad4ff` (implementer), plus the evaluator's test commit on top.
- **Sources:** `bd show ca-cvw.39`; `evaluations/WP-03.md` N-1, N-2; DEC-0839, DEC-0840, DEC-0842; `docs/components/check.md`; `skill/reference/pages-and-headers.md`, `http-and-validation.md`; `gates/G3.md` Q3-04 (a), Q3-11 (a).

## Verdict: FAIL (two blocking findings, both small; four non-blocking)

The scope is met: shared code is judged, the diagnostic is right, red-first evidence and the rule 8 list are present, and the breaking change has a migration line. Two things block. A false positive rejects legitimate shared text such as `` `<${n}ms` `` (F1, one-line fix, red test committed). And the new skill sentence for shared code overstates what `verify` catches, which is the N-1 problem this bead was meant to fix (F2, text only).

## What must hold (from the requirements), and the result

| # | Requirement (source) | Result |
|---|---|---|
| R1 | Shared code: a concatenation with a value, or an interpolating template (untagged, `String.raw`, any tag), whose text shows markup fails (DEC-0842, N-2) | Met. The implementer's tests cover template, concatenation, `String.raw`, own tag and `.map().join()`. The evaluator adds nested templates, markup only after the value, upper-case tags, a comment, a markup template inside a non-markup one, a local `html` function, a sub-folder, `+=`, and a concatenation with a template part |
| R2 | Shared code cannot opt out: the framework's `html` cannot be imported there | Met. Importing it fails `allowed-imports` (evaluator test) |
| R3 | One report per construct; the message names shared code, says values are not escaped, says to return the data, and names `html`, `textContent` and `pages-and-headers.md` | Met. Nested templates give exactly two reports (outer and inner) |
| R4 | Static markup with no value, and text that is not markup, pass (DEC-0842 "Choice") | **Partly met.** Comparisons, shifts, generics in type positions, a template literal *type* holding markup, regex literals, a `RegExp` built from a template (a tag-stripping helper), an escaping helper, static concatenation and `${lo} <= x < ${hi}` all pass. `` `<${n}ms` `` fails (F1). `` `expected Array<string>, got ${t}` `` and `` `a<b ${x}` `` fail too (N-1 below, already known as WP-03 N-4) |
| R5 | The `c.html()`/`new Response()` half does not apply to shared code | Met (the listeners return early in shared code; not reachable there anyway) |
| R6 | CHECK-AC-001 fixture for shared code, red first | Met (`fail/src/shared/html-shared.ts`, catalog entry; integration `portability-rules` green) |
| R7 | N-1: `pages-and-headers.md` no longer overstates what `verify` catches | Met for the server sentence. **Not met** for the new shared-code sentence (F2) |
| R8 | Rule 10: skill text keeps the quality rules and its shape | Met. "Read this when…" and the stopping condition are unchanged; no test rule is touched. Accuracy: see F2 |
| R9 | Rule 8: once-green change listed | Met: `behaviour-changed` (DEC-0842) for `src/shared/card.ts` moving from accepted to rejected, in the PR and DEC-0842 |
| R10 | Breaking change documented with a migration path | Met: CHANGELOG `[Unreleased]` Changed, DEC-0842 "Compatibility" |
| R11 | Spec and decision log consistent | Met: CHECK-REQ-001 last paragraph, check.md §2 and CHECK-AC-001, DEC-0839 status note, DEC-0842. DEC-0839's body still says "shared and test code are not judged", but its status note says DEC-0842 amends that, which is how this log records amendments |
| R12 | No test skipped or weakened (rule 6) | Met. The one removal (`card.ts` from the server accepted list) is a behaviour change, and the file is now asserted rejected |

## Tests added by the evaluator

`packages/framework/src/check/rules/no-raw-html.unit.test.ts`, suite "no-raw-html shared code: evaluator edge cases (DEC-0842)". Its header comment lists the edge cases, the ones that don't apply and why, and the documented limits:

- Rejected, each with an exact report count and "in shared code" in the message: `nested.ts` (2), `close-only.ts`, `upper.ts`, `comment.ts`, `wrapped.ts`, `fake-html.ts`, `ui/deep/card.ts`, `plus-eq.ts`, `concat-template.ts`.
- `fw-html.ts`: the framework's `html` imported into shared code fails `allowed-imports`.
- Accepted: `ok-code.ts` (the false-positive set in R4) and `ok-units.ts` (`` `<${String(n)}ms` ``).

**Red first:** with `main`'s `no-raw-html.ts` swapped in, all nine reject cases failed (no diagnostic) and the three others passed, as expected. On the PR branch, 47 of the 48 tests in the file pass. `ok-units.ts` fails (F1), and that red test is left in on purpose, so CI on this push is expected to be red in the unit job. With the fix suggested in F1 applied as a scratch edit (not committed), all 48 pass.

## Findings

Blocking:

1. **F1 (false positive: text on both sides of a value is joined into one "tag").** `describe()` joins a template's text pieces with `""` (three places in `no-raw-html.ts`: `quasis.map(...).join("")`), so `` `<${n}ms` `` is judged as the text `<ms`, which matches `MARKUP`. Neither piece holds a tag. A shared formatter is exactly where labels like `<5ms`, `<${n}s`, `<${n}px` and `<${n}kb` go (the helpers "both sides run", check.md). `verify` rejects suppression comments, so an app agent can only get past it by rewording. DEC-0842 says it "costs no legitimate pattern" and that "text that is not markup" passes. The same bug affects server code since WP-03; the fix covers both. **Fix:** join the pieces with `" "` instead of `""`. Then `<${n}ms` reads as `< ms`, which does not match, while `<input${attrs}>` still reads as `<input >`, which does. Evidence: with that one change, the whole file is green (48/48). Test: `ok-units.ts` (red now).
2. **F2 (the new shared-code skill sentence overstates the check, the same problem as N-1).** `pages-and-headers.md` says shared code "never builds HTML from values (`verify` rejects it)". `verify` does not reject these in shared code (evaluator probes, not committed): `["<p>", x, "</p>"].join("")`, `"<p>".concat(x)`, `let s = "<p>"; s += x`, and a tag name given as a value, `` `<${t}>${x}</${t}>` ``. The caveat in the bullet before it ("It cannot follow every path…") is about `html` in server code. An agent reading the shared bullet may rely on `verify`, which N-1 warned against. **Fix:** e.g. "Shared code (`src/shared`) cannot import `html`, so it never builds HTML from values: return the data from the shared helper, and build the HTML in server code with `html`, or in browser code with elements and `textContent`. `verify` rejects the common forms (a concatenation or template showing markup) but not all, the same as on the server." Add the same limits to DEC-0842 (DEC-0839's "Known limits" list still names shared code as a whole) and to check.md if it states shared-code limits.

Non-blocking:

1. **N-1 (other false positives in text, known class).** `` `expected Array<string>, got ${t}` `` (a TypeScript type in an error message) and `` `if a<b then ${x}` `` are rejected in shared code. `<string>` does look like a tag, and the unspaced `a<b ` form is WP-03 N-4. The failure is visible, and rewording gets past it. Record it as a known limit in DEC-0842, or leave it.
2. **N-2 (dynamic tag names are not caught, and not listed as a limit).** `` `<${t}>${x}</${t}>` `` passes in server and shared code, because no text piece holds a letter after `<`. This is unlikely in practice. List it with the other limits when F2 is fixed.
3. **N-3 (test files under `src/shared` are judged as shared code).** `src/shared/x.unit.test.ts` is classified as shared (`paths.ts`), so a test there that builds expected HTML is rejected. This follows the existing classification, and the template keeps tests in `tests/`, so no action is needed.
4. **N-4 (PR text).** The PR's local-run note blames the failure of `example-pages.test.ts` on the host's Node. That matches the diagnosis on `main` (`diagnoses/local-unit-timeouts.md`, which this branch predates). Fine as it is.

## Local runs (evaluator, official `node:22.22.0-bookworm` image)

- Unit: `packages/framework/src/check`, `tests/skill`, `packages/framework/test/fixtures`: 27 files, 390 tests, 389 passed. The one failure is the evaluator's F1 red test.
- Integration: `packages/framework/test/integration/check` (incl. `portability-rules`, CHECK-AC-001 fixtures): 4 files, 122 tests, green.

## CI

CI did not run on the evaluator's push (`44de56fa`). The PR conflicts with `main` in `docs/decisions/decision-log.md`, because other DEC entries were merged in parallel, and GitHub does not start `pull_request` workflows for a conflicting PR. The implementer resolves the conflict when fixing F1 and F2; the evaluator did not, because that would change the implementer's decision-log text. Once the conflict is resolved, the unit step is expected to fail on F1's red test only, until F1 is fixed. The local runs above are the evidence for this verdict.

## Re-evaluation (head `bae691e8`: fix `002f2191` plus a merge of `main`)

### Verdict: PASS (no blocking findings; three non-blocking carried over)

- **F1: fixed.** `no-raw-html.ts` now reads each inserted value as a space: templates are joined with `" "`, and a value in a concatenation adds `" "`. The fix applies to server and shared code. The evaluator's `ok-units.ts` test is unchanged and passes.
- **F2: fixed.** The shared-code bullet in `pages-and-headers.md` now says `verify` rejects the common forms but not all of them, and lists `.join()`, `.concat()`, a `let` built up step by step, and a tag name given as a value. DEC-0842 has a "Known limits" bullet (which adds values returned from functions) and an F1 bullet that refines DEC-0839's "interpolations removed" reading. check.md says the same constructs are not followed in shared code as on the server. Rule 10 still holds: the file keeps its opening and stopping lines, and no test rule changed.
- **No false negative from the space.** New evaluator suite "markup split around a value is still rejected (re-evaluation, DEC-0842)", run in server and shared code. Each of these gets exactly one report: `<div ${a}>`, `<input${a}>`, `"<div " + a + ">"`, `"<input" + a + ">"`, and `${x}<br>`. `"<" + String(n) + "ms"` is accepted. **Red first:** with the pre-fix rule (`44de56fa`), the two `ok-cat-units.ts` cases and `ok-units.ts` failed. The split-markup cases passed under both rules, because they guard against a regression rather than test new behaviour. A tag name given as a value (`<${t}>`) was never rejected, before or after the fix. It is a documented limit (DEC-0842), so the suite doesn't assert it.
- **Tests:** the evaluator's earlier suite survived the merge unchanged. `no-raw-html.unit.test.ts` passes 60/60.
- **Rule 8:** the F1 fix changes no once-green assertion. The only expected result that changed is `ok-units.ts`, which was red, not once-green.

Non-blocking (carried over, no action needed): N-1 (`Array<string>` and `a<b ` in text are still rejected; the WP-03 N-4 class); N-3 (test files under `src/shared` are judged as shared code). New, minor: a value placed before a tag name, as in `` `<${p}div>` ``, now reads `< div>` and passes, where the old glued reading caught it. This form is unrealistic (a tag-name prefix is the same case as "a tag name given as a value", already a limit), so no action is needed. N-2 is resolved: the limit is now listed.

### Local runs (official `node:22.22.0-bookworm` image)

- Unit: `packages/framework/src/check`, `tests/skill`, `packages/framework/test/fixtures`: 27 files, 402 tests, green.
- Integration: `packages/framework/test/integration/check` and `tests/skill`: 184 of 185 non-skipped tests passed. The one failure is `example-pages.test.ts` (SKILL-AC-004): `browserType.launch: Executable doesn't exist at /tmp/.cache/ms-playwright/...`. Chromium isn't installed in the throwaway container, which is an environment gap and unrelated to this PR. CI runs it with browsers installed and it is green there.

### CI

`bae691e8`: classify, checks, compliance and verify all passed. The evaluator's re-evaluation push is recorded in the PR comment.
