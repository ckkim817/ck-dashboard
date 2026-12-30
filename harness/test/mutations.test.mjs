import assert from 'node:assert/strict';
import test from 'node:test';

import { addDependency, createIssue, createRoadmap, removeDependency, setMeta } from '../lib/mutations.mjs';
import { extractAcceptanceCriteria, parseRoadmapMeta } from '../lib/roadmap-meta.mjs';
import { RoadmapError } from '../lib/sync.mjs';
import {
  FakeOrcaError, PARENT, addIssue, callsOf, createFakeOrca, findIssue, loadDemo, relate, unrelate,
} from '../test-support/demo.mjs';

const WRITES = ['saveIssue', 'addRelation', 'removeRelation', 'setStatus', 'addComment'];
const writesOf = (orca) => orca.calls.filter(([method]) => WRITES.includes(method));
const rejection = (promise) => promise.then(() => assert.fail('expected a rejection'), (error) => error);
const metaOf = (body) => parseRoadmapMeta(body).meta;
const block = (...lines) => ['```roadmap-meta', ...lines, '```'].join('\n');

/** Asserts a refusal: the right RoadmapError and not a single write. */
async function assertRefused(orca, promise, code) {
  const error = await rejection(promise);
  assert.ok(error instanceof RoadmapError, error.stack);
  assert.equal(error.code, code);
  assert.deepEqual(writesOf(orca), []);
  return error;
}

// --- create -----------------------------------------------------------------------------------

