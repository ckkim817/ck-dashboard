// Relations on disk. The real Orca client runs here, with the DEMO roadmap in place of its process, because that client is what makes records
// invalid. A write in this demo never moves `updatedAt`: that is the worst case, a list that is behind the relations.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createDashboardServer } from '../dashboard/server.mjs';
import { createOrcaClient } from '../lib/orca.mjs';
import { createRelationStore } from '../lib/relation-store.mjs';
import { fetchRoadmapSnapshot } from '../lib/sync.mjs';
import { runCli } from '../test-support/cli.mjs';
import {
  FakeOrcaError, NOW, PARENT, WORKSPACE_ID, createFakeOrca, findIssue, loadDemo, now, relate, unrelate,
} from '../test-support/demo.mjs';

const CHILDREN = ['DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6', 'DEMO-7', 'DEMO-8'];
const UUID = '00000000-0000-4000-8000-0000000000aa';
const LATER = '2026-01-19T09:00:00.000Z';
const NEW_EDGE = 'DEMO-8->DEMO-6:hard';
const hasNewEdge = (snapshot) => snapshot.edges.some(({ id }) => id === NEW_EDGE);

/**
 * One demo roadmap and one state folder. `hooks` run inside the fake process: `read(key)` once a relation read has its answer,
 * `landed()` once a write is in Linear but not answered yet, `starting()` just before that.
 */
function world(t, { state = 'state', overrides } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'relation-store-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ROADMAP_HARNESS_STATE_DIR: path.join(root, state), SLOT_LOCK_DIR: path.join(root, 'locks') };
  const demo = loadDemo();
  const fake = createFakeOrca(demo, overrides);
  const hooks = {};
  const reads = [];

  async function answer([group, command, ...rest]) {
    const flag = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
    const keyOf = (ref) => demo.issues.find(({ id }) => id === ref)?.identifier ?? ref.toUpperCase();
    if (group !== 'linear') {
      const [key, list] = { 'worktree list': ['worktrees', 'listWorktrees'], 'orchestration run-list': ['runs', 'listRuns'],
        'orchestration worker-list': ['workers', 'listWorkers'], 'orchestration task-list': ['tasks', 'listTasks'] }[`${group} ${command}`];
      return { [key]: await fake[list](command === 'worker-list' ? { runId: flag('--run') } : flag('--run')) };
    }
    if (command === 'team') return rest[0] === 'list' ? { teams: await fake.listTeams() } : { states: await fake.listStates() };
    if (command === 'list-issues') {
      const parentId = flag('--parent-id');
      return fake.listIssues({ team: flag('--team'), project: flag('--project'), parentId: parentId && keyOf(parentId) });
    }
    if (command === 'issue') {
      const key = keyOf(rest[0]);
      const include = Object.fromEntries(['relations', 'comments', 'attachments'].map((name) => [name, rest.includes(`--${name}`)]));
      if (include.relations) reads.push(key);
      const result = await fake.getIssue(key, include);
      if (include.relations) await hooks.read?.(key);
      return result;
    }
    await hooks.starting?.();
    let result = {};
    if (command === 'save-issue') {
      const id = rest[0].startsWith('--') ? undefined : rest[0];
      result = await fake.saveIssue({
        id, team: flag('--team'), title: flag('--title'), parentId: flag('--parent-id'), body: readFileSync(flag('--body-file'), 'utf8'),
      });
    } else {
      await fake[rest[0] === 'add' ? 'addRelation' : 'removeRelation'](keyOf(rest[1]), keyOf(flag('--related')), flag('--type'));
    }
    await hooks.landed?.();
    return result;
  }

  const execFileImpl = (_file, args, _options, done) => {
    answer(args).then((result) => ({ ok: true, result }), ({ code, message }) => ({ ok: false, error: { code: code ?? message, message } }))
      .then((envelope) => done(null, JSON.stringify(envelope), ''));
  };
  const client = () => createOrcaClient({ command: 'orca', env, execFileImpl });
  const snapshot = (options = {}, orca = client()) => fetchRoadmapSnapshot({ parent: PARENT, orca, now, ...options });
  return {
    root, env, demo, hooks, reads, client, snapshot,
    /** What a client without a store answers. */
    plain: (options = {}) => fetchRoadmapSnapshot({ parent: PARENT, orca: createFakeOrca(demo, overrides), now, ...options }),
    /** Runs `action` and returns the keys whose relations it read, in order, and its result. */
    async counted(action) {
      reads.length = 0;
      const result = await action();
      return { keys: [...reads].sort(), result };
    },
    folder: path.join(root, state, 'relations'),
    record: (key) => path.join(root, state, 'relations', 'issues', WORKSPACE_ID, `${key}.json`),
    generation: (name) => path.join(root, state, 'relations', 'generations', name),
  };
}

