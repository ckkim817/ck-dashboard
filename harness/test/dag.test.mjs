import assert from 'node:assert/strict';
import test from 'node:test';

import { WARNING_SEVERITY, buildDag, compareKeys, normalizeRelations } from '../lib/dag.mjs';
import { inferPhase, inferTentative, normalizeMeta, parseRoadmapMeta } from '../lib/roadmap-meta.mjs';
import { statusFromStateType } from '../lib/sync.mjs';
import { loadDemo, seededRandom, setState, shuffled } from '../test-support/demo.mjs';

const key = (id) => (typeof id === 'number' ? `DEMO-${id}` : id);
const relation = (relationship, other, extra = {}) => ({
  id: `${relationship}-${other}`,
  type: relationship === 'relatedTo' ? 'related' : 'blocks',
  direction: relationship === 'blockedBy' ? 'inbound' : 'outbound',
  relationship,
  relatedIssue: { identifier: key(other) },
  ...extra,
});
const node = (id, { status = 'todo', blocks = [], soft = [], related = [], ...rest } = {}) => ({
  identifier: key(id), status, tentative: false, lane: 'A', code: null, depsUnknown: false,
  relations: [...blocks.map((other) => relation('blocks', other)), ...related.map((other) => relation('relatedTo', other))],
  softDeps: soft.map(key),
  ...rest,
});
const build = (issues, options = {}) => buildDag({ issues, lanes: ['A'], ...options });
const cols = (dag) => Object.fromEntries(Object.entries(dag.nodes).map(([id, { col }]) => [id, col]));
const codesOf = (dag) => dag.warnings.map(({ code }) => code);

/** The demo roadmap as buildDag input. */
function demoInput(demo = loadDemo()) {
  const issues = demo.issues.filter(({ identifier }) => identifier !== 'DEMO-2').map((issue) => {
    const { meta: raw } = parseRoadmapMeta(issue.description);
    const meta = normalizeMeta(raw);
    const status = statusFromStateType(issue.state.type);
    const phase = inferPhase({ meta: raw, stateType: issue.state.type, stateName: issue.state.name });
    return {
      identifier: issue.identifier, status, tentative: inferTentative({ meta: raw, phase, status }), lane: meta.lane,
      code: meta.code, relations: demo.relations[issue.identifier], softDeps: meta.softDeps, depsUnknown: false,
    };
  });
  return { issues, lanes: ['대출 코어', 'API 서버', '웹 화면', '검증 및 마무리'] };
}

test('compareKeys orders by prefix, then by number', () => {
  assert.deepEqual(['DEMO-10', 'DEMO-9', 'ALPHA-30', 'DEMO-100'].sort(compareKeys), ['ALPHA-30', 'DEMO-9', 'DEMO-10', 'DEMO-100']);
});

// --- relations --------------------------------------------------------------------------------

test('relationship decides the edge direction', () => {
  const edgesOf = (raw) => normalizeRelations('DEMO-1', [raw]).edges;
  const hard = (from, to) => [{ from, to, kind: 'hard', directed: true }];
  const soft = [{ from: 'DEMO-1', to: 'DEMO-2', kind: 'soft', directed: false }];
  assert.deepEqual(edgesOf(relation('blocks', 2)), hard('DEMO-1', 'DEMO-2'));
  assert.deepEqual(edgesOf(relation('blockedBy', 2)), hard('DEMO-2', 'DEMO-1'));
  assert.deepEqual(edgesOf(relation('blocked-by', 2, { type: 'blocks', direction: 'inbound' })), hard('DEMO-2', 'DEMO-1'));
  for (const direction of ['outbound', 'inbound', undefined]) {
    assert.deepEqual(edgesOf(relation('relatedTo', 2, { direction })), soft);
    assert.deepEqual(edgesOf(relation('related', 2, { type: 'related', direction })), soft);
  }
  assert.deepEqual(normalizeRelations('DEMO-2', [relation('relatedTo', 1)]).edges, soft, 'both ends give the same edge');
});

