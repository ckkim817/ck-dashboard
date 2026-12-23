// Relations to DAG: edge normalization, cycles, grid layout, ready frontier, waves, statistics.
// Pure module: the same input always gives the same output, whatever order it arrives in.
//
// Edge direction is always prerequisite -> dependent (`from` blocks `to`).

import { ISSUE_KEY_RE, UNASSIGNED_LANE } from './roadmap-meta.mjs';

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function splitKey(key) {
  const match = /^(.*)-(\d+)$/s.exec(key);
  return match ? [match[1], Number(match[2])] : [key, -1];
}

/** Natural issue-key order: prefix alphabetically, then number, so DEMO-9 comes before DEMO-10. */
export function compareKeys(a, b) {
  const [prefixA, numberA] = splitKey(a);
  const [prefixB, numberB] = splitKey(b);
  return compareText(prefixA, prefixB) || numberA - numberB || compareText(a, b);
}

/** Natural text order, so H2 comes before H10. */
function compareCodes(a, b) {
  const chunksA = a.match(/\d+|\D+/g) ?? [];
  const chunksB = b.match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(chunksA.length, chunksB.length); i += 1) {
    const numeric = /^\d/.test(chunksA[i]) && /^\d/.test(chunksB[i]);
    const order = numeric
      ? Number(chunksA[i]) - Number(chunksB[i])
      : compareText(chunksA[i], chunksB[i]);
    if (order) return order;
  }
  return chunksA.length - chunksB.length || compareText(a, b);
}

// ---------------------------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------------------------

/** Every warning code of the snapshot contract. */
export const WARNING_SEVERITY = {
  cycle_detected: 'error',
  soft_cycle_ignored: 'info',
  self_dependency: 'warn',
  relation_inconsistent: 'warn',
  relation_direction_assumed: 'info',
  relations_unavailable: 'warn',
  relations_truncated: 'warn',
  external_dep_unresolved: 'warn',
  depends_on_tentative: 'warn',
  dep_canceled: 'info',
  meta_missing: 'info',
  meta_parse_error: 'warn',
  meta_multiple_blocks: 'warn',
  invalid_soft_dep: 'warn',
  phase_state_mismatch: 'warn',
  lane_undeclared: 'info',
  issues_truncated: 'warn',
  runs_truncated: 'info',
  orca_unavailable: 'warn',
};
const SEVERITIES = ['error', 'warn', 'info'];

export const makeWarning = (code, message, issues = []) => ({
  code, severity: WARNING_SEVERITY[code], message, issues,
});

function compareWarnings(a, b) {
  const bySeverity = SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity);
  if (bySeverity || a.code !== b.code) return bySeverity || compareText(a.code, b.code);
  for (let i = 0; i < Math.min(a.issues.length, b.issues.length); i += 1) {
    const order = compareKeys(a.issues[i], b.issues[i]);
    if (order) return order;
  }
  return a.issues.length - b.issues.length || compareText(a.message, b.message);
}

export const sortWarnings = (warnings) => [...warnings].sort(compareWarnings);

// ---------------------------------------------------------------------------------------------
// Relations to edges
// ---------------------------------------------------------------------------------------------

const token = (value) => (typeof value === 'string' ? value.toLowerCase().replace(/[-_\s]/g, '') : '');

const FROM_RELATIONSHIP = { blocks: 'out', blockedby: 'in', relatedto: 'soft', related: 'soft' };

/** What `type` + `direction` say on their own: 'out' (self blocks other), 'in', 'soft' or null. */
function fromType(type, direction) {
  if (type === 'related' || type === 'relatedto') return 'soft';
  if (type !== 'blocks' && type !== 'blockedby') return null;
  return (type === 'blocks') === (direction !== 'inbound') ? 'out' : 'in';
}

/**
 * Turns one issue's relation list into edges. `relationship` decides, because both ends of a
 * relation report the same `type`; reading `type` alone would create a false two-way cycle.
 * `ignored` holds an id per relation that has no edge meaning (duplicates and unknown kinds).
 */
