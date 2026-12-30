// What the server sends, checked once where it comes in. The types of the page are taken from here, so a field that is not here cannot be read at all.
import * as v from 'valibot';
import { isIssueKey, type IssueKey } from './ids.ts';

/** Words of a person, of Linear or of Orca. Nothing is known about them, so the page only shows them. The contract test names every field that may use this. */
const text = v.string();
/** The same, where the contract may say null because Linear or Orca left it out. One gap must not cost the whole board, so it becomes an empty text here. */
const word = v.nullable(text, '');
/** The check of ids.ts. The compiler compares the type with it, so it cannot be claimed here. Without the type the exported schemas would have to name the brand (TS4023). */
const issueKey: v.GenericSchema<string, IssueKey> = v.pipe(v.string(), v.guard(isIssueKey, 'an issue key'));
const time = v.pipe(v.string(), v.isoTimestamp());
const count = v.pipe(v.number(), v.integer(), v.minValue(0));
const percent = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100));
const flag = v.boolean();
/** `JSON.parse('1e999')` is Infinity. */
const number = v.pipe(v.number(), v.finite());
const keys = v.array(issueKey);
/** A list that is only there when it holds something. */
const some = <T extends v.GenericSchema>(item: T) => v.pipe(v.array(item), v.minLength(1));

const status = v.picklist(['todo', 'active', 'done', 'canceled']);
const lineState = v.object({ id: word, name: word, type: word, color: word });
/** The `roadmap-meta` block as somebody typed it: any key, any value. What the page needs of it stands in the fields of the issue. */
const meta = v.record(v.string(), v.unknown());
const warning = v.object({
  code: v.picklist([
    'cycle_detected',
    'soft_cycle_ignored',
    'self_dependency',
    'relation_inconsistent',
    'relation_direction_assumed',
    'relations_unavailable',
    'relations_truncated',
    'external_dep_unresolved',
    'depends_on_tentative',
    'dep_canceled',
    'meta_missing',
    'meta_parse_error',
    'meta_multiple_blocks',
    'invalid_soft_dep',
    'phase_state_mismatch',
    'lane_undeclared',
    'issues_truncated',
    'runs_truncated',
    'orca_unavailable',
  ]),
  severity: v.picklist(['error', 'warn', 'info']),
  message: text,
  issues: keys,
});
const worker = v.object({
  dispatchId: word,
  taskId: word,
  runId: text,
  title: v.nullable(text),
  agent: v.nullable(text),
  state: word,
  outcome: v.nullable(text),
  liveness: v.nullable(text),
  terminalState: v.nullable(text),
  worktreeId: v.nullable(text),
  live: flag,
  matchedBy: v.picklist(['task', 'worktree']),
});
const session = v.object({
  live: flag,
  matchedBy: some(v.picklist(['linkedLinearIssue', 'branch', 'worktree', 'task'])),
  workers: v.array(worker),
  worktrees: v.array(
    v.object({
      id: word,
      path: word,
      branch: v.nullable(text),
      displayName: word,
      workspaceStatus: v.nullable(text),
      lastActivityAt: v.nullable(time),
      matchedBy: v.picklist(['linkedLinearIssue', 'branch', 'worktree']),
    }),
  ),
});
const route = { agent: text, model: text, effort: text, intendedEffort: text, effortCapped: flag, ref: text };
const links = v.object({ hard: keys, soft: keys });
const issue = v.object({
  id: v.nullable(text),
  identifier: issueKey,
  number: count,
  title: word,
  url: v.nullable(text),
  parent: v.nullable(issueKey),
  state: v.nullable(lineState),
  status,
  priority: v.nullable(count),
  priorityLabel: v.nullable(text),
  estimate: v.nullable(number),
  dueDate: v.nullable(text),
  assignee: v.nullable(v.object({ id: word, displayName: word, avatarUrl: v.nullable(text) })),
  labels: v.array(v.object({ id: word, name: word, color: word })),
  project: v.nullable(v.object({ id: word, name: word })),
  branchName: v.nullable(text),
  createdAt: v.nullable(time),
  updatedAt: v.nullable(time),
  lane: text,
  laneIndex: count,
  code: v.nullable(text),
  keyLabel: text,
  /** Letters and digits of any language, joined with `-`: the engine passes on a phase that it does not know in this form. */
  phase: v.pipe(v.string(), v.regex(/^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u)),
  badge: text,
  tone: v.picklist(['tentative', 'idle', 'active', 'done', 'canceled']),
  complexity: v.nullable(v.picklist(['low', 'medium', 'high'])),
  domain: v.nullable(text),
  tentative: flag,
  summary: text,
  meta,
  ac: v.object({ total: count, checked: count, items: v.array(v.object({ text, checked: flag })) }),
  description: v.nullable(text),
  /** Null means that nobody asked for them. */
  comments: v.nullable(
    v.array(
      v.object({
        id: v.nullable(text),
        body: v.nullable(text),
        author: v.nullable(text),
        createdAt: v.nullable(time),
        parentId: v.nullable(text),
      }),
    ),
  ),
  attachments: v.nullable(v.array(v.object({ id: v.nullable(text), title: v.nullable(text), url: v.nullable(text) }))),
  col: count,
  row: count,
  wave: v.nullable(count),
  deps: links,
  dependents: links,
  related: keys,
  unmetHardDeps: keys,
  isReady: flag,
  isBlocked: flag,
  inCycle: flag,
  depsUnknown: flag,
  inFlight: flag,
  orcaSession: v.nullable(session),
  routing: v.object({ brainstorm: v.object(route), impl: v.object(route), review: v.object({ ...route, recheckEffort: text }) }),
});
const roadmap = {
  identifier: issueKey,
  id: word,
  title: word,
  url: v.nullable(text),
  state: v.nullable(lineState),
  status,
  summary: text,
  repo: v.nullable(text),
  lanes: v.array(text),
  meta,
};