test('without a relationship, type and direction decide', () => {
  const run = (raw) => {
    const { edges, warnings } = normalizeRelations('DEMO-1', [relation(undefined, 2, raw)]);
    return [edges.map((edge) => `${edge.from}->${edge.to}:${edge.kind}`).join(), warnings.map(({ code }) => code).join()];
  };
  assert.deepEqual(run({ type: 'blocks', direction: 'outbound' }), ['DEMO-1->DEMO-2:hard', '']);
  assert.deepEqual(run({ type: 'blocks', direction: undefined }), ['DEMO-1->DEMO-2:hard', 'relation_direction_assumed']);
  assert.deepEqual(run({ type: 'blocks', direction: 'inbound' }), ['DEMO-2->DEMO-1:hard', '']);
  assert.deepEqual(run({ type: 'blocked_by', direction: 'outbound' }), ['DEMO-2->DEMO-1:hard', '']);
  assert.deepEqual(run({ type: 'related', direction: undefined }), ['DEMO-1->DEMO-2:soft', '']);
});

test('contradictions follow the relationship and are reported', () => {
  const flipped = normalizeRelations('DEMO-1', [relation('blockedBy', 2, { direction: 'outbound' })]);
  assert.deepEqual(flipped.edges.map(({ from }) => from), ['DEMO-2']);
  assert.deepEqual(flipped.warnings.map(({ code, issues }) => [code, issues]), [['relation_inconsistent', ['DEMO-1', 'DEMO-2']]]);
  assert.equal(normalizeRelations('DEMO-1', [relation('blocks', 2, { type: 'related' })]).warnings[0].code, 'relation_inconsistent');
  assert.deepEqual(normalizeRelations('DEMO-1', [relation('blockedBy', 2, { direction: undefined })]).warnings, []);
});

test('unknown relations are counted once and give no edge', () => {
  const duplicate = { id: 'same', type: 'duplicate', relationship: 'duplicateOf' };
  const dag = build([
    node(1, { relations: [relation('duplicateOf', 2, duplicate), relation('constructor', 2, { id: 'odd' })] }),
    node(2, { relations: [relation('duplicatedBy', 1, duplicate)] }),
  ]);
  assert.deepEqual(dag.edges, []);
  assert.equal(dag.stats.edges.ignored, 2);
});

test('a related issue without a valid key gives a warning, not an edge', () => {
  const bad = ['DEMO-1; rm -rf ~', '--json', '', undefined];
  const { edges, warnings } = normalizeRelations('DEMO-1', bad.map((identifier) => ({ ...relation('blocks', 2), relatedIssue: { identifier } })));
  assert.deepEqual(edges, []);
  assert.deepEqual(warnings.map(({ code }) => code), bad.map(() => 'relation_inconsistent'));
  assert.deepEqual(normalizeRelations('DEMO-1', null), { edges: [], warnings: [], ignored: [] });
});

test('both recorded views of one relation give one edge and no cycle', () => {
  const { relations } = loadDemo();
  const dag = build([
    { ...node(3), relations: relations['DEMO-3'].filter((entry) => entry.relatedIssue.identifier === 'DEMO-5') },
    { ...node(5), relations: relations['DEMO-5'].filter((entry) => entry.relatedIssue.identifier === 'DEMO-3') },
  ]);
  assert.deepEqual(dag.edges.map(({ id }) => id), ['DEMO-3->DEMO-5:hard']);
  assert.deepEqual(dag.cycles, []);
});

// --- the demo roadmap -------------------------------------------------------------------------