export function normalizeRelations(selfKey, rawRelations) {
  const self = selfKey.toUpperCase();
  const edges = [];
  const warnings = [];
  const ignored = [];

  for (const relation of rawRelations ?? []) {
    const other = String(relation?.relatedIssue?.identifier ?? '').toUpperCase();
    if (!ISSUE_KEY_RE.test(other)) {
      warnings.push(makeWarning('relation_inconsistent',
        `${self} has a relation to an issue without a valid key; it was skipped`, [self]));
      continue;
    }

    const relationship = token(relation.relationship);
    const type = token(relation.type);
    const direction = token(relation.direction);
    const implied = fromType(type, direction);
    let kind = relationship
      ? (Object.hasOwn(FROM_RELATIONSHIP, relationship) ? FROM_RELATIONSHIP[relationship] : null)
      : implied;

    if (kind === null) {
      ignored.push(relation.id ?? [self, other].sort(compareKeys).join('|') + `:${relationship || type}`);
      continue;
    }
    if (!relationship && kind !== 'soft' && !direction) {
      warnings.push(makeWarning('relation_direction_assumed',
        `${self} "${type}" ${other} has no direction; assumed outbound`, [self, other]));
    }
    // Without a direction only "blocking versus related" can contradict the relationship.
    const comparable = direction || (kind === 'soft') !== (implied === 'soft');
    if (relationship && implied !== null && comparable && implied !== kind) {
      warnings.push(makeWarning('relation_inconsistent',
        `${self} and ${other}: relationship "${relation.relationship}" contradicts `
        + `type "${relation.type}" ${relation.direction ?? ''}; relationship wins`, [self, other]));
    }

    if (kind === 'soft') {
      const [from, to] = [self, other].sort(compareKeys);
      edges.push({ from, to, kind: 'soft', directed: false });
    } else if (kind === 'out') {
      edges.push({ from: self, to: other, kind: 'hard', directed: true });
    } else {
      edges.push({ from: other, to: self, kind: 'hard', directed: true });
    }
  }
  return { edges, warnings, ignored };
}

const pairKey = (a, b) => [a, b].sort(compareKeys).join('|');

/** Merges every issue's view into one edge per dependency. Hard beats soft on the same pair. */
function collectEdges(issues, warnings) {
  const hard = new Map();
  const directedSoft = new Map();
  const related = new Map();
  const hardPairs = new Set();
  const ignored = new Set();
  const selfLoops = new Set();

  for (const issue of issues) {
    const self = issue.identifier;
    const normalized = normalizeRelations(self, issue.relations);
    warnings.push(...normalized.warnings);
    normalized.ignored.forEach((id) => ignored.add(id));

    const soft = (issue.softDeps ?? []).map((from) => ({ from, to: self, kind: 'soft', directed: true }));
    for (const { from, to, kind, directed } of [...normalized.edges, ...soft]) {
      const pair = pairKey(from, to);
      if (from === to) selfLoops.add(from);
      else if (kind === 'hard') {
        hard.set(`${from}->${to}`, { from, to });
        hardPairs.add(pair);
      } else if (directed) directedSoft.set(`${from}->${to}`, { from, to, pair });
      else related.set(pair, { from, to });
    }
  }
  for (const key of selfLoops) {
    warnings.push(makeWarning('self_dependency', `${key} depends on itself; the relation was dropped`, [key]));
  }

  const edges = [...hard.values()].map(({ from, to }) => ({
    from, to, kind: 'hard', directed: true, sources: ['linear'],
  }));
  const directedPairs = new Set();
  for (const { from, to, pair } of directedSoft.values()) {
    if (hardPairs.has(pair)) continue;
    directedPairs.add(pair);
    edges.push({ from, to, kind: 'soft', directed: true, sources: related.has(pair) ? ['linear', 'meta'] : ['meta'] });
  }
  for (const [pair, { from, to }] of related) {
    if (hardPairs.has(pair) || directedPairs.has(pair)) continue;
    edges.push({ from, to, kind: 'soft', directed: false, sources: ['linear'] });
  }
  edges.sort((a, b) => compareKeys(a.from, b.from) || compareKeys(a.to, b.to) || compareText(a.kind, b.kind));
  return { edges, ignored: ignored.size };
}

