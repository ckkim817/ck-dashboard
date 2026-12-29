// Runs what the reducer asks for, and decides when the page reads by itself. The network, the clock and the timers come from outside, so a test can stand in for them.
import { isEnvelope, readCreated, readFailure, readOverview, readPartial, readSaved, readSnapshot, type Parsed } from '../core/schema.ts';
import { assertNever, isNonEmpty, toSeconds, type LiveScope, type RoadmapList, type Scope, type Seconds } from '../core/ids.ts';
import { toBoard, toHome, toRoadmaps, toSample } from '../state/board.ts';
import type { Answer, Board, Command, Effect, Event, Roadmap } from '../state/page.ts';
import { isStale, pollDelay, putOff, retryDelay } from '../state/poll.ts';

type Reply = {
  readonly status: number;
  readonly headers: { readonly get: (name: string) => string | null };
  readonly json: () => Promise<unknown>;
};
export type Outside = {
  /** The part of `fetch` that this file uses. */
  readonly send: (
    path: string,
    init: { readonly method: string; readonly headers: Readonly<Record<string, string>>; readonly body?: string },
  ) => Promise<Reply>;
  /** Milliseconds that never go back. */
  readonly now: () => number;
  readonly setTimer: (run: () => void, ms: number) => number;
  readonly clearTimer: (id: number) => void;
  /** Hands an event to the reducer. What it asks for comes back to `run` with the same `why`. */
  readonly tell: (event: Event, why: Why) => void;
  /** An answer came whole and has another shape: where its first wrong value stands, such as `issues.0.status`. */
  readonly misfit: (path: string) => void;
};
/** `wake` and `pushAddress` belong to the browser. */
export type Request = Exclude<Effect, { readonly do: 'wake' } | { readonly do: 'pushAddress' }>;
/** Who wants it. A `person` never waits. The `page` reads again after a write: at once, or when the pause is over and somebody looks. `poll` is the clock. */
export type Why = 'person' | 'page' | 'poll';

/** Without a usable `Retry-After` a pause lasts one minute. */
const MINUTE = toSeconds('60');
/** Left out when nobody has named one. The server refuses `null`, and takes its own. */
const inWorkspace = (workspace: string | null) => (workspace === null ? {} : { workspace });

function pathOf(place: LiveScope | RoadmapList): string {
  const query = Object.entries({
    ...(place.kind === 'roadmaps' ? {} : { [place.kind]: place.id }),
    ...inWorkspace(place.workspace),
  })
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&');
  return `/api/${place.kind === 'roadmaps' ? 'overview' : 'snapshot'}${query && `?${query}`}`;
}
/** Every write names the workspace of its origin, because two workspaces may both have a DEMO-1. */
function writeOf(command: Command): readonly [method: string, path: string, body: object] {
  const where = inWorkspace(command.origin.workspace);
  switch (command.kind) {
    case 'issue':
      return ['POST', '/api/issues', { parent: command.origin.id, title: command.title, ...where }];
    case 'roadmap':
      return ['POST', '/api/roadmaps', { title: command.title, ...where }];
    case 'meta':
      return ['PATCH', `/api/issues/${command.key}/meta`, { meta: { summary: command.text === '' ? null : command.text }, ...where }];
    default:
      return assertNever(command);
  }
}

type Reads = Extract<Request, { readonly do: 'readSnapshot' } | { readonly do: 'readRoadmaps' }>;
type Content =
  { readonly board: Board; readonly generatedAt: string } | { readonly roadmaps: readonly Roadmap[]; readonly home: string | null };
const SAMPLE = '/api/demo';
const placeOf = (request: Reads): string =>
  request.do === 'readRoadmaps'
    ? pathOf({ kind: 'roadmaps', workspace: null })
    : request.scope.kind === 'sample'
      ? SAMPLE
      : pathOf(request.scope);
/** Past the cache of the server. */
const fresh = (path: string): string => `${path}${path.includes('?') ? '&' : '?'}refresh=1`;
/** `misfit`: the answer came whole and has another shape. The server is newer than this page, and asking again cannot help. */
type Outcome =
  { readonly at: 'read'; readonly content: Content } | { readonly at: 'failed'; readonly wait: Seconds | null } | { readonly at: 'misfit' };

/** After how many ms the page reads again by itself. Null: only when a person asks. The sample never changes, and the list of roadmaps gives way to a loading screen while it is read, so a good one stays. */
function delayAfter(got: Outcome): number | null {
  switch (got.at) {
    case 'read':
      return 'board' in got.content && got.content.board.kind === 'live' ? pollDelay(got.content.board.cards.length) : null;
    case 'failed':
      return retryDelay(got.wait);
    case 'misfit':
      return null;
    default:
      return assertNever(got);
  }
}

