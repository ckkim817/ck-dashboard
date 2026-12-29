// node web/check/contract.mjs [harness] [client file]: what the page makes of every answer of the server, asked of `createTransport` in src/transport/http.ts.
// The codes come from the server itself (`STATUS_BY_CODE`), so a new one is covered on the day it is added.
// Every row also counts the requests: whatever the answer is, there is exactly one. A client that sends a write again by itself can create an issue twice.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const W = '00000000-0000-4000-8000-000000000900';
const HOME = { kind: 'parent', id: 'DEMO-1', workspace: W };
const LIST = { kind: 'roadmaps', workspace: W };
const ISSUE = { kind: 'issue', origin: HOME, from: HOME, title: 't', known: [] };
const ROADMAP = { kind: 'roadmap', origin: LIST, title: 'r', known: [] };
const META = { kind: 'meta', origin: HOME, key: 'DEMO-2', text: 'x' };
const MINUTE = 60;

export const loadServer = async (harness) => {
  const load = (file) => import(pathToFileURL(path.join(harness, file)).href);
  return Object.assign(
    {},
    ...(await Promise.all(
      [
        'dashboard/http.mjs',
        'dashboard/server.mjs',
        'lib/sync.mjs',
        'lib/orca.mjs',
        'test-support/demo.mjs',
        'test-support/ui-fixtures.mjs',
        'dashboard/demo-snapshot.mjs',
      ].map(load),
    )),
  );
};

/** A page that is only the client. The clock stands still. `next`: after how many ms it reads by itself, or null. */
function pageWith({ createTransport }, respond) {
  const seen = { sent: [], told: [], misfits: [], next: null };
  const { run } = createTransport({
    send: async (url, init) => {
      seen.sent.push([url, init]);
      return respond(url, init);
    },
    now: () => 0,
    setTimer: (_, ms) => {
      seen.next = ms;
      return 1;
    },
    clearTimer: () => {
      seen.next = null;
    },
    tell: (event) => {
      seen.told.push(event);
    },
    misfit: (at) => {
      seen.misfits.push(at);
    },
  });
  return { run, seen };
}
const writing = (command) => ({ do: 'send', command, ticket: 1 });
const reading = (scope, refresh = false) =>
  scope.kind === 'roadmaps' ? { do: 'readRoadmaps', refresh, ticket: 1 } : { do: 'readSnapshot', scope, refresh, ticket: 1 };

/** Starts the real server for a while. */
export async function withServer({ createDashboardServer }, orca, work) {
  const server = createDashboardServer({ orca, env: {}, log: () => {} });
  await new Promise((done) => {
    server.listen(0, '127.0.0.1', done);
  });
  try {
    return await work(`http://127.0.0.1:${server.address().port}`, server);
  } finally {
    server.closeAllConnections();
    if (server.listening)
      await new Promise((done) => {
        server.close(done);
      });
  }
}