test('createRoadmap saves a roadmap body in the team', async () => {
  for (const wrap of [(issue) => ({ issue }), (issue) => issue]) {
    const orca = createFakeOrca(loadDemo(), { saveIssue: () => wrap({ identifier: 'DEMO-9', url: 'https://linear.app/demo/issue/DEMO-9' }) });
    const result = await createRoadmap({
      orca, workspace: 'W', team: 'DEMO', title: 'New plan', lanes: ['A', 'B'], repo: 'demo-library', summary: 'Short',
    });
    assert.deepEqual(result, { identifier: 'DEMO-9', url: 'https://linear.app/demo/issue/DEMO-9' });
    const [[saved]] = callsOf(orca, 'saveIssue');
    assert.deepEqual([saved.team, saved.title, saved.workspace, saved.id], ['DEMO', 'New plan', 'W', undefined]);
    assert.deepEqual(metaOf(saved.body), { roadmap: true, lanes: ['A', 'B'], repo: 'demo-library', summary: 'Short' });
    assert.match(saved.body, /## Roadmap Overview\n\nShort\n/);
  }
});

test('createRoadmap without a team uses the only one', async () => {
  const orca = createFakeOrca(loadDemo());
  await createRoadmap({ orca, title: 'New plan' });
  assert.equal(callsOf(orca, 'saveIssue')[0][0].team, 'DEMO');

  const two = loadDemo();
  two.teams.push({ id: 't2', key: 'OPS', workspace: two.teams[0].workspace });
  const undecided = createFakeOrca(two);
  await assertRefused(undecided, createRoadmap({ orca: undecided, title: 'New plan' }), 'scope_required');
  await assertRefused(undecided, createRoadmap({ orca: undecided, team: 'DEMO', title: ' ' }), 'invalid_argument');
});

test('createIssue fills the template, sets the parent and adds relations', async () => {
  const demo = loadDemo();
  const orca = createFakeOrca(demo);
  const warnings = [];
  const result = await createIssue({
    orca, workspace: 'W', parent: 'demo-2', title: 'Extra', meta: { lane: 'API 서버', code: 'H6', tentative: true }, state: 'Todo',
    blockedBy: ['demo-3', 'DEMO-3'], blocks: ['DEMO-7'], softDeps: ['DEMO-8'], onWarning: (message) => warnings.push(message),
  });
  assert.equal(result.identifier, 'DEMO-9');
  const [[saved]] = callsOf(orca, 'saveIssue');
  assert.deepEqual([saved.team, saved.title, saved.parentId, saved.state, saved.workspace], ['DEMO', 'Extra', PARENT, 'Todo', 'W']);
  assert.equal(saved.body.match(/^## \d\. /gm).length, 4);
  assert.equal(extractAcceptanceCriteria(saved.body).total, 2);
  assert.deepEqual(metaOf(saved.body), { lane: 'API 서버', code: 'H6', tentative: true, soft_deps: ['DEMO-8'] });
  assert.deepEqual(callsOf(orca, 'addRelation'), [
    ['DEMO-9', 'DEMO-3', 'blocked-by', { workspace: 'W' }], ['DEMO-9', 'DEMO-7', 'blocks', { workspace: 'W' }],
  ]);
  assert.deepEqual(warnings, []);
});

test('createIssue keeps a given body and warns about an unknown lane', async () => {
  const orca = createFakeOrca(loadDemo());
  const warnings = [];
  const body = `# Mine\n\n${block('custom: 1', 'softDeps: [DEMO-3]')}\n\ntail`;
  await createIssue({
    orca, parent: PARENT, title: 'Extra', body, meta: { lane: 'Nowhere', softDeps: ['DEMO-4'] }, softDeps: ['DEMO-5'],
    onWarning: (message) => warnings.push(message),
  });
  assert.equal(callsOf(orca, 'saveIssue')[0][0].body, `# Mine\n\n${block('custom: 1', 'softDeps: [DEMO-4, DEMO-5]', 'lane: Nowhere')}\n\ntail`);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Nowhere/);
});

test('createIssue reports relations that failed after the issue was created', async () => {
  const orca = createFakeOrca(loadDemo(), {
    addRelation: (id, other, type, options, original) => {
      if (other === 'DEMO-4') throw new FakeOrcaError('linear_network_error');
      return original(id, other, type);
    },
  });
  const error = await rejection(createIssue({ orca, parent: PARENT, title: 'Extra', blockedBy: ['DEMO-3', 'DEMO-4'], blocks: ['DEMO-7'] }));
  assert.equal(error.code, 'partial_failure');
  assert.equal(error.data.created.identifier, 'DEMO-9');
  assert.deepEqual(error.data.failed.map(({ kind, other, code }) => [kind, other, code]), [['blocked-by', 'DEMO-4', 'linear_network_error']]);
  assert.equal(callsOf(orca, 'addRelation').length, 3, 'the other relations are still tried');
});

test('createIssue refuses bad input before writing', async () => {
  const orca = createFakeOrca(loadDemo());
  const create = (options) => createIssue({ orca, parent: PARENT, title: 'Extra', ...options });
  await assertRefused(orca, create({ blockedBy: ['DEMO-3'], blocks: ['demo-3'] }), 'invalid_argument');
  await assertRefused(orca, create({ parent: '--json' }), 'invalid_argument');
  await assertRefused(orca, create({ softDeps: ['nope'] }), 'invalid_argument');
  await assertRefused(orca, create({ title: undefined }), 'invalid_argument');
  await assertRefused(orca, create({ meta: { complexity: 'huge' } }), 'invalid_meta_value');
});

// --- setMeta ----------------------------------------------------------------------------------

test('setMeta changes only the meta block', async () => {
  const demo = loadDemo();
  const before = findIssue(demo, 'DEMO-3').description;
  const orca = createFakeOrca(demo);
  const result = await setMeta({ orca, workspace: 'W', id: 'demo-3', patch: { domain: 'infra', order: 3 } });
  const [[saved]] = callsOf(orca, 'saveIssue');
  assert.deepEqual(Object.keys(saved).sort(), ['body', 'id', 'workspace']);
  assert.equal(saved.body, before.replace('domain: backend', 'domain: infra').replace(/```\n$/, 'order: 3\n```\n'));
  assert.deepEqual([result.identifier, result.changed, result.meta.domain, result.meta.order], ['DEMO-3', true, 'infra', 3]);
  assert.deepEqual(callsOf(orca, 'getIssue'), [['DEMO-3', { workspace: 'W' }], ['DEMO-3', { workspace: 'W' }]]);
});

test('setMeta writes nothing when nothing changes or a value is wrong', async () => {
  const orca = createFakeOrca(loadDemo());
  const same = await setMeta({ orca, id: 'DEMO-3', patch: { domain: 'backend', absent: null } });
  assert.deepEqual([same.changed, same.meta.code], [false, 'H1']);
  assert.deepEqual(writesOf(orca), []);
  const error = await assertRefused(orca, setMeta({ orca, id: 'DEMO-3', patch: { complexity: 'huge', tentative: 'yes' } }), 'invalid_meta_value');
  assert.deepEqual(error.data.errors.map(({ key }) => key), ['complexity', 'tentative']);
  await assertRefused(orca, setMeta({ orca, id: 'nope', patch: { lane: 'A' } }), 'invalid_argument');
});

test('setMeta keeps the badge in step with the phase', async () => {
  const metaAfter = async (id, patch) => (await setMeta({ orca: createFakeOrca(loadDemo()), id, patch })).meta;
  assert.equal((await metaAfter('DEMO-3', { phase: 'implementing' })).badge, '구현 중');
  assert.equal((await metaAfter('DEMO-3', { phase: 'implementing', badge: 'Mine' })).badge, 'Mine');
  const removed = await metaAfter('DEMO-3', { phase: 'implementing', badge: null });
  assert.deepEqual([removed.phase, Object.hasOwn(removed, 'badge')], ['implementing', false]);
  assert.equal(Object.hasOwn(await metaAfter('DEMO-7', { phase: 'implementing' }), 'badge'), false);
  assert.equal((await metaAfter('DEMO-3', { domain: 'infra' })).badge, 'spec 리뷰');
  assert.equal((await metaAfter('DEMO-3', { phase: null })).badge, '구현 중', 'without a phase the Linear state decides');
});

test('setMeta verifies what was stored', async () => {
  const stored = (transform) => createFakeOrca(loadDemo(), {
    saveIssue: (options, original) => original({ ...options, body: transform(options.body) }),
  });
  const normalized = await setMeta({ orca: stored((body) => body.replaceAll('\n- [', '\n* [').trimEnd()), id: 'DEMO-3', patch: { domain: 'infra' } });
  assert.equal(normalized.changed, true);
  for (const transform of [() => 'block lost', (body) => body.replace('domain: infra', 'domain: other')]) {
    const error = await rejection(setMeta({ orca: stored(transform), id: 'DEMO-3', patch: { domain: 'infra' } }));
    assert.equal(error.code, 'meta_verify_failed');
  }
});

test('an unconfirmed meta write is settled by reading it back', async () => {
  const unconfirmed = (landed) => createFakeOrca(loadDemo(), {
    saveIssue: (options, original) => {
      if (landed) original(options);
      throw new FakeOrcaError('linear_write_unconfirmed');
    },
  });
  const landed = unconfirmed(true);
  const result = await setMeta({ orca: landed, id: 'DEMO-3', patch: { domain: 'infra' } });
  assert.deepEqual([result.changed, result.meta.domain], [true, 'infra']);
  assert.equal(callsOf(landed, 'getIssue').length, 2, 'one read before the write, one after');
  const error = await rejection(setMeta({ orca: unconfirmed(false), id: 'DEMO-3', patch: { domain: 'infra' } }));
  assert.equal(error.code, 'linear_write_unconfirmed');
});

// --- addDependency ----------------------------------------------------------------------------

test('addDependency adds the relation as asked', async () => {
  const demo = loadDemo();
  addIssue(demo, 'DEMO-20');
  for (const [id, kind, other] of [['demo-20', 'blocked-by', 'DEMO-7'], ['DEMO-20', 'blocks', 'DEMO-8'], ['DEMO-20', 'related', 'DEMO-3']]) {
    const orca = createFakeOrca(demo);
    assert.deepEqual(await addDependency({ orca, workspace: 'W', id, kind, other }), { changed: true });
    assert.deepEqual(callsOf(orca, 'addRelation'), [['DEMO-20', other, kind, { workspace: 'W' }]]);
  }
});

test('addDependency leaves existing relations and itself alone', async () => {
  const orca = createFakeOrca(loadDemo());
  for (const [id, kind, other] of [['DEMO-5', 'blocked-by', 'DEMO-3'], ['DEMO-3', 'blocks', 'DEMO-5'], ['DEMO-8', 'related', 'DEMO-7']]) {
    assert.deepEqual(await addDependency({ orca, id, kind, other }), { changed: false });
  }
  assert.deepEqual(writesOf(orca), []);
  for (const kind of ['blocked-by', 'blocks', 'related', 'soft']) {
    await assertRefused(orca, addDependency({ orca, id: 'DEMO-3', kind, other: 'demo-3' }), 'invalid_argument');
  }
  await assertRefused(orca, addDependency({ orca, id: 'DEMO-3', kind: 'sideways', other: 'DEMO-4' }), 'invalid_argument');
  await assertRefused(orca, addDependency({ orca, id: 'DEMO-3', kind: 'blocks', other: '--force' }), 'invalid_argument');
});

test('addDependency refuses direct and transitive cycles unless forced', async () => {
  const cases = [
    [{ id: 'DEMO-3', kind: 'blocked-by', other: 'DEMO-4' }, ['DEMO-3', 'DEMO-4']],
    [{ id: 'DEMO-4', kind: 'blocks', other: 'DEMO-3' }, ['DEMO-3', 'DEMO-4']],
    [{ id: 'DEMO-3', kind: 'blocked-by', other: 'DEMO-20' }, ['DEMO-3', 'DEMO-4', 'DEMO-7', 'DEMO-20']],
    [{ id: 'DEMO-20', kind: 'blocks', other: 'DEMO-3' }, ['DEMO-3', 'DEMO-4', 'DEMO-7', 'DEMO-20']],
  ];
  for (const [dependency, path] of cases) {
    const demo = loadDemo();
    addIssue(demo, 'DEMO-20');
    relate(demo, 'DEMO-7', 'blocks', 'DEMO-20');
    const orca = createFakeOrca(demo);
    const error = await assertRefused(orca, addDependency({ orca, ...dependency }), 'would_create_cycle');
    assert.deepEqual(error.data.path, path);
    assert.deepEqual(await addDependency({ orca, ...dependency, force: true }), { changed: true });
    assert.equal(callsOf(orca, 'addRelation').length, 1);
  }
});

test('addDependency stops when a cycle cannot be ruled out', async () => {
  const dependency = { id: 'DEMO-3', kind: 'blocked-by', other: 'DEMO-20' };
  const setups = {
    'an issue cannot be read': (demo) => createFakeOrca(demo, {
      getIssue: (id, options, original) => {
        if (id === 'DEMO-5') throw new FakeOrcaError('linear_network_error');
        return original(id, options);
      },
    }),
    'relations are cut off': (demo) => {
      demo.truncatedRelations.push('DEMO-5');
      return createFakeOrca(demo);
    },
    'the walk gets too long': (demo) => {
      for (let i = 100; i < 310; i += 1) relate(demo, 'DEMO-3', 'blocks', `DEMO-${i}`);
      return createFakeOrca(demo);
    },
  };
  for (const [name, setup] of Object.entries(setups)) {
    const demo = loadDemo();
    addIssue(demo, 'DEMO-20');
    const orca = setup(demo);
    await assertRefused(orca, addDependency({ orca, ...dependency }), 'cycle_check_incomplete');
    assert.deepEqual(await addDependency({ orca, ...dependency, force: true }), { changed: true }, name);
  }
});

test('an unconfirmed relation is settled by reading it back', async () => {
  const demo = loadDemo();
  addIssue(demo, 'DEMO-20');
  const dependency = { id: 'DEMO-20', kind: 'blocked-by', other: 'DEMO-7' };
  const lost = createFakeOrca(demo, { addRelation: () => { throw new FakeOrcaError('linear_write_unconfirmed'); } });
  assert.equal((await rejection(addDependency({ orca: lost, ...dependency }))).code, 'linear_write_unconfirmed');
  const landed = createFakeOrca(demo, {
    addRelation: (id, other, type) => {
      relate(demo, id, type, other);
      throw new FakeOrcaError('linear_write_unconfirmed');
    },
  });
  assert.deepEqual(await addDependency({ orca: landed, ...dependency }), { changed: true });
});

test('soft dependencies live in meta only', async () => {
  const demo = loadDemo();
  const orca = createFakeOrca(demo);
  const softDeps = () => metaOf(findIssue(demo, 'DEMO-8').description).soft_deps;
  assert.deepEqual(await addDependency({ orca, id: 'DEMO-8', kind: 'soft', other: 'demo-6' }), { changed: true });
  assert.deepEqual(softDeps(), ['DEMO-7', 'DEMO-6']);
  assert.deepEqual(await addDependency({ orca, id: 'DEMO-8', kind: 'soft', other: 'DEMO-6' }), { changed: false });
  assert.deepEqual(await removeDependency({ orca, id: 'DEMO-8', kind: 'soft', other: 'DEMO-3' }), { changed: false });
  assert.deepEqual(await removeDependency({ orca, id: 'DEMO-8', kind: 'soft', other: 'DEMO-7' }), { changed: true });
  assert.deepEqual(await removeDependency({ orca, id: 'DEMO-8', kind: 'soft', other: 'DEMO-6' }), { changed: true });
  assert.equal(softDeps(), undefined);
  assert.doesNotMatch(findIssue(demo, 'DEMO-8').description, /soft_deps/);
  assert.deepEqual(new Set(writesOf(orca).map(([method]) => method)), new Set(['saveIssue']));
  assert.equal(callsOf(orca, 'getIssue').some(([, options]) => options.relations), false);
});

// --- removeDependency -------------------------------------------------------------------------

test('removeDependency removes once and checks', async () => {
  const demo = loadDemo();
  const orca = createFakeOrca(demo);
  assert.deepEqual(await removeDependency({ orca, workspace: 'W', id: 'DEMO-5', kind: 'blocked-by', other: 'DEMO-3' }), { changed: true });
  assert.deepEqual(callsOf(orca, 'removeRelation'), [['DEMO-5', 'DEMO-3', 'blocked-by', { workspace: 'W' }]]);
  assert.deepEqual(await removeDependency({ orca, id: 'DEMO-5', kind: 'blocked-by', other: 'DEMO-3' }), { changed: false });
  assert.deepEqual(await removeDependency({ orca, id: 'DEMO-7', kind: 'related', other: 'DEMO-8' }), { changed: true });
  assert.deepEqual(await removeDependency({ orca, id: 'DEMO-7', kind: 'related', other: 'DEMO-8' }), { changed: false });
  assert.equal(callsOf(orca, 'removeRelation').length, 2);
});

test('removeDependency tries the other wording exactly once', async () => {
  const demo = loadDemo();
  const firstAttempts = { ignored: () => ({}), rejected: () => { throw new FakeOrcaError('linear_relation_not_found'); } };
  for (const [name, first] of Object.entries(firstAttempts)) {
    relate(demo, 'DEMO-3', 'blocks', 'DEMO-20');
    addIssue(demo, 'DEMO-20');
    const orca = createFakeOrca(demo, {
      removeRelation: (id, other, type) => {
        if (id === 'DEMO-20') return first();
        unrelate(demo, id, type, other);
        return {};
      },
    });
    assert.deepEqual(await removeDependency({ orca, id: 'DEMO-20', kind: 'blocked-by', other: 'DEMO-3' }), { changed: true }, name);
    assert.deepEqual(callsOf(orca, 'removeRelation').map(([id, other, type]) => [id, other, type]),
      [['DEMO-20', 'DEMO-3', 'blocked-by'], ['DEMO-3', 'DEMO-20', 'blocks']], name);
  }

  const stuck = createFakeOrca(demo, { removeRelation: () => ({}) });
  const error = await rejection(removeDependency({ orca: stuck, id: 'DEMO-3', kind: 'blocks', other: 'DEMO-4' }));
  assert.equal(error.code, 'dep_remove_failed');
  assert.equal(callsOf(stuck, 'removeRelation').length, 2);
});

test('removeDependency does not claim success on an incomplete list', async () => {
  const demo = loadDemo();
  demo.truncatedRelations.push('DEMO-8');
  const orca = createFakeOrca(demo);
  await assertRefused(orca, removeDependency({ orca, id: 'DEMO-8', kind: 'blocks', other: 'DEMO-3' }), 'dep_remove_failed');
});

// --- two changes at once ----------------------------------------------------------------------

/** Every order of `a` calls of A and `b` calls of B, such as ABBAAB. */
const ordersOf = (a, b) => (a + b === 0 ? [''] : [
  ...(a ? ordersOf(a - 1, b).map((rest) => `A${rest}`) : []), ...(b ? ordersOf(a, b - 1).map((rest) => `B${rest}`) : []),
]);

/** The locks of two processes, in memory: whoever asks first is first. */
function createLocks() {
  const last = {};
  return async (name) => {
    const before = last[name];
    const { promise, resolve } = Promise.withResolvers();
    last[name] = promise;
    await before;
    return { release: resolve };
  };
}

/**
 * Runs the changes A and B on one demo and returns `ok` or the error code of each. A letter of `order` starts its change if needed and lets
 * its next Orca call through. A change that waits for a lock, or is done, misses its turn. After `order` both run to their end.
 */
async function interleave(demo, order, changes) {
  const lockWrites = createLocks();
  const gates = {};
  const running = {};
  const results = {};
  const settle = () => new Promise((resolve) => { setImmediate(resolve); });
  const start = (name) => {
    const orca = createFakeOrca(demo);
    const gated = Object.entries(orca).filter(([, value]) => typeof value === 'function').map(([method, call]) => [method, async (...args) => {
      await new Promise((resolve) => { gates[name] = resolve; });
      return call(...args);
    }]);
    running[name] = changes[name]({ ...Object.fromEntries(gated), lockWrites })
      .then(() => 'ok', (error) => error.code ?? error.stack).then((result) => { results[name] = result; });
  };
  const turn = async (name) => {
    if (!running[name]) start(name);
    await settle();
    const pass = gates[name];
    delete gates[name];
    pass?.();
    await settle();
  };
  for (const name of order) await turn(name);
  for (let rest = 0; !(results.A && results.B); rest += 1) {
    assert.ok(rest < 20, `${order} does not end`);
    await turn('A');
    await turn('B');
  }
  return results;
}

test('two changes of the metadata of one issue at once both stay', async () => {
  const add = (other) => (orca) => addDependency({ orca, id: 'DEMO-20', kind: 'soft', other });
  const cases = [
    [{ A: (orca) => setMeta({ orca, id: 'DEMO-20', patch: { domain: 'infra' } }), B: (orca) => setMeta({ orca, id: 'DEMO-20', patch: { order: 3 } }) },
      ({ domain, order }) => domain === 'infra' && order === 3],
    [{ A: add('DEMO-3'), B: add('DEMO-4') }, ({ soft_deps: deps }) => [...deps].sort().join() === 'DEMO-3,DEMO-4'],
  ];
  // Each change reads, writes and reads back.
  assert.equal(ordersOf(3, 3).length, 20);
  for (const [changes, holdsBoth] of cases) {
    const bad = [];
    for (const order of ordersOf(3, 3)) {
      const demo = loadDemo();
      addIssue(demo, 'DEMO-20');
      const { A, B } = await interleave(demo, order, changes);
      if (A !== 'ok' || B !== 'ok' || !holdsBoth(metaOf(findIssue(demo, 'DEMO-20').description))) bad.push([order, A, B]);
    }
    assert.deepEqual(bad, []);
  }
});

test('two halves of a cycle at once: the second one is refused', async () => {
  const half = (id, kind, other, force) => (orca) => addDependency({ orca, id, kind, other, force });
  const isStored = (demo, from, to) => (demo.relations[from] ?? [])
    .some(({ relationship, relatedIssue }) => relationship === 'blocks' && relatedIssue.identifier === to);
  // `blocks` reads both issues and writes. `blocked-by` and `force` read one issue and write.
  const cases = [
    ['blocks', 3, 3, half('DEMO-20', 'blocks', 'DEMO-21'), half('DEMO-21', 'blocks', 'DEMO-20')],
    ['blocked-by', 2, 2, half('DEMO-20', 'blocked-by', 'DEMO-21'), half('DEMO-21', 'blocked-by', 'DEMO-20')],
    ['force', 2, 3, half('DEMO-20', 'blocks', 'DEMO-21', true), half('DEMO-21', 'blocks', 'DEMO-20')],
  ];
  for (const [title, a, b, A, B] of cases) {
    const bad = [];
    for (const order of ordersOf(a, b)) {
      const demo = loadDemo();
      addIssue(demo, 'DEMO-20');
      addIssue(demo, 'DEMO-21');
      const results = await interleave(demo, order, { A, B });
      const [first, second] = order[0] === 'A' ? ['A', 'B'] : ['B', 'A'];
      // Whoever forces a relation wants it even when it closes a cycle.
      const isForced = title === 'force' && second === 'A';
      const hasCycle = isStored(demo, 'DEMO-20', 'DEMO-21') && isStored(demo, 'DEMO-21', 'DEMO-20');
      if (results[first] !== 'ok' || results[second] !== (isForced ? 'ok' : 'would_create_cycle') || hasCycle !== isForced) bad.push([order, results]);
    }
    assert.deepEqual(bad, [], title);
  }
});

test('a wrong argument is refused before the change waits for a lock', async () => {
  const orca = Object.assign(createFakeOrca(loadDemo()), { lockWrites: () => assert.fail('asked for a lock') });
  const hard = { id: 'DEMO-3', kind: 'blocks', other: 'DEMO-4' };
  const soft = { ...hard, kind: 'soft' };
  await assertRefused(orca, setMeta({ orca, id: 'nope', patch: { order: 3 } }), 'invalid_argument');
  await assertRefused(orca, setMeta({ orca, id: 'DEMO-3', patch: { complexity: 'huge' } }), 'invalid_meta_value');
  for (const change of [addDependency, removeDependency]) {
    for (const wrong of [{ ...hard, kind: 'sideways' }, { ...hard, id: 'nope' }, { ...hard, other: 'demo-3' }, { ...soft, id: 'nope' }, { ...soft, other: 'nope' }]) {
      await assertRefused(orca, change({ orca, ...wrong }), 'invalid_argument');
    }
  }
  assert.deepEqual(orca.calls, []);
});