/** The next snapshot is right, and it read the relations of exactly `keys`. */
async function assertReads(w, keys, options = {}, note = 'snapshot') {
  const { keys: read, result } = await w.counted(() => w.snapshot(options));
  assert.deepEqual(result, await w.plain(options), note);
  assert.deepEqual(read, [...keys].sort(), note);
  return result;
}

const editRecord = (w, key, change) => {
  const record = JSON.parse(readFileSync(w.record(key), 'utf8'));
  writeFileSync(w.record(key), JSON.stringify(change(record) ?? record));
};
const touch = (w, key, updatedAt = LATER) => { findIssue(w.demo, key).updatedAt = updatedAt; };
const filesIn = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true });

async function serve(t, w, env = {}) {
  const server = createDashboardServer({ orca: w.client(), env, now, clock: () => 0, log() {} });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    async get(query = '') {
      const response = await fetch(`${base}/api/snapshot?parent=${PARENT}${query}`);
      return { cache: response.headers.get('x-roadmap-cache'), snapshot: (await response.json()).result };
    },
    async send(method, target, body) {
      const response = await fetch(base + target, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: response.status, json: await response.json() };
    },
  };
}

// --- reuse ------------------------------------------------------------------------------------

test('without a change no view reads relations again, and its answer stays the same', async (t) => {
  const w = world(t);
  for (const issue of w.demo.issues) issue.project = { id: 'project-1', name: 'Demo project' };
  for (const view of [{}, { parent: undefined, team: 'DEMO' }, { parent: undefined, project: 'Demo project' }]) {
    rmSync(w.folder, { recursive: true, force: true });
    const { keys } = await w.counted(() => w.snapshot(view));
    assert.ok(keys.length >= CHILDREN.length);
    await assertReads(w, [], view, JSON.stringify(view));
  }
});

test('a parent given as UUID without a workspace uses the store too', async (t) => {
  const w = world(t);
  findIssue(w.demo, PARENT).id = UUID;
  const { keys, result } = await w.counted(() => w.snapshot({ parent: UUID }));
  assert.deepEqual(keys, CHILDREN);
  const again = await w.counted(() => w.snapshot({ parent: UUID }));
  assert.deepEqual([again.keys, again.result], [[], result]);
});

test('only what changed is read again', async (t) => {
  const w = world(t);
  await w.snapshot();
  touch(w, 'DEMO-4');
  await assertReads(w, ['DEMO-4']);
  await assertReads(w, []);

  // Only one of the two issues shows the change in its `updatedAt`.
  relate(w.demo, 'DEMO-8', 'blocks', 'DEMO-6');
  touch(w, 'DEMO-8');
  assert.ok(hasNewEdge(await assertReads(w, ['DEMO-6', 'DEMO-8'])));
  unrelate(w.demo, 'DEMO-8', 'blocks', 'DEMO-6');
  touch(w, 'DEMO-6');
  assert.ok(!hasNewEdge(await assertReads(w, ['DEMO-6', 'DEMO-8'])));
  await assertReads(w, []);
});

// --- what is not kept, what is not trusted ----------------------------------------------------

