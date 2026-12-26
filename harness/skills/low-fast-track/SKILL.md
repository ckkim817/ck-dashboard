---
name: low-fast-track
description: "Take one small, well understood issue to a reviewed PR without a spec stage, and stop when it is not small. Use when complexity is low: to judge the issue, implement it or review it."
---

# Low fast track

A `low` issue skips stages 1 and 2. That is safe only while the result is already known and a mistake is cheap to undo. The orchestrator, the implementer and the reviewer each check this on their own, and each can end it. When you are unsure about one line below, it counts as a hit.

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

Files that `AGENTS.md` keeps out of the fast track are a hit unless only comments change. Issues that make sense only together are judged as one change. Never split one to fit.

## Orchestrator

1. Judge the request, not the code. Name the place if the request or a review names it; the implementer confirms it.
2. Write the four usual sections, one to three lines each. Put this AC first, then yours:

   ```text
   - [ ] 레드라인 0건이고 `scope.mjs`가 exit 0입니다.
   ```
3. Dispatch the implementer with the `issue-worker-protocol` skill and this one. Two open fast-track issues never change the same file.
4. If only the cause or one small design point is missing, start the `brainstorm` worker once. It writes the cause or the answer, the C3 check and the AC into the issue. If all lines above still hold, the same worker implements. There is no spec review.

## Implementer

5. **Preflight, before the first edit.** Read the code and list the files you will change. Run the C3 check on the base: for fixed or added behavior it must fail, otherwise the existing tests must pass. Go through C1 to C3 and R1 to R7. A hit: go to 8.
6. Stop the same way when a hit shows up later.
7. Before you hand in, commit and run `node <this skill>/scripts/scope.mjs <base> HEAD`. The base is `origin/main`, or the parent branch of a stacked PR. Report its output, the redline result, and the C3 check before and after in your comment. Explain every removed test line it lists.

## Upgrade

8. Stop editing. Open no PR, and leave one that is already open to the orchestrator. Keep your commits on the branch. Post `[패스트트랙 승격] R3: <fact, file and line>` on the issue and finish with `worker_done`.
9. The orchestrator closes the PR first, if one is open, and keeps its branch. A draft is not enough: it still counts as an open PR and hides a stalled issue. Then raise the issue and start new workers at stage 1 in a new worktree. A running worker keeps its old effort, so do not reuse it.

   ```sh
   gh pr close <n> --comment '패스트트랙에서 승격해 이 PR을 닫습니다. 사유: R3, <사실>. 이후 작업은 새 PR에서 합니다.'
   roadmap-ctl meta set DEMO-3 complexity=medium phase=brainstorming --unset badge
   ```
10. An upgraded issue never returns to `low`.

## Reviewer

11. Before you read the preflight result, run `scope.mjs` and judge C1 to R7 yourself. A hit fails the first AC and the verdict; write which one. The orchestrator then upgrades (9) instead of asking for a fix.
12. A second `fail` for any reason also upgrades (9).

Speed is the result of a small change. Never drop a check to save time.
