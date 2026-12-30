import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { STATUS_BY_CODE, toHttpError } from '../dashboard/http.mjs';
import { createApi } from '../dashboard/public/js/core/api.mjs';
import { createSync } from '../dashboard/public/js/core/sync.mjs';
import { createDashboardServer } from '../dashboard/server.mjs';
import { OrcaError } from '../lib/orca.mjs';
import { RoadmapError, fetchWorkspaceOverview } from '../lib/sync.mjs';
import {
  FakeOrcaError, NOW, WORKSPACE_ID, callsOf, createFakeOrca, findIssue, loadDemo, now, readGolden,
} from '../test-support/demo.mjs';

const SNAPSHOT = '/api/snapshot?parent=DEMO-2';
const WRITES = ['saveIssue', 'addRelation', 'removeRelation'];
const SECURITY_HEADERS = [
  'cache-control', 'x-content-type-options', 'referrer-policy', 'cross-origin-resource-policy', 'content-security-policy',
];

function tempDirectory(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'dashboard-server-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/**
 * A server on a free port over the in-memory Orca client. `request` uses node:http, because fetch
 * rewrites paths and the Host header. An object as `body` is sent as JSON.
 */
async function start(t, { demo = loadDemo(), overrides, env = {}, ...deps } = {}) {
  const orca = createFakeOrca(demo, overrides);
  const logs = [];
  const server = createDashboardServer({
    orca, env, now, publicDir: path.join(os.tmpdir(), 'no-such-dashboard-ui'), log: (line) => logs.push(line), ...deps,
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const { port } = server.address();

  const request = (method, target, body, headers = {}) => new Promise((resolve, reject) => {
    const isJson = body !== undefined && typeof body === 'object' && !Buffer.isBuffer(body);
    const payload = isJson ? JSON.stringify(body) : body;
    const defaults = {
      ...(isJson ? { 'Content-Type': 'application/json' } : {}),
      ...(payload === undefined || headers['Transfer-Encoding'] ? {} : { 'Content-Length': Buffer.byteLength(payload) }),
    };
    const outgoing = http.request({ host: '127.0.0.1', port, method, path: target, headers: { ...defaults, ...headers } }, async (response) => {
      let text = '';
      for await (const chunk of response.setEncoding('utf8')) text += chunk;
      const json = response.headers['content-type']?.startsWith('application/json') && text ? JSON.parse(text) : null;
      resolve({ status: response.statusCode, headers: response.headers, text, json });
    });
    outgoing.on('error', reject);
    outgoing.end(payload);
  });
  return {
    demo, orca, logs, server, port, request,
    get: (target, headers) => request('GET', target, undefined, headers),
    /** Resolves when `count` more requests have reached their handler. */
    arrivals: (count) => new Promise((resolve) => { server.on('request', () => { count -= 1; if (count === 0) resolve(); }); }),
  };
}

const cacheOf = (response) => response.headers['x-roadmap-cache'];
const issueIn = (response, key) => response.json.result.issues.find((issue) => issue.identifier === key);

function assertError(response, status, code, note) {
  assert.deepEqual([response.status, response.json?.ok, response.json?.error.code], [status, false, code], note);
  assert.equal(typeof response.json.error.message, 'string');
}

// --- reads ------------------------------------------------------------------------------------

test('health answers the handshake without calling Orca', async (t) => {
  const { get, orca, port } = await start(t, { env: { ROADMAP_PARENT: 'DEMO-2', ROADMAP_TEAM: '' } });
  const { status, json } = await get('/api/health');
  assert.equal(status, 200);
  assert.deepEqual(json, {
    ok: true, service: 'roadmap-dashboard', pid: process.pid, port, schemaVersion: 1,
    defaultScope: { workspace: null, team: null, parent: 'DEMO-2', project: null },
  });
  assert.deepEqual(orca.calls, []);
});

test('snapshot returns Snapshot v1 unchanged', async (t) => {
  const { get } = await start(t);
  const response = await get('/api/snapshot?parent=demo-2');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
  assert.deepEqual(response.json, { ok: true, result: readGolden() });
});

test('a scope in the query replaces the whole environment scope', async (t) => {
  const env = { ROADMAP_PARENT: 'DEMO-2', ROADMAP_PROJECT: 'Ignored', ROADMAP_WORKSPACE: WORKSPACE_ID };
  const { get, orca } = await start(t, { env });
  const scopeOf = async (target) => {
    const { json: { result: { scope } } } = await get(target);
    return [scope.kind, scope.parent, scope.team.key];
  };
  assert.deepEqual(await scopeOf('/api/snapshot'), ['parent', 'DEMO-2', 'DEMO']);
  assert.deepEqual(await scopeOf('/api/snapshot?team=DEMO'), ['team', null, 'DEMO']);
  assert.equal(callsOf(orca, 'listTeams').at(-1)[0].workspace, WORKSPACE_ID);
  assert.deepEqual(await scopeOf('/api/snapshot?workspace=other'), ['parent', 'DEMO-2', 'DEMO']);
  assert.equal(callsOf(orca, 'listIssues').at(-1)[0].workspace, 'other');
});

test('an invalid query is refused before anything is read', async (t) => {
  const { get, orca } = await start(t);
  const queries = [
    'parent=DEMO-2&project=X', 'parent=DEMO', 'parnet=DEMO-2', 'parent=DEMO-2&parent=DEMO-3', 'parent=', 'team=%20',
    'refresh=2', 'include=foo', 'include=comments,', 'include=comments,comments', '__proto__=1',
  ];
  for (const query of queries) assertError(await get(`/api/snapshot?${query}`), 400, 'invalid_argument', query);
  for (const target of ['/api/overview?team=DEMO', '/api/health?x=1', '/api/demo?x=1']) {
    assertError(await get(target), 400, 'invalid_argument', target);
  }
  assert.deepEqual(orca.calls, []);

  const broken = await start(t, { env: { ROADMAP_PARENT: 'nonsense' } });
  assertError(await broken.get('/api/snapshot'), 400, 'invalid_argument');
});

test('include adds comments and attachments under a cache entry of its own', async (t) => {
  const { get } = await start(t);
  const plain = issueIn(await get(SNAPSHOT), 'DEMO-3');
  assert.deepEqual([plain.comments, plain.attachments], [null, null]);
  const full = await get(`${SNAPSHOT}&include=comments,attachments`);
  assert.equal(cacheOf(full), 'miss');
  const { comments, attachments } = issueIn(full, 'DEMO-3');
  assert.ok(comments.length > 0);
  assert.deepEqual(attachments, []);
  assert.equal(cacheOf(await get(`${SNAPSHOT}&include=attachments,comments`)), 'hit');
  assert.equal(cacheOf(await get(`${SNAPSHOT}&include=comments`)), 'miss');
});

test('without a scope, several teams need a choice', async (t) => {
  const demo = loadDemo();
  demo.teams.push({ id: 't2', key: 'OPS', workspace: demo.teams[0].workspace });
  const { get } = await start(t, { demo });
  const response = await get('/api/snapshot');
  assertError(response, 400, 'scope_required');
  assert.deepEqual(response.json.error.data, { teams: ['DEMO', 'OPS'] });
});

test('overview passes the workspace on, by default the one from the environment', async (t) => {
  const { get, orca } = await start(t);
  const response = await get('/api/overview');
  assert.deepEqual(response.json.result, await fetchWorkspaceOverview({ orca: createFakeOrca(loadDemo()), now }));
  assert.equal(callsOf(orca, 'listTeams')[0][0].workspace, 'all');
  assert.equal(cacheOf(await get('/api/overview?workspace=all')), 'hit');
  await get('/api/overview?workspace=other');
  assert.equal(callsOf(orca, 'listTeams').at(-1)[0].workspace, 'other');

  const scoped = await start(t, { env: { ROADMAP_WORKSPACE: WORKSPACE_ID } });
  await scoped.get('/api/overview');
  assert.equal(callsOf(scoped.orca, 'listTeams')[0][0].workspace, WORKSPACE_ID);
  assert.equal(cacheOf(await scoped.get(`/api/overview?workspace=${WORKSPACE_ID}`)), 'hit');
});

test('HEAD answers like GET without a body', async (t) => {
  const { get, request } = await start(t);
  const full = await get(SNAPSHOT);
  const head = await request('HEAD', SNAPSHOT);
  assert.deepEqual([head.status, head.headers.etag, head.headers['content-length'], head.text],
    [200, full.headers.etag, full.headers['content-length'], '']);
});

test('demo is a stable sample that needs no Orca', async (t) => {
  const { get, orca } = await start(t);
  const [first, second] = [await get('/api/demo'), await get('/api/demo')];
  assert.equal(first.json.result.source, 'sample');
  assert.deepEqual([second.text, second.headers.etag], [first.text, first.headers.etag]);
  assert.equal((await get('/api/demo', { 'If-None-Match': first.headers.etag })).status, 304);
  assert.deepEqual(orca.calls, []);
});

// --- cache ------------------------------------------------------------------------------------

test('ten simultaneous requests cause one read', async (t) => {
  const gate = Promise.withResolvers();
  const { get, orca, arrivals } = await start(t, { overrides: { listIssues: async (args, method) => { await gate.promise; return method(args); } } });
  const arrived = arrivals(10);
  const responses = Array.from({ length: 10 }, () => get(SNAPSHOT));
  await arrived;
  gate.resolve();
  const outcomes = (await Promise.all(responses)).map(cacheOf).sort();
  assert.deepEqual(outcomes, [...Array(9).fill('join'), 'miss']);
  assert.equal(callsOf(orca, 'listIssues').length, 1);
});

test('snapshots live for 30 seconds and overviews for 60', async (t) => {
  let time = 0;
  const { get, orca } = await start(t, { clock: () => time });
  for (const [target, ttl] of [[SNAPSHOT, 30_000], ['/api/overview', 60_000]]) {
    assert.equal(cacheOf(await get(target)), 'miss');
    const calls = orca.calls.length;
    time += ttl - 1;
    assert.equal(cacheOf(await get(target)), 'hit');
    assert.equal(orca.calls.length, calls);
    assert.equal(cacheOf(await get(`${target}${target.includes('?') ? '&' : '?'}refresh=1`)), 'miss');
    time += ttl;
    assert.equal(cacheOf(await get(target)), 'miss');
  }
});

test('a failed read is shared but not remembered', async (t) => {
  let failures = 1;
  const gate = Promise.withResolvers();
  const { get, arrivals } = await start(t, {
    overrides: {
      listIssues: async (args, method) => {
        await gate.promise;
        if (failures-- > 0) throw new FakeOrcaError('linear_network_error');
        return method(args);
      },
    },
  });
  const arrived = arrivals(3);
  const responses = [get(SNAPSHOT), get(SNAPSHOT), get(SNAPSHOT)];
  await arrived;
  gate.resolve();
  for (const response of await Promise.all(responses)) assertError(response, 502, 'linear_network_error');
  assert.equal((await get(SNAPSHOT)).status, 200);
});

test('every write that ran empties the cache, a refused one does not', async (t) => {
  let failRelation = false;
  const { get, request } = await start(t, {
    overrides: {
      addRelation: (id, other, type, options, method) => {
        if (failRelation) throw new FakeOrcaError('linear_write_failed');
        return method(id, other, type);
      },
    },
  });
  await get(SNAPSHOT);
  await get('/api/overview');
  assert.equal((await request('PATCH', '/api/issues/DEMO-4/meta', { meta: { phase: 'brainstorming' } })).status, 200);
  const changed = await get(SNAPSHOT);
  assert.deepEqual([cacheOf(changed), issueIn(changed, 'DEMO-4').phase], ['miss', 'brainstorming']);
  assert.equal(cacheOf(await get('/api/overview')), 'miss');

  failRelation = true;
  const partial = await request('POST', '/api/issues', { parent: 'DEMO-2', title: 'Half done', blockedBy: ['DEMO-3'] });
  assertError(partial, 502, 'partial_failure');
  const after = await get(SNAPSHOT);
  assert.deepEqual([cacheOf(after), issueIn(after, partial.json.error.data.created.identifier).title], ['miss', 'Half done']);

  assert.equal((await request('POST', '/api/issues', { parent: 'DEMO-2' })).status, 400);
  assert.equal((await request('POST', '/api/issues', '{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal(cacheOf(await get(SNAPSHOT)), 'hit');
});

test('a read that began before a write is neither kept nor joined afterwards', async (t) => {
  const gate = Promise.withResolvers();
  const reached = Promise.withResolvers();
  let first = true;
  const { get, request } = await start(t, {
    overrides: {
      listIssues: async (args, method) => {
        const result = structuredClone(method(args));
        if (first) {
          first = false;
          reached.resolve();
          await gate.promise;
        }
        return result;
      },
    },
  });
  const old = get(SNAPSHOT);
  await reached.promise;
  await request('PATCH', '/api/issues/DEMO-4/meta', { meta: { summary: 'changed' } });
  const fresh = await get(SNAPSHOT);
  assert.deepEqual([cacheOf(fresh), issueIn(fresh, 'DEMO-4').summary], ['miss', 'changed']);
  gate.resolve();
  assert.notEqual(issueIn(await old, 'DEMO-4').summary, 'changed');
  const last = await get(SNAPSHOT);
  assert.deepEqual([cacheOf(last), issueIn(last, 'DEMO-4').summary], ['hit', 'changed']);
});

/**
 * Every saveIssue changes Linear at once (`landed`), but answers only when its `gate` opens. That is
 * how the CLI behaves: it goes on for a while after Linear has the change.
 */
async function startSlowWrites(t, { overrides, ...options } = {}) {
  const saves = [1, 2].map(() => ({ landed: Promise.withResolvers(), gate: Promise.withResolvers() }));
  const waiting = [...saves];
  const server = await start(t, {
    ...options,
    overrides: {
      saveIssue: async (args, method) => {
        const { landed, gate } = waiting.shift();
        const answer = structuredClone(method(args));
        landed.resolve();
        await gate.promise;
        return answer;
      },
      ...overrides,
    },
  });
  t.after(() => { for (const { gate } of saves) gate.resolve(); });
  const read = async (query = '') => {
    const response = await server.get(SNAPSHOT + query);
    return [cacheOf(response), issueIn(response, 'DEMO-4').meta.code];
  };
  const patch = (code) => server.request('PATCH', '/api/issues/DEMO-4/meta', { meta: { code } });
  return { ...server, saves, read, patch };
}

test('a read during a write is current, even after its client left', async (t) => {
  const { get, port, read, saves: [save] } = await startSlowWrites(t);
  await read();
  await get('/api/overview');
  assert.deepEqual([(await read())[0], cacheOf(await get('/api/overview'))], ['hit', 'hit']);

  const aborter = new AbortController();
  const write = fetch(`http://127.0.0.1:${port}/api/issues/DEMO-4/meta`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"meta":{"code":"X1"}}', signal: aborter.signal,
  });
  await save.landed.promise;
  aborter.abort();
  await assert.rejects(write);
  assert.deepEqual([await read(), await read()], [['miss', 'X1'], ['miss', 'X1']]);
  assert.equal(cacheOf(await get('/api/overview')), 'miss');
});

test('overlapping writes keep the cache off until the last one ends', async (t) => {
  const { arrivals, patch, read, saves: [first, second] } = await startSlowWrites(t);
  const queued = arrivals(2);
  const writes = [patch('X1')];
  await first.landed.promise;
  writes.push(patch('X2'));
  await queued;
  await delay(20); // until the server has read the body and accepted the second write
  first.gate.resolve();
  assert.equal((await writes[0]).status, 200);
  await second.landed.promise;
  assert.deepEqual([await read(), await read()], [['miss', 'X2'], ['miss', 'X2']]);
  second.gate.resolve();
  assert.equal((await writes[1]).status, 200);
  assert.deepEqual([await read(), await read()], [['miss', 'X2'], ['hit', 'X2']]);
});

test('a failed write gives the cache back', async (t) => {
  const { get, request } = await start(t, { overrides: { saveIssue: () => { throw new FakeOrcaError('linear_write_failed'); } } });
  assertError(await request('PATCH', '/api/issues/DEMO-4/meta', { meta: { code: 'X1' } }), 502, 'linear_write_failed');
  assert.deepEqual([cacheOf(await get(SNAPSHOT)), cacheOf(await get(SNAPSHOT))], ['miss', 'hit']);
});

test('a read during a write joins no read that began before it', async (t) => {
  const reached = Promise.withResolvers();
  const gate = Promise.withResolvers();
  let first = true;
  const { patch, read, saves: [save] } = await startSlowWrites(t, {
    overrides: {
      listIssues: async (args, method) => {
        const result = structuredClone(method(args));
        if (first) {
          first = false;
          reached.resolve();
          await gate.promise;
        }
        return result;
      },
    },
  });
  t.after(() => gate.resolve());
  const old = read();
  await reached.promise;
  const write = patch('X1');
  await save.landed.promise;
  for (const query of ['', '&refresh=1']) {
    assert.deepEqual(await Promise.race([read(query), delay(1000, 'joined the old read')]), ['miss', 'X1'], query);
  }
  save.gate.resolve();
  await write;
  gate.resolve();
  assert.notEqual((await old)[1], 'X1');
  assert.deepEqual([await read(), await read()], [['miss', 'X1'], ['hit', 'X1']]);
});

test('the ETag follows the content, not the time of the read', async (t) => {
  let time = NOW.getTime();
  const { get, demo } = await start(t, { now: () => new Date(time) });
  const first = await get(SNAPSHOT);
  const { etag } = first.headers;
  assert.match(etag, /^W\/"[\w-]+"$/);
  time += 60_000;
  for (const header of [etag, etag.slice(2), `"other", ${etag}`, '*']) {
    const same = await get(`${SNAPSHOT}&refresh=1`, { 'If-None-Match': header });
    assert.deepEqual([same.status, same.text, same.headers.etag], [304, '', etag], header);
    assert.equal(same.headers['x-roadmap-generated-at'], new Date(time).toISOString());
  }
  assert.equal((await get(SNAPSHOT, { 'If-None-Match': '"other"' })).status, 200);

  findIssue(demo, 'DEMO-4').title = 'Renamed';
  const changed = await get(`${SNAPSHOT}&refresh=1`, { 'If-None-Match': etag });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.etag, etag);
});

// --- writes -----------------------------------------------------------------------------------

test('each write endpoint maps its body to one function', async (t) => {
  const calls = [];
  const record = (name) => async ({ orca: _orca, onWarning: _onWarning, ...args }) => { calls.push([name, args]); return { done: name }; };
  const names = ['createRoadmap', 'createIssue', 'setMeta', 'addDependency', 'removeDependency'];
  const { request } = await start(t, {
    env: { ROADMAP_WORKSPACE: 'env-workspace', ROADMAP_TEAM: 'ENV' },
    mutations: Object.fromEntries(names.map((name) => [name, record(name)])),
  });
  const roadmap = { title: 'Plan', team: 'DEMO', lanes: ['A'], repo: 'r', summary: 's', overview: 'o' };
  const issue = {
    parent: 'DEMO-2', title: 'T', body: 'B', state: 'Todo', meta: { lane: 'A' }, blockedBy: ['DEMO-3'], blocks: ['DEMO-4'], softDeps: ['DEMO-5'],
  };
  const dependency = { kind: 'blocked-by', other: 'DEMO-3' };
  const cases = [
    ['POST', '/api/roadmaps', roadmap, 201, 'createRoadmap', roadmap],
    ['POST', '/api/roadmaps', { title: 'Plan' }, 201, 'createRoadmap', { title: 'Plan', team: 'ENV' }],
    ['POST', '/api/issues', issue, 201, 'createIssue', issue],
    ['PATCH', '/api/issues/demo-4/meta', { meta: { phase: 'verifying', code: null } }, 200, 'setMeta', { id: 'DEMO-4', patch: { phase: 'verifying', code: null } }],
    ['POST', '/api/issues/DEMO-4/deps', { ...dependency, force: true }, 200, 'addDependency', { id: 'DEMO-4', ...dependency, force: true }],
    ['DELETE', '/api/issues/DEMO-4/deps', dependency, 200, 'removeDependency', { id: 'DEMO-4', ...dependency }],
  ];
  for (const [method, target, body, status, name, args] of cases) {
    const response = await request(method, target, body);
    assert.equal(response.status, status, target);
    assert.equal(response.json.result.done, name);
    assert.deepEqual(calls.pop(), [name, { workspace: 'env-workspace', ...args }]);
    await request(method, target, { ...body, workspace: 'W' });
    assert.equal(calls.pop()[1].workspace, 'W');
  }
});

test('a created roadmap and issue show up in the next reads', async (t) => {
  const { get, request } = await start(t);
  const roadmap = await request('POST', '/api/roadmaps', { title: 'Next plan', lanes: ['A'] });
  assert.equal(roadmap.status, 201);
  assert.ok((await get('/api/overview')).json.result.roadmaps.some(({ identifier }) => identifier === roadmap.json.result.identifier));

  const created = await request('POST', '/api/issues', {
    parent: 'DEMO-2', title: 'Extra', meta: { lane: 'API 서버', code: 'H9' }, blockedBy: ['DEMO-3'], softDeps: ['DEMO-4'],
  });
  assert.equal(created.status, 201);
  const { identifier, url, warnings } = created.json.result;
  assert.deepEqual([typeof url, warnings], ['string', []]);
  const { json: { result } } = await get(SNAPSHOT);
  assert.ok(result.issues.some((issue) => issue.keyLabel === `${identifier} / H9`));
  const edges = result.edges.map(({ id }) => id);
  assert.ok(edges.includes(`DEMO-3->${identifier}:hard`));
  assert.ok(edges.includes(`DEMO-4->${identifier}:soft`));
});

test('an undeclared lane is a warning', async (t) => {
  const { request } = await start(t);
  const { status, json } = await request('POST', '/api/issues', { parent: 'DEMO-2', title: 'Extra', meta: { lane: 'Elsewhere' } });
  assert.deepEqual([status, json.result.warnings.length], [201, 1]);
});

test('meta changes keep the badge in step, delete with null and report no change', async (t) => {
  const { request } = await start(t);
  const patch = async (meta) => (await request('PATCH', '/api/issues/DEMO-3/meta', { meta })).json.result;
  const changed = await patch({ phase: 'verifying', code: null });
  assert.deepEqual([changed.identifier, changed.changed, changed.meta.badge], ['DEMO-3', true, '검증 중']);
  assert.equal(Object.hasOwn(changed.meta, 'code'), false);
  assert.equal((await patch({ phase: 'verifying' })).changed, false);
});

test('dependencies of every kind can be added and removed', async (t) => {
  const { request } = await start(t);
  for (const kind of ['blocked-by', 'blocks', 'related', 'soft']) {
    for (const method of ['POST', 'DELETE']) {
      for (const changed of [true, false]) {
        const { status, json } = await request(method, '/api/issues/DEMO-4/deps', { kind, other: 'DEMO-5' });
        assert.deepEqual([status, json.result], [200, { changed }], `${method} ${kind}`);
      }
    }
  }
});

test('a dependency cycle is refused unless forced', async (t) => {
  const { request, orca } = await start(t);
  const body = { kind: 'blocked-by', other: 'DEMO-7' };
  const refused = await request('POST', '/api/issues/DEMO-3/deps', body);
  assertError(refused, 409, 'would_create_cycle');
  const { path: cycle } = refused.json.error.data;
  assert.deepEqual([cycle[0], cycle.at(-1)], ['DEMO-3', 'DEMO-7']);
  assert.deepEqual(WRITES.flatMap((name) => callsOf(orca, name)), []);
  assert.deepEqual((await request('POST', '/api/issues/DEMO-3/deps', { ...body, force: true })).json.result, { changed: true });
});

test('a partial failure says what exists and what is missing', async (t) => {
  const { request } = await start(t, { overrides: { addRelation: () => { throw new FakeOrcaError('linear_write_failed'); } } });
  const response = await request('POST', '/api/issues', { parent: 'DEMO-2', title: 'Extra', blocks: ['DEMO-7'] });
  assertError(response, 502, 'partial_failure');
  const { created, failed } = response.json.error.data;
  assert.match(created.identifier, /^DEMO-\d+$/);
  assert.deepEqual(failed.map(({ kind, other }) => [kind, other]), [['blocks', 'DEMO-7']]);
});

test('an invalid body is refused before anything is read', async (t) => {
  const { request, orca } = await start(t);
  const issue = { parent: 'DEMO-2', title: 'T' };
  const dependency = { kind: 'soft', other: 'DEMO-5' };
  const cases = [
    ['POST', '/api/roadmaps', {}, 'title'],
    ['POST', '/api/roadmaps', { title: 'T', lanes: 'A' }, 'lanes'],
    ['POST', '/api/roadmaps', { title: 'T', summary: null }, 'summary'],
    ['POST', '/api/issues', { ...issue, titel: 'x' }, 'titel'],
    ['POST', '/api/issues', { ...issue, onWarning: 'x' }, 'onWarning'],
    ['POST', '/api/issues', { ...issue, blockedBy: 'DEMO-3' }, 'blockedBy'],
    ['POST', '/api/issues', { ...issue, meta: { lane: null } }, 'meta'],
    ['POST', '/api/issues', { ...issue, workspace: '' }, 'workspace'],
    ['PATCH', '/api/issues/DEMO-4/meta', { meta: {} }, 'meta'],
    ['PATCH', '/api/issues/DEMO-4/meta', { meta: [] }, 'meta'],
    ['PATCH', '/api/issues/nonsense/meta', { meta: { code: 'X' } }, 'key'],
    ['POST', '/api/issues/DEMO-4/deps', { ...dependency, force: 'yes' }, 'force'],
    ['DELETE', '/api/issues/DEMO-4/deps', { ...dependency, force: true }, 'force'],
    ['DELETE', '/api/issues/DEMO/deps', dependency, 'key'],
  ];
  for (const [method, target, body, field] of cases) {
    const response = await request(method, target, body);
    assertError(response, 400, 'invalid_argument', `${method} ${target} ${field}`);
    assert.equal(response.json.error.data.field, field);
  }
  // These are checked by the library, after the types.
  assertError(await request('POST', '/api/issues', { ...issue, blocks: ['nope'] }), 400, 'invalid_argument');
  assertError(await request('POST', '/api/issues/DEMO-4/deps', { ...dependency, kind: 'before' }), 400, 'invalid_argument');
  assertError(await request('PATCH', '/api/issues/DEMO-4/meta', { meta: { complexity: 'huge' } }), 400, 'invalid_meta_value');
  assertError(await request('POST', '/api/roadmaps?team=DEMO', { title: 'T' }), 400, 'invalid_argument');
  assert.deepEqual(orca.calls, []);
});

test('simultaneous writes run one after the other', async (t) => {
  // Slow enough that the other requests would read the old state if they did not wait.
  const slowly = async (...args) => { await delay(20); return args.at(-1)(...args.slice(0, -1)); };
  const { request, demo } = await start(t, { overrides: { saveIssue: slowly, addRelation: slowly } });
  const patch = (meta) => request('PATCH', '/api/issues/DEMO-4/meta', { meta });
  const patched = await Promise.all([patch({ code: 'Z1' }), patch({ domain: 'infra' }), patch({ summary: 'both' })]);
  assert.deepEqual(patched.map(({ status }) => status), [200, 200, 200]);
  const { description } = findIssue(demo, 'DEMO-4');
  for (const line of ['code: Z1', 'domain: infra', 'summary: "both"']) assert.ok(description.includes(line), line);

  const block = (key, other) => request('POST', `/api/issues/${key}/deps`, { kind: 'blocks', other });
  const opposite = await Promise.all([block('DEMO-4', 'DEMO-5'), block('DEMO-5', 'DEMO-4')]);
  assert.deepEqual(opposite.map(({ status }) => status).sort(), [200, 409]);
});

test('a failed write does not stop the next one', async (t) => {
  const { request } = await start(t);
  const [failed, next] = await Promise.all([
    request('PATCH', '/api/issues/DEMO-99/meta', { meta: { code: 'X' } }),
    request('PATCH', '/api/issues/DEMO-4/meta', { meta: { code: 'X' } }),
  ]);
  assert.deepEqual([failed.status, next.status, next.json.result.changed], [502, 200, true]);
});

// --- errors -----------------------------------------------------------------------------------

test('a change that has to wait too long for another one is 409', async (t) => {
  const { request, orca } = await start(t);
  orca.lockWrites = async () => ({ holders: ['41'] });
  for (const [method, target, body] of [
    ['PATCH', '/api/issues/DEMO-4/meta', { meta: { code: 'X' } }], ['POST', '/api/issues/DEMO-8/deps', { kind: 'blocks', other: 'DEMO-6' }],
  ]) {
    const busy = await request(method, target, body);
    assertError(busy, 409, 'write_busy', target);
    assert.deepEqual(busy.json.error.data, { holders: ['41'] });
  }
  assert.deepEqual(orca.calls, []);
});

test('every error code has its status', () => {
  const table = {
    400: ['invalid_argument', 'invalid_json', 'invalid_meta_value', 'scope_required', 'ambiguous_workspace', 'orca_invalid_argument',
      'linear_invalid_state', 'linear_invalid_project', 'linear_invalid_parent', 'linear_invalid_workspace', 'linear_workspace_ambiguous',
      'linear_team_required'],
    403: ['forbidden_host', 'forbidden_origin'],
    404: ['not_found', 'linear_issue_not_found'],
    405: ['method_not_allowed'],
    409: ['would_create_cycle', 'cycle_check_incomplete', 'write_busy'],
    413: ['body_too_large', 'linear_body_too_large'],
    415: ['unsupported_media_type'],
    500: ['internal'],
    502: ['partial_failure', 'meta_verify_failed', 'dep_remove_failed', 'relations_unavailable'],
    503: ['orca_not_found', 'runtime_unavailable', 'linear_rate_limited', 'linear_not_connected', 'linear_auth_expired', 'linear_off',
      'shutting_down'],
    504: ['orca_timeout', 'linear_timeout'],
  };
  assert.deepEqual(Object.keys(STATUS_BY_CODE).sort(), Object.values(table).flat().sort());
  for (const [status, codes] of Object.entries(table)) {
    for (const code of codes) {
      const isOrca = /^(orca|linear|runtime)_/.test(code);
      const { status: actual, error } = toHttpError(isOrca ? new OrcaError('m', { code, data: { a: 1 } }) : new RoadmapError(code, 'm', { a: 1 }));
      assert.deepEqual([actual, error], [Number(status), { code, message: 'm', data: { a: 1 } }], code);
    }
  }
  for (const code of ['linear_write_unconfirmed', 'orca_bad_json', 'toString', undefined]) {
    assert.equal(toHttpError(new OrcaError('m', { code })).status, 502, code);
  }
  assert.equal(toHttpError(new RoadmapError('unheard_of', 'm')).status, 500);
});

test('every RoadmapError code of the libraries is mapped', () => {
  const codes = ['sync', 'mutations'].flatMap((name) => {
    const source = readFileSync(path.join(import.meta.dirname, '..', 'lib', `${name}.mjs`), 'utf8');
    return [...source.matchAll(/new RoadmapError\(\s*'([a-z_]+)'/g)].map(([, code]) => code);
  });
  assert.ok(codes.length > 15);
  assert.deepEqual(codes.filter((code) => !Object.hasOwn(STATUS_BY_CODE, code)), []);
});

test('an issue that does not exist is 404, a network error is 502', async (t) => {
  let message = 'Entity not found: Issue undefined';
  const { get } = await start(t, { overrides: { getIssue: () => { throw new OrcaError(message, { code: 'linear_network_error' }); } } });
  const missing = await get(SNAPSHOT);
  assertError(missing, 404, 'not_found');
  assert.deepEqual(missing.json.error.data, { orcaCode: 'linear_network_error' });
  message = 'socket hang up';
  assertError(await get(SNAPSHOT), 502, 'linear_network_error');
});

test('a rate limit carries Retry-After', async (t) => {
  let data = { retryAfter: 12.2 };
  const { get } = await start(t, { overrides: { listIssues: () => { throw new FakeOrcaError('linear_rate_limited', data); } } });
  const limited = await get(SNAPSHOT);
  assertError(limited, 503, 'linear_rate_limited');
  assert.equal(limited.headers['retry-after'], '13');
  data = undefined;
  assert.equal((await get(SNAPSHOT)).headers['retry-after'], undefined);
});

// [what Orca says, the header]
const RETRY_AFTER = [
  [12.2, '13'], [0.2, '1'], ['12', '12'], ['12.2', '13'], [86_400, '86400'], [86_401, '86400'], [2_147_484, '86400'], [1e21, '86400'],
  ...[Infinity, 'Infinity', -Infinity, NaN, 0, -1, -0.5, 'abc', '', ' ', 'Wed, 21 Oct 2026 07:28:00 GMT', true, [5], {}, null, undefined]
    .map((value) => [value, undefined]),
];

test('Retry-After is a whole number of seconds up to a day, or not there', async (t) => {
  let retryAfter;
  const { get } = await start(t, { overrides: { listIssues: () => { throw new FakeOrcaError('linear_rate_limited', { retryAfter }); } } });
  for (const [value, header] of RETRY_AFTER) {
    retryAfter = value;
    const limited = await get(SNAPSHOT);
    assertError(limited, 503, 'linear_rate_limited');
    assert.equal(limited.headers['retry-after'], header, `${typeof value} ${value}`);
  }
});

test('no Retry-After makes the page ask for a timer that fires at once', async (t) => {
  let retryAfter;
  const limit = () => { throw new FakeOrcaError('linear_rate_limited', { retryAfter }); };
  const { port } = await start(t, { overrides: { listIssues: limit, getIssue: limit } });
  const api = createApi({ fetch: (target, options) => fetch(`http://127.0.0.1:${port}${target}`, options) });
  for (const [value, header] of RETRY_AFTER) {
    retryAfter = value;
    const timers = [];
    const sync = createSync({
      read: (target, options) => api.snapshot({ parent: target }, options), apply() {}, onStatus() {},
      clock: () => 0, setTimer: (_run, ms) => timers.push(ms), clearTimer() {},
    });
    assert.equal(await sync.open('DEMO-2'), false);
    const error = await api.patchMeta('DEMO-4', { meta: { order: 1 } }).then(() => assert.fail('expected a rejection'), (cause) => cause);
    void sync.afterWrite({ retryAfter: error.retryAfter });
    // The next poll after the failed read, then the read after the write. Without a header they wait as after any other failure.
    const seconds = Number(header ?? 0);
    assert.deepEqual(timers, [Math.max(60, seconds) * 1000, Math.max(1.5, seconds) * 1000], `${typeof value} ${value}`);
    assert.ok(timers.every((ms) => ms > 0 && ms <= 2_147_483_647));
    sync.stop();
  }
});

test('internal details stay out of the response', async (t) => {
  let failure = new TypeError('boom at /workspace/secret-file');
  const { get, logs } = await start(t, { overrides: { listTeams: () => { throw failure; } } });
  const internal = await get('/api/overview?workspace=private-id');
  assertError(internal, 500, 'internal');
  assert.doesNotMatch(internal.text, /boom|secret-file|\.mjs/);
  assert.match(logs[0], /^GET "\/api\/overview" 500 internal\nTypeError: boom at \/workspace\/secret-file\n +at /);
  assert.doesNotMatch(logs[0], /private-id/);

  failure = new OrcaError('failed', { code: 'orca_exit', args: ['ARGS'], stdout: 'STDOUT', stderr: 'STDERR' });
  const orca = await get('/api/overview');
  assertError(orca, 502, 'orca_exit');
  assert.doesNotMatch(orca.text, /ARGS|STDOUT|STDERR/);
  assert.equal(logs[1], 'GET "/api/overview" 502 orca_exit');
  await get('/api/nothing');
  assert.equal(logs.length, 2);
});

test('only a JSON object in UTF-8 is accepted', async (t) => {
  const { request, orca } = await start(t);
  const post = (body, type) => request('POST', '/api/roadmaps', body, type ? { 'Content-Type': type } : {});
  for (const body of ['', '{', '[]', 'null', '"text"', Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])]) {
    assertError(await post(body, 'application/json'), 400, 'invalid_json', String(body));
  }
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonp', undefined]) {
    assertError(await post('{"title":"T"}', type), 415, 'unsupported_media_type', type);
  }
  assert.deepEqual(orca.calls, []);
  assert.equal((await post('{"title":"T"}', 'Application/JSON; charset=utf-8')).status, 201);
});

test('a body over 256 KiB is answered with 413', async (t) => {
  const { request } = await start(t);
  const post = (size, headers) => request('POST', '/api/roadmaps', '{"title":"T"}'.padEnd(size), { 'Content-Type': 'application/json', ...headers });
  for (const headers of [{}, { 'Transfer-Encoding': 'chunked' }]) {
    assert.equal((await post(262_144, headers)).status, 201);
    assertError(await post(262_145, headers), 413, 'body_too_large');
    assertError(await post(1024 * 1024, headers), 413, 'body_too_large');
  }
  assert.equal((await post(100)).status, 201);
});

test('a body that does not end is cut off', async (t) => {
  const { port, server } = await start(t);
  const socket = net.connect(port, '127.0.0.1');
  socket.on('error', () => {}); // the server may reset the connection
  socket.resume(); // Linux delivers the 413 instead of an error, and `close` waits until it is read
  socket.write(`POST /api/roadmaps HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\nContent-Length: 99999999\r\n\r\n`);
  socket.write(Buffer.alloc(5 * 1024 * 1024));
  const started = performance.now();
  await new Promise((resolve) => { socket.on('close', resolve); });
  assert.ok(performance.now() - started < 3000); // without a cut, the keep-alive timeout ends it after 5 seconds
  assert.equal(await new Promise((resolve) => { server.getConnections((_error, count) => resolve(count)); }), 0);
});

test('unknown routes and methods', async (t) => {
  const { get, request } = await start(t);
  for (const target of ['/api', '/api/', '/api/x', '/api/health/', '/api/issues/DEMO-3', '/api/issues/DEMO%2F3/meta']) {
    assertError(await get(target), 404, 'not_found', target);
  }
  const cases = [
    ['POST', '/api/snapshot', 'GET, HEAD'], ['GET', '/api/issues', 'POST'], ['PUT', '/api/issues/DEMO-3/deps', 'POST, DELETE'],
    ['OPTIONS', '/api/roadmaps', 'POST'], ['POST', '/', 'GET, HEAD'],
  ];
  for (const [method, target, allow] of cases) {
    const response = await request(method, target);
    assertError(response, 405, 'method_not_allowed', target);
    assert.equal(response.headers.allow, allow);
  }
});

// --- security ---------------------------------------------------------------------------------

test('only the own address is accepted as Host', async (t) => {
  const { get, port, orca } = await start(t);
  for (const host of [`evil.example:${port}`, '127.0.0.1:1', '127.0.0.1', 'localhost', `127.0.0.1.evil.example:${port}`]) {
    for (const target of ['/api/health', SNAPSHOT, '/']) assertError(await get(target, { Host: host }), 403, 'forbidden_host', host);
  }
  assert.deepEqual(orca.calls, []);
  for (const host of [`localhost:${port}`, `LocalHost:${port}`]) assert.equal((await get('/api/health', { Host: host })).status, 200);
});

test('other web pages cannot use the API', async (t) => {
  const { request, port, orca } = await start(t);
  const foreign = [
    { Origin: 'https://evil.example' }, { Origin: 'null' }, { Origin: `http://127.0.0.1:${port + 1}` }, { Origin: `https://127.0.0.1:${port}` },
    { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: `http://localhost:${port}`, 'Sec-Fetch-Site': 'cross-site' },
  ];
  const requests = [
    ['GET', SNAPSHOT], ['GET', '/%61pi/snapshot?parent=DEMO-2'], ['GET', '/api%2fsnapshot?parent=DEMO-2'], ['GET', '/api/health'],
    ['POST', '/api/roadmaps', { title: 'T' }], ['DELETE', '/api/issues/DEMO-4/deps', { kind: 'soft', other: 'DEMO-5' }], ['OPTIONS', '/api/roadmaps'],
  ];
  for (const headers of foreign) {
    for (const [method, target, body] of requests) {
      assertError(await request(method, target, body, headers), 403, 'forbidden_origin', `${method} ${target} ${JSON.stringify(headers)}`);
    }
  }
  assert.deepEqual(orca.calls, []);
  const own = [
    {}, { Origin: `http://127.0.0.1:${port}`, 'Sec-Fetch-Site': 'same-origin' }, { Origin: `http://localhost:${port}` }, { 'Sec-Fetch-Site': 'none' },
  ];
  for (const headers of own) assert.equal((await request('POST', '/api/roadmaps', { title: 'T' }, headers)).status, 201);
});

test('every response carries the security headers and none allows CORS', async (t) => {
  const publicDir = tempDirectory(t);
  writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html>');
  const { get, request } = await start(t, { publicDir });
  const { etag } = (await get(SNAPSHOT)).headers;
  const responses = [
    await get(SNAPSHOT), await get(SNAPSHOT, { 'If-None-Match': etag }), await get('/api/health'), await get('/'), await get('/missing.js'),
    await get('/%zz'), await get('/', { Host: 'evil.example' }), await get('/api/x', { Origin: 'https://evil.example' }),
    await request('OPTIONS', '/api/issues'), await request('POST', '/api/issues', 'x'), await request('POST', '/api/roadmaps', { title: 'T' }),
  ];
  assert.deepEqual(responses.map(({ status }) => status), [200, 304, 200, 200, 404, 400, 403, 403, 405, 415, 201]);
  for (const { headers } of responses) {
    for (const name of SECURITY_HEADERS) assert.ok(headers[name], name);
    assert.equal(headers['cache-control'], 'no-store');
    assert.match(headers['content-security-policy'], /^default-src 'none'; script-src 'self'; style-src 'self';/);
    assert.deepEqual(Object.keys(headers).filter((name) => name.startsWith('access-control-')), []);
  }
});

// --- static files -----------------------------------------------------------------------------

test('static files are served with their type', async (t) => {
  const publicDir = tempDirectory(t);
  const types = {
    'index.html': 'text/html; charset=utf-8', 'app.css': 'text/css; charset=utf-8', 'app.js': 'text/javascript; charset=utf-8',
    'lib/dag.mjs': 'text/javascript; charset=utf-8', 'data.json': 'application/json; charset=utf-8', 'icon.svg': 'image/svg+xml; charset=utf-8',
    'note.txt': 'text/plain; charset=utf-8', 'a.png': 'image/png', 'a.jpg': 'image/jpeg', 'a.webp': 'image/webp', 'favicon.ico': 'image/x-icon',
    'font.woff2': 'font/woff2', 'data.bin': 'application/octet-stream', '한글 파일.txt': 'text/plain; charset=utf-8',
  };
  mkdirSync(path.join(publicDir, 'lib'));
  for (const name of Object.keys(types)) writeFileSync(path.join(publicDir, name), JSON.stringify(name));
  const { get, request } = await start(t, { publicDir });
  for (const [name, type] of Object.entries(types)) {
    const response = await get(`/${encodeURI(name)}`);
    assert.deepEqual([response.status, response.headers['content-type'], response.text], [200, type, JSON.stringify(name)]);
  }
  // View state in the query belongs to the page, so static paths take any query.
  for (const target of ['/', '/?parent=DEMO-1', '/?parent=&parent=x&any', '/app.js?v=1']) {
    assert.equal((await get(target, { 'Sec-Fetch-Site': 'cross-site' })).status, 200, target);
  }
  const head = await request('HEAD', '/');
  assert.deepEqual([head.status, head.headers['content-length'], head.text], [200, '12', '']);
  for (const target of ['/lib', '/lib/', '/index.html/', '/lib//dag.mjs', '/no-such-view']) assertError(await get(target), 404, 'not_found', target);
});

test('nothing outside the public directory can be read', async (t) => {
  const directory = tempDirectory(t);
  const publicDir = path.join(directory, 'public');
  mkdirSync(publicDir);
  mkdirSync(path.join(directory, 'public-other'));
  writeFileSync(path.join(directory, 'x'), 'SECRET');
  writeFileSync(path.join(directory, 'public-other', 'x'), 'SECRET');
  writeFileSync(path.join(publicDir, '.env'), 'SECRET');
  symlinkSync(path.join(directory, 'x'), path.join(publicDir, 'link'));
  symlinkSync(path.join(directory, 'public-other'), path.join(publicDir, 'folder'));
  const { get } = await start(t, { publicDir });
  const targets = [
    '/../x', '/%2e%2e/x', '/..%2fx', '/%252e%252e/x', '/a\\..\\x', '/a%5c..%5cx', '/.env', '/%2eenv', '/%00', '/x%00.html', '/link', '/folder/x',
    '/./../x', '//host/x', '/%zz', 'http://host/x', `/${'a'.repeat(5000)}`,
  ];
  for (const target of targets) {
    const response = await get(target);
    assert.ok([400, 404].includes(response.status), `${target} ${response.status}`);
    assert.equal(response.json.ok, false);
    assert.doesNotMatch(response.text, /SECRET/);
  }
});

test('the API works before the UI is installed', async (t) => {
  const { get } = await start(t);
  assertError(await get('/'), 404, 'not_found');
  assert.equal((await get(SNAPSHOT)).status, 200);
});
