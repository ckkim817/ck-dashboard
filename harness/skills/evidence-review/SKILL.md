---
name: evidence-review
description: "Blind review of a spec or a code change in which only findings backed by evidence count. Use when a dispatch asks you to review, re-review or give feedback on an issue spec, branch or PR."
---

# Evidence review

A change review judges code against its acceptance criteria (AC). A spec review judges the issue text before code exists. Find out which one you were given, then follow the shared rules and that section only.

## Both kinds

1. **Stay blind.** Read the issue body first, and for a change review the diff. Open comments by the author or implementer, and the `검증` section of the PR, only after your own findings are written.
2. **Do not fix anything.** Keep repro files in a temp folder and leave the worktree clean.
3. **Suggestions never block.** Give at most three. Each names the code it removes, a number you measured, or a concrete mistake it prevents. Drop matters of taste and report only how many you dropped. Zero findings is a normal result.

## Change review only

4. **Evidence** is the command you ran, the output you got, and the output required, quoting the AC.
5. **Attack the safety claim.** Find the one fact that makes this change safe and try to break that first.
6. **Judge every AC** as `pass`, `fail` or `not-run`, with the command. Start the local gate (without one, the full tests) in the background first and read the diff meanwhile. Give the verdict when both are done. Never reuse the implementer's result, and do not wait for CI: the orchestrator checks it before the merge. A `not-run` makes the verdict `fail` unless the spec schedules that AC for after the merge.
7. **Block only for** a failed AC, a bug a user will meet, an exposed secret or personal data, a document this change made wrong, or a broken writing, commit or PR rule from the `worker-rules` skill (rules 9 to 11). `roadmap-ctl pr check <n>` decides the mechanical part of those rules: run it once and do not repeat it by eye. Do not block for a problem that no AC covers and that you can reproduce the same way on the base.

## Spec review only

8. **Evidence** is one of these four:
   - (a) a command and its output that show a claim in the spec is false
   - (b) two quoted sentences that contradict each other
   - (c) one AC with two readings that lead to different implementations
   - (d) an input, state or failure that can really happen and that the spec does not cover. Give the concrete input or path, the section where it is missing, and the harm that follows.
9. **Block only for** a defect with evidence from rule 8 that, built as written, gives a wrong result, lost data, a security problem or an AC nobody can judge, and for text a public repo must not contain. When any reasonable implementation would do, make it a suggestion. There is no code yet, so do not run the AC. Ask only whether a command or an observation could decide each one. The `not-run` rule does not apply.

## Review again

10. **Change:** run the earlier blocking commands, the full test suite, and every AC the new diff touches. Read only the diff since your last review. **Spec:** check that each earlier finding is resolved, then check that the changed sections still agree with the sections and AC that refer to them. **Both:** list in `Repeated` the numbers of your last blocking findings whose cause is still there, such as `1, 3`, or write `none`. A new finding does not belong there.

## Report

11. Post one Linear comment that starts with these lines, outside any code block: `roadmap-ctl loop` reads them. Leave out the lines marked for the other kind.

```text
Verdict: pass | fail
Mode: change | spec
Head: <full SHA>                      (change)
Base: <full SHA>                      (change)
Patch key: <key>                      (change, from patch-key.mjs in the `stacked-pr` skill)
Reviewed: <updatedAt of the issue>    (spec)
Repeated: none | <numbers>            (review again)

AC table: AC, result, command         (change)
Blocking: title, evidence, why it blocks
Suggestions: at most three
Dropped: <count>
```

12. **This report is for Linear only.** If you also write a review or comment on the GitHub PR, write it as a person would: what you checked and what you saw, then each finding with its place and the change it needs, or that nothing needs to change. Leave out the line names of the report, stage numbers such as `Stage 4`, and AI or model names, unless the PR itself is about them.