test('an incomplete list is not kept', async (t) => {
  const answers = {
    failed: () => { throw new FakeOrcaError('linear_timeout'); },
    'without relations': ({ relations, ...result }) => ({ ...result, meta: { ...result.meta, includeErrors: [{ include: 'relations', code: 'x' }] } }),
    truncated: (result) => ({ ...result, meta: { ...result.meta, sections: { relations: { hasMore: true } } } }),
  };
  for (const [name, spoil] of Object.entries(answers)) {
    let broken = true;
    const w = world(t, {
      overrides: {
        getIssue: (id, options, method) => {
          const result = method(id, options);
          return broken && id === 'DEMO-5' && options.relations ? spoil(result) : result;
        },
      },
    });
    assert.equal((await w.snapshot()).issues.find(({ identifier }) => identifier === 'DEMO-5').depsUnknown, true, name);
    await assertReads(w, ['DEMO-5'], {}, name);
    broken = false;
    await assertReads(w, ['DEMO-5'], {}, name);
    await assertReads(w, [], {}, name);
  }
});

test('an issue is kept from 60 seconds after its last change', async (t) => {
  const before = (ms) => new Date(NOW.getTime() - ms).toISOString();
  for (const [updatedAt, isKept] of [[before(59_999), false], [before(60_000), true], ['not a date', false], [null, false], [before(-5000), false]]) {
    const w = world(t);
    touch(w, 'DEMO-5', updatedAt);
    await w.snapshot();
    await assertReads(w, isKept ? [] : ['DEMO-5'], {}, updatedAt);
  }
});

test('the time of a read is the one when it began', async (t) => {
  const w = world(t);
  let time = NOW.getTime();
  touch(w, 'DEMO-5', new Date(time - 59_999).toISOString());
  w.hooks.read = () => { time += 60_000; };
  await w.snapshot({ concurrency: 1, maxIssues: 1, now: () => new Date(time) });
  assert.equal(existsSync(w.record('DEMO-5')), false);
});

test('a record of another issue with the same key is not used', async (t) => {
  const w = world(t);
  await w.snapshot();
  findIssue(w.demo, 'DEMO-4').id = 'another-id';
  await assertReads(w, ['DEMO-4']);
});

test('a relation that leads out of the list is read again', async (t) => {
  const w = world(t);
  await w.snapshot();
  const partners = CHILDREN.filter((key) => w.demo.relations[key].some(({ relatedIssue }) => relatedIssue.identifier === 'DEMO-3'));
  assert.ok(partners.length > 0);
  // Deleted: Linear shows neither the issue nor its relations, and moves no `updatedAt`.
  w.demo.children[PARENT] = CHILDREN.filter((key) => key !== 'DEMO-3');
  for (const key of partners) {
    w.demo.relations[key] = w.demo.relations[key].filter(({ relatedIssue }) => relatedIssue.identifier !== 'DEMO-3');
  }
  await assertReads(w, partners);

  // Left out by the limit: still there, but not in the list.
  const cut = world(t);
  await cut.snapshot();
  const { keys, result } = await cut.counted(() => cut.snapshot({ maxIssues: 3 }));
  assert.deepEqual(result, await cut.plain({ maxIssues: 3 }));
  const listed = result.issues.map(({ identifier }) => identifier);
  const leadsOut = (key) => cut.demo.relations[key].some(({ relatedIssue }) => !listed.includes(relatedIssue.identifier));
  assert.ok(listed.some(leadsOut));
  for (const key of listed.filter(leadsOut)) assert.ok(keys.includes(key), key);
});

test('two records that disagree are both read again', async (t) => {
  const changes = {
    'one lost a relation': (relations) => relations.slice(1),
    'one has too many': (relations) => [...relations, { ...relations[0], id: 'gone' }],
  };
  for (const [name, change] of Object.entries(changes)) {
    const w = world(t);
    await w.snapshot();
    const [{ relatedIssue: { identifier: other } }] = w.demo.relations['DEMO-6'];
    editRecord(w, 'DEMO-6', (record) => { record.relations = change(record.relations); });
    await assertReads(w, ['DEMO-6', other], {}, name);
    await assertReads(w, [], {}, name);
  }
});

