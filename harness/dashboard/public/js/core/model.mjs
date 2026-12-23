// What a snapshot means on screen: the look of a card, the numbers above the board, filters, paths
// through the graph and the dependency lists. Order and readiness come from the engine as they are.

// ---------------------------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------------------------

const isSettled = (issue) => issue.status === 'done' || issue.status === 'canceled';

/** The look of a card. The first match wins. */
export function variantOf(issue) {
  if (isSettled(issue)) return issue.status;
  if (issue.tentative) return 'tentative';
  // A phase can say "implementing" while the Linear state still says "Todo". Both count as active.
  if (issue.tone === 'active' || issue.status === 'active') return 'active';
  return issue.isReady ? 'ready' : 'idle';
}

/** The one thing worth knowing before starting an issue: `{ kind, text }`, or null. */
export function signalOf(issue) {
  if (issue.inCycle) return { kind: 'cycle', text: '순환' };
  if (isSettled(issue)) return null;
  if (issue.depsUnknown) return { kind: 'unknown', text: '선행 미확인' };
  if (issue.unmetHardDeps.length) return { kind: 'blocked', text: `선행 ${issue.unmetHardDeps.length}` };
  return issue.isReady && !issue.inFlight ? { kind: 'ready', text: '착수 가능' } : null;
}

export const columnName = (col, tentativeCol) => (col === tentativeCol ? '잠정' : `순서 ${col + 1}`);

/** A card in one sentence, for screen readers. */
export function cardLabel(issue) {
  const { ac } = issue;
  return [
    issue.lane,
    issue.tentative ? '잠정' : columnName(issue.col, null),
    issue.identifier,
    issue.title,
    issue.badge,
    issue.inFlight ? '실행 중' : null,
    signalOf(issue)?.text,
    ac.total ? `수용 기준 ${ac.total}개 중 ${ac.checked}개 완료` : '수용 기준 없음',
  ].filter(Boolean).join(', ');
}

// ---------------------------------------------------------------------------------------------
// Numbers and filters
// ---------------------------------------------------------------------------------------------

/** Which cards stay bright when the number of the same name is pressed. */
export const FILTERS = new Map([
  ['done', (issue) => issue.status === 'done'],
  ['active', (issue) => issue.status === 'active'],
  ['ready', (issue) => issue.isReady],
  ['blocked', (issue) => issue.isBlocked],
  ['inFlight', (issue) => issue.inFlight],
  ['tentative', (issue) => issue.tentative],
  ['cycle', (issue) => issue.inCycle],
]);

/** Warnings that need a person. The others are only listed. */
export const openWarnings = (snapshot) => snapshot.warnings.filter(({ severity }) => severity !== 'info');

/** The numbers above the board in display order: `{ id, label, value, note }`. */
export function kpisOf(snapshot) {
  const { stats, orca } = snapshot;
  return [
    { id: 'progress', label: '진행률', value: `${stats.progress.percent}%`, note: `${stats.progress.done}/${stats.progress.total}` },
    { id: 'done', label: '완료', value: stats.done },
    { id: 'active', label: '진행 중', value: stats.active },
    { id: 'ready', label: '착수 가능', value: stats.ready },
    { id: 'blocked', label: '선행 대기', value: stats.blocked },
    { id: 'inFlight', label: '워커 실행 중', value: orca.available === false ? '확인 불가' : stats.inFlight },
    { id: 'tentative', label: '잠정', value: stats.tentative },
    ...(stats.cycles ? [{ id: 'cycle', label: '순환', value: stats.cycles }] : []),
    { id: 'ac', label: 'AC', value: `${stats.ac.checked}/${stats.ac.total}` },
    { id: 'warnings', label: '확인할 것', value: openWarnings(snapshot).length },
  ];
}

// ---------------------------------------------------------------------------------------------
// Where issues come from and go to
// ---------------------------------------------------------------------------------------------

/** The roadmaps that a new issue can belong to: the one on screen, or all of the team or project. */
export const parentRoadmaps = ({ roadmap, roadmaps }) => (roadmap ? [roadmap] : roadmaps);

/** What unsaved input belongs to, next to the issue key. The sample can have the keys of a real workspace. */
export const originOf = ({ source, scope }) => (source === 'sample' ? source : scope.workspace?.id ?? '');

// ---------------------------------------------------------------------------------------------
// Edges
// ---------------------------------------------------------------------------------------------

export const cycleEdgeIds = (snapshot) => new Set(snapshot.dag.cycles.flatMap((cycle) => cycle.edges));

/** The line shape says what kind of dependency it is, the color says whether it is met. */
export function edgeClasses(edge, cycleIds) {
  if (edge.kind === 'soft') return edge.directed ? 'edge edge-soft' : 'edge edge-related';
  if (cycleIds.has(edge.id)) return 'edge edge-hard is-cycle';
  return edge.satisfied ? 'edge edge-hard is-done' : 'edge edge-hard';
}

const groupEdges = (edges, end) => Map.groupBy(edges.filter((edge) => edge.directed), (edge) => edge[end]);

/**
 * Everything an issue waits for and everything that waits for it, over any number of steps. Related
 * issues have no direction, so they count only next to `key`.
 */
export function reach(edges, key) {
  const nodes = new Set([key]);
  const ids = new Set();
  for (const [near, far] of [['from', 'to'], ['to', 'from']]) {
    const byNear = groupEdges(edges, near);
    const seen = new Set([key]);
    for (const step of seen) {
      for (const edge of byNear.get(step) ?? []) {
        ids.add(edge.id);
        seen.add(edge[far]);
        nodes.add(edge[far]);
      }
    }
  }
  for (const edge of edges) {
    if (edge.directed || (edge.from !== key && edge.to !== key)) continue;
    ids.add(edge.id);
    nodes.add(edge.from).add(edge.to);
  }
  return { nodes, edges: ids };
}

/** Closes a path of the server, which runs from the new dependent to the new prerequisite. */
export const closePath = (path) => [...path, path[0]];

/**
 * The cycle that a new hard edge `from -> to` would close, as keys that begin and end with `to`, or
 * null. Only a hint, because the server knows edges that are not in the snapshot.
 */
export function wouldCycle(edges, from, to) {
  const next = groupEdges(edges.filter((edge) => edge.kind === 'hard'), 'from');
  const cameFrom = new Map([[to, null]]);
  for (const key of cameFrom.keys()) {
    if (key === from) {
      const path = [];
      for (let step = key; step !== null; step = cameFrom.get(step)) path.unshift(step);
      return closePath(path);
    }
    for (const edge of next.get(key) ?? []) if (!cameFrom.has(edge.to)) cameFrom.set(edge.to, key);
  }
  return null;
}

/**
 * The dependencies of an issue in five groups, each with the request that removes one. Soft
 * dependencies are stored in the metadata of the later issue, so removing a follower goes to it.
 */
export function dependencyGroups(issue) {
  const self = issue.identifier;
  const own = (kind) => (key) => ({ key, removal: { issue: self, kind, other: key } });
  return [
    { id: 'blocked-by', label: '먼저 끝나야 하는 이슈', items: issue.deps.hard.map(own('blocked-by')) },
    { id: 'blocks', label: '이 이슈를 기다리는 이슈', items: issue.dependents.hard.map(own('blocks')) },
    { id: 'soft', label: '참고 선행', items: issue.deps.soft.map(own('soft')) },
    {
      id: 'soft-dependents',
      label: '참고 후행',
      items: issue.dependents.soft.map((key) => ({ key, removal: { issue: key, kind: 'soft', other: self } })),
    },
    { id: 'related', label: '관련', items: issue.related.map(own('related')) },
  ];
}
