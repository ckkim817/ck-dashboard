import assert from 'node:assert/strict';
import test from 'node:test';

import {
  RoadmapError, assembleSnapshot, fetchRoadmapSnapshot, fetchWorkspaceOverview, isWorkerLive, matchOrcaSessions, statusFromStateType,
} from '../lib/sync.mjs';
import {
  FakeOrcaError, NOW, PARENT, WORKSPACE_ID, addIssue, callsOf, createFakeOrca, findIssue, loadDemo, now, readGolden, relate, setState,
} from '../test-support/demo.mjs';

const W = { workspace: WORKSPACE_ID };
const CHILDREN = ['DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6', 'DEMO-7', 'DEMO-8'];
const block = (...lines) => ['```roadmap-meta', ...lines, '```'].join('\n');
const snapshotOf = (demo, options = {}, overrides = {}) => fetchRoadmapSnapshot({
  parent: PARENT, orca: createFakeOrca(demo, overrides), now, ...options,
});
const issueOf = (snapshot, key) => snapshot.issues.find(({ identifier }) => identifier === key);
const codesOf = (snapshot) => snapshot.warnings.map(({ code }) => code);
const rejection = (promise) => promise.then(() => assert.fail('expected a rejection'), (error) => error);

// Key sets of the frozen v1 contract, copied from the specification rather than from the code.
const KEYS = {
  snapshot: 'schemaVersion generatedAt source scope roadmap roadmaps lanes issues edges externalIssues dag stats states orca warnings',
  scope: 'kind workspace team parent project',
  roadmap: 'identifier id title url state status summary repo lanes meta description',
  lane: 'name index declared rows issues',
  issue: 'id identifier number title url parent state status priority priorityLabel estimate dueDate assignee labels project branchName '
    + 'createdAt updatedAt lane laneIndex code keyLabel phase badge tone complexity domain tentative summary meta ac description comments '
    + 'attachments col row wave deps dependents related unmetHardDeps isReady isBlocked inCycle depsUnknown inFlight orcaSession routing',
  edge: 'id from to kind directed sources satisfied broken tentative external',
  external: 'identifier title url state status',
  dag: 'columns tentativeCol order ready blocked active waves unscheduled cycles brokenEdges',
  stats: 'total done active todo canceled tentative ready blocked inFlight progress ac edges cycles waves columns lanes',
  route: 'agent model effort intendedEffort effortCapped ref',
  review: 'agent model effort recheckEffort intendedEffort effortCapped ref',
  session: 'live matchedBy worktrees workers',
  worktree: 'id path branch displayName workspaceStatus lastActivityAt matchedBy',
  worker: 'dispatchId taskId runId title agent state outcome liveness terminalState worktreeId live matchedBy',
  orca: 'available worktrees workers liveWorkers',
  warning: 'code severity message issues',
  state: 'id name type color position',
};
const assertKeys = (value, name) => assert.deepEqual(Object.keys(value).sort(), KEYS[name].split(' ').sort(), name);

function assertContract(snapshot) {
  assert.equal(snapshot.schemaVersion, 1);
  assertKeys(snapshot, 'snapshot');
  assertKeys(snapshot.scope, 'scope');
  if (snapshot.roadmap) assertKeys(snapshot.roadmap, 'roadmap');
  for (const lane of snapshot.lanes) assertKeys(lane, 'lane');
  for (const edge of snapshot.edges) assertKeys(edge, 'edge');
  for (const external of snapshot.externalIssues) assertKeys(external, 'external');
  for (const warning of snapshot.warnings) assertKeys(warning, 'warning');
  for (const state of snapshot.states) assertKeys(state, 'state');
  for (const name of ['dag', 'stats', 'orca']) assertKeys(snapshot[name], name);
  for (const issue of snapshot.issues) {
    assertKeys(issue, 'issue');
    assert.deepEqual(Object.keys(issue.routing), ['brainstorm', 'impl', 'review']);
    assertKeys(issue.routing.brainstorm, 'route');
    assertKeys(issue.routing.impl, 'route');
    assertKeys(issue.routing.review, 'review');
    if (!issue.orcaSession) continue;
    assertKeys(issue.orcaSession, 'session');
    for (const worktree of issue.orcaSession.worktrees) assertKeys(worktree, 'worktree');
    for (const worker of issue.orcaSession.workers) assertKeys(worker, 'worker');
  }
}

// --- parent view ------------------------------------------------------------------------------