test('reading again goes on until all agree, and ends at an issue that cannot be read', async (t) => {
  let broken = null;
  const w = world(t, {
    overrides: {
      getIssue: (id, options, method) => {
        if (id === broken && options.relations) throw new FakeOrcaError('linear_timeout');
        return method(id, options);
      },
    },
  });
  for (const key of CHILDREN) w.demo.relations[key] = [];
  await w.snapshot();
  // Only the first issue of the chain shows a change. Each read reveals the next record that is outdated.
  for (const [from, to] of [['DEMO-3', 'DEMO-4'], ['DEMO-4', 'DEMO-5'], ['DEMO-5', 'DEMO-6']]) relate(w.demo, from, 'blocks', to);
  touch(w, 'DEMO-3');
  await assertReads(w, ['DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6']);
  await assertReads(w, []);

  unrelate(w.demo, 'DEMO-3', 'blocks', 'DEMO-4');
  unrelate(w.demo, 'DEMO-4', 'blocks', 'DEMO-5');
  touch(w, 'DEMO-3', '2026-01-19T10:00:00.000Z');
  broken = 'DEMO-5';
  const snapshot = await assertReads(w, ['DEMO-3', 'DEMO-4', 'DEMO-5']);
  assert.deepEqual(snapshot.warnings.filter(({ code }) => code === 'relations_unavailable').map(({ issues }) => issues), [['DEMO-5']]);
});

// --- a store that does not work ---------------------------------------------------------------

test('a broken record is the same as none', async (t) => {
  const damage = {
    'no JSON': () => '{"version":1,',
    'nothing': () => '',
    'null': () => 'null',
    'another version': (record) => JSON.stringify({ ...record, version: 2 }),
    'no relations': (record) => JSON.stringify({ ...record, relations: undefined }),
    'relations of another shape': (record) => JSON.stringify({ ...record, relations: [null] }),
    'a relation without a key': (record) => JSON.stringify({ ...record, relations: [{ id: 'x', relatedIssue: {} }] }),
  };
  const w = world(t);
  for (const [name, spoil] of Object.entries(damage)) {
    await w.snapshot();
    for (const key of CHILDREN) writeFileSync(w.record(key), spoil(JSON.parse(readFileSync(w.record(key), 'utf8'))));
    await assertReads(w, CHILDREN, {}, name);
    await assertReads(w, [], {}, name);
  }
});

test('a folder that cannot be used changes nothing', async (t) => {
  const asFile = world(t);
  writeFileSync(asFile.env.ROADMAP_HARNESS_STATE_DIR, 'not a folder');
  await assertReads(asFile, CHILDREN);
  await assertReads(asFile, CHILDREN);
  await asFile.client().addRelation('DEMO-8', 'DEMO-6', 'blocks');
  assert.ok(hasNewEdge(await assertReads(asFile, CHILDREN)));

  const readOnly = world(t);
  mkdirSync(readOnly.env.ROADMAP_HARNESS_STATE_DIR, { mode: 0o500 });
  await assertReads(readOnly, CHILDREN);
  if (process.getuid() !== 0) await assertReads(readOnly, CHILDREN);
});

test('a workspace id that is no plain name never becomes a path', async (t) => {
  for (const id of ['../../../escape', 'a/b', '..', null]) {
    const w = world(t, { state: 'deep/er/state' });
    w.demo.teams[0].workspace.id = id;
    await assertReads(w, CHILDREN, {}, String(id));
    await assertReads(w, CHILDREN, {}, String(id));
    assert.deepEqual(filesIn(w.root).filter((entry) => entry.isFile()), [], String(id));
  }
});

test('only a missing generation counts as never written', async (t) => {
  for (const [name, affected] of [['DEMO-5', ['DEMO-5']], ['all', CHILDREN]]) {
    const w = world(t);
    await w.snapshot();
    mkdirSync(w.generation(name)); // EISDIR stands for every error that is not ENOENT
    await assertReads(w, affected, {}, name);
    await assertReads(w, affected, {}, name);
    const store = createRelationStore({ env: w.env });
    assert.equal(await store.begin('DEMO-5'), null, name);
  }
});

test('a client that cannot make records invalid stops using them', async (t) => {
  const w = world(t);
  const orca = w.client();
  await w.snapshot({}, orca);
  for (const key of ['DEMO-6', 'DEMO-8']) mkdirSync(w.generation(key));
  assert.deepEqual(await orca.addRelation('DEMO-8', 'DEMO-6', 'blocks'), {});
  assert.deepEqual((await w.counted(() => w.snapshot({}, orca))).keys, CHILDREN);
  assert.deepEqual(await orca.removeRelation('DEMO-8', 'DEMO-6', 'blocks'), {});
  const { keys, result } = await w.counted(() => w.snapshot({}, orca));
  assert.deepEqual([keys, result], [CHILDREN, await w.plain()]);
});