// ---------------------------------------------------------------------------------------------
// Cycles. Nodes are array indexes in natural key order; nothing here recurses.
// ---------------------------------------------------------------------------------------------

/** Strongly connected components with two or more nodes (iterative Tarjan). */
function findComponents(count, successors) {
  const order = new Int32Array(count).fill(-1);
  const low = new Int32Array(count);
  const cursor = new Int32Array(count);
  const onStack = new Uint8Array(count);
  const stack = [];
  const components = [];
  let clock = 0;

  for (let root = 0; root < count; root += 1) {
    if (order[root] !== -1) continue;
    const path = [root];
    while (path.length) {
      const node = path.at(-1);
      if (order[node] === -1) {
        order[node] = low[node] = clock++;
        stack.push(node);
        onStack[node] = 1;
      }
      if (cursor[node] < successors[node].length) {
        const next = successors[node][cursor[node]++].to;
        if (order[next] === -1) path.push(next);
        else if (onStack[next]) low[node] = Math.min(low[node], order[next]);
        continue;
      }
      path.pop();
      if (path.length) low[path.at(-1)] = Math.min(low[path.at(-1)], low[node]);
      if (low[node] !== order[node]) continue;
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack[member] = 0;
        component.push(member);
      } while (member !== node);
      if (component.length > 1) components.push(component.sort((a, b) => a - b));
    }
  }
  return components.sort((a, b) => a[0] - b[0]);
}

/** Marks the edges a depth-first walk in key order finds pointing back at its own path. */
function breakBackEdges(count, successors) {
  const state = new Uint8Array(count); // 0 new, 1 on the current path, 2 finished
  const cursor = new Int32Array(count);
  for (let root = 0; root < count; root += 1) {
    if (state[root]) continue;
    const path = [root];
    state[root] = 1;
    while (path.length) {
      const node = path.at(-1);
      if (cursor[node] === successors[node].length) {
        state[node] = 2;
        path.pop();
        continue;
      }
      const { to, edge } = successors[node][cursor[node]++];
      if (state[to] === 1) edge.broken = true;
      else if (state[to] === 0) {
        state[to] = 1;
        path.push(to);
      }
    }
  }
}

/** Adds directed soft edges one by one, leaving out each one that would close a cycle. */
function breakSoftCycles(softEdges, graph, indexOf, warnings) {
  const seen = new Int32Array(graph.length);
  let round = 0;
  const reaches = (start, goal) => {
    round += 1;
    const stack = [start];
    seen[start] = round;
    while (stack.length) {
      const node = stack.pop();
      if (node === goal) return true;
      for (const next of graph[node]) {
        if (seen[next] === round) continue;
        seen[next] = round;
        stack.push(next);
      }
    }
    return false;
  };
  for (const edge of softEdges) {
    const from = indexOf.get(edge.from);
    const to = indexOf.get(edge.to);
    if (reaches(to, from)) {
      edge.broken = true;
      warnings.push(makeWarning('soft_cycle_ignored',
        `Soft dependency ${edge.from} -> ${edge.to} would close a cycle; ignored for layout`, [edge.to, edge.from]));
    } else {
      graph[from].push(to);
    }
  }
}

function topologicalOrder(graph) {
  const incoming = new Int32Array(graph.length);
  for (const targets of graph) for (const to of targets) incoming[to] += 1;
  const queue = [];
  incoming.forEach((degree, node) => { if (degree === 0) queue.push(node); });
  for (let head = 0; head < queue.length; head += 1) {
    for (const to of graph[queue[head]]) if (--incoming[to] === 0) queue.push(to);
  }
  return queue;
}

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------