test('parent view equals the golden snapshot and makes only the planned calls', async () => {
  const orca = createFakeOrca(loadDemo());
  const snapshot = await fetchRoadmapSnapshot({ parent: PARENT, orca, now });
  assert.deepEqual(snapshot, readGolden());

  const relationReads = CHILDREN.map((key) => ['getIssue', key, { relations: true, comments: false, attachments: false, ...W }]);
  const planned = [
    ['listTeams', { workspace: 'all' }],
    ['getIssue', PARENT, W],
    ['listIssues', { parentId: PARENT, ...W }],
    ['listStates', 'DEMO', W],
    ['listWorktrees'], ['listRuns'],
    ['listWorkers', { runId: 'run_demo_a' }], ['listTasks', 'run_demo_a'],
    ['listWorkers', { runId: 'run_demo_b' }], ['listTasks', 'run_demo_b'],
    ...relationReads,
  ];
  const sorted = (calls) => calls.map((call) => JSON.stringify(call)).sort();
  assert.deepEqual(sorted(orca.calls), sorted(planned));
  assert.equal(orca.calls.length, 16);
});

test('a given workspace is used as is, without looking up teams', async () => {
  const orca = createFakeOrca(loadDemo());
  const snapshot = await fetchRoadmapSnapshot({ parent: PARENT, workspace: WORKSPACE_ID, orca, now });
  assert.deepEqual(callsOf(orca, 'listTeams'), []);
  assert.deepEqual(snapshot, readGolden());
});

test('every object has exactly the contract keys', async () => {
  const demo = loadDemo();
  addIssue(demo, 'DEMO-20', { description: null });
  relate(demo, 'DEMO-20', 'blocked-by', 'OTHER-1');
  assertContract(await snapshotOf(demo, { includeComments: true, includeAttachments: true }));
  assertContract(await snapshotOf(demo, { includeOrca: false, includeDescriptions: false }));
});

test('lists are never null, except comments and attachments that were not requested', async () => {
  const lists = new Set(['roadmaps', 'lanes', 'issues', 'edges', 'externalIssues', 'order', 'ready', 'blocked', 'active', 'waves',
    'unscheduled', 'cycles', 'brokenEdges', 'states', 'warnings', 'labels', 'items', 'hard', 'soft', 'related', 'unmetHardDeps',
    'sources', 'matchedBy', 'worktrees', 'workers']);
  const nullLists = (value, found = new Set()) => {
    for (const [name, entry] of Object.entries(value ?? {})) {
      if (entry === null && (lists.has(name) || name === 'comments' || name === 'attachments')) found.add(name);
      if (typeof entry === 'object') nullLists(entry, found);
    }
    return [...found].sort();
  };
  assert.deepEqual(nullLists(await snapshotOf(loadDemo())), ['attachments', 'comments']);

  const demo = loadDemo();
  demo.attachments['DEMO-3'] = [{ id: 'a1', title: 'Mockup', url: 'https://example.com/a', extra: 1 }, { id: 'a2' }];
  const requested = await snapshotOf(demo, { includeComments: true, includeAttachments: true });
  assert.deepEqual(nullLists(requested), []);
  assert.deepEqual(issueOf(requested, 'DEMO-4').comments, []);
  assert.deepEqual(issueOf(requested, 'DEMO-4').attachments, []);
  assert.deepEqual(issueOf(requested, 'DEMO-3').attachments, [
    { id: 'a1', title: 'Mockup', url: 'https://example.com/a' }, { id: 'a2', title: null, url: null },
  ]);
  const { comments } = issueOf(requested, 'DEMO-3');
  assert.deepEqual(comments.map((comment) => Object.keys(comment)), [1, 2].map(() => ['id', 'body', 'author', 'createdAt', 'parentId']));
  assert.deepEqual(comments.map(({ author }) => author), ['Demo Developer', 'Demo Developer']);
  assert.equal(comments[1].parentId, comments[0].id);
});

test('relation reads stay within the concurrency limit', async () => {
  // A limit below one would never start anything, so it counts as one.
  for (const [concurrency, expected] of [[1, 1], [3, 3], [0, 1], [-2, 1], [NaN, 1]]) {
    let running = 0;
    let peak = 0;
    await snapshotOf(loadDemo(), { concurrency }, {
      getIssue: async (id, options, original) => {
        if (!options.relations) return original(id, options);
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => { setTimeout(resolve, 5); });
        running -= 1;
        return original(id, options);
      },
    });
    assert.equal(peak, expected, String(concurrency));
  }
});

test('one failed relation read keeps the snapshot but not the readiness', async () => {
  const demo = loadDemo();
  setState(demo, 'DEMO-3', 'Done');
  const failures = {
    throws: () => { throw new FakeOrcaError('linear_network_error'); },
    'has an include error': (result) => ({ ...result, relations: [], meta: { ...result.meta, includeErrors: [{ include: 'relations', message: 'x' }] } }),
    'has no list': ({ issue, meta }) => ({ issue, meta }),
  };
  for (const [name, fail] of Object.entries(failures)) {
    const snapshot = await snapshotOf(demo, {}, {
      getIssue: (id, options, original) => (id === 'DEMO-4' && options.relations ? fail(original(id, options)) : original(id, options)),
    });
    const issue = issueOf(snapshot, 'DEMO-4');
    assert.deepEqual([issue.depsUnknown, issue.isReady], [true, false], name);
    assert.deepEqual(snapshot.dag.ready, ['DEMO-5', 'DEMO-6'], name);
    assert.deepEqual(codesOf(snapshot), ['relations_unavailable'], name);
    assert.ok(snapshot.edges.some(({ id }) => id === 'DEMO-3->DEMO-4:hard'), 'the other end still shows the edge');
  }
});