// --- reading everything -----------------------------------------------------------------------

test('refresh and include read every issue, and their records replace the old ones', async (t) => {
  const w = world(t);
  const { get } = await serve(t, w);
  const cli = (...args) => runCli([...args, '--parent', PARENT, '--json'], { orca: w.client() });
  const reading = {
    'refresh=1': async () => assert.equal((await get('&refresh=1')).cache, 'miss'),
    'include=comments': () => get('&include=comments'),
    'include=attachments': () => get('&include=attachments'),
    'status --refresh': async () => assert.equal((await cli('status', '--refresh')).code, 0),
    'ready --refresh': async () => assert.equal((await cli('ready', '--refresh')).code, 0),
  };
  await w.snapshot();
  assert.deepEqual((await w.counted(() => cli('status'))).keys, []);
  assert.deepEqual((await w.counted(() => cli('ready'))).keys, []);
  for (const [name, read] of Object.entries(reading)) {
    // Both ends lose the relation, so that nothing but a new read can find it.
    for (const key of CHILDREN) editRecord(w, key, (record) => { record.relations = []; });
    assert.deepEqual((await w.snapshot()).edges.filter(({ kind }) => kind === 'hard'), [], name);
    assert.deepEqual((await w.counted(read)).keys, CHILDREN, name);
    await assertReads(w, [], {}, name);
  }
  assert.match((await runCli(['--help'])).stdout, /status .*--refresh[^]*ready .*--refresh/);
});

// --- writes -----------------------------------------------------------------------------------

test('after a write without a workspace the next read is right, whatever the list says', async (t) => {
  const w = world(t);
  const { get, send } = await serve(t, w);
  const cli = async (...args) => assert.equal((await runCli([...args, '--json'], { orca: w.client(), env: {} })).code, 0, args.join(' '));
  const deps = async (method) => assert.equal((await send(method, '/api/issues/DEMO-8/deps', { kind: 'blocks', other: 'DEMO-6' })).status, 200);
  const writes = [
    ['POST deps', () => deps('POST'), true],
    ['DELETE deps', () => deps('DELETE'), false],
    ['dep add', () => cli('dep', 'add', 'DEMO-8', '--blocks', 'DEMO-6'), true],
    ['dep rm', () => cli('dep', 'rm', 'DEMO-8', '--blocks', 'DEMO-6'), false],
    ['lower case', () => w.client().addRelation('demo-8', 'demo-6', 'blocks'), true],
    ['with a workspace', () => w.client().removeRelation('DEMO-8', 'DEMO-6', 'blocks', { workspace: WORKSPACE_ID }), false],
  ];
  await w.snapshot();
  for (const [name, write, expected] of writes) {
    await assertReads(w, [], {}, name);
    await write();
    const { keys, result } = await w.counted(() => get());
    assert.deepEqual(result.snapshot, JSON.parse(JSON.stringify(await w.plain())), name);
    assert.deepEqual([keys, hasNewEdge(result.snapshot)], [['DEMO-6', 'DEMO-8'], expected], name);
    await send('PATCH', '/api/issues/DEMO-4/meta', { meta: { code: name } }); // empties the cache in memory
  }

  const created = await send('POST', '/api/issues', { parent: PARENT, title: 'New', blockedBy: ['DEMO-3'] });
  assert.equal(created.status, 201);
  await assertReads(w, ['DEMO-3', created.json.result.identifier]);
});

test('a write that fails after Linear has it makes the records invalid too', async (t) => {
  const w = world(t);
  await w.snapshot();
  for (const [method, expected] of [['addRelation', true], ['removeRelation', false]]) {
    w.hooks.landed = () => { throw new FakeOrcaError('linear_timeout'); };
    await assert.rejects(w.client()[method]('DEMO-8', 'DEMO-6', 'blocks'), { code: 'linear_timeout' });
    delete w.hooks.landed;
    assert.equal(hasNewEdge(await assertReads(w, ['DEMO-6', 'DEMO-8'], {}, method)), expected);
  }
});

