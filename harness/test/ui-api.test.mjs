import assert from 'node:assert/strict';
import test from 'node:test';

import { ApiError, createApi } from '../dashboard/public/js/core/api.mjs';
import { createSync, pollInterval } from '../dashboard/public/js/core/sync.mjs';
import { formatTime } from '../dashboard/public/js/core/text.mjs';
import { formatView, hasScope, isSameScope, parseView, snapshotPath } from '../dashboard/public/js/core/url.mjs';
import {
  answer, answerDocument, buttonsOf, createClock, createFetch, failure, flush, lostConnection, openPage, withAttribute, withClass,
} from '../test-support/fake-dom.mjs';
import { cycleDemo, emptyDemo, richDemo, snapshotOf } from '../test-support/ui-fixtures.mjs';
import { createPreviewServer } from '../test-support/ui-preview.mjs';

// Only the tests with a real server may use the network, and only through this name.
const realFetch = globalThis.fetch;
globalThis.fetch = () => { throw new Error('The page must use the fetch it is given'); };

// ---------------------------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------------------------

test('a view survives the way into the address and back', () => {
  const empty = { demo: false, parent: null, team: null, project: null, workspace: null, issue: null };
  assert.deepEqual(parseView(''), empty);
  assert.equal(formatView(empty), '');
  for (const fields of [
    { parent: 'DEMO-1' }, { parent: 'DEMO-1', workspace: 'w 1&x=2', issue: 'DEMO-3' }, { team: '팀 A' }, { project: 'p/1' },
    { demo: true, parent: 'DEMO-1' }, { demo: true }, { workspace: 'w' },
  ]) {
    const view = { ...empty, ...fields };
    assert.deepEqual(parseView(formatView(view)), view, formatView(view));
  }
});

test('the address cannot send anything to the server that it would refuse', () => {
  const view = parseView('?parent=demo-1&project=p&team=%20&issue=nope&utm_source=x&refresh=1&include=body&demo=yes');
  assert.deepEqual(view, { demo: false, parent: 'DEMO-1', team: null, project: null, workspace: null, issue: null });
  assert.equal(snapshotPath(view), '/api/snapshot?parent=DEMO-1');
  assert.equal(parseView('?parent=<img>&project=p').project, 'p');
  assert.equal(snapshotPath({ ...view, project: 'p' }), '/api/snapshot?parent=DEMO-1');
  assert.equal(snapshotPath(parseView('')), '/api/snapshot');
  assert.equal(
    snapshotPath({ ...view, workspace: 'w' }, { include: ['comments', 'attachments'], refresh: true }),
    '/api/snapshot?parent=DEMO-1&workspace=w&include=comments%2Cattachments&refresh=1',
  );
});

test('only another scope counts as another view', () => {
  const view = parseView('?parent=DEMO-1&issue=DEMO-2');
  assert.equal(isSameScope(view, parseView('?parent=DEMO-1')), true);
  assert.equal(isSameScope(view, parseView('?parent=DEMO-1&demo=1')), false);
  assert.equal(isSameScope(view, parseView('?parent=DEMO-2&issue=DEMO-2')), false);
  assert.deepEqual(['?parent=DEMO-1', '?team=A', '?project=p', '?workspace=w', ''].map((search) => hasScope(parseView(search))),
    [true, true, true, false, false]);
});

// ---------------------------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------------------------

test('every write has the method, path and body of the server contract', async () => {
  const { fetch, calls } = createFetch(() => answer(200, { ok: true, result: { changed: true } }));
  const api = createApi({ fetch });
  const headers = { 'Content-Type': 'application/json' };
  const cases = [
    [() => api.createRoadmap({ workspace: 'w', title: 'Map', lanes: ['A'] }), 'POST', '/api/roadmaps',
      { workspace: 'w', title: 'Map', lanes: ['A'] }],
    [() => api.createIssue({ workspace: 'w', parent: 'DEMO-1', title: 'New', meta: { lane: 'A' }, blockedBy: ['DEMO-2'] }), 'POST', '/api/issues',
      { workspace: 'w', parent: 'DEMO-1', title: 'New', meta: { lane: 'A' }, blockedBy: ['DEMO-2'] }],
    [() => api.patchMeta('DEMO-3', { workspace: 'w', meta: { badge: null } }), 'PATCH', '/api/issues/DEMO-3/meta',
      { workspace: 'w', meta: { badge: null } }],
    [() => api.addDependency('DEMO-3', { workspace: 'w', kind: 'blocks', other: 'DEMO-4', force: true }), 'POST', '/api/issues/DEMO-3/deps',
      { workspace: 'w', kind: 'blocks', other: 'DEMO-4', force: true }],
    [() => api.removeDependency('DEMO-3', { workspace: 'w', kind: 'soft', other: 'DEMO-4' }), 'DELETE', '/api/issues/DEMO-3/deps',
      { workspace: 'w', kind: 'soft', other: 'DEMO-4' }],
  ];
  for (const [send, method, path, body] of cases) {
    assert.deepEqual(await send(), { changed: true });
    assert.deepEqual(calls.at(-1), { method, path, headers, body });
  }
  for (const workspace of [undefined, null, '']) {
    await api.patchMeta('DEMO-3', { workspace, meta: { code: 'H1' } });
    assert.deepEqual(calls.at(-1).body, { meta: { code: 'H1' } });
  }
});