/** Longest-path columns for ordinary issues; every tentative issue shares one column on the right. */
function assignColumns(nodes, topoKeys, incoming) {
  const placed = topoKeys.filter((key) => !nodes.get(key).tentative);
  let lastCol = -1;
  for (const key of placed) {
    const node = nodes.get(key);
    node.col = 0;
    for (const edge of incoming.get(key)) {
      const usable = !edge.broken && edge.directed && !edge.external && !edge.tentative;
      if (usable) node.col = Math.max(node.col, nodes.get(edge.from).col + 1);
    }
    lastCol = Math.max(lastCol, node.col);
  }
  const hasTentative = placed.length < nodes.size;
  const tentativeCol = hasTentative ? lastCol + 1 : null;
  for (const node of nodes.values()) if (node.tentative) node.col = tentativeCol;
  return { tentativeCol, columns: hasTentative ? tentativeCol + 1 : lastCol + 1 };
}

function assignLanes(nodes, declared, warnings) {
  const members = new Map(declared.map((name) => [name, []]));
  const unassigned = [];
  // Nodes come in key order, so undeclared lanes line up by their smallest issue key.
  for (const [key, node] of nodes) {
    if (node.lane === null || node.lane === UNASSIGNED_LANE) unassigned.push(key);
    else if (members.has(node.lane)) members.get(node.lane).push(key);
    else members.set(node.lane, [key]);
  }
  for (const [name, issues] of [...members].slice(declared.length)) {
    warnings.push(makeWarning('lane_undeclared', `Lane "${name}" is not declared by the roadmap`, issues));
  }
  if (unassigned.length) members.set(UNASSIGNED_LANE, unassigned);

  return [...members].map(([name, issues], index) => {
    const cells = new Map();
    for (const key of issues) {
      const node = nodes.get(key);
      node.lane = name;
      node.laneIndex = index;
      if (!cells.has(node.col)) cells.set(node.col, []);
      cells.get(node.col).push(key);
    }
    let rows = 1;
    for (const cell of cells.values()) {
      rows = Math.max(rows, cell.length);
      cell.sort((a, b) => {
        const codeA = nodes.get(a).code;
        const codeB = nodes.get(b).code;
        if ((codeA === null) !== (codeB === null)) return codeA === null ? 1 : -1;
        return (codeA === null ? 0 : compareCodes(codeA, codeB)) || compareKeys(a, b);
      }).forEach((key, row) => { nodes.get(key).row = row; });
    }
    return { name, index, declared: index < declared.length, rows, issues };
  });
}

// ---------------------------------------------------------------------------------------------
// Readiness and waves
// ---------------------------------------------------------------------------------------------

const isSettled = (status) => status === 'done' || status === 'canceled';

/**
 * Readiness looks at every hard edge, broken ones included. A cycle member is never ready, even when
 * the members it waits for are done or canceled: contradictory data needs a person first.
 */
function assessReadiness(nodes, incoming, statusOf, warnings) {
  for (const [key, node] of nodes) {
    for (const { from, kind, external } of incoming.get(key)) {
      if (kind !== 'hard') continue;
      const status = statusOf(from);
      if (status === 'canceled') {
        warnings.push(makeWarning('dep_canceled', `${key} no longer waits for ${from}, which was canceled`, [key, from]));
      }
      if (external && status === undefined) {
        warnings.push(makeWarning('external_dep_unresolved',
          `${key} waits for ${from}, whose state could not be read`, [key, from]));
      }
      if (!node.tentative && nodes.get(from)?.tentative) {
        warnings.push(makeWarning('depends_on_tentative', `${key} waits for the tentative issue ${from}`, [key, from]));
      }
      if (!isSettled(status)) node.unmetHardDeps.push(from);
    }
    const open = node.status === 'todo' || node.status === 'active';
    node.isBlocked = open && node.unmetHardDeps.length > 0;
    node.isReady = node.status === 'todo' && !node.tentative && !node.depsUnknown && !node.inCycle
      && node.unmetHardDeps.length === 0;
  }
}

