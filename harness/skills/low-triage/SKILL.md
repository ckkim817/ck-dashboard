---
name: low-triage
description: "Decide whether an issue may have complexity low, check that again at every stage, and raise it to medium on a redline. Use when you set complexity to low, or specify, implement or review a low issue."
---

# Low triage

Complexity `low` lowers the effort of the workers and lets the orchestrator merge without asking, as rule 13 of the `linear-roadmap-harness` skill says. Nothing else changes. A `low` issue goes through all five stages like any other, with a written spec, a blind spec review and a blind code review. Lower effort is safe only while the result is already known and a mistake is cheap to undo. The orchestrator, the author, the implementer and each reviewer check this on their own, and each can end it. When you are unsure about one line below, it counts as a hit.

## All three conditions

- **C1 Clear.** One to three acceptance criteria (AC) say the exact result, each with the command or observation that decides it. No choice is left that the owner would want to make.
- **C2 Small and reversible.** At most 5 non-test files and 150 changed non-test lines, added plus removed. One `git revert` and the usual install or restart undo all of it.
- **C3 Checkable.** One of these holds.
  - Fixed or added behavior, a new lint rule included: a command fails on the base and passes after, such as a short test, or a rule that now catches its sample.
  - A text or a value: the AC quotes it exactly.
  - No change in behavior: every existing test passes and none was edited.

## No redline

- **R1 State.** State machine, invariant, stored data, the order, retry or overlap of writes, how long a cache lives or what clears it.
- **R2 Contract.** HTTP API, CLI commands and flags, JSON output, exit and error codes, snapshots, stored formats and keys, hooks other tools read, or the meaning of an export that another layer already uses. Not a hit: text the docs call free to change, or a new helper used only inside the app.
- **R3 Reach.** Deletes or overwrites files, branches or worktrees of the user, stops processes, writes to an outside service, changes permissions, auth or environment, or how often or how long an outside call may run.
- **R4 Guards.** Changes CSP, Trusted Types, Origin or Host checks, or escaping. Weakens or removes a test, assertion, invariant, lint rule, secret check, limit, timeout or skip condition. Changes what agents are told about merging, permissions, review or evidence, or changes this skill, its script or the model routing. Not a hit: a rule that only refuses more, added with a sample it catches (the first form of C3), or a test expectation that now states the result the AC gives.
- **R5 Packages.** A new package, a major or minor upgrade, or an exception to the package age rule. Not a hit: a patch upgrade that passes the age and lockfile checks.
- **R6 Design.** A new screen or layout, or an open question of taste. Not a hit: a value the AC gives.
- **R7 Unknown.** The cause of a bug is not shown by a reproduction, C2 is exceeded, or the change spreads over three or more layers. Layers are the code parts the README lists apart; tests and docs are none.

Files that `AGENTS.md` keeps out of `low` are a hit unless only comments change. Issues that make sense only together are judged as one change. Never split one to fit.

## Orchestrator

1. Before you set `low`, judge the request, not the code. A hit: set `medium`. Name the place if the request or a review names it; the author confirms it.
2. Name this skill in every task of a `low` issue, next to the second skill of the stage.

## Author

3. Before you write the spec, read the code, list the files that will change and go through C1 to C3 and R1 to R7. A hit: go to 9. Keep the spec near 60 lines; needing more is a sign of `medium`. Put the file list and the C3 check in it, and this AC first, before the one to three of C1:

   ```text
   - [ ] 레드라인 0건이고 `scope.mjs`가 exit 0입니다.
   ```

## Implementer

4. **Preflight, before the first edit.** Read the code and compare the files with the spec. Run the C3 check on the base: for fixed or added behavior it must fail, otherwise the existing tests must pass. Go through C1 to C3 and R1 to R7 again. A hit, now or later: go to 9.
5. Before you hand in, commit and run `node <this skill>/scripts/scope.mjs <base> HEAD`. The base is `origin/main`, or the parent branch of a stacked PR. Report its output, the redline result, and the C3 check before and after in your comment. Explain every removed test line it lists.

## Reviewers

6. Judge C1 to R7 yourself before you read what the author or the implementer found: on the spec and the code it names in the spec review, on the diff in the code review. In the code review, also run `scope.mjs`.
7. A hit fails the first AC and the verdict; write which one. The orchestrator then upgrades (10) instead of asking for a fix.
8. A second `fail` in the same loop, for any reason, also upgrades (10).

## Upgrade

9. Author or implementer: stop. Open no PR, and leave one that is already open to the orchestrator. Keep your commits on the branch. Post `[medium 승격] R3: <fact, file and line>` on the issue and finish with `worker_done`.
10. The orchestrator closes the PR first, if one is open, and keeps its branch. A draft is not enough: it still counts as an open PR and hides a stalled issue. Then raise the issue, post `[medium 승격]` on it if nobody has (`roadmap-ctl loop` counts from there), and start new workers at stage 1 in a new worktree. A running worker keeps its old effort, so do not reuse it.

    ```sh
    gh pr close <n> --comment 'medium으로 승격해 이 PR을 닫습니다. 사유: R3, <사실>. 이후 작업은 새 PR에서 합니다.'
    roadmap-ctl meta set DEMO-3 complexity=medium phase=brainstorming --unset badge
    ```
11. An upgraded issue never returns to `low`.