test('demo roadmap: edges, columns, waves and statistics', () => {
  const dag = buildDag(demoInput());
  assert.deepEqual(dag.edges.map(({ id }) => id), [
    'DEMO-3->DEMO-4:hard', 'DEMO-3->DEMO-5:hard', 'DEMO-3->DEMO-6:hard', 'DEMO-4->DEMO-7:hard', 'DEMO-5->DEMO-7:hard',
    'DEMO-6->DEMO-7:hard', 'DEMO-7->DEMO-8:soft',
  ]);
  const soft = dag.edges.at(-1);
  assert.deepEqual([soft.directed, soft.sources], [true, ['linear', 'meta']]);
  assert.deepEqual(cols(dag), { 'DEMO-3': 0, 'DEMO-4': 1, 'DEMO-5': 1, 'DEMO-6': 1, 'DEMO-7': 2, 'DEMO-8': 3 });
  assert.equal(dag.tentativeCol, 3);
  assert.deepEqual(dag.waves, [
    { index: 1, issues: ['DEMO-3'] }, { index: 2, issues: ['DEMO-4', 'DEMO-5', 'DEMO-6'] }, { index: 3, issues: ['DEMO-7'] },
  ]);
  assert.deepEqual(dag.ready, []);
  assert.deepEqual(dag.stats, {
    total: 6, done: 0, active: 1, todo: 5, canceled: 0, tentative: 1, ready: 0, blocked: 4,
    progress: { done: 0, total: 5, percent: 0 },
    edges: { hard: 6, soft: 1, broken: 0, external: 0, ignored: 0 },
    cycles: 0, waves: 3, columns: 4, lanes: 4,
  });
  assert.deepEqual(dag.warnings, []);
});

test('demo roadmap: finishing the first issue opens the next three', () => {
  const demo = loadDemo();
  setState(demo, 'DEMO-3', 'Done');
  const dag = buildDag(demoInput(demo));
  assert.deepEqual(dag.ready, ['DEMO-4', 'DEMO-5', 'DEMO-6']);
  assert.deepEqual(dag.waves[0], { index: 1, issues: ['DEMO-4', 'DEMO-5', 'DEMO-6'] });
});

// --- cycles -----------------------------------------------------------------------------------

function assertCycleContract(dag, members) {
  assert.equal(dag.cycles.length, 1);
  const [cycle] = dag.cycles;
  assert.deepEqual(cycle.nodes, members);
  const ids = new Set(dag.edges.map(({ id }) => id));
  for (const list of [cycle.edges, cycle.broken, dag.brokenEdges]) {
    assert.ok(list.length > 0);
    for (const id of list) assert.ok(typeof id === 'string' && ids.has(id));
  }
  for (const member of members) {
    const entry = dag.nodes[member];
    assert.deepEqual([entry.inCycle, entry.isReady, entry.wave], [true, false, null]);
    assert.ok(dag.unscheduled.some(({ identifier, reason }) => identifier === member && reason === 'cycle'));
  }
  for (const { col, row } of Object.values(dag.nodes)) assert.ok(Number.isInteger(col) && Number.isInteger(row));
  assert.deepEqual(dag.warnings.filter(({ code }) => code === 'cycle_detected').map(({ severity }) => severity), ['error']);
}

test('a real two-way dependency is a cycle, still drawn but never ready', () => {
  const dag = build([node(1, { blocks: [2] }), node(2, { blocks: [1] })]);
  assertCycleContract(dag, ['DEMO-1', 'DEMO-2']);
  assert.deepEqual(dag.brokenEdges, ['DEMO-2->DEMO-1:hard']);
  assert.deepEqual(cols(dag), { 'DEMO-1': 0, 'DEMO-2': 1 });
});

test('a three-way cycle with a tail blocks the tail too', () => {
  const dag = build([node(1, { blocks: [2] }), node(2, { blocks: [3] }), node(3, { blocks: [1, 4] }), node(4, { blocks: [5] }), node(5)]);
  assertCycleContract(dag, ['DEMO-1', 'DEMO-2', 'DEMO-3']);
  assert.deepEqual(dag.unscheduled.slice(3), [
    { identifier: 'DEMO-4', reason: 'upstream_unscheduled' }, { identifier: 'DEMO-5', reason: 'upstream_unscheduled' },
  ]);
  assert.deepEqual(cols(dag), { 'DEMO-1': 0, 'DEMO-2': 1, 'DEMO-3': 2, 'DEMO-4': 3, 'DEMO-5': 4 });
});

