# roadmap harness

Reads a roadmap from Linear through the Orca CLI, turns it into a dependency graph, and answers two questions:
what does the roadmap look like, and which issues can be worked on now. Node 26+, no npm dependencies.

```text
lib/roadmap-meta.mjs   issue text <-> metadata, acceptance criteria, phase, badge   (pure)
lib/dag.mjs            relations -> edges, columns, waves, readiness, statistics    (pure)
lib/routing.mjs        complexity and domain -> agent, model, effort                (pure)
lib/orca.mjs           the only module that starts the Orca CLI
lib/sync.mjs           fetch and assemble Snapshot v1 and the workspace overview
lib/mutations.mjs      create roadmaps and issues, edit metadata and dependencies
bin/roadmap-ctl.mjs    the command line interface
```

## Use

```sh
node harness/bin/roadmap-ctl.mjs install        # links ~/.local/bin/roadmap-ctl to this checkout
roadmap-ctl status --parent DEMO-1              # lanes, progress, ready issues, waves
roadmap-ctl ready --parent DEMO-1 --json        # what to dispatch, with model routing
roadmap-ctl issue create --parent DEMO-1 --title "Add login" --lane API --complexity medium --blocked-by DEMO-2
roadmap-ctl meta set DEMO-3 phase=implementing
roadmap-ctl dep add DEMO-4 --blocked-by DEMO-3  # refuses dependency cycles
roadmap-ctl --help                              # every command and option
```

With `--json`, stdout is exactly one document: `{ "ok": true, "result": … }` or
`{ "ok": false, "error": { "code", "message", "data"? } }`. Warnings go to stderr. Text output is for people and may change.

| Exit code | Meaning |
| -- | -- |
| 0 | Success, also when there are warnings |
| 1 | Failure in Orca, Linear or this tool |
| 2 | Wrong usage or an invalid value |
| 3 | Refused or a precondition is missing (`would_create_cycle`, `port_in_use`, `not_found`, …) |

| Environment variable | Purpose |
| -- | -- |
| `ORCA_CLI_COMMAND` | Path of the Orca executable. Default: the macOS app bundle, then `orca` (`orca-ide` on Linux) |
| `ROADMAP_WORKSPACE` | Default for `--workspace` |
| `ROADMAP_TEAM`, `ROADMAP_PARENT`, `ROADMAP_PROJECT` | Default scope. Any scope flag replaces all three |
| `ROADMAP_DASHBOARD_PORT` | Dashboard port, default 4321 |
| `ROADMAP_HARNESS_STATE_DIR` | Dashboard state and log, default `~/.local/state/roadmap-harness` |
| `ORCA_BOTS_DIR` | Bot folders, default `~/.orca/bots` |

## Issue metadata

A fenced block in the issue description. One `key: value` per line; no nesting and no inline comments.

````markdown
```roadmap-meta
lane: API
code: H3
phase: spec-review
complexity: high
domain: backend
soft_deps: [DEMO-7]
summary: "One sentence for the card"
```
````

- Issue keys: `lane`, `code`, `phase`, `badge`, `complexity` (low, medium, high), `domain`, `tentative`, `soft_deps`, `summary`.
  A roadmap parent uses `roadmap: true`, `lanes`, `repo`, `summary`. Other keys are kept.
- Known phases: `proposed`, `backlog`, `brainstorming`, `spec-review`, `implementing`, `reviewing`, `verifying`. Finished phases
  (`done`, `canceled`) come from the Linear state only.
- The last top-level block counts. A block inside another code fence is an example and is ignored.
- `meta set` changes only the values it is given. Quote a number that should be text: `meta set DEMO-3 'code="12"'`.

## Snapshot v1

`status --json` and `fetchRoadmapSnapshot()` return the same object. The full shape, with every key, is the golden file
[`test/fixtures/snapshot.demo-2.json`](test/fixtures/snapshot.demo-2.json).

The contract is frozen:

- Every key is always there. A missing value is `null`, a missing list is `[]`. Only `comments` and `attachments` can be `null`
  as lists; that means they were not requested.
- Version 1 may gain optional keys. Removing, renaming or retyping a key needs `schemaVersion: 2`. Ignore keys you do not know.
- Times are ISO 8601 in UTC, identifiers are upper case, and lists have a stable order.
- Titles, summaries, lanes, badges and descriptions are untrusted text. Escape them before putting them into HTML.

Reading it:

- Edges point from the prerequisite to the dependent. `hard` edges block; `soft` edges only affect the layout.
- `dag.cycles[].edges`, `dag.cycles[].broken` and `dag.brokenEdges` hold edge ids, not edge objects.
- `isReady` needs status `todo`, not tentative, and every hard prerequisite done or canceled. An issue is never ready while it is
  part of a dependency cycle, or while its dependencies are not fully known (`depsUnknown`: they could not be read, or Orca cut the
  list off).
- `inFlight` is true only while a worker is really running on the issue.
- `keyLabel` is the text for the card: `DEMO-3 / H1`, or `DEMO-3` without a code. A tentative issue shows `제안 / L1`.
- `col` and `row` are grid positions within a lane. Tentative issues share the last column, `dag.tentativeCol`.
- `unscheduled[].reason` is one of `cycle`, `deps_unknown`, `external_dep`, `tentative_dep`, `upstream_unscheduled`.
- Warning codes and severities are listed in `WARNING_SEVERITY` in [`lib/dag.mjs`](lib/dag.mjs). Messages are not part of the contract.

`fetchWorkspaceOverview()` returns `schemaVersion`, `generatedAt`, `workspaces`, `teams`, `projects`, `roadmaps`, `orca` and `warnings`
for a start page. It reads no relations.

`assembleSnapshot({ source: 'sample', … })` builds the same object from plain data, without any I/O.

## Dispatching

`ready --json` recommends; it starts nothing. Dispatch only `dispatchable` (ready and not in flight).

- `startFlags["DEMO-3"].impl` (or `.brainstorm`, `.review`) holds the `orca orchestration worker-start` flags for an open issue.
  Pass them on unchanged. Some efforts are refused as a flag and only work when `--model` and `--effort` are left out, so that the
  worker inherits the default from Orca Settings. `INHERITED_EFFORTS` in [`lib/routing.mjs`](lib/routing.mjs) lists them.
- In `routing`, `effort` is what the worker runs with and `intendedEffort` is the policy value before `EFFORT_CAPS`.
- `orchestrator.effort` is `xhigh` while an active or ready issue has high complexity, otherwise `high`.

## Dashboard server

`dashboard start` runs `harness/dashboard/server.mjs --port <n> --host 127.0.0.1`. That file is not part of this package yet; until
it exists the command exits with `dashboard_not_installed`. The server has to:

- answer `GET /api/health` with status 200 and
  `{ "ok": true, "service": "roadmap-dashboard", "pid": <number>, "port": <number>, "schemaVersion": 1 }`
- exit on SIGTERM

`dashboard stop` signals a process only when this answer confirms its pid.

## Tests

```sh
cd harness
node --test
node --test --experimental-test-coverage --test-coverage-include='lib/**' --test-coverage-lines=85
```

Tests use no network, no Orca and no Linear. All issue data in `test/fixtures/demo` is invented. Never commit recorded responses.
Shared helpers are in `test-support/`, because `node --test` runs every file below `test/`.

A read-only check against a real roadmap is skipped unless you ask for it:

```sh
ROADMAP_LIVE=1 ROADMAP_LIVE_PARENT=<parent issue key> node --test test/live.test.mjs
```
