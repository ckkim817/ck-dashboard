// One seed is one run of the whole page on a virtual clock: the real reducer with its promises, the real transport,
// the real server of this repository with its shutdown, and the real engine on a fake Linear. No socket, and no real time.
//   node web/check/simulate.mjs [from] [count]     prints every seed that breaks a rule, or whose trace does not replay. Exit 1 when there is one, and when 120 seeds or more never met one of the accidents
import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { parseArgs } from 'node:util';
import { BUSY, BusyError } from '../scripts/busy.mjs';
import { createDashboardServer, shutdown } from '../../harness/dashboard/server.mjs';
import { buildRoadmapBody, parseRoadmapMeta, upsertRoadmapMeta } from '../../harness/lib/roadmap-meta.mjs';
import { fetchRoadmapSnapshot } from '../../harness/lib/sync.mjs';
import { FakeOrcaError, addIssue, createFakeOrca, findIssue, seededRandom } from '../../harness/test-support/demo.mjs';
import { buildDemo } from '../../harness/test-support/ui-fixtures.mjs';
import { readSnapshot } from '../src/core/schema.ts';
import { toBoard } from '../src/state/board.ts';
import * as thePage from '../src/state/page.ts';
import { broken as thePromises } from '../src/state/promises.ts';
import { pack, recorder } from '../src/state/trace.ts';
import { createTransport as theTransport } from '../src/transport/http.ts';
import { replay, unpack } from './replay.mjs';

/** A test may replace one of these, to plant a bug in it. */
export const REAL = { page: thePage, promises: thePromises, createTransport: theTransport };
/** What happens to one request. `restart`: the server is stopped while it works on it. `late`: Linear has the change only after the server gave up. `stranger`: another program has the port. */
const REQUEST = [
  'refused',
  'stranger',
  'lost',
  'cut',
  'truncated',
  'slow',
  'timeoutBefore',
  'timeoutAfter',
  'late',
  'rateLimited',
  'partial',
  'misfit',
  'restart',
];
/** What happens to the world. `others`: somebody else edits an issue or adds one. */
const WORLD = ['hidden', 'deleted', 'restart', 'others'];
const ONLY_WRITES = ['timeoutBefore', 'timeoutAfter', 'late', 'partial'];
/** What Linear may ask for, in seconds. The server drops what is not above zero, and `HEADERS` is what no server of ours sends. */
const PAUSES = [5, 60, 120, 700, 1200, 12.2, 2_147_484, Number.POSITIVE_INFINITY, 0, -1];
const HEADERS = ['', '0', '-5', '1.5', '5, 10', 'soon', 'Fri, 26 Dec 2026 09:00:00 GMT'];
const DAY = 86_400;

class Broken extends Error {}
const settle = () =>
  new Promise((done) => {
    setImmediate(done);
  });
/** What nobody has caught breaks the run that is under way. */
const uncaught = [];
const hear = (cause) => uncaught.push(cause);