test('reads send the ETag and tell "not modified" from a failure', async () => {
  const headers = { ETag: 'W/"2"', 'X-Roadmap-Generated-At': '2026-01-20T08:00:00.000Z' };
  const { fetch, calls } = createFetch(({ headers: sent }) => (
    sent['If-None-Match'] ? answer(304, null, headers) : answer(200, { ok: true, result: { issues: [] } }, headers)));
  const api = createApi({ fetch });
  const common = { etag: 'W/"2"', generatedAt: '2026-01-20T08:00:00.000Z' };
  assert.deepEqual(await api.demo(), { notModified: false, result: { issues: [] }, ...common });
  assert.deepEqual(await api.snapshot(parseView('?team=A'), { etag: 'W/"2"', refresh: true }), { notModified: true, result: null, ...common });
  assert.deepEqual(calls.map(({ path, headers: sent }) => [path, sent]), [
    ['/api/demo', {}], ['/api/snapshot?team=A&refresh=1', { 'If-None-Match': 'W/"2"' }],
  ]);
});

test('a failed write says how much is known about it, and is never sent again', async () => {
  const cases = [
    [() => failure(400, 'invalid_argument', { data: { field: 'title' } }), 'invalid_argument', 'rejected'],
    [() => failure(409, 'would_create_cycle'), 'would_create_cycle', 'rejected'],
    [() => failure(502, 'partial_failure'), 'partial_failure', 'partial'],
    [() => failure(502, 'meta_verify_failed'), 'meta_verify_failed', 'unknown'],
    [() => failure(503, 'linear_rate_limited', { headers: { 'Retry-After': '120' } }), 'linear_rate_limited', 'unknown'],
    [() => failure(503, 'shutting_down'), 'shutting_down', 'unknown'],
    [() => failure(504, 'linear_timeout'), 'linear_timeout', 'unknown'],
    [() => new Response('<html>', { status: 200 }), 'bad_response', 'unknown'],
    [() => new Response('<html>', { status: 502 }), 'bad_response', 'unknown'],
    [() => answer(200, { ok: false }), 'bad_response', 'unknown'],
    [lostConnection, 'network', 'unknown'],
  ];
  for (const [respond, code, outcome] of cases) {
    const { fetch, calls } = createFetch(respond);
    const error = await createApi({ fetch }).createIssue({ parent: 'DEMO-1', title: 'New' }).catch((cause) => cause);
    assert.ok(error instanceof ApiError, code);
    assert.deepEqual([error.code, error.outcome], [code, outcome]);
    assert.equal(error.retryAfter, code === 'linear_rate_limited' ? 120 : null);
    await flush();
    assert.equal(calls.length, 1, code);
  }
});

test('a second write is refused while one is running', async () => {
  const pending = [];
  const { fetch, calls } = createFetch(() => new Promise((resolve, reject) => { pending.push({ resolve, reject }); }));
  const api = createApi({ fetch });
  const first = api.createIssue({ parent: 'DEMO-1', title: 'New' });
  for (const send of [
    () => api.createIssue({ parent: 'DEMO-1', title: 'New' }), () => api.createRoadmap({ title: 'Map' }),
    () => api.patchMeta('DEMO-3', { meta: {} }), () => api.addDependency('DEMO-3', {}), () => api.removeDependency('DEMO-3', {}),
  ]) await assert.rejects(send, { code: 'busy', outcome: 'rejected' });
  assert.equal(calls.length, 1);

  await flush();
  pending[0].reject(new TypeError('fetch failed'));
  await assert.rejects(first, { code: 'network' });
  const next = api.createIssue({ parent: 'DEMO-1', title: 'New' }); // a person asked again
  await flush();
  pending[1].resolve(answer(201, { ok: true, result: { identifier: 'DEMO-9' } }));
  assert.deepEqual(await next, { identifier: 'DEMO-9' });
});