test('an issue with truncated relations is reported as such and never ready', async () => {
  const demo = loadDemo();
  setState(demo, 'DEMO-3', 'Done');
  demo.truncatedRelations.push('DEMO-5');
  const snapshot = await snapshotOf(demo);
  assert.deepEqual(snapshot.warnings.map(({ code, issues }) => [code, issues]), [['relations_truncated', ['DEMO-5']]]);
  const issue = issueOf(snapshot, 'DEMO-5');
  assert.deepEqual([issue.status, issue.unmetHardDeps, issue.depsUnknown, issue.isReady, issue.wave], ['todo', [], true, false, null]);
  assert.deepEqual(issue.deps.hard, ['DEMO-3'], 'the relations that did arrive are still used');
  assert.deepEqual(snapshot.dag.ready, ['DEMO-4', 'DEMO-6']);
  assert.deepEqual(snapshot.dag.unscheduled, [
    { identifier: 'DEMO-5', reason: 'deps_unknown' }, { identifier: 'DEMO-7', reason: 'upstream_unscheduled' },
  ]);
  assertContract(snapshot);
});

test('unreadable and truncated relations keep separate warnings', async () => {
  const demo = loadDemo();
  demo.truncatedRelations.push('DEMO-5');
  const snapshot = await snapshotOf(demo, {}, {
    getIssue: (id, options, original) => {
      if (id === 'DEMO-4' && options.relations) throw new FakeOrcaError('linear_network_error');
      return original(id, options);
    },
  });
  assert.deepEqual(snapshot.warnings.map(({ code, issues }) => [code, issues]),
    [['relations_truncated', ['DEMO-5']], ['relations_unavailable', ['DEMO-4']]]);
  assert.deepEqual(snapshot.issues.filter(({ depsUnknown }) => depsUnknown).map(({ identifier }) => identifier), ['DEMO-4', 'DEMO-5']);
});

test('a failed issue list or parent read is fatal; failed states are not', async () => {
  const fail = () => { throw new FakeOrcaError('linear_network_error', { hint: 1 }); };
  const error = await rejection(snapshotOf(loadDemo(), {}, { listIssues: fail }));
  assert.deepEqual([error.name, error.code, error.data], ['OrcaError', 'linear_network_error', { hint: 1 }]);
  assert.equal((await rejection(snapshotOf(loadDemo(), { parent: 'DEMO-404' }))).code, 'linear_network_error');
  assert.deepEqual((await snapshotOf(loadDemo(), {}, { listStates: fail })).states, []);
});

// --- Orca side --------------------------------------------------------------------------------

test('each current run is read by id, legacy runs are not, and duplicates merge', async () => {
  const demo = loadDemo();
  demo.workers.run_demo_b.push({ ...demo.workers.run_demo_a[0] });
  const orca = createFakeOrca(demo);
  const snapshot = await fetchRoadmapSnapshot({ parent: PARENT, orca, now });
  assert.deepEqual(callsOf(orca, 'listWorkers'), [[{ runId: 'run_demo_a' }], [{ runId: 'run_demo_b' }]]);
  assert.deepEqual(callsOf(orca, 'listTasks'), [['run_demo_a'], ['run_demo_b']]);
  assert.equal(snapshot.orca.workers, 5);
  const { workers } = issueOf(snapshot, 'DEMO-3').orcaSession;
  assert.deepEqual(workers.map(({ dispatchId, runId }) => [dispatchId, runId]),
    [['ctx_demo_1', 'run_demo_a'], ['ctx_demo_2', 'run_demo_a'], ['ctx_demo_3', 'run_demo_a']]);
});

test('runs beyond maxRuns are skipped with a note', async () => {
  const orca = createFakeOrca(loadDemo());
  const snapshot = await fetchRoadmapSnapshot({ parent: PARENT, orca, now, maxRuns: 1 });
  assert.deepEqual(callsOf(orca, 'listWorkers'), [[{ runId: 'run_demo_a' }]]);
  assert.deepEqual(snapshot.warnings.map(({ code, severity }) => [code, severity]), [['runs_truncated', 'info']]);
});

test('without Orca data the Linear side is intact', async () => {
  const golden = readGolden();
  const fail = () => { throw new FakeOrcaError('runtime_unavailable'); };
  for (const method of ['listWorktrees', 'listRuns', 'listWorkers', 'listTasks']) {
    const snapshot = await snapshotOf(loadDemo(), {}, { [method]: fail });
    assert.deepEqual(snapshot.orca, { available: false, worktrees: 0, workers: 0, liveWorkers: 0 }, method);
    assert.deepEqual(codesOf(snapshot), ['orca_unavailable'], method);
    assert.deepEqual(snapshot.issues, golden.issues.map((issue) => ({ ...issue, inFlight: false, orcaSession: null })), method);
    assert.deepEqual([snapshot.edges, snapshot.dag], [golden.edges, golden.dag], method);
  }
});