export const Snapshot = v.object({
  schemaVersion: v.literal(1),
  generatedAt: time,
  source: v.picklist(['live', 'sample']),
  scope: v.object({
    kind: v.picklist(['parent', 'team', 'project']),
    workspace: v.nullable(v.object({ id: v.nullable(text), name: v.nullable(text) })),
    team: v.nullable(v.object({ id: word, key: word, name: word })),
    parent: v.nullable(issueKey),
    project: v.nullable(v.object({ id: word, name: word })),
  }),
  roadmap: v.nullable(v.object({ ...roadmap, description: v.nullable(text) })),
  roadmaps: v.array(v.object(roadmap)),
  lanes: v.array(v.object({ name: text, index: count, rows: count, declared: flag, issues: keys })),
  issues: v.array(issue),
  edges: v.array(
    v.object({
      id: text,
      from: issueKey,
      to: issueKey,
      kind: v.picklist(['hard', 'soft']),
      directed: flag,
      sources: some(v.picklist(['linear', 'meta'])),
      satisfied: flag,
      tentative: flag,
      external: flag,
      broken: flag,
    }),
  ),
  externalIssues: v.array(
    v.object({
      identifier: issueKey,
      title: v.nullable(text),
      url: v.nullable(text),
      state: v.nullable(lineState),
      status: v.picklist(['todo', 'active', 'done', 'canceled', 'unknown']),
    }),
  ),
  dag: v.object({
    columns: count,
    tentativeCol: v.nullable(count),
    order: keys,
    ready: keys,
    blocked: keys,
    active: keys,
    waves: v.array(v.object({ index: count, issues: some(issueKey) })),
    unscheduled: v.array(
      v.object({
        identifier: issueKey,
        reason: v.picklist(['cycle', 'deps_unknown', 'external_dep', 'tentative_dep', 'upstream_unscheduled']),
      }),
    ),
    cycles: v.array(v.object({ nodes: some(issueKey), edges: some(text), broken: some(text) })),
    brokenEdges: v.array(text),
  }),
  stats: v.object({
    total: count,
    done: count,
    active: count,
    todo: count,
    canceled: count,
    ready: count,
    blocked: count,
    tentative: count,
    inFlight: count,
    columns: count,
    waves: count,
    cycles: count,
    lanes: count,
    progress: v.object({ done: count, total: count, percent }),
    ac: v.object({ total: count, checked: count, percent }),
    edges: v.object({ hard: count, soft: count, broken: count, external: count, ignored: count }),
  }),
  states: v.array(v.object({ ...lineState.entries, position: v.nullable(number, 0) })),
  orca: v.object({ available: flag, worktrees: count, workers: count, liveWorkers: count }),
  warnings: v.array(warning),
});
export type Snapshot = v.InferOutput<typeof Snapshot>;

