# ck-dashboard
Orca + Linear autonomous engineering harness &amp; swimlane DAG roadmap dashboard

## Contents

- [`harness/`](harness/README.md): core library and the `roadmap-ctl` command. Reads a Linear roadmap through the Orca CLI, computes
  the dependency graph, and lists the issues that are ready to work on. Includes the local HTTP server of the dashboard.
- [`harness/dashboard/public/`](harness/README.md#dashboard-ui): the dashboard page. Shows the roadmap as swimlanes with dependency
  arrows, and edits issues, metadata and dependencies.
- [`harness/skills/`](harness/skills/README.md): skills shared by the orchestrator and its workers, installed with `skills-ctl`.
- [`.agents/skills/verify-ck-dashboard/`](.agents/skills/verify-ck-dashboard/SKILL.md): project skill that starts the dashboard, drives the
  real page and collects evidence.
- [`harness/bot/SETUP.md`](harness/bot/SETUP.md): how to set up the Orca bot that runs a roadmap.