/** All that is wrong, as text. */
export async function contract(client, theServer) {
  const { STATUS_BY_CODE, toHttpError, RoadmapError, OrcaError, createFakeOrca, buildDemo, shutdown } = theServer;
  const wrong = [];
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${name}: ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
  };
  const text = (body, status = 200, headers = {}) => new Response(body, { status, headers });
  const json = (body, status, headers) => text(JSON.stringify(body), status, headers);
  const answerOf = (cause) => {
    const { status, headers, error } = toHttpError(cause);
    return json({ ok: false, error }, status, headers);
  };
  const send = async (name, command, respond, want) => {
    const { run, seen } = pageWith(client, respond);
    await run(writing(command), 'person').catch((error) => seen.told.push({ answer: `threw ${error.name}` }));
    expect(name, seen.told.at(-1)?.answer, want);
    expect(`${name}, requests`, seen.sent.length, 1);
    return seen;
  };

  // 1. Every code, for every kind of write. Without a header a limit lasts one minute, and nothing else asks for a pause.
  const unknown = { at: 'unknown', retryAfter: null };
  const without = (code) => ({ at: 'unknown', retryAfter: code === 'linear_rate_limited' ? MINUTE : null });
  const half = { kind: 'blocked-by', other: 'DEMO-2', code: 'linear_timeout', message: 'm' };
  for (const command of [ISSUE, ROADMAP, META])
    for (const [code, status] of Object.entries(STATUS_BY_CODE)) {
      const data = code === 'partial_failure' ? { created: { identifier: 'DEMO-9', url: 'u' }, failed: [half] } : {};
      const partial = command === META ? unknown : { at: 'partial', created: 'DEMO-9', missing: ['blocked-by:DEMO-2'] };
      const want = code === 'partial_failure' ? partial : status < 500 ? { at: 'refused', code } : without(code);
      await send(`${command.kind}, ${status} ${code}`, command, () => answerOf(new RoadmapError(code, 'm', data)), want);
    }

  // 2. Answers that are in no table.
  const made = { identifier: 'DEMO-9', url: 'u' };
  const down = () => {
    throw new TypeError('fetch failed');
  };
  const cut = () => ({ status: 201, headers: new Headers(), json: () => Promise.reject(new TypeError('network error')) });
  for (const [name, respond, want] of [
    ['an Orca code that nobody knows', () => answerOf(new OrcaError('x', { code: 'linear_new_thing' })), unknown],
    [
      'an issue that does not exist',
      () => answerOf(new OrcaError('Entity not found: Issue', { code: 'linear_network_error' })),
      { at: 'refused', code: 'not_found' },
    ],
    ['a network error of Linear', () => answerOf(new OrcaError('socket hang up', { code: 'linear_network_error' })), unknown],
    ['a page instead of JSON, 502', () => text('<h1>Bad gateway</h1>', 502), unknown],
    ['a page instead of JSON, 404', () => text('<h1>Not found</h1>', 404), unknown],
    ['half of a JSON answer, 201', () => text('{"ok":true,"res', 201), unknown],
    ['the connection ends in the body, 201', cut, unknown],
    ['an empty 200', () => text(''), unknown],
    ['200 that says ok: false', () => json({ ok: false, result: made, error: { code: 'internal', message: 'm' } }), unknown],
    ['200 without a result', () => json({ ok: true }), unknown],
    ['200 with a list as its result', () => json({ ok: true, result: [] }), unknown],
    ['300 with a code', () => json({ ok: false, error: { code: 'invalid_argument', message: 'm' } }, 300), unknown],
    ['400 without a code', () => json({ ok: false }, 400), unknown],
    ['400 with an empty code', () => json({ ok: false, error: { code: '', message: 'm' } }, 400), unknown],
    ['400 with a code that is no text', () => json({ ok: false, error: { code: 7, message: 'm' } }, 400), unknown],
    ['400 that says ok: true', () => json({ ok: true, result: made, error: { code: 'invalid_argument', message: 'm' } }, 400), unknown],
    ...[
      undefined,
      {},
      { created: made, failed: [] },
      { created: made, failed: [7] },
      { created: { url: 'u' }, failed: [half] },
      { created: { identifier: '../x', url: 'u' }, failed: [half] },
    ].map((data) => [
      `a partial failure with ${JSON.stringify(data)}`,
      () => json({ ok: false, error: { code: 'partial_failure', message: 'm', data } }, 502),
      unknown,
    ]),
    [
      'a partial failure of a card that came without its url',
      () =>
        json(
          { ok: false, error: { code: 'partial_failure', message: 'm', data: { created: { ...made, url: null }, failed: [half] } } },
          502,
        ),
      { at: 'partial', created: 'DEMO-9', missing: ['blocked-by:DEMO-2'] },
    ],
    ['no connection', down, unknown],
    ['done', () => json({ ok: true, result: { ...made, warnings: [] } }, 201), { at: 'done', created: 'DEMO-9' }],
    ['done, without a key', () => json({ ok: true, result: {} }, 201), unknown],
    ['done, with a key that is none', () => json({ ok: true, result: { identifier: '../x', url: 'u' } }, 201), unknown],
  ])
    await send(name, ISSUE, respond, want);
  await send('saved, without a word about what', META, () => json({ ok: true, result: {} }), unknown);

  // 3. How long to wait. Missing and useless mean the same, and nothing is longer than a day.
  const limited = (after) =>
    json({ ok: false, error: { code: 'linear_rate_limited', message: 'm' } }, 503, after === null ? {} : { 'Retry-After': after });
  const WAITS = [
    ['119', 119],
    ['1', 1],
    ['86400', 86_400],
    ['86401', 86_400],
    ['2147484', 86_400],
    ['99999999999999999999', 86_400],
    ['9'.repeat(400), 86_400],
    ...[null, '', '0', '-5', '119.2', '1e9', 'Infinity', 'NaN', 'soon', 'Wed, 21 Oct 2026 07:28:00 GMT'].map((after) => [after, MINUTE]),
  ];
  for (const [after, retryAfter] of WAITS)
    for (const command of [ISSUE, ROADMAP, META])
      await send(`${command.kind}, Retry-After ${String(after).slice(0, 30)}`, command, () => limited(after), {
        at: 'unknown',
        retryAfter,
      });
  for (const [name, respond, retryAfter] of [
    ['a page of a proxy with a time', () => text('busy', 503, { 'Retry-After': '5' }), 5],
    ['a page of a proxy with a date', () => text('busy', 503, { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' }), MINUTE],
    ['an unknown error with a time', () => json({ ok: false, error: { code: 'internal', message: 'm' } }, 500, { 'Retry-After': '7' }), 7],
  ])
    await send(name, ISSUE, respond, { at: 'unknown', retryAfter });

  // 4. Reads that bring nothing. Only an answer that came whole and says `ok` can have another shape: then the page names the place and stops asking.
  const issues = [2, 3].map((n) => ({ key: `DEMO-${n}`, title: `t${n}`, description: '' }));
  const orca = createFakeOrca(buildDemo({ lanes: ['A'], issues }));
  const load = (base, url) => fetch(base + url).then((reply) => reply.json());
  const [board, list] = await withServer(theServer, orca, (base) =>
    Promise.all([load(base, '/api/snapshot?parent=DEMO-1'), load(base, '/api/overview')]),
  );
  const whole = board.result;
  const [one, two] = whole.issues;
  const failed = (seconds) => ({ type: 'readFailed', misfits: [], next: seconds * 1000 });
  const misfit = (at) => ({ type: 'readFailed', misfits: [at], next: null });
  for (const [name, respond, want] of [
    ...WAITS.map(([after, wait]) => [`Retry-After ${String(after).slice(0, 30)}`, () => limited(after), failed(wait)]),
    ['a read while the server stops', () => answerOf(new RoadmapError('shutting_down', 'm')), failed(MINUTE)],
    ['a read without a connection', down, failed(MINUTE)],
    ['an empty code, 500', () => json({ ok: false, error: { code: '', message: 'm' } }, 500), failed(MINUTE)],
    ['JSON of somebody else, 200', () => json({ login: 'required' }), failed(MINUTE)],
    ['a list, 200', () => json([]), failed(MINUTE)],
    ['a whole answer, 500', () => json({ ok: true, result: whole }, 500), failed(MINUTE)],
    ['a page instead of JSON, 500', () => text('<h1>Oops</h1>', 500), failed(MINUTE)],
    ['a page instead of JSON, 200', () => text('<h1>Welcome</h1>'), failed(MINUTE)],
    ['a page instead of JSON, 503 with a time', () => text('busy', 503, { 'Retry-After': '5' }), failed(5)],
    ['an empty 200', () => text(''), failed(MINUTE)],
    ['half of a JSON answer, 200', () => text('{"ok":true,"res'), failed(MINUTE)],
    ['the connection ends in the body', cut, failed(MINUTE)],
    ['200 that says ok: false', () => json({ ok: false, error: { message: 'm' } }), failed(MINUTE)],
    ['a newer version', () => json({ ok: true, result: { ...whole, schemaVersion: 2 } }), misfit('schemaVersion')],
    [
      'a status that nobody knows',
      () => json({ ok: true, result: { ...whole, issues: [one, { ...two, status: 'paused' }] } }),
      misfit('issues.1.status'),
    ],
    ['a board without cards', () => json({ ok: true, result: { ...whole, issues: undefined } }), misfit('issues')],
    ['no board', () => json({ ok: true, result: null }), misfit('')],
  ]) {
    const { run, seen } = pageWith(client, respond);
    await run(reading(HOME), 'page').catch((error) => seen.told.push({ type: `threw ${error.name}` }));
    expect(`read: ${name}`, { type: seen.told.at(-1)?.type, misfits: seen.misfits, next: seen.next }, want);
    expect(`read: ${name}, requests`, seen.sent.length, 1);
  }

  // 5. The address of every read, and 304. The sample is made anew on every start of the server, so the server refuses `refresh` there.
  const LATER = '2026-01-20T09:30:00.000Z';
  const NOWHERE = { ...HOME, workspace: null };
  const READS = [
    ['a board', HOME, `/api/snapshot?parent=DEMO-1&workspace=${W}`, '&refresh=1', board],
    ['a board without a workspace', NOWHERE, '/api/snapshot?parent=DEMO-1', '&refresh=1', board],
    ['the roadmaps', LIST, '/api/overview', '?refresh=1', list],
    ['the sample', { kind: 'sample' }, '/api/demo', '', board],
  ];
  for (const [name, scope, plain, refresh, body] of READS) {
    let etag = 'W/"a"';
    const { run, seen } = pageWith(client, (_, { headers }) =>
      headers['If-None-Match'] === etag
        ? new Response(null, { status: 304, headers: { ETag: etag, 'X-Roadmap-Generated-At': LATER } })
        : json(body, 200, { ETag: etag }),
    );
    for (const request of [reading(scope), reading(scope), reading(scope, true)]) await run(request, 'page');
    etag = 'W/"b"';
    await run(reading(scope), 'page');
    const tags = seen.sent.map(([, { headers }]) => headers['If-None-Match'] ?? null);
    expect(
      `${name}, addresses`,
      seen.sent.map(([url]) => url),
      [plain, plain, `${plain}${refresh}`, plain],
    );
    expect(`${name}, tags`, tags, [null, 'W/"a"', 'W/"a"', 'W/"a"']);
    expect(`${name}, reads`, new Set(seen.told.map(({ type }) => type)).size, 1);
    if (name !== 'the roadmaps') expect(`${name}, the time of a 304`, seen.told[1]?.generatedAt, LATER);
    const [first, same] = seen.told.map((event) => event.board ?? event.roadmaps);
    if (first === undefined || first !== same) wrong.push(`${name}: after 304 it is not the very same object`);
  }
  // A server that does not name the time of a 304 leaves the page with the last one it knows.
  {
    const { run, seen } = pageWith(client, (_, { headers }) =>
      headers['If-None-Match'] === undefined ? json(board, 200, { ETag: 'W/"a"' }) : new Response(null, { status: 304 }),
    );
    for (const request of [reading(HOME), reading(HOME)]) await run(request, 'page');
    const times = seen.told.map(({ generatedAt }) => generatedAt);
    expect('a 304 without a time', times, [whole.generatedAt, whole.generatedAt]);
  }
  // Looking for the result of a write goes past every cache, and only a 404 with a reason says that the place was deleted.
  for (const [name, where, url, respond, want] of [
    ['a board', HOME, `/api/snapshot?parent=DEMO-1&workspace=${W}&refresh=1`, () => json(board), 'looked'],
    ['the roadmaps', LIST, `/api/overview?workspace=${W}&refresh=1`, () => json(list), 'looked'],
    ['a deleted roadmap', HOME, null, () => answerOf(new RoadmapError('not_found', 'm')), 'lookGone'],
    ['the 404 of another program', HOME, null, () => text('<h1>Not found</h1>', 404), 'lookFailed'],
    ['no connection', HOME, null, down, 'lookFailed'],
    ['a board of another shape', HOME, null, () => json({ ok: true, result: {} }), 'lookFailed'],
  ]) {
    const { run, seen } = pageWith(client, respond);
    await run({ do: 'look', where, ticket: 1 }, 'page');
    expect(`look: ${name}`, seen.told.at(-1)?.type, want);
    expect(`look: ${name}, requests`, seen.sent.length, 1);
    if (url !== null) expect(`look: ${name}, address`, seen.sent[0][0], url);
  }

  // 6. What is sent. An empty text removes the entry.
  for (const [name, command, sent] of [
    ['issue', ISSUE, `POST /api/issues {"parent":"DEMO-1","title":"t","workspace":"${W}"}`],
    ['issue without a workspace', { ...ISSUE, origin: NOWHERE }, 'POST /api/issues {"parent":"DEMO-1","title":"t"}'],
    ['roadmap', ROADMAP, `POST /api/roadmaps {"title":"r","workspace":"${W}"}`],
    ['meta', META, `PATCH /api/issues/DEMO-2/meta {"meta":{"summary":"x"},"workspace":"${W}"}`],
    ['meta, emptied', { ...META, text: '' }, `PATCH /api/issues/DEMO-2/meta {"meta":{"summary":null},"workspace":"${W}"}`],
  ]) {
    const saved = { ok: true, result: { ...made, changed: true, meta: {} } };
    const { sent: requests } = await send(`${name}, the request`, command, () => json(saved), {
      at: 'done',
      created: command.kind === 'meta' ? null : 'DEMO-9',
    });
    const [[url, { method, body, headers }]] = requests;
    expect(`${name}, sent`, `${method} ${url} ${body} ${headers['Content-Type']}`, `${sent} application/json`);
  }

  // 7. A table can be wrong in the same way as the client (this one once wanted `/api/demo?refresh=1`, which the server refuses). So each request also goes to the real server.
  let reached = null;
  let finish = null;
  const slow = createFakeOrca(buildDemo({ lanes: ['A'], issues }), {
    saveIssue: async (options, next) => {
      if (reached) {
        reached();
        await new Promise((done) => {
          finish = done;
        });
      }
      return next(options);
    },
  });
  await withServer(theServer, slow, async (base, server) => {
    const status = [];
    const real = pageWith(client, async (url, init) => {
      const reply = await fetch(base + url, init);
      status.push(reply.status);
      return reply;
    });
    const ask = async (request) => {
      await real.run(request, 'page');
      return real.seen.told.at(-1);
    };
    const nowhere = { ...LIST, workspace: null };
    for (const [name, scope] of [
      ['a board', NOWHERE],
      ['the roadmaps', nowhere],
      ['the sample', { kind: 'sample' }],
    ])
      for (const refresh of [false, true]) {
        const types = [(await ask(reading(scope, refresh))).type, (await ask(reading(scope))).type];
        expect(`${name}, asked of the real server`, [types.includes('readFailed'), status.at(-1)], [false, 304]);
      }
    const here = (command) => ({ ...command, origin: { ...command.origin, workspace: null } });
    for (const [command, meta] of [
      [here(ISSUE), ''],
      [here(ROADMAP), ''],
      [here(META), 'x'],
      [here({ ...META, text: '' }), ''],
    ]) {
      const { answer } = await ask(writing(command));
      const { board: after } = await ask(reading(NOWHERE, true));
      expect(
        `${command.kind} at the real server`,
        [answer.at, answer.created === null, after.cards.find(({ key }) => key === 'DEMO-2').meta],
        ['done', command.kind === 'meta', meta],
      );
    }
    // The server is stopped while it writes, and the write ends after the client has its answer, however busy the computer is. It answers 503 `shutting_down`, and only a person may decide what comes next.
    const inside = new Promise((done) => {
      reached = done;
    });
    const count = status.length;
    const last = ask(writing(here(ISSUE)));
    await Promise.race([inside, last]);
    const stopped = shutdown(server, { graceMs: 0 });
    const { answer } = await last;
    finish?.();
    await stopped;
    expect('the real server stops during a write', [answer, status.slice(count)], [unknown, [503]]);
  });
  return wrong;
}

/** The real server and engine, random commands and accidents on the way. What the client says is compared with what is stored. */
export async function simulation(client, theServer, { seeds = 20, steps = 10 } = {}) {
  const { FakeOrcaError, createFakeOrca, buildDemo } = theServer;
  const wrong = [];
  const seen = {};
  const HERE = { ...HOME, workspace: null };
  const oneSeed = async (seed) => {
    let s = seed * 7919;
    const below = (n) => {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      return Math.floor((s / 4294967296) * n);
    };
    const demo = buildDemo({ lanes: ['A'], issues: [2, 3, 4, 5].map((n) => ({ key: `DEMO-${n}`, title: `t${n}`, description: '' })) });
    let fault = null;
    const orLimit =
      (work) =>
      (...args) => {
        if (fault === 'limit') throw new FakeOrcaError('linear_rate_limited', { retryAfter: 119.2 });
        return work(...args);
      };
    const orca = createFakeOrca(demo, {
      listIssues: orLimit((...args) => args.at(-1)(...args.slice(0, -1))),
      saveIssue: orLimit((...args) => args.at(-1)(...args.slice(0, -1))),
    });
    const stopping = () => new Response('{"ok":false,"error":{"code":"shutting_down","message":"m"}}', { status: 503 });
    await withServer(theServer, orca, async (base) => {
      const respond = async (url, init) => {
        if (fault === 'down') throw new TypeError('fetch failed');
        if (fault === 'stops before') return stopping();
        const response = await fetch(base + url, init);
        if (fault !== 'lost' && fault !== 'stops after') return response;
        await response.arrayBuffer();
        if (fault === 'stops after') return stopping();
        throw new TypeError('network error');
      };
      const page = pageWith(client, respond);
      for (let step = 0; step < steps; step += 1) {
        fault = [null, null, null, 'limit', 'down', 'lost', 'stops before', 'stops after'][below(8)];
        const kind = ['issue', 'issue', 'roadmap', 'meta', 'read', 'wrong'][below(6)];
        const at = `seed ${seed}, ${kind}${fault ? `, ${fault}` : ''}`;
        const { length: count } = demo.issues;
        const before = JSON.stringify(demo.issues);
        const sent = page.seen.sent.length;
        const text = `v${step}`;
        const command = {
          issue: { ...ISSUE, origin: HERE, title: text },
          roadmap: { ...ROADMAP, origin: { ...LIST, workspace: null }, title: text },
          meta: { ...META, origin: HERE, text },
          wrong: { ...META, origin: HERE, key: 'no-key' },
        }[kind];
        await page.run(kind === 'read' ? reading(HERE, true) : writing(command), 'person');
        const got = page.seen.told.at(-1);
        if (page.seen.sent.length !== sent + 1) wrong.push(`${at}: ${page.seen.sent.length - sent} requests`);
        if (kind === 'read') {
          if ((got.type === 'snapshotRead') !== (fault === null)) wrong.push(`${at}: ${got.type}`);
          continue;
        }
        const { answer } = got;
        const isChanged = JSON.stringify(demo.issues) !== before;
        const said = `${answer.at}${isChanged ? ', stored' : ''}`;
        seen[said] = (seen[said] ?? 0) + 1;
        if (demo.issues.length > count + 1) wrong.push(`${at}: created twice`);
        if (answer.at === 'refused' && isChanged) wrong.push(`${at}: says that nothing has changed`);
        if (answer.at === 'unknown' && fault === null) wrong.push(`${at}: unknown without a reason`);
        if (answer.at !== 'unknown' && fault !== null && fault !== 'limit') wrong.push(`${at}: ${answer.at}, although nobody can know`);
        const isThere = kind === 'meta' || demo.issues.some(({ identifier }) => identifier === answer.created);
        if (answer.at === 'done' && (kind === 'wrong' || !isChanged || !isThere)) wrong.push(`${at}: done, but it is not stored`);
      }
    });
  };
  await Promise.all(Array.from({ length: seeds }, (_, index) => oneSeed(index + 1)));
  return { wrong, seen };
}

if (import.meta.main) {
  const [harness = path.join(import.meta.dirname, '../../harness'), file = path.join(import.meta.dirname, '../src/transport/http.ts')] =
    process.argv.slice(2);
  const server = await loadServer(harness);
  const client = await import(pathToFileURL(path.resolve(file)).href);
  const rows = await contract(client, server);
  const { wrong, seen } = await simulation(client, server);
  for (const row of [...rows, ...wrong]) console.log(row);
  const count = rows.length + wrong.length;
  console.log(
    `${count === 0 ? 'ok' : `FAIL ${count}`}: ${Object.keys(server.STATUS_BY_CODE).length} codes for 3 kinds of write, 20 seeds ${JSON.stringify(seen)}`,
  );
  process.exitCode = count === 0 ? 0 : 1;
}