test('a write that names an issue by UUID makes every record invalid', async (t) => {
  const w = world(t);
  findIssue(w.demo, 'DEMO-8').id = UUID;
  await w.snapshot();
  await w.client().addRelation(UUID, 'DEMO-6', 'blocks');
  assert.ok(hasNewEdge(await assertReads(w, CHILDREN)));
});

test('refused arguments leave the records alone', async (t) => {
  const w = world(t);
  await w.snapshot();
  await assert.rejects(w.client().addRelation('DEMO-8', 'DEMO-6', 'blocks; ls'), { code: 'orca_invalid_argument' });
  await assertReads(w, []);
});

test('the cycle check does not trust a record', async (t) => {
  const w = world(t);
  const { send } = await serve(t, w);
  relate(w.demo, 'DEMO-8', 'blocks', 'DEMO-6');
  await w.snapshot();
  for (const key of CHILDREN) editRecord(w, key, (record) => { record.relations = []; });
  const { code, json } = await runCli(['dep', 'add', 'DEMO-6', '--blocks', 'DEMO-8', '--json'], { orca: w.client() });
  assert.deepEqual([code, json.error.code], [3, 'would_create_cycle']);
  const refused = await send('POST', '/api/issues/DEMO-6/deps', { kind: 'blocks', other: 'DEMO-8' });
  assert.deepEqual([refused.status, refused.json.error.code], [409, 'would_create_cycle']);
});

// --- reads and writes at the same time --------------------------------------------------------

for (const start of ['before', 'during']) {
  for (const [name, { filled, sameClient }] of Object.entries({
    'of the same client': { filled: true, sameClient: true },
    'of another client': { filled: true, sameClient: false },
    'into an empty folder': { filled: false, sameClient: false },
  })) {
    test(`a read ${name} that begins ${start} a write and is saved after it is not used`, async (t) => {
      const w = world(t);
      if (filled) await w.snapshot();
      const writer = w.client();
      const reached = Promise.withResolvers();
      const gate = Promise.withResolvers();
      t.after(() => gate.resolve());
      // Both ends have to hold the old relations before the write goes on. If one of them had the new relation, the two records
      // would disagree, and that alone would make the next snapshot right.
      const waiting = new Set(['DEMO-6', 'DEMO-8']);
      let old;
      const beginRead = async () => {
        w.hooks.read = async (key) => {
          if (!waiting.delete(key)) return;
          if (waiting.size === 0) reached.resolve();
          await gate.promise;
        };
        old = w.snapshot({ refresh: true }, sameClient ? writer : w.client());
        await reached.promise;
        delete w.hooks.read;
      };
      if (start === 'before') await beginRead();
      else w.hooks.starting = beginRead;
      await writer.addRelation('DEMO-8', 'DEMO-6', 'blocks');
      gate.resolve();
      await old;
      for (const [key, other] of [['DEMO-6', 'DEMO-8'], ['DEMO-8', 'DEMO-6']]) {
        const { relations } = JSON.parse(readFileSync(w.record(key), 'utf8'));
        assert.equal(relations.some(({ relatedIssue }) => relatedIssue.identifier === other), false, `${key} was saved with its old relations`);
      }
      const next = await w.snapshot();
      assert.deepEqual(next, await w.plain());
      assert.ok(hasNewEdge(next));
    });
  }
}

test('while a write runs no other process uses the old records', async (t) => {
  const w = world(t);
  await w.snapshot();
  let during;
  w.hooks.landed = async () => { during = await w.snapshot(); };
  await w.client().addRelation('DEMO-8', 'DEMO-6', 'blocks');
  assert.ok(hasNewEdge(during));
  assert.deepEqual(during, await w.plain());
});

test('while a write runs the server reads every relation, afterwards only the two that changed', async (t) => {
  const w = world(t);
  await w.snapshot();
  const { get, send } = await serve(t, w);
  const writes = [
    [() => send('POST', '/api/issues/DEMO-8/deps', { kind: 'blocks', other: 'DEMO-6' }), ['DEMO-6', 'DEMO-8']],
    [() => send('PATCH', '/api/issues/DEMO-4/meta', { meta: { code: 'X1' } }), []],
  ];
  for (const [write, changed] of writes) {
    let during;
    w.hooks.landed = async () => { during = await w.counted(() => get()); };
    assert.equal((await write()).status, 200);
    delete w.hooks.landed;
    assert.deepEqual([during.keys, during.result.cache], [CHILDREN, 'miss']);
    assert.ok(hasNewEdge(during.result.snapshot));
    const after = await w.counted(() => get());
    assert.deepEqual([after.keys, after.result.cache], [changed, 'miss']);
    assert.deepEqual(after.result.snapshot, JSON.parse(JSON.stringify(await w.plain())));
  }
});