function assignWaves(nodes, topoKeys) {
  const unscheduled = [];
  const waves = [];
  const pending = topoKeys.map((key) => nodes.get(key))
    .filter((node) => !isSettled(node.status) && !node.tentative);
  for (const node of pending) {
    const unmet = node.unmetHardDeps.map((key) => nodes.get(key));
    let reason = null;
    if (node.inCycle) reason = 'cycle';
    else if (node.depsUnknown) reason = 'deps_unknown';
    else if (unmet.includes(undefined)) reason = 'external_dep';
    else if (unmet.some((dep) => dep.tentative)) reason = 'tentative_dep';
    else if (unmet.some((dep) => dep.wave === null)) reason = 'upstream_unscheduled';
    if (reason) {
      unscheduled.push({ identifier: node.identifier, reason });
      continue;
    }
    node.wave = unmet.reduce((wave, dep) => Math.max(wave, dep.wave + 1), 1);
    (waves[node.wave - 1] ??= []).push(node.identifier);
  }
  return {
    waves: waves.map((issues, i) => ({ index: i + 1, issues: issues.sort(compareKeys) })),
    unscheduled: unscheduled.sort((a, b) => compareKeys(a.identifier, b.identifier)),
  };
}

/** Finished share of the issues that count: tentative and canceled ones do not. */
export function computeProgress(issues) {
  const eligible = issues.filter((issue) => !issue.tentative && issue.status !== 'canceled');
  const total = eligible.length;
  const done = eligible.filter((issue) => issue.status === 'done').length;
  return { done, total, percent: total === 0 ? 0 : Math.floor((100 * done) / total) };
}

// ---------------------------------------------------------------------------------------------

/**
 * @param issues   [{ identifier, status, tentative, lane, code, relations, softDeps, depsUnknown }]
 * @param lanes    lane names in the order the roadmap declares them
 * @param external { [identifier]: { status } } for blockers outside `issues`
 */
