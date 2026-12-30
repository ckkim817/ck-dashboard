# roadmap harness

Reads a roadmap from Linear through the Orca CLI, turns it into a dependency graph, and answers two questions:
what does the roadmap look like, and which issues can be worked on now. Node 26+, no npm dependencies.
`roadmap-ctl`, `skills-ctl`, `slot-lock` and `snap-ctl` share one runtime, use only `node:*` APIs, and move to Bun together.

```text
lib/roadmap-meta.mjs   issue text <-> metadata, acceptance criteria, phase, badge   (pure)
lib/dag.mjs            relations -> edges, columns, waves, readiness, statistics    (pure)
lib/routing.mjs        complexity and domain -> agent, model, effort                (pure)
lib/orca.mjs           the only module that starts the Orca CLI
lib/sync.mjs           fetch and assemble Snapshot v1 and the workspace overview
lib/mutations.mjs      create roadmaps and issues, edit metadata and dependencies
lib/loop.mjs           review comments -> fix, relay to a new worker, or ask the owner  (pure)
lib/pr-check.mjs       rules for PR text, commits and added lines                   (pure)
lib/skills.mjs         check the agent skills and install them for every agent
lib/slot-lock.mjs      slots that limit how many heavy commands run at once
lib/relation-store.mjs relations that were read before, so that a snapshot reads only what changed
lib/write-lock.mjs     one change of metadata or dependencies at a time on this machine
lib/snap.mjs           save a working folder without a commit and put it back
bin/roadmap-ctl.mjs    the command line interface
bin/skills-ctl.mjs     the command line interface for the agent skills
bin/slot-lock.mjs      the command line interface for the slots
bin/snap-ctl.mjs       the command line interface for the snapshots
dashboard/server.mjs   the local HTTP server: process, request checks, routes
dashboard/http.mjs     request parsing, error mapping, responses, static files
dashboard/cache.mjs    time to live and single-flight cache
dashboard/demo-snapshot.mjs   the invented roadmap behind /api/demo
dashboard/public/      the web page, served as it is
```

## Use

```sh
node harness/bin/roadmap-ctl.mjs install        # links roadmap-ctl, skills-ctl, slot-lock and snap-ctl in ~/.local/bin to this checkout
roadmap-ctl status --parent DEMO-1              # lanes, progress, ready issues, waves
roadmap-ctl ready --parent DEMO-1 --json        # what to dispatch, with model routing
roadmap-ctl ready --parent DEMO-1 --refresh     # the same, but reads the relations of every issue again
roadmap-ctl issue create --parent DEMO-1 --title "Add login" --lane API --complexity medium --blocked-by DEMO-2
roadmap-ctl meta set DEMO-3 phase=implementing
roadmap-ctl dep add DEMO-4 --blocked-by DEMO-3  # refuses dependency cycles
roadmap-ctl loop DEMO-3                         # what to do after a review
roadmap-ctl pr check 12                         # rules for the PR text, the commits and the added lines
roadmap-ctl --help                              # every command and option
```

With `--json`, stdout is exactly one document: `{ "ok": true, "result": … }` or
`{ "ok": false, "error": { "code", "message", "data"? } }`. Warnings go to stderr. Text output is for people and may change.

| Exit code | Meaning |
| -- | -- |
| 0 | Success, also when there are warnings |
| 1 | Failure in Orca, Linear or this tool |
| 2 | Wrong usage or an invalid value |
| 3 | Refused or a precondition is missing (`would_create_cycle`, `write_busy`, `port_in_use`, `not_found`, …) |