test('includeOrca: false makes no Orca calls and gives no warning', async () => {
  const orca = createFakeOrca(loadDemo());
  const snapshot = await fetchRoadmapSnapshot({ parent: PARENT, orca, now, includeOrca: false });
  for (const method of ['listWorktrees', 'listRuns', 'listWorkers', 'listTasks']) assert.deepEqual(callsOf(orca, method), []);
  assert.deepEqual([snapshot.orca.available, snapshot.warnings, snapshot.stats.inFlight], [false, [], 0]);
});

test('isWorkerLive truth table', () => {
  const table = [
    ['ready', 'in_progress', 'live', 'active', 'dispatched', true],
    ['succeeded', undefined, 'live', 'reclaimable', undefined, false],
    ['succeeded', undefined, 'live', 'retained', undefined, false],
    ['stopped', undefined, 'exited', 'released', undefined, false],
    ['ready', 'in_progress', 'live', 'active', 'completed', false],
    ['ready', 'succeeded', 'live', 'active', 'dispatched', false],
    ['ready', 'in_progress', 'live', 'active', undefined, true],
    ['ready', null, 'live', 'active', 'blocked', true],
    ['failed', 'in_progress', 'live', 'active', 'dispatched', false],
    ['ready', 'in_progress', 'live', 'retained', 'dispatched', false],
    ['ready', 'in_progress', 'exited', 'active', 'dispatched', false],
  ];
  for (const [state, outcome, liveness, terminalState, taskStatus, expected] of table) {
    const task = taskStatus && { status: taskStatus };
    assert.equal(isWorkerLive({ state, outcome, liveness, terminalState }, task), expected, [state, outcome, terminalState, taskStatus].join());
  }
});

test('a worker that just finished does not keep its issue in flight', async () => {
  const demo = loadDemo();
  setState(demo, 'DEMO-3', 'Done');
  demo.workers = { run_demo_a: [{ dispatchId: 'ctx_9', taskId: 'task_9', state: 'succeeded', liveness: 'live', terminalState: 'reclaimable', workspace: 'x' }] };
  demo.tasks = { run_demo_a: [{ id: 'task_9', status: 'completed', title: 'DEMO-4 spec' }] };
  const issue = issueOf(await snapshotOf(demo), 'DEMO-4');
  assert.deepEqual([issue.isReady, issue.inFlight, issue.orcaSession.workers.length], [true, false, 1]);
});

const worktree = (id, extra = {}) => ({ id, path: `/workspace/${id}`, branch: '', displayName: id, linkedLinearIssue: null, isArchived: false, ...extra });
const live = { state: 'ready', outcome: 'in_progress', liveness: 'live', terminalState: 'active' };

test('worktrees match by link, branch or name', () => {
  const matchedBy = (extra, keys = ['DEMO-3', 'DEMO-30', 'DEMO-31']) => (
    [...matchOrcaSessions(keys, { worktrees: [worktree('tree', extra)] })].map(([key, session]) => `${key}:${session.worktrees[0].matchedBy}`));
  assert.deepEqual(matchedBy({ linkedLinearIssue: 'demo-3' }), ['DEMO-3:linkedLinearIssue']);
  assert.deepEqual(matchedBy({ linkedLinearIssue: 'https://linear.app/demo/issue/DEMO-30/some-title' }), ['DEMO-30:linkedLinearIssue']);
  assert.deepEqual(matchedBy({ linkedLinearIssue: 'https://linear.app/demo/issue/DEMO-30' }), ['DEMO-30:linkedLinearIssue']);
  assert.deepEqual(matchedBy({ linkedLinearIssue: { identifier: 'DEMO-31', title: 'x' } }), ['DEMO-31:linkedLinearIssue']);
  assert.deepEqual(matchedBy({ linkedLinearIssue: { url: 'https://linear.app/demo/issue/DEMO-30/some-title' } }), ['DEMO-30:linkedLinearIssue']);
  assert.deepEqual(matchedBy({ linkedLinearIssue: { identifier: 'DEMO-31', url: 'https://linear.app/demo/issue/DEMO-30' } }), ['DEMO-31:linkedLinearIssue']);
  assert.deepEqual(matchedBy({ linkedLinearIssue: { title: 'DEMO-31' } }), []);
  assert.deepEqual(matchedBy({ branch: 'refs/heads/user/demo-3-foo' }), ['DEMO-3:branch']);
  assert.deepEqual(matchedBy({ branch: 'user/xdemo-3' }), []);
  assert.deepEqual(matchedBy({ displayName: 'DEMO-31 fix' }), ['DEMO-31:worktree']);
  assert.deepEqual(matchedBy({ path: '/workspace/DEMO-3/demo-30-ui/' }), ['DEMO-30:worktree']);
  assert.deepEqual(matchedBy({ branch: 'user/demo-3-foo', isArchived: true }), []);
});