export const Overview = v.object({
  schemaVersion: v.literal(1),
  generatedAt: time,
  workspaces: v.array(v.object({ id: word, name: word })),
  teams: v.array(
    v.object({
      id: word,
      key: word,
      name: word,
      url: v.nullable(text),
      workspaceId: v.nullable(text),
      issueCount: count,
      roadmapCount: count,
    }),
  ),
  projects: v.array(v.object({ id: word, name: word, url: v.nullable(text), workspaceId: v.nullable(text) })),
  roadmaps: v.array(
    v.object({
      identifier: issueKey,
      title: word,
      url: v.nullable(text),
      teamKey: text,
      workspaceId: v.nullable(text),
      status,
      summary: text,
      lanes: v.array(text),
      repo: v.nullable(text),
      counts: v.object({ total: count, done: count, active: count, todo: count, canceled: count }),
      progressPercent: percent,
      updatedAt: v.nullable(time),
    }),
  ),
  orca: v.object({
    available: flag,
    repos: v.array(v.object({ id: word, displayName: word, path: word, kind: v.nullable(text) })),
    worktrees: count,
    liveWorkers: count,
    bots: v.array(word),
  }),
  /** The overview reads no relations, so only Orca can be the reason of a warning. */
  warnings: v.array(
    v.object({
      code: v.picklist(['orca_unavailable', 'runs_truncated']),
      severity: v.picklist(['warn', 'info']),
      message: text,
      issues: v.array(v.never()),
    }),
  ),
});
export type Overview = v.InferOutput<typeof Overview>;

// Answers to writes
export const CreatedRoadmap = v.object({ identifier: issueKey, url: v.nullable(text) });
export const CreatedIssue = v.object({ identifier: issueKey, url: v.nullable(text), warnings: v.array(text) });
export const SavedMeta = v.object({ identifier: issueKey, changed: flag, meta });
export const ChangedLink = v.object({ changed: flag });
/** `data` of a `partial_failure`: the issue exists, and these relations are missing. */
export const Partial = v.object({
  created: CreatedRoadmap,
  failed: v.pipe(
    v.array(v.object({ kind: v.picklist(['blocked-by', 'blocks']), other: issueKey, code: text, message: text })),
    v.minLength(1),
  ),
});

// Reading. Nothing else in the page imports Valibot, so a value that breaks the contract cannot get in unseen.
export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly at: string; readonly why: string };
/** Names the first place that is wrong. */
const reader =
  <S extends v.GenericSchema>(schema: S) =>
  (value: unknown): Parsed<v.InferOutput<S>> => {
    const out = v.safeParse(schema, value, { abortEarly: true });
    return out.success ? { ok: true, value: out.output } : { ok: false, at: v.getDotPath(out.issues[0]) ?? '', why: out.issues[0].message };
  };
const envelope = reader(v.object({ ok: v.literal(true), result: v.unknown() }));
/** What stands in `result` of an answer. */
function answer<S extends v.GenericSchema>(schema: S): (value: unknown) => Parsed<v.InferOutput<S>> {
  const read = reader(schema);
  return (value) => {
    const outer = envelope(value);
    return outer.ok ? read(outer.value.result) : outer;
  };
}
export const readSnapshot = answer(Snapshot);
export const readOverview = answer(Overview);
export const readCreated = answer(CreatedRoadmap); // an issue has `warnings` as well
export const readSaved = answer(SavedMeta);
export const readPartial = reader(Partial);
/** `data` may be missing. `v.unknown()` alone would let `undefined` through. */
export const readFailure = reader(
  v.object({
    ok: v.literal(false),
    error: v.object({
      code: v.pipe(text, v.nonEmpty()),
      message: text,
      data: v.exactOptional(
        v.pipe(
          v.unknown(),
          v.check((value) => value !== undefined),
        ),
      ),
    }),
  }),
);
/** The server has done what was asked, whatever stands in `result`. */
export const isEnvelope = (value: unknown): boolean => envelope(value).ok;