| Environment variable | Purpose |
| -- | -- |
| `ORCA_CLI_COMMAND` | Path of the Orca executable. Default: the macOS app bundle, then `orca` (`orca-ide` on Linux) |
| `ROADMAP_WORKSPACE` | Default for `--workspace` |
| `ROADMAP_TEAM`, `ROADMAP_PARENT`, `ROADMAP_PROJECT` | Default scope. Any scope flag replaces all three |
| `ROADMAP_DASHBOARD_PORT` | Dashboard port, default 4321 |
| `ROADMAP_HARNESS_STATE_DIR` | Dashboard state and log, [relations on disk](#relations-on-disk), default `~/.local/state/roadmap-harness` |
| `ORCA_BOTS_DIR` | Bot folders, default `~/.orca/bots` |

An empty scope flag or `--workspace ""` is refused with exit code 2. An empty variable counts as not set.

### Changes at the same time

Orca has no write that is refused when the issue changed since it was read. So `meta set`, `dep add` and removing a `soft` dependency hold a
lock from their first read to their last check, and so do the same requests to the dashboard server. One lock is for metadata, which includes
`soft` dependencies, and one is for all other dependencies.

- A change waits up to 60 seconds for its lock. Then it ends with `write_busy` (exit code 3, HTTP 409) and `data.holders`, the pids that hold
  the lock. It has changed nothing, so you can repeat it. The lock of a killed process is free again at the next request.
- The locks are `roadmap-meta` and `roadmap-dependencies` in the folder of [`slot-lock`](#slot-lock) (`SLOT_LOCK_DIR`). Processes with
  different folders do not see each other. Without a writable folder nothing is changed.
- The locks know only this tool on this machine. A direct `orca linear save-issue`, the Linear app or another computer can still change an issue
  between the read and the write.

## Reviews and pull requests

Both commands only read. They change nothing in Linear, git or GitHub.

```sh
roadmap-ctl loop DEMO-3
roadmap-ctl pr check 12
roadmap-ctl pr check --title "feat: 로그인 추가 (DEMO-3)" --body-file body.md   # before the push; `-` reads stdin
```

`loop` counts the `Verdict:` comments of the issue and prints one action with its steps. A spec review and a code review are separate loops,
a `pass` ends a loop, and two reviews of the same `Head:` or `Reviewed:` count once.

| Action | When |
| -- | -- |
| `none` | No review yet, or the newest one is a `pass` |
| `fix` | A `fail`: the worker who did the work corrects it |
| `relay` | The second `fail` in a row, and `Repeated:` lists the numbers of findings that are still there: one new worker takes over |
| `upgrade` | The second `fail` in a row of a `low` issue |
| `ask-owner` | The third `fail` in a row |
| `unreadable` | The newest review lacks a clear `Verdict:`, `Mode:`, or `Head:` or `Reviewed:` line |

It exits with 0 for every action, and with 3 (`comments_incomplete`) when Orca did not return every comment in full. The result has `identifier`,
`complexity`, `mode`, `fails`, `action`, `last`, `reviews` and `steps`.

`pr check` decides the mechanical part of rules 9 to 11 of the `worker-rules` skill. It looks at `merge-base(base, head)..head`. The base is
the base branch of the PR on `origin`, or `origin/main`, and `--base` and `--head` replace either end. It fetches nothing, so the commits must
be in the clone.

- Home paths, addresses, secrets and Orca ids are searched in every commit, because a pushed commit stays public even when a later one removes
  the line. Banned punctuation counts only in the final diff.
- The output names the place and the rule, never the value it found.
- Exit code 0 means no problem, 1 (`command_failed`) that git or `gh` failed, 2 wrong usage, and 3 (`pr_check_failed`) that there are problems, in
  `error.data.problems` with `--json`, or no commits.

## slot-lock

Heavy commands of parallel workers slow each other down and cause false failures. `slot-lock` runs a command only while it holds a slot of a
pool that all agents and worktrees of this machine share.

```sh
slot-lock --pool cpu -- node --test             # waits for a slot, runs the command, exits with its code
slot-lock --pool browser --wait 60 -- <command> # gives up after 60 seconds; 0 tries once, the default is 600
```

| Pool | Slots | For |
| -- | -- | -- |
| `cpu` | 3 | Commands that use several cores: tests, types, lint, build |
| `heavy` | 2 | Long browser suites and large searches |
| `browser` | 1 | A step that needs the browser alone |

| Exit code | Meaning |
| -- | -- |
| that of the command | The command ended. `128 + n` when signal `n` ended it or `slot-lock` |
| 64 | Wrong usage |
| 70 | `slot-lock` itself failed, for example because it cannot write its folder. The command did not run |
| 75 | No slot in time. The command did not run: this is neither a pass nor a failure. stderr shows the holders and the load |
| 126, 127 | The command is not executable, or was not found |

- Only options before the first `--` belong to `slot-lock`. Its own messages go to stderr and end with a code such as `[slot_timeout]`.
- `SLOT_LOCK_DIR` is the folder of the slots, by default `~/.local/state/slot-lock`. Every process that should share slots needs the same one.
  The [locks for changes](#changes-at-the-same-time) are there too.
- The command gets a process group of its own. SIGINT, SIGTERM and SIGHUP are passed on to the group, and SIGKILL follows after 5 seconds (one
  second less for each `slot-lock` around this one).
  What the command leaves running in its group is ended too. A command that reads from the terminal does not work.
- A slot of a killed `slot-lock` is free again as soon as its command has ended as well. The next request cleans it up.
- `slot-lock` inside the same pool and folder does not take a second slot. It finds out through `SLOT_LOCK_HELD`, which it sets itself.
- macOS and Linux only, because it asks `ps` which processes are alive.

## snap-ctl

`/rewind` of Claude Code does not undo what a Bash command did to a file. `snap-ctl` saves the files of a working folder in a private
repository under `~/.agent-snapshots` and puts them back, with untracked files, `.env` files and local SQLite databases. The repository of
the project is only read.

```sh
snap-ctl save --label before-upgrade            # prints the id of the snapshot
snap-ctl list
snap-ctl restore <id> --dry-run                 # what would be written, deleted and left alone
snap-ctl restore <id>                           # saves the current state first, so it can be undone
snap-ctl gc --purge --dir .                     # removes every snapshot of this folder
```

`--json`, its two shapes and exit codes 0 to 3 are those of `roadmap-ctl`. With `save --hook` every failure is 1, because exit code 2 would
throw the prompt away. `SNAP_HOME` moves the snapshots and `SNAP_MAX_FILE_MIB` (default 20) limits the size of untracked files. The guide
[`docs/rollback.md`](docs/rollback.md) (Korean) has the hook for Claude Code, the order to use it with `/rewind`, and how to clone a whole
folder on APFS.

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

`domain` is free text, and only `design` changes the model routing: it gets the higher efforts, up to `max`. Every other value, also an
unknown one, is routed the same. Read this table from the top and take the first row that fits:

| Order | `domain` | Choose it when | Examples |
| -- | -- | -- | -- |
| 1 | `design` | The issue itself decides how a screen looks: layout, hierarchy, color, type or motion is still open, and a person has to judge the result | A new screen, a redesign, research for a visual direction, mockups and prototypes |
| 2 | `infra` | It changes the tools, not what the product does. Tools for web code count too | Build, lint, type settings, test gates, CI, agent skills |
| 3 | `frontend` | It changes browser code, but the look is already settled | State logic, bug fixes, accessibility, performance, building a screen whose values a spec gives |
| 4 | `backend` | It changes only the server, the command line or the data | HTTP API, cache, `roadmap-ctl` |
| 5 | `fullstack` | It does both 3 and 4 | A feature that joins a screen and an API, end-to-end checks |

- The kind of file does not decide: a CSS change with values from a spec is `frontend`.
- Split a mixed issue into the part that decides the look and the rest. If it cannot be split, it is `design`.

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

## Relations on disk

Orca reads relations one issue at a time, which takes most of the time of a snapshot. So `roadmap-ctl status`, `ready` and the dashboard server
keep them in `relations/` of `ROADMAP_HARNESS_STATE_DIR` and share them. Every snapshot still reads the list of issues, and an issue is read
again when anything speaks against its record: another `updatedAt`, a relation to an issue outside the list, or one that only one of the two
issues has. The first snapshot of a roadmap on a machine reads every issue.

- `--refresh` and `refresh=1` read the relations of every issue and replace the records. Use them when a relation looks wrong.
- `include=comments` and `include=attachments` read every issue too.
- `dep add`, `dep rm`, `issue create` and the same requests to the server make the records of both issues invalid, also for reads that
  are under way and for other processes. The check for dependency cycles never uses a record.
- A record holds keys, ids and `updatedAt`, but no title, URL or description. Only the user can read the files.
- `relations/` can be deleted whenever no `roadmap-ctl` and no dashboard server is reading or writing. The next read fills it again. A folder that
  cannot be used changes nothing but the time.

## Dispatching

`ready --json` recommends; it starts nothing. Dispatch only `dispatchable` (ready and not in flight).

- `startFlags["DEMO-3"].impl` (or `.brainstorm`, `.review`) holds the `orca orchestration worker-start` flags for an open issue.
  Pass them on unchanged. Some efforts are refused as `--effort` and only work as part of the model id.
  `MODEL_ID_EFFORTS` in [`lib/routing.mjs`](lib/routing.mjs) lists them.
- In `routing`, `effort` is what the worker runs with and `intendedEffort` is the policy value before `EFFORT_CAPS`.
- `orchestrator.effort` is always `high`, whatever the complexity of the issues.

## Dashboard server

```sh
roadmap-ctl dashboard open                      # starts the server if needed and opens http://127.0.0.1:4321/
node harness/dashboard/server.mjs --port 0      # in the foreground, on any free port
```

The server listens on `127.0.0.1` only. It uses the `ROADMAP_*` scope variables of the environment it was started in. SIGTERM and SIGINT
end it with exit code 0, after running requests and writes have had up to 4 seconds to finish. Requests that are still waiting then get 503
`shutting_down`, because a browser repeats a request by itself, even a `POST`, when a connection it reused ends without an answer.
`dashboard stop` signals a process only when `/api/health` confirms its pid.

Answers have the same shape as `--json`: `{ "ok": true, "result": … }` or `{ "ok": false, "error": { "code", "message", "data"? } }`.
Decide by status and `code`; messages may change.

| Route | Query or JSON body (`?` = optional) | Result |
| -- | -- | -- |
| `GET /api/health` | | see below |
| `GET /api/overview` | `workspace?`, `refresh=1?` | `fetchWorkspaceOverview()` |
| `GET /api/snapshot` | `parent?`, `team?`, `project?`, `workspace?`, `include?`, `refresh=1?` | Snapshot v1 |
| `GET /api/demo` | | Snapshot v1 with `source: "sample"` |
| `POST /api/roadmaps` | `title`, `team?`, `lanes?`, `repo?`, `summary?`, `overview?` | 201 `{ identifier, url }` |
| `POST /api/issues` | `parent`, `title`, `body?`, `state?`, `meta?`, `blockedBy?`, `blocks?`, `softDeps?` | 201 `{ identifier, url, warnings }` |
| `PATCH /api/issues/:key/meta` | `meta` (`null` deletes a key) | `{ identifier, changed, meta }` |
| `POST /api/issues/:key/deps` | `kind`, `other`, `force?` | `{ changed }` |
| `DELETE /api/issues/:key/deps` | `kind`, `other` | `{ changed }` |

- `/api/health` is not wrapped: `{ "ok": true, "service": "roadmap-dashboard", "pid", "port", "schemaVersion": 1, "defaultScope": { "workspace",
  "team", "parent", "project" } }`. `defaultScope` holds the environment scope, `null` where nothing is set. It never waits for Orca.
- `parent`, `team` or `project` in the query replaces the whole environment scope, as on the command line. `parent` and `project` exclude
  each other. `include` is `comments`, `attachments` or both, separated by a comma.
- The overview covers `workspace`, else `ROADMAP_WORKSPACE`, else all workspaces.
- `kind` is `blocked-by`, `blocks`, `related` or `soft`. `force` skips the cycle check.
- Every write also takes `workspace?`, by default `ROADMAP_WORKSPACE`. Leave out optional fields instead of sending `null`.
- Unknown, repeated or empty query parameters and unknown fields are refused with `invalid_argument` and `data.field`.
- Writes need `Content-Type: application/json` and at most 256 KiB. `HEAD` works wherever `GET` does.

### Freshness

Snapshots are cached for 30 seconds and overviews for 60. Simultaneous requests for the same data share one read. `refresh=1` reads again,
with the relations of every issue instead of the [records on disk](#relations-on-disk).
Writes run one at a time, and each one empties the cache, so a plain `GET` after a write is always current. While a write runs or waits,
reads use neither the cache, a shared read nor the relations on disk and are always a `miss`, because Linear may have the change before the
write is answered.

Snapshot and overview answers carry `X-Roadmap-Cache` (`hit`, `miss`, or `join` for a shared read) and `X-Roadmap-Generated-At`. Their `ETag`,
like the one of the demo, ignores `generatedAt`: send it back as `If-None-Match` and unchanged content is answered with 304. To follow a
roadmap, poll about once a minute while the page is visible.

### Errors

| Status | Codes |
| -- | -- |
| 400 | `invalid_argument`, `invalid_json`, `invalid_meta_value`, `scope_required`, `ambiguous_workspace`, invalid values reported by Orca |
| 403 | `forbidden_host`, `forbidden_origin` |
| 404, 405 | `not_found`, `method_not_allowed` |
| 409 | `would_create_cycle`, `cycle_check_incomplete`, `write_busy` |
| 413, 415 | `body_too_large`, `unsupported_media_type` |
| 500 | `internal`; the details are in the log |
| 502 | `partial_failure`, `meta_verify_failed`, `dep_remove_failed`, `relations_unavailable`, any other Orca or Linear error |
| 503, 504 | Orca or Linear is not available, limits the rate (`Retry-After`: whole seconds from 1 to 86400, left out when Orca names no usable time), or does not answer in time; `shutting_down`: this server ends |

The full table is `STATUS_BY_CODE` in [`dashboard/http.mjs`](dashboard/http.mjs). Never repeat a write automatically: after `partial_failure`
the issue exists (`data.created`), and only the relations in `data.failed` are missing. After `shutting_down` a write may have happened or
not, so read first and look for the change before you send it again.

### Security

- Every request needs `Host: 127.0.0.1:<port>` or `localhost:<port>`. API requests with a foreign `Origin` or `Sec-Fetch-Site` are refused, and
  no answer allows CORS. Other programs of the same user are trusted; they can run Orca themselves.
- The content security policy allows only files of this server. Inline scripts, inline `<style>`, `style` attributes and remote images do
  not work; `element.style.left = …` and SVG attributes do.
- Files come from `dashboard/public/`. Names that begin with a dot and links that lead out of it are not served. There is no fallback to
  `index.html`, so a page keeps its state in the query or the hash.

## Dashboard UI

```sh
roadmap-ctl dashboard open                      # your roadmap, on http://127.0.0.1:4321/
node harness/test-support/ui-preview.mjs        # an invented one, on http://127.0.0.1:4399/
```

Rows are lanes, columns follow the dependencies, and arrows lead from a prerequisite to the issue that waits for it. A card opens a drawer
with everything about the issue and the forms to change it. The address holds the view (`parent`, `team`, `project`, `workspace`, `demo=1`)
and the open card (`issue`).

| Key | What it does |
| -- | -- |
| `Tab`, `Enter` | Goes through the cards in the order of the graph and opens one |
| `Escape` | Closes the dialog, then the drawer, then the filter |
| `R` | Reads again, past the cache of the server |

There is no build step. The browser gets these files of `dashboard/public/` as they are:

```text
index.html        the empty page
css/tokens.css    colors and fonts, light and dark
css/app.css       layout and parts
js/app.mjs        the state, what changes it, and the start; connects the parts below
js/core/          layout, lines, forms, API client, polling: no DOM, and clock and fetch come from outside
js/ui/            toolbar, board, drawer and dialogs
```

- Only `js/ui/dom.mjs` creates elements, positions and links. Text from Linear is always a text node. `test/ui-rules.test.mjs` refuses
  `innerHTML`, `style` attributes and other ways around that.
- One read costs about one Linear call per issue, so the page polls every `6 * (issues + 4)` seconds, at least 60 and at most 900. It stops
  while the tab is hidden and slows down after 10 minutes without input.
- The page never repeats a write. Without a clear answer it reads again and says whether the change is there.
- Tools can rely on `html[data-view]` (`loading`, `picker`, `board`, `empty`, `error`), `[data-key]` on cards, `[data-edge]`, `[data-kpi]` and
  `[data-action]`.

### Preview

`ui-preview.mjs` runs the real server on an invented roadmap. Everything can be tried, including writes, and nothing reaches Orca or Linear.
`--port` changes the port and `--scenario` what there is to see:

| Scenario | Shows |
| -- | -- |
| `rich` | Every look of a card and a line, apart from cycles. The default |
| `cycle` | A dependency cycle, and an issue whose dependencies are not fully known |
| `empty` | Lanes without issues |
| `big` | 250 issues with about 600 dependencies |
| `partial-failure` | A new issue is created without its relations |
| `rate-limited` | The first read works, later ones hit the limit of Linear |
| `orca-down` | Orca does not answer |
| `slow` | Every read takes 4 seconds |

## Tests

```sh
cd harness
node --test
node --test --experimental-test-coverage --test-coverage-include='lib/**' --test-coverage-include='dashboard/*.mjs' --test-coverage-lines=85
node --test --experimental-test-coverage --test-coverage-include='dashboard/public/js/core/**' --test-coverage-lines=90
```

Tests use no network beyond `127.0.0.1`, no Orca and no Linear. All issue data in `test/fixtures/demo` is invented. Never commit recorded responses.
Shared helpers are in `test-support/`, because `node --test` runs every file below `test/`.

GitHub Actions runs the tests, these coverage gates, the gate for `lib/**` alone and both `skills-ctl check` commands on Ubuntu, for every pull
request and for `main` ([`ci.yml`](../.github/workflows/ci.yml)). It has no path filters, because a required check that never starts blocks the
merge. After you change it, run `zizmor --offline --persona=auditor` and `actionlint` on it.

A read-only check against a real roadmap is skipped unless you ask for it:

```sh
ROADMAP_LIVE=1 ROADMAP_LIVE_PARENT=<parent issue key> node --test test/live.test.mjs
```

So is the one test that needs a browser. It checks that Chromium sends a `POST` only once when the server restarts, and takes only
`chrome-headless-shell`, which cannot open a window:

```sh
CHROME_HEADLESS_SHELL=<path of chrome-headless-shell> node --test test/dashboard-chromium.test.mjs
```

No other test opens a browser. To check the real page, follow the project skill
[`verify-ck-dashboard`](../.agents/skills/verify-ck-dashboard/SKILL.md).
