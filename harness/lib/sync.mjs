// Read path: fetch through an injected Orca client, then assemble (pure) into the Snapshot v1
// contract described in harness/README.md. Linear text is data here: it is parsed, never executed,
// and an identifier has to look like an issue key before it is used as a CLI argument.

import { buildDag, compareKeys, computeProgress, makeWarning, normalizeRelations, sortWarnings } from './dag.mjs';
import { createOrcaClient } from './orca.mjs';
import {
  ISSUE_KEY_RE, extractAcceptanceCriteria, inferBadge, inferPhase, inferTentative, inferTone, invalidSoftDeps,
  metaPhase, normalizeMeta, parseRoadmapMeta, summarize,
} from './roadmap-meta.mjs';
import { routeModels } from './routing.mjs';

export const SCHEMA_VERSION = 1;

export class RoadmapError extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = 'RoadmapError';
    this.code = code;
    this.data = data;
  }
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/** Returns `run(task)`, which starts at most `max` tasks at a time, and always at least one. */
function createLimiter(max) {
  const slots = Math.max(1, Number(max) || 1);
  const waiting = [];
  let active = 0;
  const next = () => {
    if (active >= slots || waiting.length === 0) return;
    active += 1;
    const { task, resolve, reject } = waiting.shift();
    Promise.resolve().then(task).then(resolve, reject).finally(() => {
      active -= 1;
      next();
    });
  };
  return (task) => new Promise((resolve, reject) => {
    waiting.push({ task, resolve, reject });
    next();
  });
}

const pick = (source, keys) => (source
  ? Object.fromEntries(keys.map((key) => [key, source[key] ?? null]))
  : null);

const toState = (state) => pick(state, ['id', 'name', 'type', 'color']);

/** Linear state type to card status. */
export function statusFromStateType(type) {
  if (type === 'completed') return 'done';
  if (type === 'canceled' || type === 'duplicate') return 'canceled';
  return type === 'started' ? 'active' : 'todo';
}

const keyOf = (issue) => String(issue?.identifier ?? '').toUpperCase();
const prefixOf = (key) => key.slice(0, key.lastIndexOf('-'));
const percentOf = (part, total) => (total === 0 ? 0 : Math.floor((100 * part) / total));
const readMeta = (issue) => normalizeMeta(parseRoadmapMeta(issue.description).meta);

/**
 * Relations of a `getIssue(..., { relations: true })` result. `error` is set when the CLI answered
 * but could not include them, which must not be mistaken for "no relations".
 */
export function readRelations(result) {
  const failed = (result?.meta?.includeErrors ?? []).find((entry) => /relation/i.test(JSON.stringify(entry)));
  if (failed || !Array.isArray(result?.relations)) {
    return { relations: [], truncated: false, error: { code: failed?.code ?? 'relations_missing', message: failed?.message ?? 'Orca returned no relation list' } };
  }
  return { relations: result.relations, truncated: result.meta?.sections?.relations?.hasMore === true, error: null };
}

// ---------------------------------------------------------------------------------------------
// Orca sessions
// ---------------------------------------------------------------------------------------------

const SETTLED_WORKER_STATES = ['succeeded', 'failed', 'stopped', 'abandoned', 'canceled', 'completed'];
const SETTLED_TASK_STATUSES = ['completed', 'failed', 'canceled', 'abandoned'];

/** Whether work is still going on. A finished worker can keep a live terminal, so liveness is not enough. */
export function isWorkerLive(worker, task) {
  return worker.liveness === 'live'
    && worker.terminalState === 'active'
    && !SETTLED_WORKER_STATES.includes(worker.state)
    && (worker.outcome == null || worker.outcome === 'in_progress')
    && !SETTLED_TASK_STATUSES.includes(task?.status);
}

const mentions = (key) => {
  const pattern = new RegExp(`(?<![A-Za-z0-9])${key}(?![0-9])`, 'i');
  return (text) => typeof text === 'string' && pattern.test(text);
};