/** `steps`: how often the person does something. `record` sees every step of the reducer. What comes back: the first rule that was `broken`, a `hash` of everything that happened in its order, and the faults and rare cases that this run has `met`. */
export async function simulate(parts, seed, options) {
  for (const kind of ['unhandledRejection', 'uncaughtException']) process.on(kind, hear);
  try {
    return await play(parts, seed, options);
  } finally {
    // What a run leaves behind is not the fault of the next one. And nobody listens between two runs, or a crash of this script would end with exit 0.
    await settle();
    uncaught.length = 0;
    for (const kind of ['unhandledRejection', 'uncaughtException']) process.off(kind, hear);
  }
}
async function play({ page, promises, createTransport }, seed, { steps = 25, record } = {}) {
  const random = seededRandom(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const between = (from, to) => from + random() * (to - from);
  /** Every run lacks some faults, because one can hide another. A pause that Linear asks for is the common one, and the one with the most rules. */
  const isOn = new Set([...REQUEST, ...WORLD].filter((fault) => random() < (fault === 'rateLimited' ? 0.8 : 0.5)));
  const met = new Set();
  const log = [];
  let wrong = null;
  const fail = (rule) => {
    wrong ??= rule;
  };

  // ---- the clock ----------------------------------------------------------------------------------------------------
  let time = 0;
  let order = 0;
  const queue = [];
  const after = (ms, run) => {
    order += 1;
    const item = { at: time + ms, id: order, run };
    let i = queue.length;
    while (i > 0 && queue[i - 1].at > item.at) i -= 1;
    queue.splice(i, 0, item);
    return item.id;
  };
  const cancel = (id) => {
    const i = queue.findIndex((item) => item.id === id);
    if (i !== -1) queue.splice(i, 1);
  };
  /** The timers of the transport that have not run yet, and whether there was one that nothing needed. */
  const timers = new Set();
  let isLeaking = false;
  /** As a browser does it: what is no number, below 1 or above 2^31 - 1 runs at once. */
  const setTimer = (run, ms) => {
    const id = after(ms >= 1 && ms < 2 ** 31 ? ms : 1, () => {
      timers.delete(id);
      run();
    });
    timers.add(id);
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
    cancel(id);
  };
  const sleep = (ms) =>
    new Promise((done) => {
      after(ms, done);
    });

  // ---- Linear and the server ----------------------------------------------------------------------------------------
  const demo = buildDemo({
    issues: ['two', 'three', 'four', 'five', 'six', 'seven', 'eight'].map((title, i) => ({ key: `DEMO-${i + 2}`, title, state: 'Todo' })),
  });
  addIssue(demo, 'DEMO-30', {
    parent: null,
    title: 'another roadmap',
    description: buildRoadmapBody({ lanes: [], meta: { summary: 's' } }),
  });
  const isGone = () => findIssue(demo, 'DEMO-1') === undefined;
  function deleteRoadmap() {
    demo.issues = demo.issues.filter(({ identifier }) => identifier !== 'DEMO-1');
    delete demo.children['DEMO-1'];
  }
  const summaryOf = (key) => parseRoadmapMeta(findIssue(demo, key)?.description ?? '').meta.summary ?? '';
  /** The request that the engine is working on, and one entry per command that the page has sent: what it did to Linear, and whether the browser sent it twice. */
  const inside = new AsyncLocalStorage();
  const tries = [];
  const limited = () => {
    const retryAfter = planned.pause ?? (storm !== null && random() < 0.5 ? storm.pause : pick(PAUSES));
    return new FakeOrcaError('linear_rate_limited', { retryAfter });
  };
  const timedOut = () => new FakeOrcaError('orca_timeout');
  const orca = createFakeOrca(demo, {
    listIssues: async (input, original) => {
      if (inside.getStore()?.fault === 'rateLimited') throw limited();
      if (input.parentId === 'DEMO-1' && isGone())
        throw Object.assign(new Error('Entity not found: Issue'), { name: 'OrcaError', code: 'linear_network_error' });
      return original(input);
    },
    getIssue: async (id, options, original) => {
      if (findIssue(demo, id) === undefined)
        throw Object.assign(new Error('Entity not found: Issue'), { name: 'OrcaError', code: 'linear_network_error' });
      return original(id, options);
    },
    saveIssue: async (input, original) => {
      const { attempt = null, fault = null } = inside.getStore() ?? {};
      const land = () => {
        const saved = original(input);
        attempt?.landed.push({ key: saved.issue.identifier, at: time });
        return saved;
      };
      if (fault === 'rateLimited') throw limited();
      if (fault === 'timeoutBefore') {
        await sleep(30_000);
        throw timedOut();
      }
      if (fault === 'late') {
        await sleep(30_000);
        after(between(1000, 60_000), land);
        throw timedOut();
      }
      await sleep(fault === 'restart' && random() < 0.5 ? between(1000, 9000) : between(50, 900));
      const saved = land();
      if (fault === 'timeoutAfter') {
        await sleep(30_000);
        throw timedOut();
      }
      await sleep(fault === 'restart' ? between(1000, 9000) : between(50, 1500)); // Linear has it, and the CLI still has to say so
      return saved;
    },
  });
  class FakeResponse extends EventEmitter {
    headersSent = false;
    writableEnded = false;
    status = 0;
    headers = new Map();
    req;
    done;
    constructor(req, done) {
      super();
      this.req = req;
      this.done = done;
    }
    writeHead(status, headers) {
      this.status = status;
      this.headers = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), String(value)]));
      this.headersSent = true;
    }
    end(body) {
      this.writableEnded = true;
      this.done(this, body === undefined ? '' : String(body));
      this.emit('close');
    }
  }
  /** A server that never listens. What `shutdown()` asks of it is answered as Node does: `close` calls back when nothing is under way any more. */
  function startServer() {
    const server = createDashboardServer({
      orca,
      env: { ROADMAP_PARENT: 'DEMO-1' },
      clock: () => time,
      now: () => new Date(1_800_000_000_000 + time),
      log: (line) => log.push(`server ${line}`),
    });
    const made = { server, open: 0, closing: null };
    const sweep = () => {
      if (made.open === 0) {
        made.closing?.();
        made.closing = null;
      }
    };
    Object.assign(server, {
      address: () => ({ port: 4321 }),
      close: (done) => {
        made.closing = done;
        sweep();
        return server;
      },
      closeIdleConnections: sweep,
      closeAllConnections: () => {
        made.open = 0;
        sweep();
      },
    });
    server.emit('listening');
    return made;
  }
  /** Null while nobody listens. */
  let host = startServer();
  /** Somebody stops the dashboard and starts it again: the real shutdown, then a new process that has cached nothing. What the old one gave to Linear goes on. */
  function restart() {
    if (host === null) return;
    met.add('restart');
    const { server } = host;
    host = null;
    log.push(`${Math.round(time)} the server stops`);
    void shutdown(server).then(() => {
      after(healed ? 1 : between(200, 20_000), () => {
        host = startServer();
        log.push(`${Math.round(time)} the server is back`);
      });
    });
  }
  const serve = ({ server }, method, path, headers, body, own) =>
    new Promise((done) => {
      const request = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), {
        method,
        url: path,
        headers: {
          host: '127.0.0.1:4321',
          'sec-fetch-site': 'same-origin',
          ...Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])),
        },
      });
      own.open += 1;
      server.emit(
        'request',
        request,
        new FakeResponse(request, ({ status, headers: sent }, text) => {
          own.open -= 1;
          done({ status, headers: sent, body: text });
        }),
      );
    });

  // ---- when the page should read by itself --------------------------------------------------------------------------
  // The rule once more, written apart from the transport. Each read that nobody asked for has to come at exactly this time, and nothing else may come by itself.
  const due = {
    shows: 'nothing',
    /** What the last read was asked for. */
    place: '',
    reading: false,
    /** The read after a write has to wait for the end of the pause: since it was asked for, or since somebody came back to the tab. */
    waits: null,
    from: 0,
    delay: null,
    quietUntil: 0,
    isOld: false,
    /** The last whole answer of this place had another shape. A failure after it changes nothing, and another place starts anew. */
    misfit: false,
  };
  let visible = true;
  /** When somebody has touched the page last. */
  let activeAt = 0;
  function expected() {
    if (!visible) return null;
    if (due.waits !== null) return Math.max(due.waits, due.quietUntil);
    if (due.reading || due.delay === null || due.misfit) return null;
    const at = Math.max(due.from + due.delay, due.quietUntil);
    // Ten minutes without a touch, and it comes a quarter of an hour after the last one. What somebody waits for is not put off.
    return due.delay === 0 || at - activeAt < 600_000 ? at : Math.max(at, due.from + 900_000);
  }
  /** Something goes out by a timer now. `at`: when it had to, or null when nothing had to. */
  function checkTime(at) {
    if (!visible) fail('reads-while-hidden');
    else if (at === null) fail(due.misfit ? 'reads-after-a-misfit' : 'reads-for-no-reason');
    else if (Math.abs(time - at) > 1.001) fail(time < at ? 'reads-too-early' : 'reads-too-late');
  }
  /** What an answer says about a pause: whole seconds, at most a day, and a minute when it names no time that makes sense. */
  function hear(status, headers, code) {
    const header = headers.get('retry-after');
    if (header === undefined && code !== 'linear_rate_limited') return null;
    const seconds = header !== undefined && /^[0-9]+$/.test(header) && Number(header) > 0 ? Math.min(Number(header), DAY) : 60;
    if (status === 503) met.add(seconds === DAY ? 'pause of a day' : seconds === 60 ? 'pause of a minute' : 'pause');
    due.quietUntil = Math.max(due.quietUntil, time + seconds * 1000);
    return seconds;
  }

  // ---- the wire -----------------------------------------------------------------------------------------------------
  /** Bad weather: one fault for a while. */
  let storm = null;
  let healed = false;
  let requests = 0;
  /** The effect that is being run, while it is. A read that a pause has held back comes later, by itself. */
  let doing = null;
  /** The last read that the reducer asked for. */
  let reading = null;
  /** The tag that the address of the last read has sent. */
  let tag = null;
  /** What Linear held when the server read it for the last look. A page cannot know more than that. */
  let atLook = 0;
  const textAtLook = new Map();
  /** What `ending` wants for the next request of a kind. */
  const planned = { read: null, look: null, write: null, pause: null };
  function chooseFault(isWrite, isLook) {
    const kind = isWrite ? 'write' : isLook ? 'look' : 'read';
    const fault = planned[kind];
    planned[kind] = null;
    if (fault !== null || healed) return fault;
    if (storm !== null && time > storm.until) storm = null;
    const fits = (one) => (isWrite ? one !== 'misfit' : !ONLY_WRITES.includes(one));
    if (storm !== null && fits(storm.fault) && random() < 0.85) return storm.fault;
    return random() < 0.35 ? pick([...REQUEST.filter((one) => isOn.has(one) && fits(one)), 'slow']) : null;
  }
  const send = (path, { method, headers, body }) => {
    requests += 1;
    const isWrite = method !== 'GET';
    if (!isWrite && doing?.effect.do !== 'look') due.isOld = false; // what this read brings is newer than every write until now
    const attempt = doing?.attempt ?? null;
    const isLook = doing?.effect.do === 'look';
    const mine = isWrite || isLook ? null : reading;
    const plain = path.replace(/[?&]refresh=1/, '');
    log.push(`${Math.round(time)} ${method} ${path}`);
    if (isWrite) {
      if (attempt === null) fail('sends-by-itself');
      else if ((attempt.requests += 1) > 1) fail('sends-twice');
    } else {
      // Nobody runs an effect now, so this is the read that had to wait. A timer sends it, and that one obeys the same rules as a poll.
      if (doing === null) checkTime(due.waits === null ? null : expected());
      else if (doing.why !== 'person' && time < due.quietUntil - 1) fail('reads-too-early');
      if (mine !== null) due.waits = null;
      const isFresh = plain !== path;
      const mayBeCached =
        !isLook &&
        (mine?.effect.do === 'readSnapshot' && mine.effect.scope.kind === 'sample'
          ? true
          : mine?.why === 'poll' || mine?.effect.refresh === false);
      if (isFresh === mayBeCached) fail(isFresh ? 'reads-past-the-cache' : 'reads-from-the-cache');
      if ((headers['If-None-Match'] ?? null) !== (!isLook && tag?.path === plain ? tag.etag : null)) fail('wrong-tag');
    }
    const fault = chooseFault(isWrite, isLook);
    if (fault !== null) met.add(fault);
    const up = between(1, 60) + (fault === 'slow' ? between(500, 25_000) : 0);
    const down = between(1, 60) + (fault === 'slow' ? between(0, 9000) : 0);
    return new Promise((resolve, reject) => {
      /** The end of a read, for the rule above. `delay`: until the next one. */
      const ended = (delay) => {
        if (mine === null || mine !== reading) return;
        if (due.misfit && delay !== null) met.add('a failure after a misfit');
        Object.assign(due, { reading: false, from: time, delay: due.isOld ? 0 : delay });
      };
      /** The whole answer of a read has come, in our shape or in another one. */
      const isWhole = (isOurs) => {
        if (mine !== reading) return;
        due.misfit = !isOurs;
        if (!isOurs && due.isOld) met.add('a write during a misfit');
      };
      const lose = () => {
        ended(60_000);
        reject(new TypeError('Failed to fetch'));
      };
      after(up, () => {
        if (host === null || fault === 'refused') {
          lose();
          return;
        }
        const at = host;
        const once = () => {
          if (fault === 'stranger') return Promise.resolve({ status: pick([200, 404, 502]), headers: new Map(), body: '<!doctype html>' });
          if (isLook) {
            atLook = time;
            for (const { identifier } of demo.issues) textAtLook.set(identifier, summaryOf(identifier));
          }
          return inside.run({ attempt, fault }, () => serve(at, method, path, headers, body, at));
        };
        if (fault === 'restart') after(between(0, 3000), restart);
        if (fault === 'cut') {
          after(between(1, 300), lose);
          void once();
          return;
        }
        void once().then(async (first) => {
          let answer = first;
          // The connection ends before the answer. Chromium then sends the same request once more by itself, when the connection was used before.
          if (fault === 'lost') {
            if (random() < 0.5 || host !== at) {
              after(down, lose);
              return;
            }
            met.add('resent');
            if (attempt !== null) {
              attempt.resent = true;
              if (isOn.has('deleted') && random() < 0.5) deleteRoadmap(); // the world does not wait for the second copy
            }
            answer = await once();
          }
          if (fault === 'rateLimited' && random() < 0.3) {
            answer = { ...answer, headers: new Map(answer.headers).set('retry-after', pick(HEADERS)) };
            met.add('odd header');
          }
          if (fault === 'partial' && answer.status === 201 && path === '/api/issues') {
            const {
              result: { identifier, url },
            } = JSON.parse(answer.body);
            answer = {
              status: 502,
              headers: new Map(),
              body: JSON.stringify({
                ok: false,
                error: {
                  code: 'partial_failure',
                  message: 'm',
                  data: { created: { identifier, url }, failed: [{ kind: 'blocks', other: 'DEMO-2', code: 'c', message: 'm' }] },
                },
              }),
            };
          }
          const isMisfit = fault === 'misfit' && answer.status === 200;
          if (isMisfit)
            answer = {
              ...answer,
              body:
                random() < 0.5
                  ? answer.body.replace('"schemaVersion":1', '"schemaVersion":2')
                  : answer.body.replace(/"(total|issueCount)":\d+/, '"$1":1e999'),
            };
          after(down, () => {
            const isCut = fault === 'truncated' || fault === 'stranger';
            const code = isCut || answer.body === '' ? null : (JSON.parse(answer.body).error?.code ?? null);
            if (isMisfit) misfits.came += 1;
            if (code === 'shutting_down') met.add(isWrite ? 'write met shutting_down' : 'shutting_down');
            const pause = hear(answer.status, answer.headers, code);
            if (attempt !== null && !isCut)
              attempt.said =
                answer.status < 300 ? 'done' : code === 'partial_failure' ? 'partial' : answer.status < 500 ? 'refused' : 'unknown';
            if (mine !== null) {
              if (answer.status === 304) {
                isWhole(true);
                ended(tagDelay);
              } else if (answer.status !== 200 || isCut) ended(Math.min(pause ?? 60, 900) * 1000);
              else if (isMisfit) {
                isWhole(false);
                ended(null);
              } else {
                isWhole(true);
                const count = JSON.parse(answer.body).result.issues?.length ?? -1;
                const delay = count === -1 || due.shows === 'sample' ? null : Math.min(900, Math.max(60, 6 * (count + 4))) * 1000;
                ended(delay);
                if (mine === reading) {
                  tag = { path: plain, etag: answer.headers.get('etag') ?? '' };
                  tagDelay = delay;
                }
              }
            }
            resolve({
              status: answer.status,
              headers: { get: (name) => answer.headers.get(name.toLowerCase()) ?? null },
              json: async () => {
                if (isCut) throw new TypeError('network error');
                return JSON.parse(answer.body);
              },
            });
          });
        });
      });
    });
  };
  let tagDelay = null;

  // ---- the page -----------------------------------------------------------------------------------------------------
  let state;
  let events = 0;
  const isSameCreate = (a, b) =>
    a.kind !== 'meta' && a.kind === b.kind && a.title === b.title && (a.kind !== 'issue' || a.origin.id === b.origin.id);
  function check(before, event, step, why) {
    const [next, effects] = step;
    const promise = promises(before, event, step);
    if (promise !== null) fail(promise);
    const last = tries.at(-1);
    if (why === 'poll') checkTime(expected());
    if (event.type === 'answered' && last !== undefined && before.write.at === 'sending' && before.write.ticket === event.ticket) {
      last.known = event.answer.at !== 'unknown';
      if (event.answer.at !== last.said) fail('reads-the-answer-wrong');
    }
    if (event.type === 'lookGone' && before.write.at === 'checking' && !(before.write.command.origin.id === 'DEMO-1' && isGone()))
      fail('says-what-is-true');
    if (event.type === 'answered' && event.answer.at === 'unknown' && due.quietUntil > time) {
      due.isOld = true;
      if (!due.reading && due.shows !== 'sample') Object.assign(due, { from: time, delay: 0 });
      if (!due.reading && due.misfit) met.add('a write after a misfit');
    }
    // What the page says has to be what Linear holds, as far as anybody could know.
    if (next.notice !== null && next.notice !== before.notice && next.notice.say !== 'parentGone') {
      const { say, about, created } = next.notice;
      const landed = tries.filter((one) => one.command === about || isSameCreate(one.command, about)).flatMap((one) => one.landed);
      const text = about.kind === 'meta' ? summaryOf(about.key) : null;
      if ((say === 'created' || say === 'partly') && !landed.some(({ key }) => key === created)) fail('says-what-is-true');
      if (say === 'saved' && about.kind === 'meta' && text !== about.text && !met.has('others')) fail('says-what-is-true');
      // The browser sent it twice by itself, and only the second copy was refused, because its parent is gone by now. No page can know that.
      const isRefusedCopy =
        event.type === 'answered' && event.answer.at === 'refused' && event.answer.code === 'not_found' && last?.resent === true;
      if (say === 'refused' && last !== undefined && last.landed.length > 0) {
        if (isRefusedCopy) met.add('second copy refused');
        else fail('says-what-is-true');
      }
      if (say === 'unchanged' && about.kind === 'meta' && textAtLook.get(about.key) === about.text) fail('says-what-is-true');
    }
    if (event.type === 'looked' && before.write.at === 'checking' && before.write.command.kind !== 'meta') {
      const command = before.write.command;
      const unseen = tries
        .filter((one) => !one.known && isSameCreate(one.command, command))
        .flatMap((one) => one.landed)
        .filter(
          ({ key, at }) => at <= atLook && !(command.known ?? []).some((ref) => ref.key === key) && findIssue(demo, key) !== undefined,
        );
      const { write } = next;
      if (write.at === 'unsure' && Array.isArray(write.found) && unseen.some(({ key }) => !write.found.some((ref) => ref.key === key)))
        fail('says-what-is-true');
      if (effects.some((effect) => effect.do === 'send') && unseen.length > 0) fail('repeats-a-create');
    }
  }
  function apply(step, why) {
    state = step[0];
    for (const effect of step[1]) {
      if (effect.do === 'pushAddress') continue;
      if (effect.do === 'wake') {
        after(150, () => tell({ type: 'hoverDue', timer: effect.timer }, 'page'));
        continue;
      }
      const attempt =
        effect.do === 'send' ? { command: effect.command, landed: [], requests: 0, resent: false, known: false, said: 'unknown' } : null;
      if (attempt !== null) tries.push(attempt);
      const isRead = effect.do === 'readSnapshot' || effect.do === 'readRoadmaps';
      if (isRead) {
        reading = { effect, why };
        const place = effect.do === 'readRoadmaps' ? 'list' : `${effect.scope.kind} ${effect.scope.id} ${effect.scope.workspace}`;
        Object.assign(due, {
          place,
          misfit: due.misfit && place === due.place,
          reading: true,
          waits: why !== 'person' && time < due.quietUntil ? time : null,
          shows: effect.do === 'readRoadmaps' ? 'list' : effect.scope.kind === 'sample' ? 'sample' : 'board',
        });
      }
      doing = { effect, why, attempt };
      const sent = requests;
      void transport.run(effect, why);
      doing = null;
      if (due.waits !== null) met.add('a read waits');
      if (requests === sent && why === 'person')
        fail('lets-a-person-wait'); // a click is never held back, not even by a pause
      else if (requests === sent && isRead && due.waits === null) fail('reads-too-late'); // nothing holds it back
    }
  }
  function tell(event, why) {
    if ((events += 1) > 6000) throw new Broken('never-ends');
    if (why === 'person') touch();
    const before = state;
    const step = page.update(before, event);
    log.push(`${Math.round(time)} ${why} ${event.type}`);
    check(before, event, step, why);
    record?.(before, event, step, Math.round(time));
    apply(step, why);
  }
  /** The answers of another shape that have come, and the paths that the page has named. */
  const misfits = { came: 0, named: [] };
  const misfit = (path) => misfits.named.push(path);
  const transport = createTransport({ send, now: () => time, setTimer, clearTimer, tell, misfit });
  /** The pointer moves. A read that was put off because nobody was there comes at once. A hidden tab has no pointer. */
  function touch() {
    if (!visible) return;
    if (!due.reading && due.delay !== null && time > Math.max(due.from + due.delay, due.quietUntil))
      Object.assign(due, { from: time, delay: 0 });
    activeAt = time;
    transport.touched();
  }
  const setVisible = (on) => {
    if (on === visible) return;
    visible = on;
    if (on) activeAt = time;
    // Whoever comes back gets what is older than half a minute, or than half of its time, at once. The same holds for a read that came due meanwhile.
    if (on && due.delay !== null && !due.reading && (time - due.from > Math.max(30_000, due.delay / 2) || time >= due.from + due.delay))
      Object.assign(due, { from: time, delay: 0 });
    if (on && due.waits !== null) {
      if (time > due.quietUntil) met.add('a read waits for a hidden tab');
      due.waits = time;
    }
    transport.setVisible(on);
  };

  // ---- the person ---------------------------------------------------------------------------------------------------
  const TITLES = ['two', 'b', ' c  d '];
  const PLACES = [
    { kind: 'parent', id: 'DEMO-1', workspace: null },
    { kind: 'parent', id: 'DEMO-30', workspace: null },
    { kind: 'team', id: 'DEMO', workspace: null },
    { kind: 'sample' },
  ];
  const GOALS = ['meta', 'issue', 'roadmap'];
  const history = [];
  let goal = pick(GOALS);
  /** Somebody who wants something takes the next step towards it. Without a goal most runs only wander about. */
  function towards({ place, form, write, inputs }) {
    if (write.at === 'unsure') {
      if (write.found === null || write.found === 'gone')
        return pick([{ type: 'checkedAgain' }, { type: 'checkedAgain' }, { type: 'unsureDismissed' }]);
      const [ref] = write.found;
      return pick(
        ref === undefined
          ? [{ type: 'createdAnyway' }, { type: 'unsureDismissed' }]
          : [{ type: 'unsureDismissed' }, { type: 'foundOpened', ref }],
      );
    }
    if (goal !== 'meta') {
      if (form.at !== goal)
        return form.at !== 'closed'
          ? { type: 'formClosed' }
          : goal === 'roadmap'
            ? { type: 'roadmapFormOpened' }
            : place.at === 'showing' && place.board.kind === 'live'
              ? { type: 'issueFormOpened' }
              : { type: 'scopeChosen', scope: PLACES[0] };
      if (inputs[goal] === '') return { type: 'titleTyped', title: pick(TITLES) };
      goal = pick(GOALS);
      return { type: 'formSubmitted' };
    }
    if (form.at !== 'closed') return { type: 'formClosed' };
    if (place.at !== 'showing' || place.board.kind !== 'live') return { type: 'scopeChosen', scope: pick(PLACES) };
    if (place.open === null)
      return place.board.cards.length
        ? { type: 'cardOpened', key: pick(place.board.cards).key }
        : { type: 'scopeChosen', scope: PLACES[0] };
    if (page.draftShown(state) === null) return { type: 'metaTyped', text: pick(TITLES) };
    goal = pick(GOALS);
    return { type: 'metaSaved' };
  }
  function wander({ place, form }) {
    if (form.at !== 'closed') return pick([{ type: 'titleTyped', title: pick(TITLES) }, { type: 'formSubmitted' }, { type: 'formClosed' }]);
    const list = [
      { type: 'refreshed' },
      { type: 'roadmapFormOpened' },
      { type: 'issueFormOpened' },
      { type: 'cardClosed' },
      { type: 'navigated', to: { scope: null, card: null } },
      ...PLACES.map((scope) => ({ type: 'scopeChosen', scope })),
    ];
    if (place.at === 'showing')
      for (const { key } of place.board.cards.slice(0, 3)) list.push({ type: 'cardOpened', key }, { type: 'pointed', key });
    if (place.at === 'choosing')
      for (const { key, workspace } of place.roadmaps) list.push({ type: 'scopeChosen', scope: { kind: 'parent', id: key, workspace } });
    if (history.length) list.push({ type: 'navigated', to: pick(history) }, { type: 'navigated', to: pick(history) });
    return pick(list);
  }
  function act() {
    const event = (random() < 0.7 ? towards(state) : null) ?? wander(state);
    history.push(page.addressOf(state));
    tell(event, 'person');
  }
  function happen() {
    if (random() < 0.5) {
      const list = REQUEST.filter((fault) => isOn.has(fault) && fault !== 'restart');
      if (isOn.has('rateLimited')) list.push('rateLimited', 'rateLimited');
      if (list.length) storm = { fault: pick(list), until: time + between(5000, 400_000), pause: pick(PAUSES) };
    }
    const kind = pick(WORLD);
    if (!isOn.has(kind) || random() < 0.3) return;
    met.add(kind);
    log.push(`${Math.round(time)} world ${kind}`);
    if (kind === 'hidden') setVisible(!visible);
    else if (kind === 'restart') restart();
    else if (kind === 'deleted') deleteRoadmap();
    else {
      edit();
      if (random() < 0.5) addIssue(demo, `DEMO-${100 + events}`, { parent: isGone() ? null : 'DEMO-1', title: pick(TITLES).trim() });
    }
  }
  /** Somebody else changes an issue, so the next answer is no 304. */
  function edit() {
    const issue = findIssue(demo, 'DEMO-4');
    issue.description = upsertRoadmapMeta(issue.description, { summary: `other ${events}` });
  }

  // ---- the run ------------------------------------------------------------------------------------------------------
  const { setTimeout: a, clearTimeout: b, setInterval: c, clearInterval: d } = globalThis;
  /** `shutdown()` waits with the timers of the process. Here they are the virtual ones. */
  const node = (id) => ({
    id,
    unref() {
      return this;
    },
  });
  const every = (run, ms) => {
    const handle = node(0);
    const again = () => {
      handle.id = after(ms, () => {
        again();
        run();
      });
    };
    again();
    return handle;
  };
  Object.assign(globalThis, {
    setTimeout: (run, ms = 1) => node(after(ms, run)),
    clearTimeout: (timer) => {
      if (timer) cancel(timer.id);
    },
    setInterval: every,
    clearInterval: (timer) => {
      if (timer) cancel(timer.id);
    },
  });
  async function step() {
    const item = queue.shift();
    time = item.at;
    item.run();
    await settle();
    look();
    if (uncaught.length > 0) {
      const [cause] = uncaught.splice(0);
      if (cause instanceof Broken) throw cause;
      fail(`uncaught ${cause instanceof Error ? `${cause.name}: ${cause.message}` : typeof cause}`);
    }
    if (wrong !== null) throw new Broken(wrong);
  }
  /** A read that has not come by now. And the timers: one for the read that is to come, and none without one. */
  function look() {
    const at = expected();
    if (at !== null && time > at + 1.001) fail('reads-too-late');
    if (timers.size > (at === null ? 0 : 1)) isLeaking = true;
  }
  let broken = null;
  try {
    apply(page.start({ scope: pick([PLACES[0], PLACES[2], null]), card: null }), 'person');
    let when = 0;
    for (let i = 0; i < steps; i += 1) {
      when += random() < 0.7 ? between(10, 1500) : between(2000, 70_000);
      after(when, () => {
        if (i % 3 === 2) happen();
        act();
      });
    }
    while (queue.length > 0 && queue[0].at <= when + 1) await step();
    // The faults stop. The page has to find back to the truth by itself, once the longest pause is over.
    healed = true;
    setVisible(true);
    if (host === null) await untilUp();
    const calm = time + 90_000;
    while (queue.length > 0 && queue[0].at <= calm) await step();
    await goOn();
    await ending();
    await rest(1000);
    // Nobody is there for a while. Then somebody moves the pointer, or comes back to the tab.
    await rest(Math.max(0, due.quietUntil - time) + between(11, 14) * 60_000);
    await goOn();
    if (random() < 0.5) touch();
    else {
      setVisible(false);
      await rest(5000);
      setVisible(true);
    }
    await rest(3 * 60_000);
    while (due.reading) await step(); // a poll may just have begun
    await judge();
    if (wrong !== null) throw new Broken(wrong);
  } catch (cause) {
    if (!(cause instanceof Broken)) throw cause;
    broken = cause.message;
  } finally {
    Object.assign(globalThis, { setTimeout: a, clearTimeout: b, setInterval: c, clearInterval: d });
  }
  async function untilUp() {
    while (host === null) await step();
  }
  async function rest(ms) {
    const end = time + ms;
    while (queue.length > 0 && queue[0].at <= end) await step();
    time = end;
    look(); // nothing may be left to do, and that can be the fault
    if (wrong !== null) throw new Broken(wrong);
  }
  /** The page may have stopped reading because of an answer of another shape, and has said so. Only a person goes on from there. */
  async function goOn() {
    if (due.misfit && !due.reading) {
      after(1, () => tell({ type: 'refreshed' }, 'person'));
      met.add('stopped by a misfit');
    }
    await rest(1000);
  }
  /** One more thing goes wrong. The long calm after it shows what the page forgets to read again, and what it reads although it must not. */
  async function ending() {
    const kind = pick(['tab', 'list', 'sample', 'write', 'look', 'stranger', 'misfit', 'misfit', 'waits', 'waits']);
    log.push(`${Math.round(time)} the ending: ${kind}`);
    if (kind === 'tab') {
      await rest(between(0, 60_000));
      setVisible(false);
      await rest(between(20_000, 80_000));
      setVisible(true);
      return;
    }
    if (kind === 'list') {
      planned.read = pick(['refused', 'truncated', 'stranger']);
      tell({ type: 'navigated', to: { scope: null, card: null } }, 'person');
      return;
    }
    if (kind === 'sample') {
      tell({ type: 'scopeChosen', scope: { kind: 'sample' } }, 'person');
      return;
    }
    // Linear wants a long pause, and says so to the write itself or to the look after a write without an answer. Or another program answers that look.
    if (state.write.at === 'unsure') tell({ type: 'unsureDismissed' }, 'person');
    tell({ type: 'scopeChosen', scope: PLACES[2] }, 'person');
    await rest(2000);
    if (state.write.at !== 'idle' || state.place.at !== 'showing') return;
    const save = (text) => {
      tell({ type: 'cardOpened', key: pick(state.place.board.cards).key }, 'person');
      tell({ type: 'metaTyped', text: `${text} ${seed}` }, 'person');
      tell({ type: 'metaSaved' }, 'person');
    };
    if (kind === 'misfit') {
      // The server is newer now. A write meets a pause, while the first answer of another shape is on its way or after it. Then a refresh may fail.
      edit();
      Object.assign(planned, { read: 'misfit', write: 'rateLimited', pause: 5 });
      tell({ type: 'refreshed' }, 'person');
      save('ending');
      await rest(2000);
      if (random() < 0.5) return;
      planned.read = pick(['refused', 'truncated', 'stranger']);
      tell({ type: 'refreshed' }, 'person');
      return;
    }
    if (kind === 'waits') {
      // A write meets a pause, and the next one is saved. The read after it has to wait, and the pause ends while nobody looks.
      Object.assign(planned, { write: 'rateLimited', pause: pick([5, 60, 120]) });
      save('ending');
      await rest(1000);
      save('saved');
      await rest(between(100, 4000));
      setVisible(false);
      await rest(Math.max(0, due.quietUntil - time) + between(1000, 60_000));
      setVisible(true);
      return;
    }
    if (kind !== 'stranger') planned.pause = pick([120, 700, 1200, 2_147_484]);
    planned.write = kind === 'write' ? 'rateLimited' : 'refused';
    if (kind !== 'write') planned.look = kind === 'look' ? 'rateLimited' : 'stranger';
    save('ending');
  }
  /** What must be true once everything has calmed down. */
  async function judge() {
    const { place, write } = state;
    if (write.at === 'sending' || write.at === 'checking') fail('busy-forever');
    if (isLeaking) fail('leaves-a-timer');
    if (misfits.named.length !== misfits.came || misfits.named.some((path) => !/^(schemaVersion|.*(total|issueCount))$/.test(path)))
      fail('names-what-is-wrong');
    if (place.at === 'opening' || place.at === 'locating') fail('loads-forever');
    if (place.at === 'choosing' && !place.fresh) fail('stays-old');
    if (place.at === 'failed' && !(place.scope?.kind === 'parent' && findIssue(demo, place.scope.id) === undefined)) fail('stays-failed');
    if (place.at !== 'showing' || place.board.kind !== 'live') return;
    const { scope, cards } = place.board;
    if (scope.kind === 'parent' && findIssue(demo, scope.id) === undefined) {
      if (place.fresh) fail('stays-old');
      return;
    }
    const really = readSnapshot({
      ok: true,
      result: JSON.parse(
        JSON.stringify(await fetchRoadmapSnapshot({ orca: createFakeOrca(demo), [scope.kind]: scope.id, now: () => new Date(0) })),
      ),
    });
    const sorted = (list) => JSON.stringify(list.toSorted((x, y) => (x.key < y.key ? -1 : 1)));
    if (!place.fresh || !really.ok || sorted(cards) !== sorted(toBoard(scope, really.value).cards)) fail('stays-old');
  }
  return {
    broken,
    at: Math.round(time),
    events,
    requests,
    hash: createHash('sha256').update(log.join('\n')).digest('hex').slice(0, 12),
    log,
    met,
  };
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ options: { ms: { type: 'string', default: '0' } }, allowPositionals: true });
  const [from = 1, least = 120] = positionals.map(Number);
  const start = performance.now();
  const worked = () => process.cpuUsage().user / 1000;
  const ms = Number(values.ms);
  let count = 0;
  let bad = 0;
  const met = new Map();
  for (let seed = from; count < least || performance.now() - start < ms; seed += 1) {
    if (ms > 0 && count < least && worked() > 3 * ms) {
      console.log(`NO RESULT ${new BusyError(`only ${count} of ${least} seeds in ${Math.round(worked())} ms of its own work`).message}`);
      process.exit(BUSY);
    }
    count += 1;
    let trace = null;
    const {
      broken,
      at,
      met: seen,
    } = await simulate(REAL, seed, {
      record: (before, event, [after], ms) => {
        trace ??= recorder(before);
        trace.note(before, event, after, ms);
      },
    });
    for (const name of seen) met.set(name, (met.get(name) ?? 0) + 1);
    // What `ckTrace()` would give has to run again and to end in the same state.
    const again = trace === null ? { first: null, isSame: true } : replay(unpack(pack(trace.take(), '')).run);
    const wrong = broken ?? again.first?.promise ?? (again.isSame ? null : 'the trace ends elsewhere');
    if (wrong !== null) {
      bad += 1;
      console.log(`seed ${seed}: ${wrong} at ${at} ms`);
    }
  }
  console.log(`seeds ${from} to ${from + count - 1}: ${bad} broken, ${((performance.now() - start) / 1000).toFixed(1)} s`);
  console.log(
    [...met]
      .toSorted(([, x], [, y]) => y - x)
      .map(([name, times]) => `${name} ${times}`)
      .join(', '),
  );
  // Green and blind look the same: what never happens in 120 seeds is not tested.
  const needed = [
    ...[...REQUEST, ...WORLD, 'resent', 'write met shutting_down', 'stopped by a misfit'],
    ...['a write during a misfit', 'a write after a misfit', 'a failure after a misfit', 'a read waits', 'a read waits for a hidden tab'],
  ];
  const missing = least < 120 ? [] : needed.filter((name) => !met.has(name));
  if (missing.length > 0) console.log(`never happened: ${missing.join(', ')}`);
  console.log(`${bad === 0 && missing.length === 0 ? 'ok' : 'FAIL'} seeds ${from} to ${from + count - 1}: ${bad} broken`);
  process.exit(bad === 0 && missing.length === 0 ? 0 : 1);
}
