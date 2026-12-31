---
name: linear-roadmap-harness
description: "Run a Linear roadmap with parallel Orca workers: split work into issues, dispatch each wave, drive the five-stage cycle, close after merge. Use when you plan, dispatch, review or close Linear issues as the orchestrator."
---

# Linear roadmap harness

You coordinate; Orca workers do the repo work. See `roadmap-ctl --help`.

## Record

1. **Linear is the only record.** One session of work is one issue, larger work a parent with children and `blocks` relations. Specs, acceptance criteria (AC), decisions and results live there, not in the repo or bot memory.
2. **Issue body.** Sections in order: `Context & Brainstorming`, `Spec`, `Acceptance Criteria` (`- [ ]` items), `Verification & Delivery`, then the `roadmap-meta` block.

   ```sh
   roadmap-ctl issue create --parent DEMO-1 --title "로그인 추가" --lane API --complexity medium --domain backend --blocked-by DEMO-2
   roadmap-ctl dep add DEMO-4 --blocked-by DEMO-3
   ```

   Ideas nobody approved get `--tentative`. Exit code 3 means refused: read the error, do not `--force`.
3. **Metadata.** `phase` is one of `backlog`, `brainstorming`, `spec-review`, `implementing`, `reviewing`, `verifying`. Only the Linear state says finished. Never store `badge`: it hides later phases. Set `domain` to `design` only when the issue decides how a screen looks.
4. **One writer at a time.** Every save rewrites the whole body, so while a worker has an issue, only they edit it. You own Linear states and relations.

## Dispatch

5. **Recompute, then dispatch.** Run `roadmap-ctl ready --parent DEMO-1 --json`. Start all of `dispatchable` at once, up to 4 workers. Heavy checks share `slot-lock` (`cpu` 3, `heavy` 2, `browser` 1). `waves` is only a forecast. Stop on warnings that hide dependencies. If two issues change the same files, settle the owner in both specs or run them in turn.
6. **Start one.** Set `In Progress` first. Copy `startFlags["DEMO-3"].impl` (or `.brainstorm`, `.review`) from `ready --json` unchanged. Put the issue key in the worktree name and task title for `inFlight`. Begin every task spec with:

   ```text
   Load the worker-rules skill before anything else. If it is not listed, read ~/.agents/skills/worker-rules/SKILL.md. If neither exists, say so in your final report and continue.
   ```

   Add the stage, issue key, second skill, what may be edited and what to report. Sharpen it by complexity. `low`: the AC and its check. `medium`: add the primary sources to read, the exact method or tool, and a proof other than the worker's opinion. `high`: add what an expert would check unasked and the open points to settle by experiment before the spec. Never ban a library: name the proof it must pass, such as a test page without defects.

   Save it and run:

   ```sh
   orca linear status set DEMO-3 --to "In Progress"
   orca orchestration worker-start --environment local --spec-file <file> --task-title 'DEMO-3 구현' \
     --worktree new-child --repo name:<repo> --name demo-3-login <startFlags>
   ```
7. **Five stages**, whatever the complexity. No owner approval between them. Use the `low-triage` skill before you set `low` and in every task of a `low` issue.

   | Stage | Worker and second skill | Leave when |
   | -- | -- | -- |
   | 1 Brainstorming, 2 Spec + AC | author, `issue-worker-protocol` | spec saved, phase `spec-review` |
   | 2 Feedback loop | new reviewer, `evidence-review` | `Verdict: pass` |
   | 3 Implementation | implementer, `issue-worker-protocol` | PR open, phase `reviewing` |
   | 4 Feedback loop + optimization | new reviewer, `evidence-review` | `Verdict: pass` at the current head |
   | 5 Wrap-up | you | merged, post-merge AC done, state `Done` |

   Work without an issue uses the model table in the bot's `SOUL.md`. `worker-start` refuses `--effort xhigh` for Neon. Append `-xhigh` to the model ID and leave out `--effort`; the receipt must show effort `xhigh`. Your own effort stays `high`.
8. **Loops.** One reviewer who did not write the work. After each `fail`, do what `roadmap-ctl loop DEMO-3` prints: findings go to the worker who did, to one new worker or, after three in a row, to the owner. The fix goes back to the same reviewer. Take only suggestions inside the AC.

   During stage 3, not before, draft the stage 4 task from the final AC. On `worker_done`, add PR URL and head SHA and dispatch.
9. **Stacks.** An issue whose parent only waits for the merge is not `dispatchable`, but you may start it with the `stacked-pr` skill; say so in the task.

## Keep it moving

10. **Never poll.** Orca wakes you. In a new chat or after a gap, compare `roadmap-ctl status --parent DEMO-1 --json` with open PRs and `worker-list`. An `active` issue that is not `inFlight` and has no open PR has stalled: continue its worker or start one in that worktree.
11. **Ask the owner only** when blocked or a product or design choice is really open: one question on a `needs-you` item, your recommended option first. Record the answer there.

## Wrap up

12. **Before the merge.** Pass the project's merge gate, if any. Run `roadmap-ctl pr check <n>` and `roadmap-ctl meta set DEMO-3 phase=verifying --unset badge`, tick the passed AC, add results and the PR link to the last section, tell the owner.
13. **Merge only when the owner says so.** One approved exception: merge and deploy a `low` issue yourself once stage 4 passed at the current head, that head contains the latest base, and CI and the pre-merge gate, if any, are green. `medium` and `high` always wait. Squash with your own text, so GitHub adds no trailer:

    ```sh
    gh pr merge <n> --squash --match-head-commit <reviewed SHA> --subject '<PR title> (#<n>)' --body-file <file>
    ```

14. **After the merge,** in order: run, tick and record the post-merge AC, set the state to `Done`, restack waiting children, remove its worktrees, go to 5. If one fails, the issue stays open.
15. **Your own text** follows rules 9 to 11 of the `worker-rules` skill.