export function buildDag({ issues, lanes = [], external = {} }) {
  const warnings = [];
  const nodes = new Map();
  const sorted = issues.map((issue) => ({ ...issue, identifier: issue.identifier.toUpperCase() }))
    .sort((a, b) => compareKeys(a.identifier, b.identifier));
  for (const issue of sorted) {
    if (nodes.has(issue.identifier)) continue;
    nodes.set(issue.identifier, {
      identifier: issue.identifier,
      status: issue.status,
      tentative: issue.tentative === true,
      depsUnknown: issue.depsUnknown === true,
      code: issue.code ?? null,
      relations: issue.relations,
      softDeps: issue.softDeps,
      lane: issue.lane ?? null,
      laneIndex: 0,
      col: 0,
      row: 0,
      wave: null,
      unmetHardDeps: [],
      isReady: false,
      isBlocked: false,
      inCycle: false,
    });
  }
  const statusOf = (key) => {
    if (nodes.has(key)) return nodes.get(key).status;
    const status = Object.hasOwn(external, key) ? external[key]?.status : undefined;
    return status === 'unknown' ? undefined : status;
  };

  const collected = collectEdges(nodes.values(), warnings);
  const edges = collected.edges.map(({ from, to, kind, directed, sources }) => ({
    id: `${from}->${to}:${kind}`,
    from,
    to,
    kind,
    directed,
    sources,
    satisfied: isSettled(statusOf(from)),
    broken: false,
    tentative: Boolean(nodes.get(from)?.tentative || nodes.get(to)?.tentative),
    external: !nodes.has(from) || !nodes.has(to),
  }));

  const keys = [...nodes.keys()];
  const indexOf = new Map(keys.map((key, index) => [key, index]));
  const incoming = new Map(keys.map((key) => [key, []]));
  const outgoing = new Map(keys.map((key) => [key, []]));
  for (const edge of edges) {
    incoming.get(edge.to)?.push(edge);
    outgoing.get(edge.from)?.push(edge);
  }

  const internal = edges.filter((edge) => !edge.external && edge.directed);
  const hardSuccessors = keys.map((key) => outgoing.get(key)
    .filter((edge) => edge.kind === 'hard' && !edge.external)
    .map((edge) => ({ to: indexOf.get(edge.to), edge })));
  const components = findComponents(keys.length, hardSuccessors);
  breakBackEdges(keys.length, hardSuccessors);
  const cycles = components.map((component) => {
    const members = new Set(component.map((index) => keys[index]));
    const inside = [...members].flatMap((key) => outgoing.get(key))
      .filter((edge) => edge.kind === 'hard' && members.has(edge.to));
    for (const key of members) nodes.get(key).inCycle = true;
    warnings.push(makeWarning('cycle_detected', `Dependency cycle: ${[...members].join(', ')}`, [...members]));
    return {
      nodes: [...members],
      edges: inside.map((edge) => edge.id),
      broken: inside.filter((edge) => edge.broken).map((edge) => edge.id),
    };
  });

  const graph = hardSuccessors.map((list) => list.filter(({ edge }) => !edge.broken).map(({ to }) => to));
  breakSoftCycles(internal.filter((edge) => edge.kind === 'soft'), graph, indexOf, warnings);
  const topoKeys = topologicalOrder(graph).map((index) => keys[index]);

  const { tentativeCol, columns } = assignColumns(nodes, topoKeys, incoming);
  const declaredLanes = [...new Set(lanes)];
  const laneList = assignLanes(nodes, declaredLanes, warnings);
  assessReadiness(nodes, incoming, statusOf, warnings);
  const { waves, unscheduled } = assignWaves(nodes, topoKeys);

  const all = [...nodes.values()];
  const keysWhere = (test) => all.filter(test).map((node) => node.identifier);
  const count = (test) => all.filter(test).length;
  const ready = keysWhere((node) => node.isReady);
  const blocked = keysWhere((node) => node.isBlocked);
  const order = [...all]
    .sort((a, b) => a.col - b.col || a.laneIndex - b.laneIndex || a.row - b.row)
    .map((node) => node.identifier);

  const neighbors = (list, kind, end) => list
    .filter((edge) => edge.kind === kind && edge.directed)
    .map((edge) => edge[end])
    .sort(compareKeys);
  const toNode = (node) => {
    const before = incoming.get(node.identifier);
    const after = outgoing.get(node.identifier);
    return {
      lane: node.lane,
      laneIndex: node.laneIndex,
      col: node.col,
      row: node.row,
      wave: node.wave,
      deps: { hard: neighbors(before, 'hard', 'from'), soft: neighbors(before, 'soft', 'from') },
      dependents: { hard: neighbors(after, 'hard', 'to'), soft: neighbors(after, 'soft', 'to') },
      related: [
        ...before.filter((edge) => !edge.directed).map((edge) => edge.from),
        ...after.filter((edge) => !edge.directed).map((edge) => edge.to),
      ].sort(compareKeys),
      unmetHardDeps: node.unmetHardDeps.sort(compareKeys),
      isReady: node.isReady,
      isBlocked: node.isBlocked,
      inCycle: node.inCycle,
    };
  };

  return {
    nodes: Object.fromEntries(all.map((node) => [node.identifier, toNode(node)])),
    edges,
    lanes: laneList,
    columns,
    tentativeCol,
    order,
    ready,
    blocked,
    active: keysWhere((node) => node.status === 'active'),
    waves,
    unscheduled,
    cycles,
    brokenEdges: edges.filter((edge) => edge.broken).map((edge) => edge.id),
    stats: {
      total: all.length,
      done: count((node) => node.status === 'done'),
      active: count((node) => node.status === 'active'),
      todo: count((node) => node.status === 'todo'),
      canceled: count((node) => node.status === 'canceled'),
      tentative: count((node) => node.tentative),
      ready: ready.length,
      blocked: blocked.length,
      progress: computeProgress(all),
      edges: {
        hard: edges.filter((edge) => edge.kind === 'hard').length,
        soft: edges.filter((edge) => edge.kind === 'soft').length,
        broken: edges.filter((edge) => edge.broken).length,
        external: edges.filter((edge) => edge.external).length,
        ignored: collected.ignored,
      },
      cycles: cycles.length,
      waves: waves.length,
      columns,
      lanes: laneList.length,
    },
    warnings: sortWarnings(warnings),
  };
}
