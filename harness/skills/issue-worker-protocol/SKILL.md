---
name: issue-worker-protocol
description: "Protocol for a worker on one Linear issue: read it, move its phase, write spec or PR, hand in evidence, finish. Use when an Orca dispatch gives you a Linear issue to specify, implement or fix."
---

# Issue worker protocol

This adds the Linear steps to the `worker-rules` skill, which you load first. Reviewers use the `evidence-review` skill instead.

## Start

1. **Read before you act.** Read the issue with its comments, the issues it names, and the code. Note its `updatedAt`. Check that your worktree is clean and starts from the latest base. If the code contradicts the spec, `ask` before you build.
2. **Move the phase** when you start and when you hand in:

   | You are | At the start | At hand-in |
   | -- | -- | -- |
   | author (stages 1 and 2) | `brainstorming` | `spec-review` |
   | implementer (stage 3) | `implementing` | `reviewing` |
   | fixing findings | leave it | leave it |

   ```sh
   roadmap-ctl meta set DEMO-3 phase=implementing --unset badge
   ```

   Leave Linear states, relations and the other metadata to the orchestrator.
3. **Edit the body safely.** A save replaces the whole body. Read it right before you write, change only your sections, keep the `roadmap-meta` block last, and read it back. Use these commands, and the `orca-linear` skill for anything else:

   ```sh
   orca linear issue DEMO-3 --comments --json
   orca linear save-issue DEMO-3 --body-file <file>
   orca linear comment add DEMO-3 --body-file <file>
   ```

## Write a spec

4. **Make it stand alone.** The implementer has not seen your chat. Give the facts you checked and how, the decisions and why, the exact files, the edge cases, and what is out of scope. If `domain` is wrong, say so in your report: `design` is only for an issue that decides how a screen looks.
5. **Write AC that can fail.** Each one names a command or an observation that decides it. Every rule in the Spec that a user or a caller can see has an AC, and that AC covers the whole rule, not one example of it. Mark those that can only be checked after the merge.

## Hand in code

6. **Prove every AC** on the commit you hand in. List each AC with its command and result. Write `not-run` with the reason when you could not run one.
7. **Read your whole diff** against the base before you push. Look for files outside the spec and for anything a public repo must not contain. Then `roadmap-ctl pr check --title <title> --body-file <file>` must exit 0: a pushed commit stays public.
8. **Own your PR until it is `verified`.** Attach it with `orca linear attach DEMO-3 --url <PR url>`. Verified means: the head is pushed, it has no conflict with its base, checks are green (or the full tests pass locally at that head when the repo has no CI), every blocking finding is closed, and the PR body describes the final diff.
9. **Answer each blocking finding by its number:** fixed, with the commit, or wrong, with evidence. Never skip one in silence. Say which suggestions you took.

## Report

10. **One Linear comment per hand-in.** Head it `[Stage <n> 완료]` or `[Stage <n> 수정 <k>]`. Give the result, the commit or PR, the AC table, decisions you made, and what is left. Correct your own comment by editing it. This form is for Linear only: in a GitHub PR comment, write as a person would, without stage numbers, report line names, or AI or model names, unless the PR itself is about them.
11. **Then one `worker_done`.** Do not wait for the review or the merge. The orchestrator sends findings back to you.