test('workers match by task title, one title can name several issues', () => {
  const sessions = matchOrcaSessions(['DEMO-1', 'DEMO-2', 'DEMO-3'], {
    workers: [{ dispatchId: 'c1', taskId: 't1', runId: 'r1', workspace: 'elsewhere', ...live }],
    tasks: [{ id: 't1', status: 'dispatched', title: 'Finish DEMO-1 and demo-2' }],
  });
  assert.deepEqual([...sessions.keys()], ['DEMO-1', 'DEMO-2']);
  assert.deepEqual([sessions.get('DEMO-1').live, sessions.get('DEMO-1').matchedBy, sessions.get('DEMO-1').worktrees], [true, ['task'], []]);
});

test('a worker inherits its worktree only when its title names no issue', () => {
  const match = (title, options = {}) => {
    const session = matchOrcaSessions(['DEMO-12', 'DEMO-13'], {
      worktrees: [worktree('tree', { branch: 'refs/heads/dev/demo-12-x' })],
      workers: [{ dispatchId: 'c1', taskId: 't1', workspace: 'tree', ...live }],
      tasks: title === null ? [] : [{ id: 't1', status: 'dispatched', title }],
      ...options,
    }).get('DEMO-12');
    return session.workers.map(({ matchedBy }) => matchedBy);
  };
  assert.deepEqual(match('Fix UTF-8 with gemini-4-neon'), ['worktree']);
  assert.deepEqual(match(null), ['worktree']);
  assert.deepEqual(match('DEMO-99 cleanup'), []);
  assert.deepEqual(match('OPS-1 cleanup', { teamKeys: ['OPS'] }), []);
  assert.deepEqual(match('OPS-1 cleanup'), ['worktree']);
});

test('inFlight follows live workers only', async () => {
  const demo = loadDemo();
  demo.worktrees.push(worktree('demo-4-work'));
  const snapshot = await snapshotOf(demo);
  assert.deepEqual(issueOf(snapshot, 'DEMO-4').orcaSession.matchedBy, ['worktree']);
  assert.deepEqual(snapshot.issues.filter(({ inFlight }) => inFlight).map(({ identifier }) => identifier), ['DEMO-3']);
  assert.equal(snapshot.stats.inFlight, 1);
});

// --- derived fields ---------------------------------------------------------------------------

test('a settled proposal becomes an ordinary issue', async () => {
  const settle = async (state) => {
    const demo = loadDemo();
    setState(demo, 'DEMO-8', state);
    const snapshot = await snapshotOf(demo);
    return { snapshot, issue: issueOf(snapshot, 'DEMO-8') };
  };
  const before = readGolden().stats.progress;
  const done = await settle('Done');
  assert.deepEqual([done.issue.tentative, done.issue.keyLabel, done.issue.phase], [false, 'DEMO-8 / L1', 'done']);
  assert.deepEqual([done.snapshot.dag.tentativeCol, done.issue.col], [null, 3]);
  assert.deepEqual(done.snapshot.stats.progress, { done: before.done + 1, total: before.total + 1, percent: 16 });

  const canceled = await settle('Canceled');
  assert.deepEqual([canceled.issue.tentative, canceled.issue.tone], [false, 'canceled']);
  assert.equal(canceled.snapshot.stats.progress.total, before.total);
});

test('issues without usable meta are still shown', async () => {
  const demo = loadDemo();
  addIssue(demo, 'DEMO-20', { description: null });
  addIssue(demo, 'DEMO-21', { description: '', state: 'In Progress' });
  addIssue(demo, 'DEMO-22', { description: block('lane: API 서버', 'summary: "broken', 'soft_deps: [nope, DEMO-3]', 'phase: verifying') });
  const snapshot = await snapshotOf(demo);
  const [empty, started, broken] = ['DEMO-20', 'DEMO-21', 'DEMO-22'].map((key) => issueOf(snapshot, key));
  assert.deepEqual([empty.lane, empty.phase, empty.keyLabel, empty.summary, empty.description], ['미분류', 'backlog', 'DEMO-20', 'Title of DEMO-20', null]);
  assert.deepEqual([started.lane, started.phase, started.isReady], ['미분류', 'implementing', false]);
  assert.deepEqual([broken.lane, broken.deps.soft], ['API 서버', ['DEMO-3']]);
  assert.deepEqual(snapshot.lanes.at(-1).issues, ['DEMO-20', 'DEMO-21']);
  assert.deepEqual(snapshot.warnings.map(({ code, issues }) => [code, issues[0]]), [
    ['invalid_soft_dep', 'DEMO-22'], ['meta_parse_error', 'DEMO-22'], ['phase_state_mismatch', 'DEMO-22'],
    ['meta_missing', 'DEMO-20'], ['meta_missing', 'DEMO-21'],
  ]);
});

