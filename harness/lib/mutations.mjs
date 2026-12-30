// Write path, shared by the CLI and any API server: every check lives here, callers only map
// arguments. Refusals are RoadmapError; Orca failures pass through as OrcaError.

import { isDeepStrictEqual } from 'node:util';

import { compareKeys, normalizeRelations } from './dag.mjs';
import {
  ISSUE_KEY_RE, buildIssueBody, buildRoadmapBody, canonicalKey, defaultBadge, inferPhase, normalizeMeta,
  parseRoadmapMeta, upsertRoadmapMeta, validateMetaPatch,
} from './roadmap-meta.mjs';
import { RoadmapError, onlyTeam, readRelations } from './sync.mjs';

const MAX_CYCLE_CHECK_NODES = 200;
const CYCLE_CHECK_CONCURRENCY = 8;
const INVERSE = { 'blocked-by': 'blocks', blocks: 'blocked-by' };
const DEPENDENCY_KINDS = ['blocked-by', 'blocks', 'related', 'soft'];

// ---------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------

function issueKey(value, name) {
  if (typeof value !== 'string' || !ISSUE_KEY_RE.test(value)) {
    throw new RoadmapError('invalid_argument', `${name} must be an issue key such as DEMO-1, got ${JSON.stringify(value)}`);
  }
  return value.toUpperCase();
}

const issueKeys = (values, name) => [...new Set(values.map((value) => issueKey(value, name)))];

function requireText(value, name) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new RoadmapError('invalid_argument', `${name} is required`);
  }
  return value;
}

function assertValidMeta(patch) {
  const errors = validateMetaPatch(patch);
  if (errors.length) {
    throw new RoadmapError('invalid_meta_value', errors.map(({ key, message }) => `${key} ${message}`).join('; '), { errors });
  }
}

function savedIssue(result) {
  const issue = result?.issue ?? result;
  if (!issue?.identifier) {
    throw new RoadmapError('internal', 'Orca saved the issue but did not return its identifier', { result });
  }
  return { identifier: issue.identifier, url: issue.url ?? null };
}

/**
 * Runs a write. When Orca cannot confirm it, `landed` reads it back to settle whether it happened.
 * Returns true when that check was needed and passed.
 */
async function confirmWrite(write, landed) {
  try {
    await write();
    return false;
  } catch (error) {
    if (error.code !== 'linear_write_unconfirmed' || !(await landed())) throw error;
    return true;
  }
}

/**
 * Runs `task`, which reads, decides and writes, while no other process of this machine does the same. Two at once could undo each other or
 * close a dependency cycle.
 */
async function exclusively(orca, name, task) {
  const { release, holders } = await orca.lockWrites(name);
  if (!release) {
    throw new RoadmapError('write_busy',
      `Another change is still running (pid ${holders.join(', ') || 'unknown'}). Nothing was changed, so you can try again`, { holders });
  }
  try {
    return await task();
  } finally {
    release();
  }
}

// ---------------------------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------------------------

/** Creates a roadmap parent. Without `team`, the only connected team is used. */
export async function createRoadmap({ orca, workspace, team, title, lanes = [], repo, summary, overview }) {
  requireText(title, 'title');
  const meta = { roadmap: true, lanes, repo, summary };
  assertValidMeta(meta);
  const teamKey = team ?? onlyTeam(await orca.listTeams({ workspace: workspace ?? 'all' })).key;
  const body = buildRoadmapBody({ overview: overview ?? summary, lanes, meta });
  return savedIssue(await orca.saveIssue({ team: teamKey, title, body, workspace }));
}

/**
 * Creates a child issue, then its relations. If a relation fails the issue stays:
 * `partial_failure` carries what was created and what is missing.
 */
export async function createIssue({
  orca, workspace, parent, title, body, meta = {}, state, blockedBy = [], blocks = [], softDeps = [], onWarning = () => {},
}) {
  const parentKey = issueKey(parent, 'parent');
  requireText(title, 'title');
  const before = issueKeys(blockedBy, 'blocked-by');
  const after = issueKeys(blocks, 'blocks');
  const soft = issueKeys(softDeps, 'soft-dep');
  const both = before.filter((key) => after.includes(key));
  if (both.length) {
    throw new RoadmapError('invalid_argument', `${both.join(', ')} cannot both block and be blocked by the new issue`);
  }
  assertValidMeta(meta);
  const softAll = [...new Set([...normalizeMeta(meta).softDeps, ...soft])];
  const fullMeta = { ...meta };
  if (soft.length) {
    for (const key of Object.keys(fullMeta)) if (canonicalKey(key) === 'soft_deps') delete fullMeta[key];
    fullMeta.soft_deps = softAll;
  }

  const parentResult = await orca.getIssue(parentKey, { workspace });
  const parentIssue = parentResult.issue ?? parentResult;
  const { lanes } = normalizeMeta(parseRoadmapMeta(parentIssue.description).meta);
  const { lane } = normalizeMeta(meta);
  if (lane && !lanes.includes(lane)) onWarning(`Lane "${lane}" is not declared by ${parentKey}`);

  const created = savedIssue(await orca.saveIssue({
    team: parentIssue.team?.key,
    title,
    body: body === undefined ? buildIssueBody({ meta: fullMeta }) : upsertRoadmapMeta(body, fullMeta),
    parentId: parentKey,
    state,
    workspace,
  }));

  const failed = [];
  const relations = [
    ...before.map((other) => ({ kind: 'blocked-by', other })),
    ...after.map((other) => ({ kind: 'blocks', other })),
  ];
  for (const { kind, other } of relations) {
    try {
      await orca.addRelation(created.identifier, other, kind, { workspace });
    } catch (error) {
      failed.push({ kind, other, code: error.code ?? 'internal', message: error.message });
    }
  }
  if (failed.length) {
    throw new RoadmapError('partial_failure',
      `${created.identifier} was created, but ${failed.length} of ${relations.length} relations could not be added`,
      { created, failed });
  }
  return created;
}