export function createTransport({ send, now, setTimer, clearTimer, tell, misfit }: Outside) {
  /** Linear counts all requests together, so there is one pause for the whole page, whichever answer has asked for it. No answer makes it shorter. */
  let quietUntil = 0;
  /** The last read that was asked for. Another one before it is not needed any more: held back by a pause it is not sent, and under way its answer plans nothing. */
  let latest: Reads | null = null;
  let isReading = false;
  /** Lets the last read go on, while a pause holds it back. */
  let held: (() => void) | null = null;
  /** The address on the screen, when its last whole answer had another shape. The clock does not ask there again before an answer fits. A failure says nothing about that. */
  let misfitAt: string | null = null;
  /** A write of unknown result may be newer than what the last read brings. */
  let isOld = false;
  /** What the last read has brought, and the tag that its address has sent with it. */
  let last: { readonly path: string; readonly etag: string | null; readonly content: Content } | null = null;
  /** The next read by the clock: `delay` after the end of the last one. Null while a read is under way, and when there is no reason for one. */
  let next: { readonly from: number; readonly delay: number } | null = null;
  let timer: number | null = null;
  let visible = true;
  /** When somebody has touched the page last. */
  let activeAt = now();
  const left = (): Seconds | null => toSeconds(String(Math.max(0, Math.ceil((quietUntil - now()) / 1000))));

  /** When the next read comes. What a write or a person is waiting for (`delay` 0) is never put off. */
  function dueAt({ from, delay }: NonNullable<typeof next>): number {
    const at = Math.max(from + delay, quietUntil);
    return delay === 0 ? at : putOff(at, activeAt, from);
  }

  /** When the timer has to run: for the read that waits, or for the next one. Null: nobody looks, nothing is to come, or the answers have another shape. */
  function wakeAt(): number | null {
    if (!visible) return null;
    if (held !== null) return quietUntil;
    return next === null || misfitAt !== null ? null : dueAt(next);
  }

  /** The one place that sets the timer, and the page has only this one. Call it whenever `held`, `next`, `misfitAt`, `quietUntil`, `visible` or `activeAt` has changed. */
  function plan(): void {
    if (timer !== null) clearTimer(timer);
    timer = null;
    const at = wakeAt();
    if (at === null) return;
    timer = setTimer(
      () => {
        timer = null;
        if (held === null) tell({ type: 'refreshed' }, 'poll');
        else held();
      },
      Math.max(0, at - now()),
    );
  }

  /** One request, and null when no answer arrived. */
  async function ask(...[path, init]: Parameters<Outside['send']>) {
    const reply = await send(path, init).catch(() => null);
    if (reply === null) return null;
    const body: unknown = await reply.json().catch(() => null);
    const failure = readFailure(body);
    const header = reply.headers.get('Retry-After');
    // A header that names no time that makes sense still wants a pause.
    const wait =
      toSeconds(header) ?? (header !== null || (failure.ok && failure.value.error.code === 'linear_rate_limited') ? MINUTE : null);
    if (wait !== null) {
      quietUntil = Math.max(quietUntil, now() + wait * 1000);
      plan();
    }
    return { status: reply.status, body, wait, etag: reply.headers.get('ETag'), madeAt: reply.headers.get('X-Roadmap-Generated-At') };
  }

  /** Tells what is wrong in an answer of our server. A page of a proxy and half of an answer are none. */
  function checked<T>(read: (body: unknown) => Parsed<T>, body: unknown): Parsed<T> {
    const parsed = read(body);
    if (!parsed.ok && isEnvelope(body)) misfit(parsed.at);
    return parsed;
  }
  function boardIn(scope: Scope, body: unknown): Content | null {
    const read = checked(readSnapshot, body);
    return read.ok
      ? { board: scope.kind === 'sample' ? toSample(scope, read.value) : toBoard(scope, read.value), generatedAt: read.value.generatedAt }
      : null;
  }
  function listIn(body: unknown): Content | null {
    const read = checked(readOverview, body);
    return read.ok ? { roadmaps: toRoadmaps(read.value), home: toHome(read.value) } : null;
  }

  /** What the server did with a write. 4xx with a reason: nothing has changed. Everything that is not clear is `unknown`: a proxy page, 503 `shutting_down`, no answer at all. */
  async function answerTo(command: Command): Promise<Answer> {
    const [method, path, content] = writeOf(command);
    const reply = await ask(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(content) });
    const unknown = (): Answer => ({ at: 'unknown', retryAfter: left() });
    if (reply === null) return unknown();
    const { status, body } = reply;
    if (status < 300) {
      if (command.kind === 'meta') return checked(readSaved, body).ok ? { at: 'done', created: null } : unknown();
      const made = checked(readCreated, body);
      return made.ok ? { at: 'done', created: made.value.identifier } : unknown();
    }
    const failure = readFailure(body);
    if (!failure.ok) return unknown();
    const { code, data } = failure.value.error;
    // Only a create can end halfway. The same code for a saved text would be an answer that nobody has written down.
    if (code === 'partial_failure' && command.kind !== 'meta') {
      const partial = readPartial(data);
      const missing = partial.ok ? partial.value.failed.map(({ kind, other }) => `${kind}:${other}`) : [];
      return partial.ok && isNonEmpty(missing) ? { at: 'partial', created: partial.value.created.identifier, missing } : unknown();
    }
    return status >= 400 && status < 500 ? { at: 'refused', code } : unknown();
  }

  /** The content of a board or of the list. The page keeps the last one, so an answer without a change costs nothing. */
  async function fetchContent(request: Reads, path: string, refresh: boolean): Promise<Outcome> {
    const old = last?.path === path ? last : null;
    const headers = old?.etag ? { 'If-None-Match': old.etag } : {};
    const reply = await ask(refresh ? fresh(path) : path, { method: 'GET', headers });
    // Nothing has changed, so it is the very same board and React has nothing to draw. It is as new as this answer.
    if (reply?.status === 304 && old !== null) {
      const content = 'board' in old.content ? { ...old.content, generatedAt: reply.madeAt ?? old.content.generatedAt } : old.content;
      return { at: 'read', content };
    }
    // A page of a proxy, half of an answer or an error of the server says nothing about the next one.
    if (reply?.status !== 200 || !isEnvelope(reply.body)) return { at: 'failed', wait: reply?.wait ?? null };
    const content = request.do === 'readRoadmaps' ? listIn(reply.body) : boardIn(request.scope, reply.body);
    if (content === null) return { at: 'misfit' };
    if (latest === request) last = { path, etag: reply.etag, content };
    return { at: 'read', content };
  }

  async function read(request: Reads, why: Why): Promise<void> {
    const { ticket } = request;
    const path = placeOf(request);
    latest = request;
    isReading = true;
    next = null;
    held?.(); // the read before this one ends without a request
    held = null;
    if (path !== misfitAt) misfitAt = null;
    plan();
    while (why !== 'person' && quietUntil > now()) {
      const turn = Promise.withResolvers<void>();
      held = turn.resolve;
      plan();
      await turn.promise;
      if (latest !== request) return;
      held = null;
    }
    isOld = false;
    // A poll may be answered from the cache of the server, so ten tabs cost Linear no more than one. The sample knows no `refresh`.
    const got = await fetchContent(request, path, request.refresh && why !== 'poll' && path !== SAMPLE);
    if (latest === request) {
      isReading = false;
      if (got.at !== 'failed') misfitAt = got.at === 'misfit' ? path : null;
      const delay = isOld ? 0 : delayAfter(got);
      next = delay === null ? null : { from: now(), delay };
      plan();
    }
    if (got.at !== 'read') tell({ type: 'readFailed', ticket }, 'page');
    else if ('board' in got.content)
      tell({ type: 'snapshotRead', ticket, board: got.content.board, generatedAt: got.content.generatedAt }, 'page');
    else tell({ type: 'roadmapsRead', ticket, roadmaps: got.content.roadmaps, home: got.content.home }, 'page');
  }

  /** The page looks at nothing itself while Linear wants a pause, so what is on the screen may be older than the write. The clock reads it again as soon as the pause is over. */
  async function write({ command, ticket }: Extract<Request, { readonly do: 'send' }>): Promise<void> {
    const answer = await answerTo(command);
    if (answer.at === 'unknown' && answer.retryAfter !== null) {
      isOld = true;
      if (!isReading && latest !== null && placeOf(latest) !== SAMPLE) next = { from: now(), delay: 0 };
      plan();
    }
    tell({ type: 'answered', ticket, answer }, 'page');
  }

  async function look({ where, ticket }: Extract<Request, { readonly do: 'look' }>): Promise<Event> {
    const reply = await ask(fresh(pathOf(where)), { method: 'GET', headers: {} });
    // Only a 404 of our server says that the place was deleted, not the one of another program that has the port now. The list of roadmaps always is there.
    if (reply?.status === 404 && readFailure(reply.body).ok && where.kind !== 'roadmaps') return { type: 'lookGone', ticket };
    const body = reply?.status === 200 ? reply.body : null;
    if (where.kind === 'roadmaps') {
      const list = checked(readOverview, body);
      return list.ok
        ? { type: 'looked', ticket, entries: toRoadmaps(list.value).map((roadmap) => ({ ...roadmap, meta: '' })) }
        : { type: 'lookFailed', ticket };
    }
    const board = checked(readSnapshot, body);
    return board.ok
      ? { type: 'looked', ticket, entries: toBoard(where, board.value).cards.map((card) => ({ workspace: where.workspace, ...card })) }
      : { type: 'lookFailed', ticket };
  }

  return {
    run: async (request: Request, why: Why): Promise<void> => {
      switch (request.do) {
        case 'readSnapshot':
        case 'readRoadmaps':
          await read(request, why);
          break;
        case 'look':
          tell(await look(request), 'page');
          break;
        case 'send':
          await write(request);
          break;
        default:
          assertNever(request);
      }
    },
    /** Nothing goes out of a hidden tab by a timer, neither a poll nor the read that a pause has held back. Whoever comes back gets what is new at once, or as soon as the pause is over. */
    setVisible: (on: boolean): void => {
      visible = on;
      if (on) activeAt = now();
      if (on && next !== null && isStale(now() - next.from, next.delay)) next = { from: now(), delay: 0 };
      plan();
    },
    /** Somebody has moved the pointer or pressed a key. It happens often, so the timer only moves when the next read does. */
    touched: (): void => {
      const before = next === null ? null : dueAt(next);
      activeAt = now();
      if (next !== null && dueAt(next) !== before) plan();
    },
  };
}