test('text inside a code fence cannot set meta', async () => {
  const demo = loadDemo();
  findIssue(demo, 'DEMO-4').description = `\`\`\`\`\n${block('lane: 웹 화면', 'code: EVIL', 'tentative: true')}\n\`\`\`\``;
  const issue = issueOf(await snapshotOf(demo), 'DEMO-4');
  assert.deepEqual([issue.code, issue.tentative, issue.lane, issue.meta], [null, false, '미분류', {}]);
});

test('without descriptions the derived fields are still there', async () => {
  const snapshot = await snapshotOf(loadDemo(), { includeDescriptions: false });
  const golden = readGolden();
  assert.equal(snapshot.roadmap.description, null);
  assert.deepEqual(snapshot.issues, golden.issues.map((issue) => ({ ...issue, description: null })));
  assert.deepEqual(snapshot.stats.ac, { total: 12, checked: 2, percent: 16 });

  const demo = loadDemo();
  for (const issue of demo.issues) issue.description = '';
  assert.deepEqual((await snapshotOf(demo)).stats.ac, { total: 0, checked: 0, percent: 0 });
});

// --- outside the scope ------------------------------------------------------------------------

test('outside blockers are read once and decide readiness by their state', async () => {
  const demo = loadDemo();
  addIssue(demo, 'OTHER-1', { parent: null, state: 'Done' });
  addIssue(demo, 'DEMO-20');
  addIssue(demo, 'DEMO-21');
  relate(demo, 'DEMO-20', 'blocked-by', 'OTHER-1');
  relate(demo, 'DEMO-21', 'blocked-by', 'OTHER-1');
  relate(demo, 'DEMO-21', 'blocked-by', 'GONE-1');
  relate(demo, 'DEMO-20', 'blocks', 'LATER-1');
  const orca = createFakeOrca(demo);
  const snapshot = await fetchRoadmapSnapshot({ parent: PARENT, orca, now });
  assert.equal(callsOf(orca, 'getIssue').filter(([key]) => key === 'OTHER-1').length, 1);
  assert.equal(callsOf(orca, 'getIssue').filter(([key]) => key === 'LATER-1').length, 0, 'only blockers matter');
  assert.deepEqual(snapshot.dag.ready, ['DEMO-20']);
  assert.deepEqual(snapshot.externalIssues.map(({ identifier, title, status, state }) => [identifier, title, status, state?.name ?? null]), [
    ['GONE-1', 'Title of GONE-1', 'unknown', null], ['OTHER-1', 'Title of OTHER-1', 'done', 'Done'],
  ]);
  assert.ok(codesOf(snapshot).includes('external_dep_unresolved'));
});

test('a blocker that was already loaded is not read again', async () => {
  const demo = loadDemo();
  relate(demo, 'DEMO-3', 'blocked-by', PARENT);
  const orca = createFakeOrca(demo);
  const snapshot = await fetchRoadmapSnapshot({ parent: PARENT, orca, now });
  assert.equal(callsOf(orca, 'getIssue').filter(([key]) => key === PARENT).length, 1);
  assert.deepEqual(snapshot.externalIssues.map(({ identifier, status }) => [identifier, status]), [[PARENT, 'active']]);
});

test('identifiers that are not issue keys never reach the CLI', async () => {
  const demo = loadDemo();
  const hostile = '--workspace evil';
  demo.relations['DEMO-3'].push({ id: 'x', type: 'blocks', direction: 'inbound', relationship: 'blockedBy', relatedIssue: { identifier: hostile } });
  demo.issues.push({ ...findIssue(demo, 'DEMO-4'), identifier: hostile });
  demo.children[PARENT].push(hostile);
  const orca = createFakeOrca(demo);
  const snapshot = await fetchRoadmapSnapshot({ parent: PARENT, orca, now });
  assert.equal(JSON.stringify(orca.calls).includes('evil'), false);
  assert.equal(JSON.stringify(snapshot.edges).includes('evil'), false);
  assert.deepEqual(codesOf(snapshot), ['relation_inconsistent', 'relations_unavailable']);
  assert.equal(snapshot.issues.length, 6);
});

test('more than maxIssues keeps the most recently updated ones', async () => {
  const snapshot = await snapshotOf(loadDemo(), { maxIssues: 2 });
  assert.deepEqual(snapshot.issues.map(({ identifier }) => identifier), ['DEMO-7', 'DEMO-8']);
  assert.ok(codesOf(snapshot).includes('issues_truncated'));
  assert.deepEqual(snapshot.externalIssues.map(({ identifier, status }) => [identifier, status]),
    [['DEMO-4', 'todo'], ['DEMO-5', 'todo'], ['DEMO-6', 'todo']]);
  const cut = await snapshotOf(loadDemo(), {}, { listIssues: (options, original) => ({ ...original(options), truncated: true }) });
  assert.deepEqual(codesOf(cut), ['issues_truncated']);
});