test('a cycle stays unready when some of its members are done or canceled', () => {
  for (const status of ['done', 'canceled']) {
    const pair = build([node(1, { status, blocks: [2] }), node(2, { blocks: [1] })]);
    assert.deepEqual([pair.nodes['DEMO-2'].inCycle, pair.nodes['DEMO-2'].unmetHardDeps], [true, []], status);
    assert.deepEqual([pair.ready, pair.nodes['DEMO-2'].isReady, pair.stats.ready], [[], false, 0], status);
    assert.deepEqual([pair.waves, pair.unscheduled], [[], [{ identifier: 'DEMO-2', reason: 'cycle' }]], status);

    const trio = build([node(1, { status, blocks: [2] }), node(2, { blocks: [3] }), node(3, { blocks: [1] }), node(4)]);
    assert.deepEqual([trio.ready, trio.blocked], [['DEMO-4'], ['DEMO-3']], status);
  }
});

test('an issue that depends on itself loses that edge and gets a warning', () => {
  const dag = build([node(1, { blocks: [1], soft: [1] }), node(2)]);
  assert.deepEqual([dag.edges, dag.cycles, codesOf(dag)], [[], [], ['self_dependency']]);
  assert.deepEqual(dag.ready, ['DEMO-1', 'DEMO-2']);
});

// --- soft edges -------------------------------------------------------------------------------

test('soft dependencies never block, but push the dependent to the right', () => {
  const dag = build([node(1), node(2, { soft: [1] }), node(3, { related: [2] })]);
  assert.deepEqual(dag.ready, ['DEMO-1', 'DEMO-2', 'DEMO-3']);
  assert.deepEqual(dag.blocked, []);
  assert.deepEqual(cols(dag), { 'DEMO-1': 0, 'DEMO-2': 1, 'DEMO-3': 0 });
  assert.deepEqual(dag.nodes['DEMO-2'].deps, { hard: [], soft: ['DEMO-1'] });
  assert.deepEqual([dag.nodes['DEMO-2'].related, dag.nodes['DEMO-3'].related], [['DEMO-3'], ['DEMO-2']]);
});

test('a soft edge that closes a cycle is the one that breaks', () => {
  const dag = build([node(1, { blocks: [2], soft: [3] }), node(2, { blocks: [3] }), node(3)]);
  assert.deepEqual(dag.brokenEdges, ['DEMO-3->DEMO-1:soft']);
  assert.deepEqual(dag.cycles, []);
  assert.deepEqual(dag.warnings.map(({ code, severity }) => [code, severity]), [['soft_cycle_ignored', 'info']]);
  assert.deepEqual(cols(dag), { 'DEMO-1': 0, 'DEMO-2': 1, 'DEMO-3': 2 });

  const mutual = build([node(1, { soft: [2] }), node(2, { soft: [1] })]);
  assert.deepEqual(mutual.brokenEdges, ['DEMO-2->DEMO-1:soft']);
});

test('hard wins over soft on the same pair, in either direction', () => {
  const dag = build([node(1, { blocks: [2], related: [2], soft: [2] }), node(2, { soft: [1] })]);
  assert.deepEqual(dag.edges.map(({ id, sources }) => [id, sources]), [['DEMO-1->DEMO-2:hard', ['linear']]]);
});

// --- layout -----------------------------------------------------------------------------------

test('columns follow the longest path', () => {
  const dag = build([node(1, { blocks: [2, 3, 4] }), node(2, { blocks: [7] }), node(3, { blocks: [7] }),
    node(4, { blocks: [5] }), node(5, { blocks: [6] }), node(6, { blocks: [7] }), node(7)]);
  assert.equal(dag.nodes['DEMO-7'].col, dag.nodes['DEMO-6'].col + 1);
  assert.equal(dag.nodes['DEMO-7'].col, 4);
  assert.equal(dag.columns, 5);
});