// ---------------------------------------------------------------------------------------------
// Keeping the data fresh
// ---------------------------------------------------------------------------------------------

/** A sync whose reads wait in `reads` until a test calls `resolve` or `reject` on them. */
function startSync({ issues = 6, source = 'live' } = {}) {
  const clock = createClock();
  const reads = [];
  const applied = [];
  const status = {};
  const sync = createSync({
    clock: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    read: (target, options) => new Promise((resolve, reject) => { reads.push({ target, ...options, resolve, reject }); }),
    apply: (result) => applied.push(result.name),
    onStatus: (next) => Object.assign(status, next),
  });
  const good = (name, extra = {}) => ({
    notModified: false, etag: `etag-${name}`, generatedAt: new Date(clock.now()).toISOString(),
    result: { name, source, issues: Array(issues).fill({}) }, ...extra,
  });
  return {
    sync, clock, reads, applied, status, good,
    /** Opens a target and answers its first read. */
    async open(name = 'first') {
      const opened = sync.open('A');
      reads.at(-1).resolve(good(name));
      assert.equal(await opened, true);
    },
    async answerLast(name) {
      reads.at(-1).resolve(good(name));
      await flush();
    },
  };
}

test('the polling interval grows with the number of issues', () => {
  assert.deepEqual([0, 6, 26, 100, 146, 250].map(pollInterval), [60, 60, 180, 624, 900, 900]);
});

test('polling reads with the ETag at the interval of the last snapshot', async () => {
  const { clock, reads, applied, status, open, good } = startSync({ issues: 26 });
  await open();
  assert.deepEqual([status.state, status.seconds, status.retryAt], ['ready', 180, null]);
  await clock.advance(179_000);
  assert.equal(reads.length, 1);
  await clock.advance(1000);
  assert.deepEqual([reads.length, reads[1].etag, reads[1].refresh, status.state], [2, 'etag-first', false, 'loading']);

  reads[1].resolve({ ...good('same'), notModified: true, result: null });
  await flush();
  assert.deepEqual(applied, ['first']);
  assert.deepEqual([status.state, status.generatedAt], ['ready', new Date(clock.now()).toISOString()]);
});

test('the read that started last wins, whatever arrives last', async () => {
  const { sync, reads, applied, good } = startSync();
  const first = sync.open('A');
  const second = sync.refresh();
  assert.equal(reads[0].signal.aborted, true);
  reads[1].resolve(good('new'));
  assert.equal(await second, true);
  reads[0].resolve(good('old'));
  assert.equal(await first, true); // the scope was read after all
  assert.deepEqual(applied, ['new']);
});

test('answers of a scope that was left are dropped', async () => {
  const { sync, reads, applied, good, status } = startSync();
  const left = sync.open('A');
  const opened = sync.open('B');
  assert.deepEqual([reads[0].signal.aborted, reads[1].etag], [true, undefined]);
  reads[1].resolve(good('of B'));
  assert.equal(await opened, true);
  reads[0].resolve(good('of A'));
  assert.equal(await left, false);
  assert.deepEqual([applied, status.state], [['of B'], 'ready']);
});

test('nothing is polled for hidden pages, samples and during a write', async () => {
  const HOUR = 3_600_000;
  const hidden = startSync();
  await hidden.open();
  hidden.sync.setVisible(false);
  await hidden.clock.advance(HOUR);
  assert.equal(hidden.reads.length, 1);

  const sample = startSync({ source: 'sample' });
  await sample.open();
  assert.deepEqual([sample.status.seconds, sample.clock.pending], [null, 0]);
  await sample.clock.advance(HOUR);
  assert.equal(sample.reads.length, 1);

  const writing = startSync();
  await writing.open();
  writing.sync.hold(true);
  await writing.clock.advance(HOUR);
  assert.equal(writing.reads.length, 1);
  writing.sync.hold(false);
  await writing.clock.advance(0);
  assert.equal(writing.reads.length, 2);
});

test('coming back reads once, and only when the data is old', async () => {
  const { sync, clock, reads, open, answerLast } = startSync({ issues: 26 }); // half the interval is 90 s
  await open();
  const comeBackAfter = async (ms) => {
    sync.setVisible(false);
    await clock.advance(ms);
    sync.setVisible(true);
    await flush();
  };
  await comeBackAfter(90_000);
  assert.equal(reads.length, 1);
  await comeBackAfter(1000);
  assert.equal(reads.length, 2);
  await answerLast('second');
  await comeBackAfter(0);
  assert.equal(reads.length, 2);
});