test('an issue without a usable date counts as the oldest', async () => {
  for (const updatedAt of [undefined, null, 'not a date']) {
    const demo = loadDemo();
    findIssue(demo, 'DEMO-3').updatedAt = updatedAt;
    const snapshot = await snapshotOf(demo, { maxIssues: 5 });
    assert.deepEqual(snapshot.issues.map(({ identifier }) => identifier), ['DEMO-4', 'DEMO-5', 'DEMO-6', 'DEMO-7', 'DEMO-8']);
  }
});

// --- scopes -----------------------------------------------------------------------------------

function withSecondTeam(demo, workspaceId = 'second-workspace') {
  demo.teams.push({ id: 'team-2', key: 'OPS', name: 'Ops', url: null, workspace: { id: workspaceId, name: 'second' } });
  return demo;
}

test('team view separates roadmaps from cards', async () => {
  const demo = loadDemo();
  addIssue(demo, 'DEMO-20', { parent: null, description: 'no meta' });
  const orca = createFakeOrca(demo);
  const snapshot = await fetchRoadmapSnapshot({ team: 'demo', orca, now });
  assertContract(snapshot);
  assert.deepEqual(snapshot.issues.map(({ identifier }) => identifier), [...CHILDREN, 'DEMO-20']);
  assert.deepEqual(snapshot.issues.map(({ parent }) => parent), [...CHILDREN.map(() => PARENT), null]);
  assert.deepEqual(snapshot.roadmaps.map((roadmap) => Object.keys(roadmap).sort()), [KEYS.roadmap.split(' ').filter((key) => key !== 'description').sort()]);
  assert.equal(snapshot.roadmap, null);
  assert.equal(issueOf(snapshot, 'DEMO-20').lane, '미분류');
  assert.deepEqual(snapshot.lanes.map(({ name }) => name), [...readGolden().roadmap.lanes, '미분류']);
  assert.deepEqual(snapshot.scope, { ...readGolden().scope, kind: 'team', parent: null });
  assert.deepEqual(callsOf(orca, 'listIssues'), [[{ team: 'DEMO', ...W }], [{ parentId: PARENT, ...W }]]);
});

test('without any scope the only team is shown', async () => {
  const snapshot = await fetchRoadmapSnapshot({ orca: createFakeOrca(loadDemo()), now });
  assert.deepEqual([snapshot.scope.kind, snapshot.scope.team.key], ['team', 'DEMO']);
});

test('project view lists by project', async () => {
  const demo = loadDemo();
  const project = { id: 'project-1', name: 'Library' };
  demo.projects = [{ ...project, url: null }, { id: 'project-2', name: 'Empty' }];
  for (const key of [PARENT, 'DEMO-3', 'DEMO-4']) findIssue(demo, key).project = project;
  const orca = createFakeOrca(demo);
  const snapshot = await fetchRoadmapSnapshot({ project: 'Library', orca, now });
  assertContract(snapshot);
  assert.deepEqual(callsOf(orca, 'listIssues')[0], [{ project: 'Library', ...W }]);
  assert.deepEqual([snapshot.scope.kind, snapshot.scope.project, snapshot.scope.parent], ['project', project, null]);
  assert.deepEqual(snapshot.issues.map(({ identifier }) => identifier), ['DEMO-3', 'DEMO-4']);
  assert.equal(snapshot.states.length, 7);

  const empty = await fetchRoadmapSnapshot({ project: 'Empty', orca: createFakeOrca(demo), now });
  assert.deepEqual([empty.issues, empty.scope.project.id], [[], 'project-2']);
  assert.equal((await rejection(fetchRoadmapSnapshot({ project: 'Missing', orca: createFakeOrca(demo), now }))).code, 'not_found');
});

test('a scope that cannot be decided is refused', async () => {
  const codeOf = async (demo, options) => {
    const error = await rejection(fetchRoadmapSnapshot({ ...options, orca: createFakeOrca(demo), now }));
    assert.ok(error instanceof RoadmapError);
    return error.code;
  };
  assert.equal(await codeOf(withSecondTeam(loadDemo()), {}), 'scope_required');
  assert.equal(await codeOf(withSecondTeam(loadDemo()), { project: 'Library' }), 'ambiguous_workspace');
  assert.equal(await codeOf(loadDemo(), { team: 'NOPE' }), 'not_found');
  assert.equal(await codeOf(loadDemo(), { parent: 'NOPE-1' }), 'not_found');
  assert.equal(await codeOf({ ...loadDemo(), teams: [] }, {}), 'not_found');
  const twins = loadDemo();
  twins.teams.push({ ...twins.teams[0], id: 'twin', workspace: { id: 'second-workspace', name: 'second' } });
  assert.equal(await codeOf(twins, { parent: PARENT }), 'ambiguous_workspace');
});

test('the team only picks the workspace of a parent view', async () => {
  const orca = createFakeOrca(withSecondTeam(loadDemo()));
  const snapshot = await fetchRoadmapSnapshot({ parent: PARENT, team: 'DEMO', orca, now });
  assert.deepEqual(snapshot, readGolden());
});