function linkedIssueKey(linked) {
  const value = typeof linked === 'object' && linked !== null ? linked.identifier ?? linked.url : linked;
  if (typeof value !== 'string') return null;
  const fromUrl = /\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(?=[/?#]|$)/i.exec(value);
  const key = fromUrl ? fromUrl[1] : value.trim();
  return ISSUE_KEY_RE.test(key) ? key.toUpperCase() : null;
}

const MATCH_ORDER = ['linkedLinearIssue', 'branch', 'worktree', 'task'];

/** Joins issues with worktrees and workers. Returns a Map holding only the issues that matched. */
export function matchOrcaSessions(issueKeys, { worktrees = [], workers = [], tasks = [], teamKeys = [] } = {}) {
  const keys = issueKeys.filter((key) => ISSUE_KEY_RE.test(key));
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const active = worktrees.filter((worktree) => !worktree.isArchived);
  const prefixes = new Set([...keys.map(prefixOf), ...teamKeys].filter((prefix) => /^[A-Za-z][A-Za-z0-9]*$/.test(prefix)));
  // Only this workspace's team prefixes count, so "UTF-8" in a title does not look like an issue.
  const namesAnyIssue = prefixes.size
    ? mentions(`(?:${[...prefixes].join('|')})-\\d+`)
    : () => false;

  const sessions = new Map();
  for (const key of keys) {
    const mentionsKey = mentions(key);
    const matchedWorktrees = active.flatMap((worktree) => {
      let matchedBy = null;
      if (linkedIssueKey(worktree.linkedLinearIssue) === key.toUpperCase()) matchedBy = 'linkedLinearIssue';
      else if (mentionsKey(worktree.branch)) matchedBy = 'branch';
      else if (mentionsKey(worktree.displayName)
        || mentionsKey(String(worktree.path ?? '').split(/[\\/]/).filter(Boolean).at(-1))) matchedBy = 'worktree';
      return matchedBy ? [{ worktree, matchedBy }] : [];
    });
    const worktreeIds = new Set(matchedWorktrees.map(({ worktree }) => worktree.id));
    const matchedWorkers = workers.flatMap((worker) => {
      const task = taskById.get(worker.taskId);
      if (mentionsKey(task?.title)) return [{ worker, task, matchedBy: 'task' }];
      const inherits = worktreeIds.has(worker.workspace) && !namesAnyIssue(task?.title);
      return inherits ? [{ worker, task, matchedBy: 'worktree' }] : [];
    });
    if (!matchedWorktrees.length && !matchedWorkers.length) continue;

    const workerRows = matchedWorkers.map(({ worker, task, matchedBy }) => ({
      ...pick(worker, ['dispatchId', 'taskId', 'runId']),
      title: task?.title ?? null,
      ...pick(worker, ['agent', 'state', 'outcome', 'liveness', 'terminalState']),
      worktreeId: worker.workspace ?? null,
      live: isWorkerLive(worker, task),
      matchedBy,
    }));
    const kinds = new Set([...matchedWorktrees, ...matchedWorkers].map(({ matchedBy }) => matchedBy));
    sessions.set(key, {
      live: workerRows.some((worker) => worker.live),
      matchedBy: MATCH_ORDER.filter((kind) => kinds.has(kind)),
      worktrees: matchedWorktrees.map(({ worktree, matchedBy }) => ({
        id: worktree.id ?? null,
        path: worktree.path ?? null,
        branch: worktree.branch?.replace(/^refs\/heads\//, '') || null,
        displayName: worktree.displayName ?? null,
        workspaceStatus: worktree.workspaceStatus ?? null,
        lastActivityAt: Number.isFinite(worktree.lastActivityAt) ? new Date(worktree.lastActivityAt).toISOString() : null,
        matchedBy,
      })),
      workers: workerRows,
    });
  }
  return sessions;
}

/**
 * Worktrees, workers and tasks of up to `maxRuns` runs. Each run is named explicitly, because
 * without --run the CLI answers only for the run bound to the calling terminal.
 */
async function fetchOrcaSide(orca, { maxRuns, limit }) {
  try {
    const [worktrees, runs] = await Promise.all([orca.listWorktrees(), orca.listRuns()]);
    const current = runs.filter((run) => !run.legacy);
    const perRun = await Promise.all(current.slice(0, maxRuns).map(async ({ id: runId }) => {
      const [workers, tasks] = await Promise.all([
        limit(() => orca.listWorkers({ runId })),
        limit(() => orca.listTasks(runId)),
      ]);
      return { workers: workers.map((worker) => ({ ...worker, runId })), tasks };
    }));
    const workers = new Map();
    for (const worker of perRun.flatMap((run) => run.workers)) {
      if (!workers.has(worker.dispatchId)) workers.set(worker.dispatchId, worker);
    }
    return {
      worktrees,
      workers: [...workers.values()],
      tasks: perRun.flatMap((run) => run.tasks),
      warnings: current.length > maxRuns
        ? [makeWarning('runs_truncated', `Only the first ${maxRuns} of ${current.length} Orca runs were read`)]
        : [],
    };
  } catch (error) {
    return {
      worktrees: null,
      workers: null,
      tasks: null,
      warnings: [makeWarning('orca_unavailable', `Orca session data could not be read (${error.code ?? error.message})`)],
    };
  }
}

function summarizeOrca({ worktrees, workers, tasks }) {
  const taskById = new Map((tasks ?? []).map((task) => [task.id, task]));
  return {
    available: Array.isArray(worktrees) && Array.isArray(workers),
    worktrees: (worktrees ?? []).filter((worktree) => !worktree.isArchived).length,
    workers: (workers ?? []).length,
    liveWorkers: (workers ?? []).filter((worker) => isWorkerLive(worker, taskById.get(worker.taskId))).length,
  };
}

// ---------------------------------------------------------------------------------------------
// Assemble (pure)
// ---------------------------------------------------------------------------------------------

const ACTIVE_PHASES = new Set(['brainstorming', 'spec-review', 'implementing', 'reviewing', 'verifying']);

function metaWarnings(identifier, parsed, status) {
  const warnings = parsed.errors.map(({ code, line, message }) => (
    makeWarning(code, `${identifier} line ${line}: ${message}`, [identifier])));
  if (!parsed.found) {
    warnings.push(makeWarning('meta_missing', `${identifier} has no roadmap-meta block`, [identifier]));
  }
  for (const dropped of invalidSoftDeps(parsed.meta)) {
    warnings.push(makeWarning('invalid_soft_dep', `${identifier}: soft_deps entry ${JSON.stringify(dropped)} is not an issue key`, [identifier]));
  }
  const phase = metaPhase(parsed.meta);
  const settled = status === 'done' || status === 'canceled';
  if ((ACTIVE_PHASES.has(phase) && status === 'todo') || ((phase === 'done' || phase === 'canceled') && !settled)) {
    warnings.push(makeWarning('phase_state_mismatch', `${identifier}: phase "${phase}" does not fit its Linear state`, [identifier]));
  }
  return warnings;
}

/** Everything that follows from one issue on its own, before the graph is known. */
function deriveIssue(issue) {
  const identifier = keyOf(issue);
  const parsed = parseRoadmapMeta(issue.description);
  const meta = normalizeMeta(parsed.meta);
  const status = statusFromStateType(issue.state?.type);
  const phase = inferPhase({ meta: parsed.meta, stateType: issue.state?.type, stateName: issue.state?.name });
  return {
    issue, identifier, parsed, meta, status, phase,
    tentative: inferTentative({ meta: parsed.meta, phase, status }),
    warnings: metaWarnings(identifier, parsed, status),
  };
}

function toRoadmap(issue, includeDescription) {
  const { identifier, parsed, meta, status } = deriveIssue(issue);
  return {
    identifier,
    ...pick(issue, ['id', 'title', 'url']),
    state: toState(issue.state),
    status,
    summary: summarize(issue.description, parsed.meta, { title: issue.title }),
    repo: meta.repo,
    lanes: meta.lanes,
    meta: parsed.meta,
    ...(includeDescription === undefined ? {} : { description: includeDescription ? issue.description ?? null : null }),
  };
}

function toIssue(derived, { node, session, roadmapParent, options }) {
  const { issue, identifier, parsed, meta, status, phase, tentative } = derived;
  const label = meta.code ?? identifier;
  let keyLabel = meta.code ? `${identifier} / ${meta.code}` : identifier;
  if (tentative) keyLabel = `제안 / ${label}`;
  const list = (requested, items, map) => (requested ? (items ?? []).map(map) : null);
  return {
    id: issue.id ?? null,
    identifier,
    number: Number(identifier.slice(identifier.lastIndexOf('-') + 1)),
    ...pick(issue, ['title', 'url']),
    parent: issue.parent ?? roadmapParent,
    state: toState(issue.state),
    status,
    ...pick(issue, ['priority', 'priorityLabel', 'estimate', 'dueDate']),
    assignee: pick(issue.assignee, ['id', 'displayName', 'avatarUrl']),
    labels: (issue.labels ?? []).map((item) => pick(item, ['id', 'name', 'color'])),
    project: pick(issue.project, ['id', 'name']),
    ...pick(issue, ['branchName', 'createdAt', 'updatedAt']),
    lane: node.lane,
    laneIndex: node.laneIndex,
    code: meta.code,
    keyLabel,
    phase,
    badge: inferBadge(phase, parsed.meta),
    tone: inferTone(phase, status),
    complexity: meta.complexity,
    domain: meta.domain,
    tentative,
    summary: summarize(issue.description, parsed.meta, { title: issue.title }),
    meta: parsed.meta,
    ac: extractAcceptanceCriteria(issue.description),
    description: options.includeDescriptions === false ? null : issue.description ?? null,
    comments: list(options.includeComments, issue.comments, (comment) => ({
      id: comment.id ?? null,
      body: comment.body ?? null,
      author: comment.user?.displayName ?? null,
      createdAt: comment.createdAt ?? null,
      parentId: comment.parentId ?? null,
    })),
    attachments: list(options.includeAttachments, issue.attachments, (item) => pick(item, ['id', 'title', 'url'])),
    col: node.col,
    row: node.row,
    wave: node.wave,
    deps: node.deps,
    dependents: node.dependents,
    related: node.related,
    unmetHardDeps: node.unmetHardDeps,
    isReady: node.isReady,
    isBlocked: node.isBlocked,
    inCycle: node.inCycle,
    depsUnknown: derived.depsUnknown,
    inFlight: session?.live === true,
    orcaSession: session ?? null,
    routing: routeModels(meta),
  };
}

function toExternalIssue(identifier, issue, related) {
  return {
    identifier,
    title: issue?.title ?? related?.title ?? null,
    url: issue?.url ?? related?.url ?? null,
    state: toState(issue?.state),
    status: issue?.state ? statusFromStateType(issue.state.type) : 'unknown',
  };
}

/**
 * Pure: raw Orca/Linear data to Snapshot v1. Used by the live fetch and by sample previews.
 *
 * raw: {
 *   source, generatedAt, scope,
 *   roadmapIssue,            parent issue of a parent view, else null
 *   roadmapIssues,           roadmap parents of a team or project view
 *   issues,                  Linear issues, each with relations, relationsError, relationsTruncated,
 *                            comments, attachments and (team/project view) parent
 *   states, worktrees, workers, tasks,   the last three are null when Orca data was not read
 *   externalIssues,          Linear issues outside the scope whose state is known
 *   options,                 { includeDescriptions, includeComments, includeAttachments }
 *   warnings,                warnings raised while fetching
 * }
 */
export function assembleSnapshot(raw) {
  const {
    source = 'live', generatedAt, scope, roadmapIssue = null, roadmapIssues = [], issues = [], states = [],
    worktrees = null, workers = null, tasks = null, externalIssues = [], options = {}, warnings: fetchWarnings = [],
  } = raw;

  const derived = issues.map((issue) => {
    const relationsUnavailable = Boolean(issue.relationsError) || !Array.isArray(issue.relations);
    // A list that was cut off can hide a blocker just like one that could not be read.
    const depsUnknown = relationsUnavailable || Boolean(issue.relationsTruncated);
    return { ...deriveIssue(issue), relationsUnavailable, depsUnknown };
  }).sort((a, b) => compareKeys(a.identifier, b.identifier));
  const roadmapParents = [roadmapIssue, ...roadmapIssues].filter(Boolean)
    .sort((a, b) => compareKeys(keyOf(a), keyOf(b)));

  const externalByKey = new Map(externalIssues.map((issue) => [keyOf(issue), issue]));
  const relatedByKey = new Map(issues.flatMap((issue) => (issue.relations ?? []))
    .map((relation) => [keyOf(relation.relatedIssue), relation.relatedIssue]));
  const dag = buildDag({
    issues: derived.map(({ issue, identifier, status, tentative, meta, depsUnknown }) => ({
      identifier, status, tentative, depsUnknown, lane: meta.lane, code: meta.code,
      relations: issue.relations, softDeps: meta.softDeps,
    })),
    lanes: roadmapParents.flatMap((issue) => readMeta(issue).lanes),
    external: Object.fromEntries([...externalByKey].map(([key, issue]) => (
      [key, { status: toExternalIssue(key, issue).status }]))),
  });

  const inScope = new Set(derived.map(({ identifier }) => identifier));
  const externalBlockers = new Set(dag.edges
    .filter((edge) => edge.kind === 'hard' && !inScope.has(edge.from)).map((edge) => edge.from));
  const sessions = matchOrcaSessions([...inScope], {
    worktrees: worktrees ?? [],
    workers: workers ?? [],
    tasks: tasks ?? [],
    teamKeys: scope.team?.key ? [scope.team.key] : [],
  });

  const roadmapParent = roadmapIssue ? keyOf(roadmapIssue) : null;
  const cards = derived.map((entry) => toIssue(entry, {
    node: dag.nodes[entry.identifier],
    session: sessions.get(entry.identifier),
    roadmapParent,
    options,
  }));

  const warnings = [
    ...fetchWarnings,
    ...roadmapParents.flatMap((issue) => deriveIssue(issue).warnings),
    ...derived.flatMap((entry) => entry.warnings),
    ...derived.filter((entry) => entry.relationsUnavailable).map(({ identifier, issue }) => makeWarning('relations_unavailable',
      `Relations of ${identifier} could not be read (${issue.relationsError?.code ?? 'missing'}); it will not be offered as ready`, [identifier])),
    ...derived.filter(({ issue }) => issue.relationsTruncated).map(({ identifier }) => makeWarning('relations_truncated',
      `${identifier} has more relations than Orca returns; it will not be offered as ready`, [identifier])),
    ...dag.warnings,
  ];

  const checked = cards.reduce((sum, card) => sum + card.ac.checked, 0);
  const criteria = cards.reduce((sum, card) => sum + card.ac.total, 0);
  const { progress, edges, cycles, waves, columns, lanes, ...counts } = dag.stats;
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt,
    source,
    scope,
    roadmap: roadmapIssue ? toRoadmap(roadmapIssue, options.includeDescriptions !== false) : null,
    roadmaps: roadmapIssues.map((issue) => toRoadmap(issue)).sort((a, b) => compareKeys(a.identifier, b.identifier)),
    lanes: dag.lanes,
    issues: cards,
    edges: dag.edges,
    externalIssues: [...externalBlockers].sort(compareKeys)
      .map((key) => toExternalIssue(key, externalByKey.get(key), relatedByKey.get(key))),
    dag: {
      columns: dag.columns,
      tentativeCol: dag.tentativeCol,
      order: dag.order,
      ready: dag.ready,
      blocked: dag.blocked,
      active: dag.active,
      waves: dag.waves,
      unscheduled: dag.unscheduled,
      cycles: dag.cycles,
      brokenEdges: dag.brokenEdges,
    },
    stats: {
      ...counts,
      inFlight: cards.filter((card) => card.inFlight).length,
      progress,
      ac: { total: criteria, checked, percent: percentOf(checked, criteria) },
      edges, cycles, waves, columns, lanes,
    },
    states: states.map((state) => pick(state, ['id', 'name', 'type', 'color', 'position']))
      .sort((a, b) => a.position - b.position),
    orca: summarizeOrca({ worktrees, workers, tasks }),
    warnings: sortWarnings(warnings),
  };
}

// ---------------------------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------------------------

/** The one team with this key, id or exact name. */
function findTeam(teams, wanted) {
  const same = (value) => String(value ?? '').toLowerCase() === wanted.toLowerCase();
  const matches = teams.filter((team) => same(team.key) || team.id === wanted || team.name === wanted);
  if (matches.length === 0) {
    throw new RoadmapError('not_found', `No connected Linear team matches "${wanted}"`);
  }
  if (matches.length > 1) {
    throw new RoadmapError('ambiguous_workspace', `Team "${wanted}" exists in more than one place; pass a workspace id`,
      { workspaces: matches.map((team) => pick(team.workspace, ['id', 'name'])) });
  }
  return matches[0];
}

/** The team to use when none was named: only an unambiguous single team qualifies. */
export function onlyTeam(teams) {
  if (teams.length === 1) return teams[0];
  if (teams.length === 0) throw new RoadmapError('not_found', 'No Linear team is connected to Orca');
  throw new RoadmapError('scope_required', 'More than one Linear team is connected; name a parent, project or team',
    { teams: teams.map((team) => team.key) });
}

async function resolveScope(orca, { workspace, parent, project, team }) {
  if (parent !== undefined && parent !== null) {
    const prefix = ISSUE_KEY_RE.test(parent) ? prefixOf(parent.toUpperCase()) : null;
    if (workspace) return { kind: 'parent', workspaceId: workspace, teamKey: prefix };
    const teams = await orca.listTeams({ workspace: 'all' });
    const found = team || prefix ? findTeam(teams, team ?? prefix) : null;
    return { kind: 'parent', workspaceId: found?.workspace?.id, teamKey: prefix };
  }

  const teams = await orca.listTeams({ workspace: workspace ?? 'all' });
  if (project !== undefined && project !== null) {
    const named = team ? findTeam(teams, team) : null;
    const workspaces = new Map((named ? [named] : teams).map((item) => [item.workspace?.id, item.workspace]));
    if (workspaces.size === 0) throw new RoadmapError('not_found', 'No Linear team is connected to Orca');
    if (workspaces.size > 1) {
      throw new RoadmapError('ambiguous_workspace', 'A project view needs a workspace id when several are connected',
        { workspaces: [...workspaces.values()].map((item) => pick(item, ['id', 'name'])) });
    }
    return {
      kind: 'project',
      workspaceId: [...workspaces.keys()][0],
      workspace: [...workspaces.values()][0],
      team: named ?? (teams.length === 1 ? teams[0] : null),
    };
  }
  const chosen = team ? findTeam(teams, team) : onlyTeam(teams);
  return { kind: 'team', workspaceId: chosen.workspace?.id, workspace: chosen.workspace, team: chosen };
}

// ---------------------------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------------------------

/** Newest `maxIssues` issues with usable keys; the ones left out are returned for blocker lookups. */
function selectIssues(listing, maxIssues) {
  const warnings = [];
  const unique = new Map();
  for (const issue of listing.issues) {
    if (!ISSUE_KEY_RE.test(keyOf(issue))) {
      warnings.push(makeWarning('relations_unavailable', 'An issue without a valid key was skipped'));
    } else if (!unique.has(keyOf(issue))) unique.set(keyOf(issue), issue);
  }
  const updated = (issue) => Date.parse(issue.updatedAt) || 0;
  const newestFirst = [...unique.values()].sort((a, b) => updated(b) - updated(a) || compareKeys(keyOf(a), keyOf(b)));
  if (listing.truncated || newestFirst.length > maxIssues) {
    warnings.push(makeWarning('issues_truncated',
      `Showing the ${Math.min(maxIssues, newestFirst.length)} most recently updated issues; more exist`));
  }
  return { issues: newestFirst.slice(0, maxIssues), leftOut: newestFirst.slice(maxIssues), warnings };
}

async function readDetails(orca, issue, { workspace, workspaceId, comments, attachments, now }) {
  const store = orca.relationStore;
  try {
    const generation = await store?.begin(keyOf(issue));
    const startedAt = now().getTime();
    const result = await orca.getIssue(keyOf(issue), { relations: true, comments, attachments, workspace });
    const { relations, truncated, error } = readRelations(result);
    if (!error && !truncated) await store?.put(workspaceId, result.issue ?? result, relations, { generation, startedAt });
    return {
      ...issue,
      relations,
      relationsTruncated: truncated,
      ...(error ? { relationsError: error } : {}),
      comments: result.comments ?? [],
      attachments: result.attachments ?? [],
    };
  } catch (error) {
    return { ...issue, relations: [], relationsError: { code: error.code ?? 'internal', message: error.message } };
  }
}

/**
 * Every issue with its relations. Those of an unchanged issue come from the store of the client, if it has one, unless
 * `refresh` is set. The store knows nothing about the other issues, so two things are checked here:
 * - Every related issue is in the list. One that is not may have been deleted or moved.
 * - Both issues of a relation have it. Otherwise one record is outdated, and it is read again until all agree.
 */
async function fetchDetails(orca, issues, { limit, refresh, ...options }) {
  const { comments, attachments, workspaceId } = options;
  const byKey = new Map(issues.map((issue) => [keyOf(issue), issue]));
  const details = new Map();
  const stored = new Set(); // keys whose details come from the store
  if (orca.relationStore && !refresh && !comments && !attachments) {
    await Promise.all([...byKey].map(async ([key, issue]) => {
      const relations = await orca.relationStore.get(workspaceId, issue);
      if (!relations?.every(({ relatedIssue }) => byKey.has(keyOf(relatedIssue)))) return;
      details.set(key, { ...issue, relations, relationsTruncated: false, comments: [], attachments: [] });
      stored.add(key);
    }));
  }

  let missing = [...byKey.keys()].filter((key) => !stored.has(key));
  do {
    await Promise.all(missing.map(async (key) => {
      stored.delete(key);
      details.set(key, await limit(() => readDetails(orca, byKey.get(key), options)));
    }));
    missing = [...disagreeing(details)].filter((key) => stored.has(key));
  } while (missing.length);
  return issues.map((issue) => details.get(keyOf(issue)));
}

/** Keys of issues that have a relation the other issue lacks, and of those that lack it. Incomplete lists prove nothing. */
function disagreeing(details) {
  const idsByKey = new Map([...details].filter(([, issue]) => !issue.relationsError && !issue.relationsTruncated)
    .map(([key, issue]) => [key, new Set(issue.relations.map(({ id }) => id))]));
  const found = new Set();
  for (const key of idsByKey.keys()) {
    for (const { id, relatedIssue } of details.get(key).relations) {
      const other = keyOf(relatedIssue);
      if (idsByKey.has(other) && !idsByKey.get(other).has(id)) found.add(key).add(other);
    }
  }
  return found;
}

/** States of hard blockers outside the scope, each read once. A failed read leaves it unknown. */
async function fetchExternalBlockers(orca, issues, known, { workspace, limit }) {
  const inScope = new Set(issues.map(keyOf));
  const blockers = new Set(issues.flatMap((issue) => normalizeRelations(keyOf(issue), issue.relations).edges)
    .filter((edge) => edge.kind === 'hard' && !inScope.has(edge.from)).map((edge) => edge.from));
  const knownByKey = new Map(known.map((issue) => [keyOf(issue), issue]));
  const found = await Promise.all([...blockers].sort(compareKeys).map(async (key) => {
    if (knownByKey.has(key)) return knownByKey.get(key);
    try {
      const result = await limit(() => orca.getIssue(key, { workspace }));
      return result.issue ?? result;
    } catch {
      return null;
    }
  }));
  return found.filter((issue) => issue?.state);
}

/**
 * Reads one roadmap, team or project and returns Snapshot v1. Only a failed issue list is fatal. `refresh` reads every
 * relation, also of issues that did not change since the last time.
 */
export async function fetchRoadmapSnapshot({
  workspace, parent, project, team,
  includeDescriptions = true, includeComments = false, includeAttachments = false, includeOrca = true, refresh = false,
  concurrency = 8, maxIssues = 250, maxRuns = 10, orca = createOrcaClient(), now = () => new Date(),
} = {}) {
  const limit = createLimiter(concurrency);
  const target = await resolveScope(orca, { workspace, parent, project, team });
  const inWorkspace = { workspace: target.workspaceId };
  const readStates = (teamKey) => orca.listStates(teamKey, inWorkspace).catch(() => []);
  const orcaSide = includeOrca
    ? fetchOrcaSide(orca, { maxRuns, limit })
    : { worktrees: null, workers: null, tasks: null, warnings: [] };

  const common = { target, inWorkspace, readStates, orca, limit };
  const linear = target.kind === 'parent'
    ? fetchParentScope({ ...common, parent })
    : fetchListScope({ ...common, project });
  const [scoped, session] = await Promise.all([linear, orcaSide]);

  const selected = selectIssues(scoped.listing, maxIssues);
  const issues = await fetchDetails(orca, selected.issues, {
    ...inWorkspace, workspaceId: scoped.scope.workspace?.id, comments: includeComments, attachments: includeAttachments, now, limit, refresh,
  });
  const known = [...selected.leftOut, ...scoped.roadmapIssues, ...(scoped.roadmapIssue ? [scoped.roadmapIssue] : [])];
  const externalIssues = await fetchExternalBlockers(orca, issues, known, { ...inWorkspace, limit });

  return assembleSnapshot({
    source: 'live',
    generatedAt: now().toISOString(),
    scope: scoped.scope,
    roadmapIssue: scoped.roadmapIssue,
    roadmapIssues: scoped.roadmapIssues,
    issues,
    states: scoped.states,
    worktrees: session.worktrees,
    workers: session.workers,
    tasks: session.tasks,
    externalIssues,
    options: { includeDescriptions, includeComments, includeAttachments },
    warnings: [...selected.warnings, ...session.warnings],
  });
}

async function fetchParentScope({ target, parent, inWorkspace, readStates, orca }) {
  const reading = orca.getIssue(parent, inWorkspace);
  const [result, listing, states] = await Promise.all([
    reading,
    orca.listIssues({ parentId: parent, ...inWorkspace }),
    // A UUID parent does not reveal its team until it has been read.
    target.teamKey
      ? readStates(target.teamKey)
      : reading.then(({ issue }) => (issue?.team?.key ? readStates(issue.team.key) : []), () => []),
  ]);
  const roadmapIssue = result.issue ?? result;
  const resolved = result.meta?.resolved ?? {};
  return {
    scope: {
      kind: 'parent',
      workspace: {
        id: resolved.workspaceId ?? target.workspaceId ?? null,
        name: resolved.workspaceName ?? null,
      },
      team: pick(roadmapIssue.team, ['id', 'key', 'name']),
      parent: keyOf(roadmapIssue),
      project: null,
    },
    roadmapIssue,
    roadmapIssues: [],
    listing,
    states,
  };
}

async function findProject(orca, project, listing, inWorkspace) {
  const matches = (item) => item && (item.id === project || item.name === project);
  const fromIssue = listing.issues.map((issue) => issue.project).find(matches);
  if (fromIssue) return fromIssue;
  const projects = await orca.listProjects(inWorkspace);
  const found = projects.find(matches);
  if (!found) throw new RoadmapError('not_found', `No Linear project matches "${project}"`);
  return found;
}

/** Team and project views: every issue of the list, with roadmap parents taken out of the cards. */
async function fetchListScope({ target, project, inWorkspace, readStates, orca, limit }) {
  const isProject = target.kind === 'project';
  const [all, teamStates] = await Promise.all([
    orca.listIssues({ ...(isProject ? { project } : { team: target.team.key }), ...inWorkspace }),
    target.team ? readStates(target.team.key) : null,
  ]);
  const projectInfo = isProject ? await findProject(orca, project, all, inWorkspace) : null;

  const usable = all.issues.filter((issue) => ISSUE_KEY_RE.test(keyOf(issue)));
  const roadmapIssues = usable.filter((issue) => readMeta(issue).roadmap)
    .sort((a, b) => compareKeys(keyOf(a), keyOf(b)));
  const parentOf = new Map();
  await Promise.all(roadmapIssues.map(async (roadmap) => {
    const children = await limit(() => orca.listIssues({ parentId: keyOf(roadmap), ...inWorkspace }));
    for (const child of children.issues) parentOf.set(keyOf(child), keyOf(roadmap));
  }));

  const teams = new Map(usable.filter((issue) => issue.team).map((issue) => [issue.team.key, issue.team]));
  const team = target.team ?? (teams.size === 1 ? [...teams.values()][0] : null);
  return {
    scope: {
      kind: target.kind,
      workspace: pick(target.workspace, ['id', 'name']),
      team: pick(team, ['id', 'key', 'name']),
      parent: null,
      project: pick(projectInfo, ['id', 'name']),
    },
    roadmapIssue: null,
    roadmapIssues,
    listing: {
      ...all,
      issues: all.issues.filter((issue) => !roadmapIssues.includes(issue))
        .map((issue) => ({ ...issue, parent: parentOf.get(keyOf(issue)) ?? null })),
    },
    states: teamStates ?? (team ? await readStates(team.key) : []),
  };
}

// ---------------------------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------------------------

function toRoadmapOverview(roadmap, team, children) {
  const derived = children.map(deriveIssue);
  const count = (status) => derived.filter((entry) => entry.status === status).length;
  const { identifier, parsed, meta, status } = deriveIssue(roadmap);
  return {
    identifier,
    ...pick(roadmap, ['title', 'url']),
    teamKey: team.key,
    workspaceId: team.workspace?.id ?? null,
    status,
    summary: summarize(roadmap.description, parsed.meta, { title: roadmap.title }),
    lanes: meta.lanes,
    repo: meta.repo,
    counts: { total: derived.length, done: count('done'), active: count('active'), todo: count('todo'), canceled: count('canceled') },
    progressPercent: computeProgress(derived).percent,
    updatedAt: roadmap.updatedAt ?? null,
  };
}

async function fetchOrcaOverview(orca, limit) {
  const [side, extras] = await Promise.all([
    fetchOrcaSide(orca, { maxRuns: 10, limit }),
    Promise.all([orca.listRepos(), orca.listBots()]).catch((error) => error),
  ]);
  const sideFailed = side.worktrees === null;
  const extrasFailed = extras instanceof Error;
  const failed = sideFailed || extrasFailed;
  const { worktrees, liveWorkers } = summarizeOrca(side);
  const [repos, bots] = failed ? [[], []] : extras;
  return {
    orca: {
      available: !failed,
      repos: repos.map((repo) => pick(repo, ['id', 'displayName', 'path', 'kind'])),
      worktrees,
      liveWorkers,
      bots: bots.map((bot) => bot.name ?? bot.id),
    },
    warnings: [
      ...side.warnings,
      ...(extrasFailed && !sideFailed
        ? [makeWarning('orca_unavailable', `Orca repos or bots could not be read (${extras.code ?? extras.message})`)]
        : []),
    ],
  };
}

/** First-screen data: workspaces, teams, projects and every roadmap with its progress. No relations. */
export async function fetchWorkspaceOverview({ workspace = 'all', orca = createOrcaClient(), now = () => new Date() } = {}) {
  const limit = createLimiter(8);
  const orcaSide = fetchOrcaOverview(orca, limit);
  const [teams, projects] = await Promise.all([
    orca.listTeams({ workspace }),
    orca.listProjects({ workspace }).catch(() => []),
  ]);

  const perTeam = await Promise.all(teams.map(async (team) => {
    const inWorkspace = { workspace: team.workspace?.id };
    const { issues } = await limit(() => orca.listIssues({ team: team.key, ...inWorkspace }));
    const roadmaps = await Promise.all(issues
      .filter((issue) => ISSUE_KEY_RE.test(keyOf(issue)) && readMeta(issue).roadmap)
      .map(async (roadmap) => {
        const children = await limit(() => orca.listIssues({ parentId: keyOf(roadmap), ...inWorkspace }));
        return toRoadmapOverview(roadmap, team, children.issues);
      }));
    return { team, issueCount: issues.length, roadmaps };
  }));
  const { orca: orcaInfo, warnings } = await orcaSide;

  const workspaces = new Map(teams.filter((team) => team.workspace)
    .map((team) => [team.workspace.id, pick(team.workspace, ['id', 'name'])]));
  const byId = (a, b) => (a.id < b.id ? -1 : 1);
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: now().toISOString(),
    workspaces: [...workspaces.values()].sort(byId),
    teams: perTeam.map(({ team, issueCount, roadmaps }) => ({
      ...pick(team, ['id', 'key', 'name', 'url']),
      workspaceId: team.workspace?.id ?? null,
      issueCount,
      roadmapCount: roadmaps.length,
    })),
    projects: projects.map((project) => ({
      ...pick(project, ['id', 'name', 'url']),
      workspaceId: project.workspace?.id ?? project.workspaceId ?? null,
    })),
    roadmaps: perTeam.flatMap(({ roadmaps }) => roadmaps).sort((a, b) => compareKeys(a.identifier, b.identifier)),
    orca: orcaInfo,
    warnings: sortWarnings(warnings),
  };
}