// ---------------------------------------------------------------------------------------------
// Meta
// ---------------------------------------------------------------------------------------------

const describeIssue = async (orca, key, workspace) => {
  const result = await orca.getIssue(key, { workspace });
  return result.issue ?? result;
};

/** `makePatch(meta)` may return null when there is nothing to do. */
async function updateMeta({ orca, id, ...change }) {
  const key = issueKey(id, 'issue');
  return exclusively(orca, 'meta', () => writeMeta({ orca, key, ...change }));
}

/** Read, patch, write, read back. */
async function writeMeta({ orca, workspace, key, makePatch }) {
  const issue = await describeIssue(orca, key, workspace);
  const body = issue.description ?? '';
  const current = parseRoadmapMeta(body).meta;
  const patch = makePatch(current);
  const unchanged = { identifier: key, changed: false, meta: current };
  if (!patch) return unchanged;

  // A stale badge would contradict the new phase, unless the caller decides about the badge.
  const phaseChanges = patch.phase === null ? Object.hasOwn(current, 'phase') : patch.phase !== undefined;
  if (phaseChanges && patch.badge === undefined && Object.hasOwn(current, 'badge')) {
    const phase = patch.phase ?? inferPhase({
      meta: { ...current, phase: null }, stateType: issue.state?.type, stateName: issue.state?.name,
    });
    patch.badge = defaultBadge(phase);
  }

  const nextBody = upsertRoadmapMeta(body, patch);
  if (nextBody === body) return unchanged;
  const expected = parseRoadmapMeta(nextBody).meta;
  let stored;
  const storedAsExpected = async () => {
    stored = parseRoadmapMeta((await describeIssue(orca, key, workspace)).description).meta;
    return isDeepStrictEqual(stored, expected);
  };
  const verified = await confirmWrite(() => orca.saveIssue({ id: key, body: nextBody, workspace }), storedAsExpected);
  if (!verified && !(await storedAsExpected())) {
    throw new RoadmapError('meta_verify_failed', `${key} was saved, but its roadmap-meta reads back differently`,
      { expected, actual: stored });
  }
  return { identifier: key, changed: true, meta: stored };
}

/** Changes roadmap-meta keys (`null` deletes) and verifies the stored result. */
export async function setMeta({ orca, workspace, id, patch }) {
  assertValidMeta(patch);
  return updateMeta({ orca, workspace, id, makePatch: () => ({ ...patch }) });
}

// ---------------------------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------------------------

function dependencyArguments({ id, kind, other }) {
  if (!DEPENDENCY_KINDS.includes(kind)) {
    throw new RoadmapError('invalid_argument', `kind must be one of ${DEPENDENCY_KINDS.join(', ')}`);
  }
  const self = issueKey(id, 'issue');
  const target = issueKey(other, 'other issue');
  if (self === target) throw new RoadmapError('invalid_argument', `${self} cannot depend on itself`);
  const [from, to] = kind === 'blocks' ? [self, target] : [target, self];
  return { self, target, from, to };
}

/** Reads one issue's edges. `complete` is false when some relations may be missing. */
async function readEdges(orca, key, workspace) {
  const { relations, truncated, error } = readRelations(await orca.getIssue(key, { relations: true, workspace }));
  if (error) throw new RoadmapError('relations_unavailable', `Relations of ${key} could not be read: ${error.message}`);
  return { edges: normalizeRelations(key, relations).edges, complete: !truncated };
}

const hasEdge = (edges, { kind, from, to }) => edges.some((edge) => (kind === 'related'
  ? edge.kind === 'soft' && [edge.from, edge.to].includes(from) && [edge.from, edge.to].includes(to)
  : edge.kind === 'hard' && edge.from === from && edge.to === to));

/**
 * Refuses `from -> to` when `to` already leads to `from`. Walks existing hard edges breadth first.
 * Anything that leaves the answer open stops the write instead of letting it through.
 */