test('a parent given as UUID finds its own team states', async () => {
  const demo = loadDemo();
  const { id } = findIssue(demo, PARENT);
  const orca = createFakeOrca(demo, {
    getIssue: (key, options, original) => original(key === id ? PARENT : key, options),
    listIssues: (options, original) => original({ ...options, parentId: PARENT }),
  });
  const snapshot = await fetchRoadmapSnapshot({ parent: id, workspace: WORKSPACE_ID, orca, now });
  assert.deepEqual(snapshot, readGolden());
});

// --- assemble and overview --------------------------------------------------------------------

test('assembleSnapshot works on bare sample data', () => {
  const demo = loadDemo();
  const snapshot = assembleSnapshot({
    source: 'sample', generatedAt: NOW.toISOString(), scope: { kind: 'parent', workspace: null, team: null, parent: PARENT, project: null },
    roadmapIssue: findIssue(demo, PARENT),
    issues: CHILDREN.map((key) => ({ ...findIssue(demo, key), relations: demo.relations[key] })),
    states: demo.states, worktrees: [], workers: [], tasks: [],
  });
  assertContract(snapshot);
  assert.deepEqual([snapshot.source, snapshot.orca.available, snapshot.warnings], ['sample', true, []]);
  assert.deepEqual(snapshot.dag, readGolden().dag);
});

test('statusFromStateType maps every Linear state type', () => {
  const types = ['completed', 'canceled', 'duplicate', 'started', 'unstarted', 'backlog', 'triage', undefined];
  assert.deepEqual(types.map(statusFromStateType), ['done', 'canceled', 'canceled', 'active', 'todo', 'todo', 'todo', 'todo']);
});

test('the overview summarizes every roadmap without reading relations', async () => {
  const demo = loadDemo();
  setState(demo, 'DEMO-3', 'Done');
  setState(demo, 'DEMO-4', 'Canceled');
  demo.projects = [{ id: 'project-1', name: 'Library' }];
  const orca = createFakeOrca(demo);
  const overview = await fetchWorkspaceOverview({ orca, now });
  assert.deepEqual(overview, {
    schemaVersion: 1,
    generatedAt: NOW.toISOString(),
    workspaces: [{ id: WORKSPACE_ID, name: 'demo-workspace' }],
    teams: [{
      id: demo.teams[0].id, key: 'DEMO', name: 'Demo Team', url: demo.teams[0].url, workspaceId: WORKSPACE_ID, issueCount: 7, roadmapCount: 1,
    }],
    projects: [{ id: 'project-1', name: 'Library', url: null, workspaceId: null }],
    roadmaps: [{
      identifier: PARENT, title: '도서관 대출 시스템 v2', url: findIssue(demo, PARENT).url, teamKey: 'DEMO', workspaceId: WORKSPACE_ID,
      status: 'active', summary: readGolden().roadmap.summary, lanes: readGolden().roadmap.lanes, repo: 'demo-library',
      counts: { total: 6, done: 1, active: 0, todo: 4, canceled: 1 },
      // Six children minus one canceled and one tentative leaves four, one of them done.
      progressPercent: 25,
      updatedAt: findIssue(demo, PARENT).updatedAt,
    }],
    orca: {
      available: true, repos: [{ id: 'repo-demo', displayName: 'demo-library', path: '/workspace/demo-library', kind: 'git' }],
      worktrees: 2, liveWorkers: 1, bots: ['DemoBot'],
    },
    warnings: [],
  });
  assert.deepEqual(callsOf(orca, 'getIssue'), []);
  assert.deepEqual(callsOf(orca, 'listIssues'), [[{ team: 'DEMO', ...W }], [{ parentId: PARENT, ...W }]]);
});

test('the overview survives missing Orca and project data', async () => {
  const fail = () => { throw new FakeOrcaError('runtime_unavailable'); };
  for (const method of ['listBots', 'listRepos', 'listWorktrees', 'listRuns']) {
    const overview = await fetchWorkspaceOverview({ orca: createFakeOrca(loadDemo(), { [method]: fail, listProjects: fail }), now });
    assert.deepEqual([overview.orca.available, overview.orca.bots, overview.projects], [false, [], []], method);
    assert.deepEqual(overview.warnings.map(({ code }) => code), ['orca_unavailable'], method);
    assert.equal(overview.roadmaps.length, 1);
  }
  await assert.rejects(fetchWorkspaceOverview({ orca: createFakeOrca(loadDemo(), { listIssues: fail }), now }), { code: 'runtime_unavailable' });

  const manyRuns = { ...loadDemo(), runs: Array.from({ length: 11 }, (_, index) => ({ id: `run_${index}`, legacy: false })) };
  const partial = await fetchWorkspaceOverview({ orca: createFakeOrca(manyRuns, { listBots: fail }), now });
  assert.deepEqual(partial.warnings.map(({ code }) => code), ['orca_unavailable', 'runs_truncated'], 'one failure does not hide another note');
});
