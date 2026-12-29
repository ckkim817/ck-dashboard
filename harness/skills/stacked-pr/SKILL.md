---
name: stacked-pr
description: "Build a PR on top of a parent PR that is reviewed but not merged, and keep it valid when the parent moves or lands. Use when a dispatch tells you to stack on another branch or PR."
---

# Stacked PR

Only a worker whose dispatch names a parent branch or PR stacks. Everyone else branches from `main`.

1. **When to stack.** The child really needs the parent's code, and the parent has `Verdict: pass` at its current head and waits only for the owner's merge. Independent issues go side by side on `main`. Keep at most three unmerged PRs in one stack, the root included. If a condition fails, `ask` before you start.
2. **Create.** Work in a worktree started with `worker-start --base-branch <parent branch>`. Set the PR base to the parent branch. Start the `범위` section of the PR body with this line:

   ```text
   #<n> 위에 쌓은 PR입니다. #<n>을 먼저 머지해 주세요.
   ```

   Write down the parent head you built on. Every later step needs it.
3. **The parent moved.** Replay only your own commits, then push with a lease on the SHA you pushed last:

   ```sh
   git fetch origin
   git rebase --onto <new parent head> <old parent head>
   git push --force-with-lease=refs/heads/<PR branch>:<last pushed SHA> origin HEAD:refs/heads/<PR branch>
   ```
4. **The parent landed.** Go in this order:
   1. Run `gh pr view <parent> --json state,mergedAt,baseRefName,headRefOid`. Continue only if it is merged into `main`. The old parent head is `headRefOid`. If `git merge-base --is-ancestor <headRefOid> HEAD` fails, use the parent head from your last rebase instead.
   2. `git fetch origin`
   3. `git rebase --onto origin/main <old parent head>`. A plain rebase onto `main` conflicts after a squash merge.
   4. Push with the lease from step 3.
   5. `gh pr edit <n> --base main`. GitHub may not change the base for you.
5. **Does the verdict still hold?** Compare the patch key from the review with the key now. The base is the PR's base branch.

   ```sh
   node <folder of this skill>/scripts/patch-key.mjs <base> <head>
   ```

   - Same key: the review verdict stands. Still run the tests again at the new head, because the code underneath changed.
   - Different key: a fresh reviewer reviews again. A change within three lines of yours also changes the key. That is on purpose.

   Use [scripts/patch-key.mjs](scripts/patch-key.mjs), not `git patch-id` by hand. By default `git patch-id` ignores whitespace, and local git settings change its result.
6. **Stop at `verified`.** Never merge, approve or turn on auto-merge.