async function assertNoCycle({ orca, workspace, from, to, known }) {
  const cameFrom = new Map([[to, null]]);
  const pathTo = (key) => {
    const path = [];
    for (let step = key; step !== null; step = cameFrom.get(step)) path.unshift(step);
    return path;
  };
  const incomplete = (reason, data) => new RoadmapError('cycle_check_incomplete',
    `Could not rule out a cycle: ${reason}. Use --force to add the dependency anyway`, data);

  for (let level = [to]; level.length;) {
    const results = [];
    for (let i = 0; i < level.length; i += CYCLE_CHECK_CONCURRENCY) {
      results.push(...await Promise.all(level.slice(i, i + CYCLE_CHECK_CONCURRENCY).map(async (key) => {
        try {
          return { key, ...(known.get(key) ?? await readEdges(orca, key, workspace)) };
        } catch (error) {
          return { key, error };
        }
      })));
    }

    const next = new Set();
    for (const { key, edges = [] } of results) {
      for (const edge of edges) {
        if (edge.kind !== 'hard' || edge.from !== key || cameFrom.has(edge.to)) continue;
        cameFrom.set(edge.to, key);
        next.add(edge.to);
      }
    }
    if (cameFrom.has(from)) {
      const path = pathTo(from);
      throw new RoadmapError('would_create_cycle', `${from} already depends on ${to}: ${path.join(' -> ')}`, { path });
    }
    const failed = results.find((result) => result.error);
    if (failed) throw incomplete(`${failed.key} could not be read (${failed.error.message})`, { issue: failed.key, cause: failed.error.code });
    const partial = results.find((result) => !result.complete);
    if (partial) throw incomplete(`${partial.key} has more relations than Orca returns`, { issue: partial.key });
    if (cameFrom.size > MAX_CYCLE_CHECK_NODES) throw incomplete(`more than ${MAX_CYCLE_CHECK_NODES} issues to visit`);
    level = [...next].sort(compareKeys);
  }
}

const softDepsPatch = (meta, change) => {
  const current = normalizeMeta(meta).softDeps;
  const next = change(current);
  if (next.length === current.length) return null;
  return { soft_deps: next.length ? next : null };
};

/** Adds a dependency. Hard edges are checked for cycles first unless `force` is set. */
export async function addDependency({ orca, workspace, id, kind, other, force = false }) {
  const { self, target, from, to } = dependencyArguments({ id, kind, other });
  if (kind === 'soft') {
    const { changed } = await updateMeta({
      orca, workspace, id: self,
      makePatch: (meta) => softDepsPatch(meta, (deps) => (deps.includes(target) ? deps : [...deps, target])),
    });
    return { changed };
  }
  return exclusively(orca, 'dependencies', () => addRelation({ orca, workspace, self, target, from, to, kind, force }));
}

/** Read, check for a cycle, add. With `force` the lock still counts, so that the check of another process sees this relation. */
async function addRelation({ orca, workspace, self, target, from, to, kind, force }) {
  const view = await readEdges(orca, self, workspace);
  const edge = { kind, from, to };
  if (hasEdge(view.edges, edge)) return { changed: false };
  if (kind !== 'related' && !force) {
    await assertNoCycle({ orca, workspace, from, to, known: new Map([[self, view]]) });
  }
  await confirmWrite(
    () => orca.addRelation(self, target, kind, { workspace }),
    async () => hasEdge((await readEdges(orca, self, workspace)).edges, edge),
  );
  return { changed: true };
}

/**
 * Removes a dependency. A hard edge is checked afterwards and, if it is still there, removed once
 * more in the other direction's wording, because either side may have created it.
 */
export async function removeDependency({ orca, workspace, id, kind, other }) {
  const { self, target, from, to } = dependencyArguments({ id, kind, other });
  if (kind === 'soft') {
    const { changed } = await updateMeta({
      orca, workspace, id: self,
      makePatch: (meta) => softDepsPatch(meta, (deps) => deps.filter((dep) => dep !== target)),
    });
    return { changed };
  }

  const edge = { kind, from, to };
  const view = await readEdges(orca, self, workspace);
  if (!hasEdge(view.edges, edge)) {
    if (view.complete) return { changed: false };
    throw new RoadmapError('dep_remove_failed', `${self} has more relations than Orca returns; ${from} -> ${to} could not be found`);
  }
  if (kind === 'related') {
    await orca.removeRelation(self, target, kind, { workspace });
    return { changed: true };
  }

  const attempts = [];
  for (const [subject, object, type] of [[self, target, kind], [target, self, INVERSE[kind]]]) {
    try {
      await orca.removeRelation(subject, object, type, { workspace });
      attempts.push({ issue: subject, related: object, type });
    } catch (error) {
      // Orca may not know the edge under this wording; the check below decides.
      attempts.push({ issue: subject, related: object, type, code: error.code ?? 'internal', message: error.message });
    }
    const after = await readEdges(orca, self, workspace);
    if (!hasEdge(after.edges, edge) && after.complete) return { changed: true };
  }
  throw new RoadmapError('dep_remove_failed', `${from} -> ${to} is still there after two attempts`, { attempts });
}