test('a page without input for ten minutes polls every 15 minutes until someone returns', async () => {
  const { sync, clock, reads, status, open, answerLast } = startSync();
  await open();
  for (let minute = 1; minute < 10; minute += 1) {
    await clock.advance(60_000);
    assert.equal(reads.length, 1 + minute);
    await answerLast(`minute ${minute}`);
  }
  await clock.advance(60_000); // the tenth minute without input
  const before = reads.length;
  assert.equal(status.seconds, 900);
  await clock.advance(800_000);
  assert.equal(reads.length, before);
  sync.noteActivity();
  await clock.advance(0);
  assert.deepEqual([reads.length, status.seconds], [before + 1, 60]);
});

test('a failed read keeps the data and tries again, but not before Retry-After', async () => {
  const { clock, reads, applied, status, open } = startSync();
  await open();
  const { generatedAt } = status;
  await clock.advance(60_000);
  reads[1].reject(new ApiError({ code: 'network', message: 'fetch failed' }));
  await flush();
  assert.deepEqual([status.state, status.error.code, status.generatedAt], ['failed', 'network', generatedAt]);

  await clock.advance(60_000);
  reads[2].reject(new ApiError({ code: 'linear_rate_limited', message: 'slow down', retryAfter: 120 }));
  await flush();
  assert.equal(status.retryAt, clock.now() + 120_000);
  await clock.advance(119_999);
  assert.equal(reads.length, 3);
  await clock.advance(1);
  assert.equal(reads.length, 4);
  assert.deepEqual(applied, ['first']);
});

test('only a person skips the cache of the server', async () => {
  const { sync, clock, reads, open } = startSync();
  await open();
  sync.refresh();
  assert.deepEqual(reads.map(({ refresh }) => refresh), [false, true]);
  assert.equal(await startSync().sync.refresh(), false); // nothing is open
  reads[1].resolve({ notModified: true });
  await clock.advance(60_000);
  assert.equal(reads[2].refresh, false);
});

test('writes that follow each other share one read', async () => {
  const { sync, clock, reads, applied, open, answerLast } = startSync();
  await open();
  sync.refresh(); // under way when the first write ends, so it may be older than the write
  const first = sync.afterWrite();
  assert.equal(reads[1].signal.aborted, true);
  await clock.advance(1400);
  const second = sync.afterWrite();
  await clock.advance(1499);
  assert.equal(reads.length, 2);
  await clock.advance(1);
  assert.deepEqual([reads.length, reads[2].refresh], [3, false]);
  await answerLast('after');
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.deepEqual(applied, ['first', 'after']);
});

test('a write that hit the limit is followed by a read after Retry-After', async () => {
  const { sync, clock, reads, open } = startSync();
  await open();
  const reread = sync.afterWrite({ retryAfter: 30 });
  await clock.advance(29_999);
  assert.equal(reads.length, 1);
  await clock.advance(1);
  reads[1].reject(new ApiError({ code: 'network', message: 'fetch failed' }));
  assert.equal(await reread, false);
});

// ---------------------------------------------------------------------------------------------
// The page at the start
// ---------------------------------------------------------------------------------------------

const statusOf = ({ element }) => ['status-time', 'status-problem'].map((name) => withClass(element('toolbar'), name)[0].textContent);
const healthWith = (scope) => ({
  'GET /api/health': () => answer(200, { ok: true, defaultScope: { workspace: null, team: null, parent: null, project: null, ...scope } }),
});

test('the sample asks for nothing but the sample', async () => {
  const page = await openPage({ address: '/?demo=1&parent=DEMO-1' });
  assert.deepEqual([page.mode, page.cards().length], ['board', 12]);
  page.card('DEMO-4').click();
  withAttribute(page.element('drawer'), 'data-part', 'extras')[0].open = true;
  await page.clock.advance(3_600_000);
  assert.deepEqual(page.paths(), ['GET /api/demo']);
  assert.match(page.element('drawer').textContent, /샘플에는 없음/);
});

test('a scope in the address is read at once, and the list of scopes afterwards', async () => {
  const page = await openPage({ address: '/?parent=demo-1&workspace=w&other=x' });
  assert.deepEqual(page.paths(), ['GET /api/snapshot?parent=DEMO-1&workspace=w', 'GET /api/overview']);
  assert.equal(page.mode, 'board');
});