test('edges to tentative or outside issues do not move columns', () => {
  const base = [node(1, { blocks: [2] }), node(2), node(3)];
  const plain = build([...base, node(9, { tentative: true })]);
  const pulled = build([
    base[0], node(2, { soft: [9, 'OTHER-1'], relations: [relation('blockedBy', 'OTHER-2')] }), node(3, { soft: [9] }),
    node(9, { tentative: true, blocks: [2, 3] }),
  ]);
  assert.deepEqual(cols(pulled), cols(plain));
});

test('tentative issues share the last column and are never ready', () => {
  const dag = build([
    node(1, { status: 'done', blocks: [2] }), node(2, { tentative: true, blocks: [3] }), node(3, { blocks: [4] }), node(4),
  ]);
  assert.equal(dag.tentativeCol, 2);
  assert.deepEqual([dag.nodes['DEMO-2'].col, dag.nodes['DEMO-2'].isReady, dag.nodes['DEMO-2'].wave], [2, false, null]);
  assert.equal(dag.nodes['DEMO-3'].isBlocked, true);
  assert.deepEqual(dag.unscheduled, [
    { identifier: 'DEMO-3', reason: 'tentative_dep' }, { identifier: 'DEMO-4', reason: 'upstream_unscheduled' },
  ]);
  assert.deepEqual(codesOf(dag), ['depends_on_tentative']);

  const all = build([node(1, { tentative: true }), node(2, { tentative: true })]);
  assert.deepEqual([all.tentativeCol, all.columns, all.waves], [0, 1, []]);
  assert.equal(build([node(1)]).tentativeCol, null);
});

