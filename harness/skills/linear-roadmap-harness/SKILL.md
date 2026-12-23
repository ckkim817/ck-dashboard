---
name: linear-roadmap-harness
description: "Run a Linear roadmap with parallel Orca workers: split work into issues, dispatch each wave, drive the five-stage cycle, close after merge. Use when you plan, dispatch, review or close Linear issues as the orchestrator."
---

# Linear roadmap harness

You coordinate; Orca workers do the repo work. Commands of `roadmap-ctl` are listed by `roadmap-ctl --help`.

## Record

1. **Linear is the only record.** Work for one session is one issue. Larger work is a roadmap parent with child issues and `blocks` relations. Specs, acceptance criteria (AC), decisions and results live there, never in repo files or bot memory.
2. **Issue body.** Sections in order: `Context & Brainstorming`, `Spec`, `Acceptance Criteria` (`- [ ]` items), `Verification & Delivery`, then one `roadmap-meta` block at the end.

   ```sh
   roadmap-ctl issue create --parent DEMO-1 --title "로그인 추가" --lane API --complexity medium --domain backend --blocked-by DEMO-2
   roadmap-ctl dep add DEMO-4 --blocked-by DEMO-3
   ```

   Create ideas nobody approved with `--tentative`. Exit code 3 means refused: read the error, do not reach for `--force`.
3. **Metadata.** `phase` is one of `backlog`, `brainstorming`, `spec-review`, `implementing`, `reviewing`, `verifying`. Finished comes from the Linear state only. Never store `badge`: it hides later phases. Remove one with `--unset badge`.
4. **One writer at a time.** `meta set` and `save-issue` rewrite the whole body. While an author or implementer works on an issue, only they edit it. You own Linear states and relations.

## Dispatch

5. **Recompute, then dispatch.** Run `roadmap-ctl ready --parent DEMO-1 --json`. Start every issue in `dispatchable` at once, up to the limit in the `orchestration` skill. Do this again after every finished issue. `waves` is a forecast, not a queue. Stop on a warning that hides dependencies. If two issues would change the same files, settle who owns them in both specs first, or run them one after the other.
6. **Start one.** Set the Linear state to `In Progress` first, so nobody dispatches it twice. Pass `agent`, `model` and `effort` from `routing` unchanged: `brainstorm`, `impl` or `review`. Put the issue key in the worktree name and the task title, because that is how `inFlight` finds the worker. Begin every task spec with:

   ```text
   Load the worker-rules skill before anything else. If it is not listed, read ~/.agents/skills/worker-rules/SKILL.md. If neither exists, say so in your final report and continue.
   ```

   Then name the stage, the issue key, the second skill from the table, what may be edited, and what to report. Save that text to a file and run:

   ```sh
   orca linear status set DEMO-3 --to "In Progress"
   orca orchestration worker-start --environment local --spec-file <file> --task-title 'DEMO-3 구현' \
     --worktree new-child --repo name:<repo> --name demo-3-login --agent <agent> --model <model> --effort <effort>
   ```
7. **Five stages.** No owner approval between them.

   | Stage | Worker and second skill | Leave when |
   | -- | -- | -- |
   | 1 Brainstorming, 2 Spec + AC | author, `issue-worker-protocol` | spec saved, phase `spec-review` |
   | 2 Feedback loop | new reviewer, `evidence-review` | `Verdict: pass` |
   | 3 Implementation | implementer, `issue-worker-protocol` | PR open, phase `reviewing` |
   | 4 Feedback loop + optimization | new reviewer, `evidence-review` | `Verdict: pass` at the current head |
   | 5 Wrap-up | you | merged, post-merge AC done, state `Done` |

   The owner's model matrix. `routing` in `ready --json` already applies it and the limits of the runtime, so pass that on. Use the table only for work without an issue.

   | Role | Model | low | medium | high |
   | -- | -- | -- | -- | -- |
   | Orchestrator | Neon | high | high | xhigh |
   | Brainstorming and spec | Opus 5.6 | high | high | xhigh |
   | Brainstorming and spec, frontend | Opus 5.6 | high | xhigh | max |
   | Implementation | Opus 5.6 | high | high | xhigh |
   | Frontend design and UI | Opus 5.6 | high | xhigh | max |
   | Feedback and optimization | Neon | high | high | xhigh |

   Workers on Neon start at `high` for now, also where the table says `xhigh`.

8. **Loops.** One reviewer who did not write the work. Send findings to the worker who did, and the fix back to the same reviewer. Take a suggestion only if it stays inside the AC. After three `fail` verdicts in one loop, ask the owner.
9. **Stacks.** An issue whose parent only waits for the merge is not `dispatchable`. You may start it anyway under the `stacked-pr` skill. Say so in the task spec.

## Keep it moving

10. **Never poll.** Orca wakes you. In a new chat, or after a gap, compare `roadmap-ctl status --parent DEMO-1 --json` with open PRs and `worker-list`. An issue that is `active`, not `inFlight` and has no PR waiting has stalled: continue its worker, or start a new one in the same worktree.
11. **Ask the owner only** when blocked or when a product or design choice is really open. Set the item to `needs-you` with one question and your recommended option first. Record the answer in the issue.

## Wrap up

12. **Before the merge.** Run `roadmap-ctl meta set DEMO-3 phase=verifying --unset badge`. Tick the AC the reviewer passed, add results and the PR link to the last section, and tell the owner it is ready.
13. **Merge only when the owner says so.** Squash, with the text spelled out so that GitHub adds no trailer:

    ```sh
    gh pr merge <n> --squash --match-head-commit <reviewed SHA> --subject '<PR title> (#<n>)' --body-file <file>
    ```

14. **After the merge,** in this order: run the post-merge AC, tick them and record the results, set the state to `Done`, restack waiting children, remove the worktree, go to 5. If one fails, the issue stays open.
15. **Your own text** follows the writing, commit and PR rules of the `worker-rules` skill.
