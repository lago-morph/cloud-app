# Spec: `independent-review-merge-loop`

- **ID**: SKILL-SPEC-1dbc80bc27
- **Source retrospective**: ../2026-11-29-194.md

## Intent

An orchestrating agent runs several subagent-authored PRs at once, but a subagent cannot spawn the separate test reviewer that the testing standards require, and parallel PRs keep conflicting in shared append-only files. This skill is the loop the orchestrator runs for each implementation PR: brief with pre-allocated IDs, wait for green, spawn an independent reviewer that must break the code to prove each test, refresh the branch after every sibling merge, merge with a head-commit guard, and close the bead. In one session it ran for twelve PRs and every review found at least one real gap.

## Trigger

- **Direct phrases:** "work through the beads in parallel", "get as much done tonight", "merge it when it's reviewed", "do all ready beads".
- **Proactive:** whenever the orchestrator is about to start two or more implementation subagents in one repository, or an implementing subagent reports "the testing roles weren't split".
- **Negative:** don't use it for a docs-only PR. When the owner's rule allows, merge those without CI or review. Don't use it for a single quick fix the orchestrator was told to do inline.

## Inputs

- A list of work items (beads, issues) with their file areas.
- The repository's testing standards (here `.claude/skills/testing-standards/SKILL.md`).
- The highest used decision ID on `main` (here `grep -oE 'DEC-0[0-9]{3}' docs/decisions/decision-log.md | sort -u | tail -1`).
- The owner's merge rules: merge commit vs squash, and docs-only fast path.

## Outputs

- One PR per group of items, each reviewed by a separate agent and merged.
- Beads or issues closed, with a reason naming the PR and DEC IDs.
- Follow-up beads for anything a reviewer raised that needs an owner decision.
- A short status line to the owner per event: what merged, what's waiting, and on what.

## Workflow

1. **Group the items by the files they touch.** Items that share files go to one agent. Run the groups in parallel only when no two touch the same source files.
2. **Pre-allocate IDs.** Give each agent an exact range: "use exactly DEC-0811 and DEC-0812". Tell it that other agents use other IDs.
3. **Brief each implementer** with file paths, the owner's binding decision, the testing-standards path, "rebase onto latest main before your final push, keeping both sides of conflicts", "open a ready-for-review PR, watch CI, don't merge", and a return limit of 6–8 lines. For long work, tell it to write the PR link into the bead (`bd comments add <id> "…"`) as soon as the PR exists.
4. **Mark the items in progress** in the tracker.
5. **When an implementer reports green CI, spawn a reviewer.** The reviewer works in its own worktree, detached at the PR head, and pushes with `git push origin HEAD:<branch>`. Its brief lists what the PR claims, the specific edge cases to probe, and: "prove each test can fail by temporarily breaking the code, then restore it; fix clear gaps red-before-green; merge origin/main if it conflicts; watch CI; don't merge". Its return limit is 4–6 lines.
6. **When a reviewer reports green, check mergeability.** Poll `gh pr view <n> --json mergeable,mergeStateStatus` until it isn't `UNKNOWN`, which takes up to about 30 seconds.
   - If it's `CLEAN`, merge: `gh pr merge <n> --merge --match-head-commit <sha>`. Then pull main and close the item with a reason.
   - If it's `CONFLICTING`, send the same reviewer a message: "merge origin/main, keep both sides, push, watch CI, reply in 2 lines". Then wait.
7. **After every merge, expect the other open PRs to conflict.** Don't re-check them all. Handle each one when its reviewer reports.
8. **File follow-ups.** Anything a reviewer lists for the owner (a decision, a residual risk) becomes a bead under the right epic, wired as a dependency of the release item if it blocks the release.
9. **Report briefly to the owner** after each merge: what merged, what the review caught, and what's still waiting.

## Concrete examples

**Example 1 — PR #190, live-pass rework.**
- The implementer reported CI green and asked for a review of its two whole-run test files.
- The reviewer broke the runner three ways, and all three were caught. It then found that the "user's token unchanged" check could never fail, because the fake framework never changed a token.
- It added a test where the fake framework edits the token during S4 (red against an always-pass check, green on the branch), and made the fake read `~/.secrets/cloudflare` the way `token-sources.ts` does. It pushed `31b23cef`.
- The orchestrator saw `MERGEABLE CLEAN`, merged with `--match-head-commit`, and ran `bd close ca-cvw.5 --reason "Merged PR #190 (DEC-0813)…"`.

**Example 2 — PR #189, setup lock: conflict, refresh, merge.**
- The reviewer broke `setup-lock.ts` 12 ways and `cloudflare-setup.ts` 4 ways. Two breaks passed every test (the TTL ignored when the lock is taken, and a renew that doesn't move the expiry). It added tests for both, merged main because the PR conflicted, and reported green.
- By then #187 had merged, so the orchestrator's check showed `CONFLICTING DIRTY`. It messaged the reviewer: "merge origin/main, keeping both sides; reply in 2 lines".
- The reviewer resolved the decision-log conflict (DEC-0810 before DEC-0811…0813) and CI went green again. The orchestrator merged and closed `ca-cvw.3` and `ca-cvw.4`.

## Anti-patterns

- **Letting the implementer self-certify.** Every one of 13 reviews found something. Four were real bugs, such as template-list duplicates and a write through a dangling symlink.
- **Asking the reviewer to "review the tests" without "break the code".** The always-passing tests were found only by mutation.
- **Letting agents choose decision IDs.** Two agents both took DEC-0802, and the fix was a renumbering across six files.
- **Merging on a stale green.** After a sibling merge, `mergeable` can flip to `CONFLICTING` even though the checks show pass. Always re-query and use `--match-head-commit`.
- **Extracting tracker IDs with a regex over human output.** `[a-z0-9-]` dropped the dot in `ca-cvw.1`. Use `--json`.
- **Leaving long-running reviewers needing a permission prompt overnight.** One blocked for hours. Tell the owner which agent is waiting.

## Acceptance criteria

1. No PR from an implementing subagent merges without a separate reviewer's verdict that includes deliberate breaks.
2. No two parallel PRs use the same decision ID.
3. Every merge uses `--match-head-commit` on a head that has green CI and `mergeStateStatus` `CLEAN`.
4. Every merged item's tracker entry is closed with the PR number and decision IDs.
5. Every owner-facing question raised by a reviewer exists as a tracker item before the session ends.

## Files this skill creates / modifies

- No files of its own. It drives PRs, `gh` merges and tracker updates (`bd update`, `bd close`, `bd comments add`, `bd dep add`).
- Optional: a short status log in the tracker comments of each item.