test('issues in the same lane and column are stacked by code', () => {
  const dag = build([node(1, { code: 'H10' }), node(2, { code: 'H2' }), node(3), node(4, { code: 'H2' })]);
  const rows = Object.fromEntries(Object.entries(dag.nodes).map(([id, { row }]) => [id, row]));
  assert.deepEqual(rows, { 'DEMO-2': 0, 'DEMO-4': 1, 'DEMO-1': 2, 'DEMO-3': 3 });
  assert.equal(dag.lanes[0].rows, 4);
  assert.deepEqual(dag.order, ['DEMO-2', 'DEMO-4', 'DEMO-1', 'DEMO-3']);
  assert.deepEqual(dag.lanes[0].issues, ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4']);
});

test('lanes: declared order, then undeclared by first issue, then unassigned', () => {
  const dag = buildDag({
    issues: [node(1, { lane: null }), node(2, { lane: 'Zeta' }), node(3, { lane: 'Alpha' }), node(4, { lane: 'Second' })],
    lanes: ['First', 'Second', 'First'],
  });
  assert.deepEqual(dag.lanes, [
    { name: 'First', index: 0, declared: true, rows: 1, issues: [] },
    { name: 'Second', index: 1, declared: true, rows: 1, issues: ['DEMO-4'] },
    { name: 'Zeta', index: 2, declared: false, rows: 1, issues: ['DEMO-2'] },
    { name: 'Alpha', index: 3, declared: false, rows: 1, issues: ['DEMO-3'] },
    { name: '미분류', index: 4, declared: false, rows: 1, issues: ['DEMO-1'] },
  ]);
  assert.deepEqual([dag.nodes['DEMO-1'].lane, dag.nodes['DEMO-1'].laneIndex], ['미분류', 4]);
  assert.deepEqual(dag.warnings.map(({ code, issues }) => [code, issues]), [['lane_undeclared', ['DEMO-2']], ['lane_undeclared', ['DEMO-3']]]);
});

test('an empty graph is valid', () => {
  const dag = build([]);
  assert.deepEqual([dag.columns, dag.tentativeCol, dag.order, dag.waves, dag.stats.total], [0, null, [], [], 0]);
});

// --- readiness --------------------------------------------------------------------------------

test('readiness truth table', () => {
  const blockers = {
    done: { met: true }, canceled: { met: true, warning: 'dep_canceled' }, todo: { met: false }, active: { met: false },
    unknown: { met: false, warning: 'external_dep_unresolved', external: true },
  };
  for (const status of ['done', 'active', 'todo', 'canceled']) {
    for (const tentative of [false, true]) {
      for (const [blockerStatus, { met, warning, external }] of Object.entries(blockers)) {
        const name = `${status}/${tentative}/${blockerStatus}`;
        const blocker = external ? 'OTHER-1' : 'DEMO-1';
        const issue = node(2, { status, tentative, relations: [relation('blockedBy', blocker)] });
        const dag = build(external ? [issue] : [node(1, { status: blockerStatus }), issue]);
        const { isReady, isBlocked, unmetHardDeps } = dag.nodes['DEMO-2'];
        assert.equal(isReady, status === 'todo' && !tentative && met, name);
        assert.equal(isBlocked, (status === 'todo' || status === 'active') && !met, name);
        assert.deepEqual(unmetHardDeps, met ? [] : [blocker], name);
        assert.deepEqual(codesOf(dag), warning ? [warning] : [], name);
      }
    }
  }
});

test('unknown dependencies are never ready', () => {
  const dag = build([node(1, { depsUnknown: true })]);
  assert.deepEqual([dag.ready, dag.blocked, dag.unscheduled], [[], [], [{ identifier: 'DEMO-1', reason: 'deps_unknown' }]]);
});

test('the ready issues are exactly the todo issues of the first wave', () => {
  const random = seededRandom(11);
  const oneOf = (values) => values[Math.floor(random() * values.length)];
  let cyclesWithSettledMembers = 0;
  for (let round = 0; round < 300; round += 1) {
    const size = 2 + Math.floor(random() * 7);
    const issues = Array.from({ length: size }, (_, index) => node(index + 1, {
      status: oneOf(['done', 'canceled', 'active', 'todo', 'todo', 'todo']), tentative: random() < 0.1, depsUnknown: random() < 0.1,
      relations: [
        ...Array.from({ length: Math.floor(random() * 3) }, () => relation('blocks', 1 + Math.floor(random() * size))),
        ...(random() < 0.1 ? [relation('blockedBy', 'OTHER-1')] : []),
      ],
    }));
    const dag = build(issues);
    const statusOf = Object.fromEntries(issues.map(({ identifier, status }) => [identifier, status]));
    assert.deepEqual(dag.ready, (dag.waves[0]?.issues ?? []).filter((id) => statusOf[id] === 'todo'));
    const unscheduled = new Set(dag.unscheduled.map(({ identifier }) => identifier));
    assert.equal(dag.ready.some((id) => unscheduled.has(id) || dag.nodes[id].inCycle), false);
    cyclesWithSettledMembers += dag.cycles.filter(({ nodes }) => nodes.some((id) => ['done', 'canceled'].includes(statusOf[id]))).length;
  }
  assert.ok(cyclesWithSettledMembers > 20, 'the random graphs cover the interesting case');
});

test('an outside blocker counts by its own status', () => {
  const waiting = [node(2, { relations: [relation('blockedBy', 'OTHER-1')] })];
  const met = build(waiting, { external: { 'OTHER-1': { status: 'done' } } });
  assert.deepEqual([met.ready, met.edges[0].external, met.edges[0].satisfied], [['DEMO-2'], true, true]);
  const open = build(waiting, { external: { 'OTHER-1': { status: 'active' } } });
  assert.deepEqual([open.ready, codesOf(open), open.unscheduled], [[], [], [{ identifier: 'DEMO-2', reason: 'external_dep' }]]);
  const unknown = build(waiting, { external: { 'OTHER-1': { status: 'unknown' } } });
  assert.deepEqual([unknown.ready, codesOf(unknown)], [[], ['external_dep_unresolved']]);
});

// --- statistics -------------------------------------------------------------------------------

test('progress counts neither canceled nor tentative issues', () => {
  const progressOf = (issues) => build(issues).stats.progress;
  assert.deepEqual(progressOf([]), { done: 0, total: 0, percent: 0 });
  assert.deepEqual(progressOf([node(1, { status: 'canceled' }), node(2, { tentative: true })]), { done: 0, total: 0, percent: 0 });
  assert.deepEqual(progressOf([node(1, { status: 'done' }), node(2, { status: 'done' }), node(3), node(4, { status: 'canceled' }),
    node(5, { tentative: true })]), { done: 2, total: 3, percent: 66 });
});

test('progress stays within bounds for 200 random mixes', () => {
  const random = seededRandom(1);
  const statuses = ['done', 'active', 'todo', 'canceled'];
  for (let round = 0; round < 200; round += 1) {
    const issues = Array.from({ length: Math.floor(random() * 12) }, (_, index) => node(index + 1, {
      status: statuses[Math.floor(random() * 4)], tentative: random() < 0.3,
    }));
    const { done, total, percent } = build(issues).stats.progress;
    assert.ok(done >= 0 && done <= total && Number.isInteger(percent) && percent >= 0 && percent <= 100);
  }
});

// --- determinism and scale --------------------------------------------------------------------

test('the order of the input does not matter', () => {
  const cases = [demoInput(), {
    lanes: ['A', 'B'],
    issues: [
      node(1, { blocks: [2, 10], related: [9], lane: 'C' }), node(2, { blocks: [3], soft: [9, 10] }), node(3, { blocks: [1, 4] }),
      node(4, { soft: [2, 'OTHER-1'] }), node(9, { tentative: true, soft: [4] }),
      node(10, { status: 'canceled', blocks: [4], relations: [relation('blocks', 4), relation('blockedBy', 'OTHER-2'), relation('blocks', 'bad key'),
        relation('blockedBy', 9, { direction: 'outbound' })] }),
    ],
  }];
  const random = seededRandom(7);
  for (const input of cases) {
    const expected = buildDag(input);
    for (let round = 0; round < 20; round += 1) {
      const mixed = shuffled(input.issues, random).map((issue) => ({ ...issue, relations: shuffled(issue.relations, random) }));
      assert.deepEqual(buildDag({ ...input, issues: mixed }), expected);
    }
  }
});

test('2,000 issues with 6,000 dependencies take less than a second', () => {
  const random = seededRandom(3);
  const issues = Array.from({ length: 2000 }, (_, index) => node(index + 1));
  const seen = new Set();
  while (seen.size < 6000) {
    const [low, high] = [Math.floor(random() * 2000), Math.floor(random() * 2000)].sort((a, b) => a - b);
    if (low === high || seen.has(`${low}-${high}`)) continue;
    seen.add(`${low}-${high}`);
    if (seen.size % 3 === 0) issues[high].softDeps.push(key(low + 1));
    else issues[low].relations.push(relation('blocks', high + 1, { id: seen.size }));
  }
  const started = performance.now();
  const dag = build(issues);
  assert.ok(performance.now() - started < 1000);
  assert.equal(dag.edges.length, 6000);
  assert.deepEqual(dag.brokenEdges, []);
});

test('a chain of 5,000 issues does not overflow the stack', () => {
  const chain = Array.from({ length: 5000 }, (_, index) => node(index + 1, { blocks: index < 4999 ? [index + 2] : [] }));
  const dag = build(chain);
  assert.deepEqual([dag.columns, dag.waves.length, dag.nodes['DEMO-5000'].col], [5000, 5000, 4999]);
  chain.at(-1).relations = [relation('blocks', 1)];
  assert.equal(build(chain).cycles[0].nodes.length, 5000);
});

test('every warning uses a documented code and severity', () => {
  assert.equal(Object.keys(WARNING_SEVERITY).length, 19);
  for (const severity of Object.values(WARNING_SEVERITY)) assert.ok(['error', 'warn', 'info'].includes(severity));
});