test('without an address the scope of the server is used', async () => {
  const page = await openPage({ address: '/', routes: healthWith({ parent: 'DEMO-1' }) });
  assert.deepEqual(page.paths(), ['GET /api/health', 'GET /api/snapshot', 'GET /api/overview']);
  assert.equal(page.mode, 'board');
});

test('without any scope a person chooses the roadmap', async () => {
  const page = await openPage({ address: '/' });
  assert.deepEqual(page.paths(), ['GET /api/health', 'GET /api/overview']);
  assert.equal(page.mode, 'picker');
  const [choice] = withClass(page.element('message'), 'roadmap');
  assert.match(choice.textContent, /DEMO-1도서관 대출 시스템 v2규칙 엔진, API, 화면을 단계별로 다시 만든다27%완료 3\/15/);
  choice.click();
  await flush();
  assert.equal(page.mode, 'board');
  assert.match(page.paths().at(-1), /^GET \/api\/snapshot\?parent=DEMO-1&workspace=/);
  assert.match(page.entries.at(-1).search, /^\?parent=DEMO-1&workspace=/);
});

test('only 304 leaves the board alone and moves the time', async () => {
  let first = true;
  const page = await openPage({
    routes: {
      'GET /api/snapshot': async (call, read) => {
        if (first) { first = false; return read(call); }
        assert.match(call.headers['If-None-Match'], /^W\//);
        return answer(304, null, { 'X-Roadmap-Generated-At': '2026-01-20T08:05:00.000Z' });
      },
    },
  });
  const cards = page.cards();
  assert.equal(statusOf(page)[0], `${formatTime('2026-01-20T08:00:00.000Z')} 기준, 2분마다 갱신`);
  await page.clock.advance(120_000);
  assert.equal(statusOf(page)[0], `${formatTime('2026-01-20T08:05:00.000Z')} 기준, 2분마다 갱신`);
  assert.ok(page.cards().every((card, index) => card === cards[index]));
});

test('another scope replaces the board at once and a late answer of the old one changes nothing', async () => {
  const waiting = [];
  const hold = (call, read) => new Promise((resolve) => { waiting.push(() => resolve(read(call))); });
  let holds = false;
  const page = await openPage({ routes: { 'GET /api/snapshot': (call, read) => (holds ? hold(call, read) : read(call)) } });
  holds = true;
  page.action('refresh').click();
  await flush();
  page.element('scope-select').enter('?team=DEMO&workspace=00000000-0000-4000-8000-000000000900');
  await flush();
  assert.deepEqual([page.mode, page.cards().length, page.element('board').hidden], ['loading', 0, true]);
  assert.match(page.paths().at(-1), /team=DEMO/);
  waiting[1]();
  await flush();
  assert.equal(page.document.title, 'Demo Team / 로드맵');
  const cards = page.cards();
  waiting[0]();
  await flush();
  assert.equal(page.document.title, 'Demo Team / 로드맵');
  assert.ok(page.cards().every((card, index) => card === cards[index]));
});

// ---------------------------------------------------------------------------------------------
// Errors and empty pages
// ---------------------------------------------------------------------------------------------

const failingRead = (respond) => openPage({ routes: { 'GET /api/snapshot': respond } });

test('a failed first read explains itself on the whole page and offers ways out', async () => {
  const cases = [
    [lostConnection, '대시보드 서버에 연결할 수 없습니다', ['다시 시도'], /roadmap-ctl dashboard start/],
    [() => failure(503, 'orca_not_found'), 'Orca에 연결할 수 없습니다', ['다시 시도', '샘플로 보기'], /Orca를 실행/],
    [() => failure(503, 'runtime_unavailable'), 'Orca에 연결할 수 없습니다', ['다시 시도', '샘플로 보기'], /Orca를 실행/],
    [() => failure(503, 'linear_not_connected'), 'Orca의 Linear 연결을 확인하세요', ['다시 시도', '샘플로 보기'], /다시 연결/],
    [() => failure(503, 'linear_auth_expired'), 'Orca의 Linear 연결을 확인하세요', ['다시 시도', '샘플로 보기'], /다시 연결/],
    [() => failure(503, 'linear_off'), 'Orca의 Linear 연결을 확인하세요', ['다시 시도', '샘플로 보기'], /다시 연결/],
    [() => failure(502, 'brand_new', { message: 'Something <b>new</b>' }), '요청을 처리하지 못했습니다', ['다시 시도'],
      /brand_new: Something <b>new<\/b>/],
    [() => new Response('<html>', { status: 502 }), '요청을 처리하지 못했습니다', ['다시 시도'], /bad_response: /],
  ];
  for (const [respond, title, buttons, text] of cases) {
    const page = await failingRead(respond);
    const message = page.element('message');
    assert.equal(page.mode, 'error', title);
    assert.equal(withAttribute(message, 'role', 'alert')[0].children[0].textContent, title);
    assert.deepEqual(buttonsOf(message), buttons, title);
    assert.match(message.textContent, text);
    assert.deepEqual(statusOf(page), ['', '']); // the toolbar does not repeat it
  }
});

test('a rate limit shows when the page reads again, and then it does', async () => {
  let limited = true;
  const page = await failingRead((call, read) => (
    limited ? failure(503, 'linear_rate_limited', { headers: { 'Retry-After': '120' } }) : read(call)));
  const message = page.element('message');
  assert.match(message.textContent, new RegExp(`Linear 호출 한도를 넘었습니다${formatTime(page.clock.now() + 120_000)} 뒤에 다시 읽습니다`));
  assert.deepEqual(buttonsOf(message), []);
  limited = false;
  await page.clock.advance(119_999);
  assert.equal(page.mode, 'error');
  await page.clock.advance(1);
  assert.equal(page.mode, 'board');
});

test('a scope that cannot be opened leads to the list of roadmaps', async () => {
  for (const [status, code, title] of [
    [400, 'scope_required', '볼 로드맵을 고르세요'], [400, 'ambiguous_workspace', '볼 로드맵을 고르세요'],
    [404, 'not_found', '이슈나 로드맵을 찾을 수 없습니다'], [404, 'linear_issue_not_found', '이슈나 로드맵을 찾을 수 없습니다'],
  ]) {
    const page = await failingRead(() => failure(status, code));
    assert.equal(page.mode, 'picker', code);
    assert.match(page.element('message').textContent, new RegExp(`^${title}.*DEMO-1`));
  }
});

test('a list of roadmaps that fails too ends in an error, not in a loop', async () => {
  const page = await openPage({
    routes: { 'GET /api/snapshot': () => failure(404, 'not_found'), 'GET /api/overview': () => failure(404, 'not_found') },
  });
  assert.equal(page.mode, 'error');
  assert.deepEqual(page.paths(), ['GET /api/snapshot?parent=DEMO-1', 'GET /api/overview']);
  assert.deepEqual(buttonsOf(page.element('message')), ['다시 시도']);
});

test('trying again after an error opens the board', async () => {
  let down = true;
  const page = await failingRead((call, read) => (down ? failure(503, 'runtime_unavailable') : read(call)));
  down = false;
  withClass(page.element('message'), 'button-primary')[0].click();
  await flush();
  assert.deepEqual([page.mode, page.cards().length, page.element('message').hidden], ['board', 15, true]);
});

test('a later failure leaves the board and only changes the toolbar', async () => {
  let down = false;
  const page = await failingRead((call, read) => (down ? failure(503, 'linear_rate_limited', { headers: { 'Retry-After': '300' } }) : read(call)));
  const cards = page.cards();
  down = true;
  page.action('refresh').click();
  assert.deepEqual(statusOf(page), ['새로 읽는 중', '']);
  await flush();
  assert.deepEqual(statusOf(page), [
    `갱신 실패, ${formatTime('2026-01-20T08:00:00.000Z')} 기준 화면입니다`,
    `Linear 호출 한도를 넘었습니다. ${formatTime(page.clock.now() + 300_000)} 뒤에 다시 읽습니다`,
  ]);
  assert.equal(page.mode, 'board');
  assert.ok(page.cards().every((card, index) => card === cards[index]));
  const count = page.calls.length;
  await page.clock.advance(299_000);
  assert.equal(page.calls.length, count);
  down = false;
  await page.clock.advance(1000);
  assert.deepEqual([page.calls.length, statusOf(page)[1]], [count + 1, '']);
});

test('a roadmap without issues shows its lanes and offers a new issue', async () => {
  const page = await openPage({ demo: emptyDemo() });
  assert.equal(page.mode, 'empty');
  assert.equal(withClass(page.element('board'), 'lane').length, 5);
  assert.match(page.element('message').textContent, /^아직 이슈가 없습니다/);
  assert.deepEqual(buttonsOf(page.element('message')), ['새 이슈']);
  withClass(page.element('message'), 'button-primary')[0].click();
  assert.equal(page.element('create-issue').open, true);
});

test('an empty team or project without a roadmap offers a new roadmap, because an issue needs one', async () => {
  const project = { id: 'project-1', name: '검색 개편' };
  for (const address of ['/?team=DEMO', '/?project=project-1']) {
    const demo = { ...emptyDemo(), projects: [project], issues: [] };
    const page = await openPage({ demo, address });
    const message = page.element('message');
    assert.equal(page.mode, 'empty');
    assert.equal(message.textContent, '아직 이슈가 없습니다이 범위에는 이슈를 넣을 로드맵이 없습니다.새 로드맵');
    assert.equal(page.action('new-issue').disabled, true);
    withClass(message, 'button')[0].click();
    assert.deepEqual([page.element('create-issue').open, page.element('create-roadmap').open], [false, true]);

    demo.issues.push({ ...emptyDemo().issues[0], project });
    await page.clock.advance(60_000);
    assert.equal(message.textContent, '아직 이슈가 없습니다새 이슈');
    assert.equal(page.action('new-issue').disabled, false);
  }
});

test('a workspace without roadmaps offers a new one and the sample', async () => {
  const overview = { generatedAt: '2026-01-20T08:00:00.000Z', roadmaps: [], teams: [], projects: [] };
  const page = await openPage({ address: '/', routes: { 'GET /api/overview': () => answerDocument(overview) } });
  assert.equal(page.mode, 'empty');
  assert.match(page.element('message').textContent, /^아직 로드맵이 없습니다/);
  assert.deepEqual(buttonsOf(page.element('message')), ['새 로드맵', '샘플로 보기']);
  withClass(page.element('message'), 'button')[1].click();
  await flush();
  assert.deepEqual([page.mode, page.paths().at(-1), page.entries.at(-1).search], ['board', 'GET /api/demo', '?demo=1']);
});

// ---------------------------------------------------------------------------------------------
// The real server
// ---------------------------------------------------------------------------------------------

/** The dashboard server with an invented roadmap behind it: a way to reach it and a client for it. */
async function startServer(t, scenario = 'rich', options = {}) {
  const server = createPreviewServer(scenario, { log: () => {}, ...options });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const send = (target, request) => realFetch(`http://127.0.0.1:${server.address().port}${target}`, request);
  return { send, api: createApi({ fetch: send }) };
}

const ROADMAP_VIEW = parseView('?parent=DEMO-1');

test('the client reads health, overview, sample and snapshot of the real server', async (t) => {
  const { api } = await startServer(t);
  assert.equal((await api.health()).defaultScope.parent, 'DEMO-1');
  const overview = await api.overview();
  assert.deepEqual(overview.result.roadmaps.map(({ identifier }) => identifier), ['DEMO-1']);
  assert.equal((await api.demo()).result.source, 'sample');

  const first = await api.snapshot(ROADMAP_VIEW);
  const { generatedAt, ...expected } = await snapshotOf(richDemo());
  assert.deepEqual({ ...first.result, generatedAt }, { ...expected, generatedAt });
  assert.equal(first.generatedAt, first.result.generatedAt);

  const second = await api.snapshot(ROADMAP_VIEW, { etag: first.etag, refresh: true });
  assert.deepEqual([second.notModified, second.result, second.etag], [true, null, first.etag]);
  assert.ok(second.generatedAt >= first.generatedAt);
});

test('issues, metadata and dependencies written by the client are there on the next read', async (t) => {
  const { api } = await startServer(t);
  const read = async (key) => (await api.snapshot(ROADMAP_VIEW)).result.issues.find(({ identifier }) => identifier === key);
  const { id: workspace } = (await api.snapshot(ROADMAP_VIEW)).result.scope.workspace;

  const created = await api.createIssue({
    workspace, parent: 'DEMO-1', title: '알림 설정 화면', meta: { lane: '웹 화면', code: 'H10' }, blockedBy: ['DEMO-10'], softDeps: ['DEMO-8'],
  });
  assert.deepEqual([created.identifier, created.warnings], ['DEMO-91', []]);
  const issue = await read('DEMO-91');
  assert.deepEqual([issue.title, issue.lane, issue.deps], ['알림 설정 화면', '웹 화면', { hard: ['DEMO-10'], soft: ['DEMO-8'] }]);

  const { meta } = await api.patchMeta('DEMO-91', { workspace, meta: { phase: 'spec-review', code: null } });
  assert.deepEqual([meta.phase, meta.code], ['spec-review', undefined]);
  assert.equal((await read('DEMO-91')).phase, 'spec-review');

  assert.deepEqual(await api.addDependency('DEMO-91', { workspace, kind: 'blocks', other: 'DEMO-12' }), { changed: true });
  assert.ok((await read('DEMO-12')).deps.hard.includes('DEMO-91'));
  assert.deepEqual(await api.removeDependency('DEMO-91', { workspace, kind: 'blocks', other: 'DEMO-12' }), { changed: true });
  assert.ok(!(await read('DEMO-12')).deps.hard.includes('DEMO-91'));

  const roadmap = await api.createRoadmap({ workspace, title: '두 번째 로드맵', team: 'DEMO', lanes: ['A', 'B'] });
  const { result } = await api.snapshot({ parent: roadmap.identifier });
  assert.deepEqual(result.lanes.map(({ name }) => name), ['A', 'B']);
});

test('refusals and half finished writes of the real server arrive with their details', async (t) => {
  const { api } = await startServer(t, 'partial-failure');
  const refused = await api.addDependency('DEMO-2', { kind: 'blocked-by', other: 'DEMO-12' }).catch((error) => error);
  assert.deepEqual([refused.code, refused.outcome, refused.data.path[0], refused.data.path.at(-1)],
    ['would_create_cycle', 'rejected', 'DEMO-2', 'DEMO-12']);

  const invalid = await api.patchMeta('DEMO-7', { meta: { complexity: 'huge' } }).catch((error) => error);
  assert.deepEqual([invalid.status, invalid.outcome, invalid.data.errors.map(({ key }) => key)], [400, 'rejected', ['complexity']]);
  const wrongType = await api.createIssue({ parent: 'DEMO-1', title: ' ' }).catch((error) => error);
  assert.deepEqual([wrongType.code, wrongType.data.field], ['invalid_argument', 'title']);

  const partial = await api.createIssue({ parent: 'DEMO-1', title: '반쪽', blockedBy: ['DEMO-2'] }).catch((error) => error);
  assert.deepEqual([partial.outcome, partial.data.created.identifier], ['partial', 'DEMO-91']);
  assert.deepEqual(partial.data.failed.map(({ kind, other, code }) => [kind, other, code]), [['blocked-by', 'DEMO-2', 'linear_timeout']]);
});

test('the limited scenario works once and then asks to wait', async (t) => {
  const { api } = await startServer(t, 'rate-limited');
  assert.equal((await api.snapshot(ROADMAP_VIEW)).result.issues.length, 15);
  await assert.rejects(api.snapshot(ROADMAP_VIEW, { refresh: true }), { code: 'linear_rate_limited', retryAfter: 120 });
});

test('the empty scenario can be filled with issues and a second roadmap', async (t) => {
  const { api } = await startServer(t, 'empty');
  const { identifier: second } = await api.createRoadmap({ title: '두 번째 로드맵', team: 'DEMO', lanes: ['가'] });
  for (const parent of ['DEMO-1', second]) {
    const { identifier } = await api.createIssue({ parent, title: '첫 작업' });
    const { result } = await api.snapshot(parseView(`?parent=${parent}`));
    assert.deepEqual(result.issues.map((issue) => issue.identifier), [identifier]);
    assert.match(identifier, /^DEMO-\d+$/);
  }
  const { roadmaps } = (await api.overview()).result;
  assert.deepEqual(roadmaps.map(({ identifier }) => identifier), ['DEMO-1', second]);
});

test('the page works from start to a saved change on the real server', async (t) => {
  const { send } = await startServer(t);
  const page = await openPage({
    address: '/', respond: ({ method, path, headers, body }) => send(path, { method, headers, body: body && JSON.stringify(body) }),
  });
  const until = async (test, what) => {
    const end = Date.now() + 10_000;
    while (!test()) {
      assert.ok(Date.now() < end, `timed out: ${what}`);
      await flush();
    }
  };
  await until(() => page.mode === 'board' && page.calls.length === 3, 'the board');
  assert.deepEqual(page.paths(), ['GET /api/health', 'GET /api/snapshot', 'GET /api/overview']);
  page.card('DEMO-8').click();
  const [code] = withAttribute(page.element('drawer'), 'placeholder', 'H1');
  code.enter('H44');
  assert.equal(page.action('save-meta').disabled, false);
  page.action('save-meta').click();
  await until(() => page.element('notice').classList.contains('is-open'), 'the answer');
  assert.match(page.element('notice').textContent, /DEMO-8의 메타를 저장했습니다/);
  assert.deepEqual(page.calls.at(-1).body.meta, { code: 'H44' });
  await page.clock.advance(1500);
  await until(() => page.card('DEMO-8').textContent.startsWith('DEMO-8 / H44'), 'the new board');
});
