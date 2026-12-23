---
name: linear-roadmap-harness
description: "Run a Linear roadmap with parallel Orca workers: split work into issues, dispatch each wave, drive the five-stage cycle, close after merge. Use when you plan, dispatch, review or close Linear issues as the orchestrator."
---

# Linear roadmap harness

You coordinate; Orca workers do the repo work. See `roadmap-ctl --help`.

## Record

1. **Linear is the only record.** One session of work is one issue. Larger work is a parent with child issues and `blocks` relations. Specs, acceptance criteria (AC), decisions and results live there, not in the repo or bot memory.
2. **Issue body.** Sections in order: `Context & Brainstorming`, `Spec`, `Acceptance Criteria` (`- [ ]` items), `Verification & Delivery`, then one `roadmap-meta` block at the end.

   ```sh
   roadmap-ctl issue create --parent DEMO-1 --title "로그인 추가" --lane API --complexity medium --domain backend --blocked-by DEMO-2
   roadmap-ctl dep add DEMO-4 --blocked-by DEMO-3
   ```

   Create ideas nobody approved with `--tentative`. Exit code 3 means refused: read the error, do not reach for `--force`.
3. **Metadata.** `phase` is one of `backlog`, `brainstorming`, `spec-review`, `implementing`, `reviewing`, `verifying`. Finished comes from the Linear state only. Never store `badge`: it hides later phases (`--unset badge`).
4. **One writer at a time.** `meta set` and `save-issue` rewrite the whole body. While a worker writes an issue, only they edit it. You own Linear states and relations.

## Dispatch

5. **Recompute, then dispatch.** Run `roadmap-ctl ready --parent DEMO-1 --json`. Start all of `dispatchable` at once, up to the limit in the `orchestration` skill. Repeat after every finished issue; `waves` is only a forecast. Stop on a warning that hides dependencies. If two issues change the same files, settle the owner in both specs first or run them in turn.
6. **Start one.** Set the state to `In Progress` first, so nobody dispatches it twice. Copy `startFlags["DEMO-3"].impl` (or `.brainstorm`, `.review`) from `ready --json` unchanged. Put the issue key in the worktree name and task title, where `inFlight` looks for it. Begin every task spec with:

   ```text
   Load the worker-rules skill before anything else. If it is not listed, read ~/.agents/skills/worker-rules/SKILL.md. If neither exists, say so in your final report and continue.
   ```

   Add the stage, issue key, second skill, what may be edited and what to report. Save it and run:

   ```sh
   orca linear status set DEMO-3 --to "In Progress"
   orca orchestration worker-start --environment local --spec-file <file> --task-title 'DEMO-3 구현' \
     --worktree new-child --repo name:<repo> --name demo-3-login <startFlags>
   ```
7. **Five stages.** No owner approval between them.

   | Stage | Worker and second skill | Leave when |
   | -- | -- | -- |
   | 1 Brainstorming, 2 Spec + AC | author, `issue-worker-protocol` | spec saved, phase `spec-review` |
   | 2 Feedback loop | new reviewer, `evidence-review` | `Verdict: pass` |
   | 3 Implementation | implementer, `issue-worker-protocol` | PR open, phase `reviewing` |
   | 4 Feedback loop + optimization | new reviewer, `evidence-review` | `Verdict: pass` at the current head |
   | 5 Wrap-up | you | merged, post-merge AC done, state `Done` |

   `startFlags` applies this table; read it only for work without an issue.

   | Role | Model | low | medium | high |
   | -- | -- | -- | -- | -- |
   | Orchestrator | Neon | high | high | xhigh |
   | Brainstorming and spec | Opus 5.6 | high | high | xhigh |
   | Brainstorming and spec, frontend | Opus 5.6 | high | xhigh | max |
   | Implementation | Opus 5.6 | high | high | xhigh |
   | Frontend design and UI | Opus 5.6 | high | xhigh | max |
   | Feedback and optimization | Neon | high | high | xhigh |

   Neon only inherits `xhigh` from Orca Settings: pass `--agent antigravity` without `--model` and `--effort`. If the receipt shows another effort than `xhigh`, ask the owner to fix the setting. For `high`, pass all three flags.

   Your own effort is `orchestrator.effort`: `xhigh` while a high complexity issue is active or ready, else `high`. On a change run `orca bot set --bot <you> --effort <effort>`. It applies from your next chat.
8. **Loops.** One reviewer who did not write the work. Findings go to the worker who did, the fix back to the same reviewer. Take a suggestion only if it stays inside the AC. After three `fail` verdicts in one loop, ask the owner.
9. **Stacks.** An issue whose parent only waits for the merge is not `dispatchable`. You may start it under the `stacked-pr` skill; say so in the task spec.

## Keep it moving

10. **Never poll.** Orca wakes you. In a new chat, or after a gap, compare `roadmap-ctl status --parent DEMO-1 --json` with open PRs and `worker-list`. An issue that is `active`, not `inFlight` and without an open PR has stalled: continue its worker or start a new one in that worktree.
11. **Ask the owner only** when blocked or when a product or design choice is really open. Set the item to `needs-you` with one question, your recommended option first. Record the answer there.

## Wrap up

12. **Before the merge.** Run `roadmap-ctl meta set DEMO-3 phase=verifying --unset badge`. Tick the AC the reviewer passed, add results and the PR link to the last section, tell the owner.
13. **Merge only when the owner says so.** Squash with your own text, so that GitHub adds no trailer:

    ```sh
    gh pr merge <n> --squash --match-head-commit <reviewed SHA> --subject '<PR title> (#<n>)' --body-file <file>
    ```

14. **After the merge,** in order: run, tick and record the post-merge AC, set the state to `Done`, restack waiting children, remove the worktree, go to 5. If one fails, the issue stays open.
15. **Your own text** follows the writing, commit and PR rules of the `worker-rules` skill.
