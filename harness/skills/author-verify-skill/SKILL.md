---
name: author-verify-skill
description: "Write a verify-<app> skill that starts, drives and checks a real app the way its users do. Use when a repo needs a repeatable way to prove that its UI, API or CLI works."
---

# Author a verify skill

The reader is an agent that has never seen this app and is in the middle of another task. Give it exact commands, not advice.

1. **Learn from the repo.** Find out how the app starts, how a script can operate it, what can be observed, and whether two copies can run side by side. Look at package scripts, docs, tests and routes. Ask only for what the repo cannot tell you.
2. **Put it where every agent looks.** Write the skill in `.agents/skills/verify-<app>/` of the target repo. Add a relative symlink, because some agents read only `.claude/skills/`:

   ```sh
   mkdir -p .claude/skills
   ln -s ../../.agents/skills/verify-<app> .claude/skills/verify-<app>
   ```
3. **Use this structure.** Other `##` headings, such as `Helpers`, may be added.

   | File | Required `##` headings |
   | -- | -- |
   | `SKILL.md` | `Launch`, `Doctor`, `Drive`, `Evidence`, `Cleanup` |
   | `features/README.md` | none, it is the index of features |
   | `features/<feature>.md`, one or more | `Reach`, `Drive`, `Expected`, `Gotchas` |

   - `Launch`: the start command from an empty data folder, and the sign that the app is usable.
   - `Doctor`: one read-only check that this copy is healthy and is yours.
   - `Drive`: real commands, routes and labels from this repo.
   - `Evidence`: what to capture and where it is kept.
   - `Cleanup`: how to stop and remove what the run created.
   - `Reach`, `Expected`: how a user gets to the feature, and the visible state that proves it works.
   - `Gotchas`: what misleads a first-time driver. A step that cannot pass yet is reported here, never weakened.
4. **Hold every run to these rules.**
   - Go through the path a user takes. Record both the action and the state it leaves.
   - Pick a new port and data folder for each run.
   - Stop only processes you started, by PID.
   - Keep evidence outside the repo, and keep it after cleanup.
5. **Run it once before you hand it over.** Follow your own text from `Launch` to `Cleanup` with at least one feature, then confirm the evidence is still there. Until that run succeeds, the skill is a draft. If the `skills-ctl` tool is available, `skills-ctl check --dir .agents/skills` checks the structure.