// --- files ------------------------------------------------------------------------------------

test('the files are private and hold no text of an issue', async (t) => {
  const w = world(t);
  await w.snapshot();
  await w.client().addRelation('DEMO-8', 'DEMO-6', 'blocks');
  const entries = filesIn(w.folder);
  for (const entry of entries) {
    const file = path.join(entry.parentPath, entry.name);
    assert.equal(statSync(file).mode & 0o777, entry.isDirectory() ? 0o700 : 0o600, file);
    if (!entry.isFile()) continue;
    const text = readFileSync(file, 'utf8');
    for (const { title, url, description } of w.demo.issues) {
      for (const value of [title, url, description]) assert.equal(text.includes(JSON.stringify(value).slice(1, -1)), false, file);
    }
  }
  assert.equal(statSync(w.folder).mode & 0o777, 0o700);
  assert.equal(entries.filter((entry) => entry.isFile()).length, CHILDREN.length + 2);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(w.record('DEMO-6'), 'utf8')).relations[0]).sort(),
    ['direction', 'id', 'relatedIssue', 'relationship', 'type']);
});

test('clients of one process can save the same issues at the same time', async (t) => {
  const w = world(t);
  const clients = [w.client(), w.client()];
  await Promise.all(Array.from({ length: 10 }, (_, index) => w.snapshot({ refresh: true }, clients[index % 2])));
  await assertReads(w, []);

  // Saves of one key must not remove each other's temp file. Here nothing saves it again later.
  const [{ relationStore: store }] = clients;
  const issues = Array.from({ length: 50 }, (_, index) => ({ id: `id-${index}`, identifier: `DEMO-${100 + index}`, updatedAt: LATER }));
  const read = { generation: await store.begin('DEMO-100'), startedAt: NOW.getTime() };
  for (const issue of issues) {
    await Promise.all(Array.from({ length: 6 }, (_, index) => clients[index % 2].relationStore.put(WORKSPACE_ID, issue, [], read)));
    assert.deepEqual(await store.get(WORKSPACE_ID, issue), [], issue.identifier);
  }
  assert.deepEqual(filesIn(w.folder).filter(({ name }) => name.endsWith('.tmp')), []);
});

test('a key in lower case names the same files, also where case matters', async (t) => {
  const w = world(t);
  await w.snapshot();
  await w.client().addRelation('demo-8', 'demo-6', 'blocks');
  assert.deepEqual(readdirSync(w.generation('')).sort(), ['DEMO-6', 'DEMO-8']);
  const store = createRelationStore({ env: w.env });
  const read = { generation: await store.begin('demo-9'), startedAt: NOW.getTime() };
  await store.put(WORKSPACE_ID, { id: 'x', identifier: 'demo-9', updatedAt: LATER }, [], read);
  assert.ok(readdirSync(path.dirname(w.record('DEMO-9'))).includes('DEMO-9.json'));
});

test('a write alone creates no folder, and its client can use the store afterwards', async (t) => {
  const w = world(t);
  const orca = w.client();
  await orca.addRelation('DEMO-8', 'DEMO-6', 'blocks');
  assert.equal(existsSync(w.env.ROADMAP_HARNESS_STATE_DIR), false);
  await w.snapshot({}, orca);
  assert.deepEqual((await w.counted(() => w.snapshot({}, orca))).keys, []);
});

test('without ROADMAP_HARNESS_STATE_DIR the records are below the home folder', async (t) => {
  const { root } = world(t);
  assert.equal(await createRelationStore({ env: {}, homedir: () => root }).begin('DEMO-3'), '/');
  assert.ok(existsSync(path.join(root, '.local', 'state', 'roadmap-harness', 'relations', 'generations')));
});
