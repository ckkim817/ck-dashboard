// Visits every state that the real reducer can reach in a small world: every order of clicks, back and
// forward, answers, lost answers and timers. Breadth first, so the first counterexample is a shortest one.
// The world also holds what the server really stores, so that every claim of the page can be compared with it.
import {
  cleanTitle,
  draftKey,
  isSameRef,
  isSameScope,
  nextTicket,
  toIssueKey,
  toSeconds,
  type IssueKey,
  type LiveScope,
  type Ref,
  type RoadmapList,
  type Scope,
  type Ticket,
} from '../src/core/ids.ts';
import type { Address, Board, Card, Command, Create, Effect, Entry, Event, Roadmap, State, Step, Write } from '../src/state/page.ts';
import { broken as breaks, type Promised } from '../src/state/promises.ts';
export type Core = Pick<typeof import('../src/state/page.ts'), 'update' | 'start' | 'addressOf' | 'draftShown'> & {
  /** Changed promises, when the promises themselves are tested. */ readonly broken?: typeof breaks;
};

export type Part = 'hover' | 'meta' | 'issue' | 'roadmap';
export interface Limits {
  readonly parts: readonly Part[];
  readonly scopes: readonly (keyof typeof SCOPES)[];
  readonly history: number;
  readonly waiting: number;
  readonly texts: readonly string[];
  readonly made: number;
  /** A create whose answer was lost may still take effect later, once. */ readonly late?: boolean;
  /** Somebody else may delete the issue DEMO-2 and the roadmap A, once each. */ readonly gone?: boolean;
  /** An answer may be lost to the rate limit of Linear, with `Retry-After`. */ readonly pause?: boolean;
  /** A person may submit something while the result of another create is unknown, also the same thing once more. */ readonly again?: boolean;
  /** Nobody clicks a card here, which keeps the world small. */ readonly closed?: boolean;
  /** Somebody else may create an issue with the first of the titles in another roadmap of the same team, once. */ readonly rival?: boolean;
  /** Only so many different creates lose their answer, which keeps the world small. */ readonly unsure?: number;
  /** The server has a default workspace. Whoever names none gets the list of that one alone, and so the page knows it, however many are connected. */ readonly own?: boolean;
}
export interface Result {
  readonly found: { readonly invariant: string; readonly path: readonly string[] } | null;
  readonly states: number;
  readonly moves: number;
  readonly depth: number;
  readonly ms: number;
  readonly complete: boolean;
}

const PROMISED = process.env['PROMISES'] !== 'off';

/** A ticket after it was renumbered. A raw `Ticket` is not one, so a new ticket in the state does not compile until `keyOf` renumbers it. */
type Renumbered = `#${number}`;
/** Long, the same in many worlds, and never changed (`still`). So the key holds a number for each, and its text is written once. */
type Shared = Board | Command | Server;
type Numbered = `@${number}`;
/** What a part of the state must look like in the key: every field at every depth, a list instead of a Map. What text would lose is `never`: a field that may be missing or undefined (write `| null`), a Set, a function. */
type Keyed<T> = T extends Ticket
  ? Renumbered
  : T extends string | number | boolean | null
    ? T
    : T extends Shared
      ? Numbered
      : T extends ReadonlyMap<infer Key, infer Value>
        ? readonly (readonly [Key, Keyed<Value>])[]
        : T extends ReadonlySet<unknown> | ((...args: never) => unknown)
          ? never
          : Fields<T>;
type Fields<T> = { readonly [P in keyof T]-?: undefined extends T[P] ? never : Keyed<T[P]> };
/** Does not compile when something of the state does not fit the key. Then two kinds have become one there, or a value is always the same. */
type Holds<Key, _Whole extends Key> = true;
/** `true` when no field is left over. Otherwise its name, so that the compiler says it. */
type None<Left> = [Left] extends [never] ? true : Left;
const list = <Key, Value>(map: ReadonlyMap<Key, Value>): readonly (readonly [Key, Value])[] => [...map];

/** Whatever the reducer gets or returns never changes afterwards. A change in place would change the state from before too, and then no comparison of the two can see it.
 *  The compiler refuses it for a list and for a Map. An object with `readonly` fields it lets through wherever fields that may change are wanted, so here such a change throws. */
function still<T>(value: T): T {
  if (Array.isArray(value)) {
    for (const one of value) still(one); // the list itself is not frozen: V8 then takes a third longer to write the key
  } else if (typeof value === 'object' && value !== null && !(value instanceof Map) && !Object.isFrozen(value)) {
    for (const one of Object.values(value)) still(one);
    Object.freeze(value);
  }
  return value;
}

/** The compiler knows that this is an issue key only after the check of ids.ts. */
const issueKey = (text: string): IssueKey => {
  const key = toIssueKey(text);
  if (key === null) throw new Error(`not an issue key: ${text}`);
  return key;
};
const KEYS = Array.from({ length: 60 }, (_, i) => issueKey(`DEMO-${i + 1}`));
const K = (n: number): IssueKey => KEYS[n - 1] ?? issueKey(`DEMO-${n}`);
/** What the sizes of the lists here rule out, said to the compiler. */
function sure<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('a place that is not there');
  return value;
}
/** OTHER is a second workspace with the same keys and titles. BARE is an address that names no workspace, such as a link that somebody typed. */
const SCOPES = {
  A: { kind: 'parent', id: 'DEMO-1', workspace: 'W1' },
  T: { kind: 'team', id: 'DEMO', workspace: 'W1' },
  P: { kind: 'project', id: 'PROJECT', workspace: 'W1' },
  EMPTY: { kind: 'team', id: 'VOID', workspace: 'W1' },
  OTHER: { kind: 'parent', id: 'DEMO-1', workspace: 'W2' },
  BARE: { kind: 'parent', id: 'DEMO-1', workspace: null },
  SAMPLE: { kind: 'sample' },
} as const satisfies Record<string, Scope>;
/** A ticket that no request ever had. */
const NOBODY = Array.from({ length: 10_000 }).reduce<Ticket>((ticket) => nextTicket(ticket), nextTicket(0));

type Made = Card & { readonly parent: IssueKey; readonly workspace: string };
/** What the server stores beside what was there from the start. The team board holds the same issue as the roadmap, and one more, which belongs to another roadmap.
 *  The project holds the roadmap and only that other issue, and no new issue ever gets there. */
interface Server {
  /** By workspace and key. */ readonly meta: Readonly<Record<string, string>>;
  readonly issues: readonly Made[];
  readonly roadmaps: readonly Roadmap[];
  /** What somebody else has deleted in W1. */ readonly gone: readonly IssueKey[];
  /** The second workspace is connected too. */ readonly two: boolean;
  /** See `Limits`. */ readonly own: boolean;
  /** People have worked here before the page opens, so its cards have texts and a title has blanks around it, as Linear keeps them. */ readonly used: boolean;
}
/** The workspace that is meant when nobody names one: the only one, or the default of the server. A server that cannot tell refuses, and every request may be refused. */
const HOME = 'W1';
const named = (scope: LiveScope): LiveScope => (scope.workspace === null ? { ...scope, workspace: HOME } : scope);
/** A request on its way. A read may bring what the server had when it was asked, or what it has now. A write that has taken effect has `created`, which is null for a saved text. */
interface Request {
  readonly effect: Effect;
  readonly asked: Server;
  readonly created?: IssueKey | null;
  readonly lost?: true;
}
interface World {
  readonly state: State;
  readonly past: readonly Address[];
  readonly future: readonly Address[];
  readonly waiting: readonly Request[];
  readonly server: Server;
  /** What the command that is being sent has really created. The page cannot see it. */ readonly truth: readonly IssueKey[];
  /** What took effect after its answer was lost, and what somebody else has created. */ readonly late: readonly Ref[];
  /** Creates that the page has sent and never learned the result of. */ readonly lost: readonly string[];
  /** What they have really made, until a question has shown it to the person. */ readonly hidden: readonly Ref[];
}

/** What a card says. The text from the start is the one that a person types later, without the blanks around it: whoever drops blanks takes one for the other. */
const metaOf = (server: Server, at: string, key: IssueKey): string =>
  server.meta[`${at}/${key}`] ?? (server.used && (key === K(2) || key === K(3)) ? `a  For ${at}/${key}` : '');
export const cardsOf = (server: Server, scope: LiveScope): readonly Card[] => {
  const at = scope.workspace ?? HOME;
  const here = at === HOME;
  return scope.id === 'VOID'
    ? []
    : [
        ...((scope.id === 'DEMO-1' || scope.kind === 'team') && !(here && server.gone.includes(K(2)))
          ? [{ key: K(2), title: server.used ? ' two ' : 'two' }]
          : []),
        ...(scope.kind !== 'parent' ? [{ key: K(3), title: 'three' }] : []),
        ...server.issues.filter(
          (card) => card.workspace === at && (scope.kind === 'team' || (scope.kind === 'parent' && card.parent === scope.id)),
        ),
      ].map(({ key, title }) => ({ key, title, meta: metaOf(server, at, key) }));
};
const parentsOf = (server: Server, scope: LiveScope): readonly IssueKey[] =>
  scope.id === 'VOID'
    ? []
    : scope.kind === 'parent'
      ? [issueKey(scope.id)]
      : roadmapsOf(server, HOME)
          .map(({ key }) => key)
          .filter((key) => scope.kind === 'team' || key === K(1));
const startOf = ({ scopes, own = false }: Limits): Server => ({
  meta: {},
  issues: [],
  roadmaps: [],
  gone: [],
  two: scopes.includes('OTHER'),
  own,
  used: true,
});
const BOARDS = new WeakMap<Server, Map<string, Board>>();
/** The board names its workspace, also when the address did not. While nothing has changed it is the very same object, as after a 304. */
export const boardOf = (server: Server, scope: Scope): Board => {
  const known = BOARDS.get(server) ?? new Map<string, Board>();
  const name = scope.kind === 'sample' ? '' : `${scope.kind}/${scope.id}/${scope.workspace}`;
  const board = known.get(name) ?? readBoard(server, scope);
  BOARDS.set(server, known.set(name, still(board)));
  return board;
};
/** When the server made a board. The page only shows it. */
const MADE = '2026-01-20T08:00:00.000Z';
/** The page never decides by the drawing, so one drawing is enough here. */
const GRID: Board['grid'] = { dag: { columns: 0, tentativeCol: null }, lanes: [], issues: [], edges: [] };
const readBoard = (server: Server, scope: Scope): Board =>
  scope.kind === 'sample'
    ? { kind: 'sample', scope, cards: [{ key: K(2), title: 'sample', meta: '' }], grid: GRID }
    : { kind: 'live', scope: named(scope), cards: cardsOf(server, scope), parents: parentsOf(server, scope), grid: GRID };
export const roadmapsOf = (server: Server, workspace: string | null = null): readonly Roadmap[] =>
  [
    { workspace: HOME, key: K(1), title: 'one' },
    { workspace: HOME, key: K(4), title: 'four' },
    ...(server.two ? [{ workspace: 'W2', key: K(1), title: 'one' }] : []),
    ...server.roadmaps,
  ].filter(
    (roadmap) =>
      ((workspace === null && !server.own) || roadmap.workspace === (workspace ?? HOME)) &&
      !(roadmap.workspace === HOME && server.gone.includes(roadmap.key)),
  );
/** The only workspace in the list of somebody who has named none. With more than one in it, nobody can tell which one the server takes. */
const homeOf = (server: Server): string | null => (server.two && !server.own ? null : HOME);
/** It matters only to a roadmap that is asked for twice. In every other world the page knows it from the start, because not to know it would show every state twice and nothing new. `LEARNS=all` starts them all like a page that has just opened. */
const learnsHome = ({ parts, again = false }: Limits): boolean => process.env['LEARNS'] === 'all' || (again && parts.includes('roadmap'));
/** What a look at this place brings. */
const entriesOf = (server: Server, where: LiveScope | RoadmapList): readonly Entry[] =>
  where.kind === 'roadmaps'
    ? roadmapsOf(server, where.workspace).map((roadmap) => ({ ...roadmap, meta: '' }))
    : cardsOf(server, where).map((card) => ({ workspace: where.workspace ?? HOME, ...card }));
/** The answer to a look. */
const lookedAt = (server: Server, { where, ticket }: Effect & { readonly do: 'look' }): Event => ({
  type: 'looked',
  ticket,
  entries: entriesOf(server, where),
});
/** The list of roadmaps has changed since the server was asked for it. */
const isOld = (asked: Server, server: Server): boolean => asked.roadmaps !== server.roadmaps || asked.gone !== server.gone;
/** The roadmap of this scope was deleted: reads of it fail, and nothing can be created in it. */
export const isGone = (server: Server, scope: Scope | RoadmapList): boolean =>
  scope.kind === 'parent' && scope.workspace !== 'W2' && server.gone.some((key) => key === scope.id);

const isAmong = (list: readonly Ref[], ref: Ref): boolean => list.some((other) => isSameRef(other, ref));
const signature = ({ origin, title }: Pick<Create, 'origin' | 'title'>): string =>
  `${origin.workspace ?? HOME}/${origin.kind === 'parent' ? origin.id : 'roadmap'}/${cleanTitle(title)}`;
/** What this title has made in this roadmap, or in this list of roadmaps, and the command did not know of, whichever request it was. */
const unseen = (server: Server, command: Create): readonly Ref[] =>
  (command.kind === 'issue' ? server.issues.filter(({ parent }) => parent === command.origin.id) : server.roadmaps).filter(
    (entry) =>
      entry.title === cleanTitle(command.title) &&
      entry.workspace === (command.origin.workspace ?? HOME) &&
      !command.known?.some((ref) => isSameRef(ref, entry)),
  );
/** It has this title and stands where the command belongs, so it may be the new one. An issue of another roadmap, or in another workspace, never is. */
const mayBeIt = (server: Server, command: Create, ref: Ref): boolean =>
  entriesOf(server, command.origin).some((entry) => isSameRef(entry, ref) && cleanTitle(entry.title) === cleanTitle(command.title));
const isNew = (server: Server, command: Create, ref: Ref): boolean =>
  (command.kind === 'issue' ? server.issues : server.roadmaps).some((entry) => isSameRef(entry, ref));

export function applied(server: Server, command: Command): { readonly server: Server; readonly created: IssueKey | null } {
  // Whoever names no workspace writes into the first one, whatever board is on the screen.
  const workspace = command.origin.workspace ?? HOME;
  const count = (list: readonly { readonly workspace: string | null }[]) => list.filter((entry) => entry.workspace === workspace).length;
  if (command.kind === 'meta')
    return { server: { ...server, meta: { ...server.meta, [`${workspace}/${command.key}`]: command.text } }, created: null };
  if (command.kind === 'issue') {
    const key = K(20 + count(server.issues));
    return {
      server: {
        ...server,
        issues: [...server.issues, { key, title: cleanTitle(command.title), meta: '', parent: command.origin.id, workspace }],
      },
      created: key,
    };
  }
  const key = K(30 + count(server.roadmaps));
  return { server: { ...server, roadmaps: [...server.roadmaps, { workspace, key, title: cleanTitle(command.title) }] }, created: key };
}

/** The first place where the key, read back, does not say what the world holds, or null. The types see a field that is missing. Only this sees a value that is always the same.
 *  Every number is a ticket, and each must have got a number of its own. */
function lostIn(held: unknown, said: unknown, names: Map<unknown, unknown>, at: string): string | null {
  if (at.endsWith('.grid')) return JSON.stringify(held) === JSON.stringify(said) ? null : at; // the places of the cards: numbers, and no ticket among them
  if (typeof held === 'number') {
    if (!names.has(held) && ![...names.values()].includes(said)) names.set(held, said);
    return typeof said === 'string' && said.startsWith('#') && names.get(held) === said ? null : at;
  }
  if (held === null || said === null || typeof held !== 'object' || typeof said !== 'object') return held === said ? null : at;
  const from = new Map<string, unknown>(Object.entries(held instanceof Map ? [...held] : held));
  const to = new Map<string, unknown>(Object.entries(said));
  for (const name of new Set([...from.keys(), ...to.keys()])) {
    const lost = lostIn(from.get(name), to.get(name), names, at === '' ? name : `${at}.${name}`);
    if (lost !== null) return lost;
  }
  return null;
}
const listed = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** Remembers texts by a fingerprint of 64 bits, in two lanes. Among four million texts a clash has a chance of 1 in two million. */
class Seen {
  size = 0;
  /** The text as bytes, read four at a time. */
  readonly #bytes = Buffer.alloc(1 << 16);
  readonly #words = new Uint32Array(this.#bytes.buffer, this.#bytes.byteOffset, this.#bytes.length / 4);
  #low = new Uint32Array(1 << 16);
  #high = new Uint32Array(1 << 16);
  /** One more than the number of the text. 0 is an empty place. */ #ids = new Uint32Array(1 << 16);
  /** The number of a known text, or -1 when it is new. */
  add(text: string): number {
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    const words = this.#words;
    const end = this.#bytes.write(text);
    if (end > this.#bytes.length - 4) throw new Error('a key that is too long');
    this.#bytes.fill(0, end, end + 3);
    for (let i = 0; i * 4 < end; i += 1) {
      const word = words[i] ?? 0;
      // A product carries nothing down to its lower bits, so each step also moves the upper ones there.
      a = Math.imul(a ^ word, 2654435761);
      a ^= a >>> 15;
      b = Math.imul(b ^ word, 1597334677);
      b ^= b >>> 13;
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    const old = this.#put(a >>> 0, b >>> 0, this.size + 1);
    if (old === -1 && (this.size += 1) * 2 > this.#low.length) this.#grow();
    return old;
  }
  #put(a: number, b: number, id: number): number {
    const low = this.#low;
    const high = this.#high;
    const ids = this.#ids;
    const mask = low.length - 1;
    for (let at = a & mask; ; at = (at + 1) & mask) {
      const held = ids[at] ?? 0;
      if (held === 0) {
        low[at] = a;
        high[at] = b;
        ids[at] = id;
        return -1;
      }
      if (low[at] === a && high[at] === b) return held - 1;
    }
  }
  #grow() {
    const low = this.#low;
    const high = this.#high;
    const ids = this.#ids;
    const size = low.length * 2;
    this.#low = new Uint32Array(size);
    this.#high = new Uint32Array(size);
    this.#ids = new Uint32Array(size);
    ids.forEach((id, at) => {
      if (id) this.#put(low[at] ?? 0, high[at] ?? 0, id);
    });
  }
}

const sameAddress = (a: Address, b: Address) => a.card === b.card && isSameScope(a.scope, b.scope);
/** The ticket of the read that this place waits for. */
const readOf = (place: State['place']): Ticket | null => ('read' in place ? (place.read?.ticket ?? null) : null);
/** The unsaved text of the open card, looked up by its workspace and its key and not with the help of the page. */
const typedOf = ({ place, drafts }: State): string | undefined =>
  place.at === 'showing' && place.board.kind === 'live' && place.open !== null
    ? drafts.get(draftKey(place.board.scope, place.open))
    : undefined;
/** The invariants. A name that is not here does not compile, and `corpus` wants a planted bug for each of them and for each promise. */
export const INVARIANTS = [
  'address-is-drawer',
  'scope-is-address',
  'card-is-not-a-scope',
  'loading-forever',
  'no-dead-end',
  'sample-is-clean',
  'sample-write',
  'person-sends',
  'two-writes',
  'busy-forever',
  'write-survives',
  'every-write-ends',
  'no-blind-resend',
  'says-what-is-true',
  'write-stays-home',
  'typing-is-safe',
  'fresh-is-fresh',
  'late-is-dropped',
  'nothing-is-dead',
  'open-is-on-board',
] as const;
type Invariant = (typeof INVARIANTS)[number];
class Broken extends Error {
  by = '';
  constructor(rule: Invariant | Promised) {
    super(rule);
  }
}

/** What each kind of step is for. `true`: it did its job. `false`: it did not. `null`: there was nothing to do.
 *  The other rules forbid wrong states, so a button that does nothing breaks none of them. What the page offers a person must never be `false`,
 *  and a world passes only when every kind of step has done its job in it at least once. */
type EventOf = { readonly [T in Event['type']]: Extract<Event, { readonly type: T }> };
const PURPOSE: { readonly [T in keyof EventOf]: (before: State, after: State, event: EventOf[T]) => boolean | null } = {
  scopeChosen: (_, { place }, { scope }) => place.at === 'opening' && place.wanted === null && isSameScope(place.scope, scope),
  cardOpened: ({ place: old }, { place }, { key }) =>
    place.at !== 'showing' || place.open !== key ? false : old.at === 'showing' && old.open === key ? null : true,
  cardClosed: ({ place: old }, { place }) =>
    old.at === 'showing' && old.open !== null ? place.at === 'showing' && place.open === null : null,
  pointed: (_, { place }, { key }) =>
    key === null
      ? place.at === 'showing' && place.hover.at === 'none'
        ? null
        : false
      : place.at === 'showing' && place.hover.at === 'waiting' && place.hover.card === key,
  hoverDue: (_, { place }) => place.at === 'showing' && place.hover.at === 'on',
  metaTyped: ({ place }, after, { text }) =>
    place.at === 'showing' && place.board.kind === 'live' && place.open !== null ? typedOf(after) === text : null,
  metaSaved: (before, { write }) => {
    const text = before.write.at === 'idle' ? typedOf(before) : undefined;
    return text === undefined ? null : write.at === 'sending' && write.command.kind === 'meta' && write.command.text === text;
  },
  issueFormOpened: ({ place }, { form }) =>
    place.at === 'showing' && place.board.kind === 'live' && place.board.parents.length ? form.at === 'issue' : null,
  roadmapFormOpened: (_, { form }) => form.at === 'roadmap',
  formClosed: ({ form: old }, { form }) => (old.at === 'closed' ? null : form.at === 'closed'),
  titleTyped: ({ form, inputs: old }, { inputs }, { title }) =>
    form.at === 'closed' ? null : inputs[form.at] !== title ? false : old[form.at] === title ? null : true,
  formSubmitted: ({ form, inputs, write: old }, { write }) =>
    form.at === 'closed' || old.at !== 'idle' || cleanTitle(inputs[form.at]) === ''
      ? null
      : write.at === 'sending' || (write.at === 'checking' && write.again),
  refreshed: ({ place: old }, { place }) =>
    old.at !== 'showing' && old.at !== 'failed' && old.at !== 'choosing' ? null : readOf(place) !== null && readOf(place) !== readOf(old),
  checkedAgain: (_, { write }) => write.at === 'checking' && !write.again,
  createdAnyway: (_, { write }) => write.at === 'checking' && write.again,
  foundOpened: (before, { write }) => before.write.at === 'unsure' && write.at === 'idle',
  unsureDismissed: (before, { write }) => before.write.at === 'unsure' && write.at === 'idle',
  navigated: (before, { place }) => before.place !== place,
  snapshotRead: (before, { place }) => before.place.at === 'opening' && place.at === 'showing',
  roadmapsRead: (_, { place, home }, event) => place.at === 'choosing' && home === event.home,
  readFailed: (_, { place }) => place.at === 'failed',
  answered: (before, { write, notice }) =>
    write.at === 'checking' || write.at === 'unsure' || (notice !== before.notice && notice !== null),
  looked: (before, { write, notice }) => write.at === 'unsure' || write.at === 'sending' || (notice !== before.notice && notice !== null),
  lookFailed: (before, { write, notice }) =>
    (write.at === 'unsure' && write.found === null) || (notice !== before.notice && notice !== null),
  lookGone: (before, { write, notice }) =>
    (write.at === 'unsure' && write.found === 'gone') || (notice !== before.notice && notice !== null),
};
const purposeOf = <T extends keyof EventOf>(event: EventOf[T] & { readonly type: T }, before: State, after: State): boolean | null =>
  PURPOSE[event.type](before, after, event);
const writeOf = (kind: 'meta' | 'issue' | 'roadmap') =>
  ['answered done', 'answered refused', 'answered unknown', 'looked', 'lookFailed', ...(kind === 'issue' ? ['answered partial'] : [])].map(
    (goal) => `${goal} ${kind}`,
  );
const createOf = (kind: 'issue' | 'roadmap') => [
  `${kind}FormOpened`,
  'formClosed',
  `titleTyped ${kind}`,
  `formSubmitted ${kind}`,
  ...writeOf(kind),
  `looked again ${kind}`,
  'checkedAgain',
  'createdAnyway',
  'foundOpened',
  ...(kind === 'issue' ? ['foundOpened here'] : []),
  'unsureDismissed',
];
const GOALS: { readonly [P in Part]: readonly string[] } = {
  hover: ['pointed', 'hoverDue'],
  meta: ['metaTyped', 'metaSaved', ...writeOf('meta')],
  issue: createOf('issue'),
  roadmap: createOf('roadmap'),
};
const goalsOf = (limits: Limits): readonly string[] => [
  ...(limits.again
    ? limits.parts.filter((part) => part === 'issue' || part === 'roadmap').map((part) => `formSubmitted ${part} in doubt`)
    : []),
  ...(limits.pause
    ? limits.parts
        .filter((part) => part !== 'hover')
        .flatMap((part) =>
          ['showing', 'opening', ...(limits.history > 1 || part === 'roadmap' ? ['locating', 'choosing'] : [])].map(
            (at) => `answered pause ${part} ${at}`,
          ),
        )
    : []),
  ...(limits.scopes.includes('BARE') ? ['snapshotRead named'] : []),
  'scopeChosen',
  ...(limits.closed ? [] : ['cardOpened', 'cardClosed']),
  'refreshed showing',
  'refreshed failed',
  'refreshed choosing',
  'snapshotRead',
  'roadmapsRead',
  'readFailed opening',
  'readFailed locating',
  ...(limits.history > 1 ? ['navigated'] : []),
  ...(limits.gone && limits.parts.includes('issue') ? ['lookGone issue', 'unsureDismissed gone', 'checkedAgain gone'] : []),
  ...limits.parts.flatMap((part) => GOALS[part]),
];
/** The goal that this step has reached, or null. */
function goal(event: Event, before: State, after: State): string | null {
  if (purposeOf(event, before, after) !== true) return null;
  const kind = (write: Write) => (write.at === 'idle' ? '' : ` ${write.command.kind}`);
  switch (event.type) {
    case 'titleTyped':
      return `titleTyped ${before.form.at}`;
    case 'formSubmitted':
      return `formSubmitted${kind(after.write)}${after.write.at === 'checking' ? ' in doubt' : ''}`;
    case 'answered': {
      // A refusal is told as one, an unknown result is looked up, and a success empties the field it came from.
      const { answer } = event;
      const command = before.write.at === 'idle' ? null : before.write.command;
      if (answer.at === 'unknown' && answer.retryAfter !== null) return `answered pause${kind(before.write)} ${before.place.at}`;
      if ((answer.at === 'unknown') !== (after.write.at === 'checking')) return null;
      if ((answer.at === 'done' || answer.at === 'partial') && command && command.kind !== 'meta' && after.inputs[command.kind] !== '')
        return null;
      return `answered ${answer.at}${kind(before.write)}`;
    }
    case 'looked':
      return `${after.write.at === 'sending' ? 'looked again' : 'looked'}${kind(before.write)}`;
    case 'lookFailed':
    case 'lookGone':
      return `${event.type}${kind(before.write)}`;
    case 'refreshed':
    case 'readFailed':
      return `${event.type} ${before.place.at}`;
    case 'foundOpened':
      return after.place.at === 'showing' ? 'foundOpened here' : 'foundOpened';
    case 'snapshotRead':
      return before.place.at === 'opening' && before.place.scope.kind !== 'sample' && before.place.scope.workspace === null
        ? 'snapshotRead named'
        : 'snapshotRead';
    case 'unsureDismissed':
    case 'checkedAgain':
      return before.write.at === 'unsure' && before.write.found === 'gone' ? `${event.type} gone` : event.type;
    case 'cardClosed':
    case 'cardOpened':
    case 'createdAnyway':
    case 'formClosed':
    case 'hoverDue':
    case 'issueFormOpened':
    case 'metaSaved':
    case 'metaTyped':
    case 'navigated':
    case 'pointed':
    case 'roadmapFormOpened':
    case 'roadmapsRead':
    case 'scopeChosen':
      return event.type;
  }
}

const pushesAt = (effects: readonly Effect[]): boolean => effects.some((effect) => effect.do === 'pushAddress');

/** The model: what a person, the browser, the server and somebody else can do next, and the rules. The full visit and the walk share it. */
function machine(core: Core, limits: Limits, reached: Set<string>) {
  const parts = new Set(limits.parts);
  const scopes = limits.scopes.map((name) => SCOPES[name]);
  const promiseBroken = (before: State, event: Event, step: Step): Promised | null =>
    PROMISED ? (core.broken ?? breaks)(before, event, step) : null;
  /** A step of the reducer. Everything it gets is `still`, so whatever it changes in place throws here. */
  const update: Core['update'] = (state, event) => {
    try {
      return core.update(state, event);
    } catch (thrown) {
      if (!(thrown instanceof TypeError && thrown.message.includes('read only property'))) throw thrown;
      const error = new Broken('nothing-else-moves');
      error.by = `${JSON.stringify(event)} (in place: ${thrown.message})`;
      throw error;
    }
  };

  /** What a person can do now. The view offers exactly these, so a missing one is a missing button. */
  function choices(state: State, { server, late, lost }: World): Event[] {
    const { place, form, inputs, write } = state;
    const list: Event[] = [];
    const { scope: here } = core.addressOf(state);
    const workspace = here === null || here.kind === 'sample' ? null : here.workspace;
    const made = server.issues.length + server.roadmaps.length;
    const room = made < limits.made + late.length;
    // While a create is in doubt, only the worlds with `again` submit another one. The same one may be there already, and that is where a second one would come from.
    const same =
      form.at !== 'closed' &&
      lost.includes(
        signature({
          origin: form.at === 'issue' ? { kind: 'parent', id: form.parent, workspace } : { kind: 'roadmaps', workspace },
          title: inputs[form.at],
        }),
      );
    const fits = lost.length === 0 ? room : limits.again === true && (same ? made <= limits.made + late.length : room && lost.length < 2);
    if (write.at === 'unsure') {
      const found = write.found === 'gone' ? null : write.found;
      if (found === null) list.push({ type: 'checkedAgain' });
      list.push({ type: 'unsureDismissed' }); // whatever the server says, or does not say
      if (found?.length === 0 && room) list.push({ type: 'createdAnyway' });
      for (const ref of found ?? []) list.push({ type: 'foundOpened', ref });
    }
    if (form.at !== 'closed') {
      for (const title of limits.texts) list.push({ type: 'titleTyped', title });
      if (fits) list.push({ type: 'formSubmitted' });
      // A dialog that a key has opened covers the card under the pointer, and the browser says that the pointer has left it.
      if (parts.has('hover') && place.at === 'showing') list.push({ type: 'pointed', key: null });
      return [...list, { type: 'refreshed' }, { type: 'formClosed' }];
    }
    list.push({ type: 'refreshed' });
    if (parts.has('roadmap')) list.push({ type: 'roadmapFormOpened' });
    for (const scope of scopes) list.push({ type: 'scopeChosen', scope });
    if (place.at !== 'showing') return list;
    if (!limits.closed) for (const { key } of place.board.cards) list.push({ type: 'cardOpened', key });
    list.push({ type: 'cardClosed' });
    if (parts.has('hover')) for (const key of [...place.board.cards.map((card) => card.key), null]) list.push({ type: 'pointed', key });
    if (parts.has('issue')) list.push({ type: 'issueFormOpened' });
    // Every card gets a text of its own. Otherwise nobody would see that the text of another card is saved. Its blanks and its capital have to arrive too, and an empty one is a text like any other.
    if (parts.has('meta') && place.open)
      list.push(...limits.texts.map((text): Event => ({ type: 'metaTyped', text: text && ` ${text}  For ${workspace}/${place.open} ` })), {
        type: 'metaSaved',
      });
    return list;
  }

  /** The new world after a step, or a violation of a rule about the step itself. */
  function follow(world: World, event: Event, [state, effects]: Step, server = world.server, waiting = world.waiting): World {
    const before = world.state;
    still(state);
    still(effects);
    const byPerson = ![
      'navigated',
      'hoverDue',
      'snapshotRead',
      'roadmapsRead',
      'readFailed',
      'answered',
      'looked',
      'lookFailed',
      'lookGone',
    ].includes(event.type);
    // Every request and every timer has a name that was never used before. Two with one name could not be told apart.
    const names = effects.flatMap((effect) => ('ticket' in effect ? [effect.ticket] : effect.do === 'wake' ? [effect.timer] : []));
    if (new Set(names).size !== names.length || names.some((name) => name < before.next || name >= state.next))
      throw new Broken('late-is-dropped');
    for (const effect of effects) {
      // What is opened may come from the cache of the server. What is read again, or what a person asks for once more, never does.
      if (
        (effect.do === 'readSnapshot' || effect.do === 'readRoadmaps') &&
        effect.refresh ===
          (['scopeChosen', 'navigated', 'foundOpened'].includes(event.type) ||
            !isSameScope(core.addressOf(before).scope, effect.do === 'readSnapshot' ? effect.scope : null))
      )
        throw new Broken('fresh-is-fresh');
      if (effect.do !== 'send') continue;
      const { command } = effect;
      // A create of unknown result is repeated only by a look that a person asked for, unchanged, and only when nothing of it is there.
      if (event.type === 'looked' && before.write.at === 'checking' && before.write.again) {
        if (
          command !== before.write.command ||
          command.kind === 'meta' ||
          unseen(server, command).length ||
          world.hidden.some((ref) => mayBeIt(server, command, ref))
        )
          throw new Broken('no-blind-resend');
        continue;
      }
      if (!byPerson) throw new Broken('person-sends');
      if (before.write.at === 'sending' || before.write.at === 'checking') throw new Broken('two-writes');
      if (before.write.at === 'unsure' || (command.kind !== 'meta' && world.lost.includes(signature(command))))
        throw new Broken('no-blind-resend');
      // `known` is told to be the list from before, so nothing of this title may be missing in it.
      if (
        command.kind !== 'meta' &&
        command.known !== null &&
        entriesOf(server, command.origin).some(
          (entry) =>
            cleanTitle(entry.title) === cleanTitle(command.title) &&
            !command.known?.some((ref) => isSameRef(ref, entry)) &&
            !isAmong(world.late, entry),
        )
      )
        throw new Broken('says-what-is-true');
      // A command that was sent from a live board may be repeated from anywhere, because it knows its board.
      if (before.place.at === 'showing' && before.place.board.kind === 'sample' && command.kind !== 'roadmap')
        throw new Broken('sample-write');
    }
    // A write, and the question whether it worked, ends only by its own events. Going somewhere else never ends it.
    if (
      state.write !== before.write &&
      ![
        'metaSaved',
        'formSubmitted',
        'checkedAgain',
        'createdAnyway',
        'foundOpened',
        'unsureDismissed',
        'answered',
        'looked',
        'lookFailed',
        'lookGone',
      ].includes(event.type)
    )
      throw new Broken('write-survives');
    // An answer that the page offers does something.
    if (['checkedAgain', 'createdAnyway', 'foundOpened', 'unsureDismissed'].includes(event.type) && state.write === before.write)
      throw new Broken('every-write-ends');
    // An answer to a write never moves a person who is somewhere else by now.
    if (event.type === 'answered' || event.type === 'looked' || event.type === 'lookFailed' || event.type === 'lookGone') {
      const command = before.write.at === 'idle' ? null : before.write.command;
      const home =
        command !== null &&
        command.kind !== 'roadmap' &&
        isSameScope(core.addressOf(before).scope, command.kind === 'issue' ? command.from : command.origin);
      if (
        command &&
        !(command.kind === 'roadmap' && before.form.at === 'roadmap') &&
        (!sameAddress(core.addressOf(before), core.addressOf(state)) ||
          (!home &&
            state.place.at === 'showing' &&
            state.place.show !== null &&
            !(before.place.at === 'showing' && before.place.show === state.place.show)))
      )
        throw new Broken('write-stays-home');
    }
    // What was typed after a command was sent survives every answer.
    if (!byPerson) {
      const sent = before.write.at === 'idle' ? null : before.write.command;
      for (const at of ['issue', 'roadmap'] as const)
        if (before.inputs[at] !== state.inputs[at] && !(sent?.kind === at && cleanTitle(before.inputs[at]) === sent.title))
          throw new Broken('typing-is-safe');
      for (const [key, text] of before.drafts)
        if (state.drafts.get(key) !== text && !(sent?.kind === 'meta' && key === draftKey(sent.origin, sent.key) && text === sent.text))
          throw new Broken('typing-is-safe');
    }
    // Every claim of the page is compared with what the server stores where the command belongs.
    if (state.notice && state.notice !== before.notice && state.notice.say !== 'parentGone') {
      const { say, about, created } = state.notice;
      const { truth, late } = world;
      const stored =
        about.kind === 'meta'
          ? metaOf(server, about.origin.workspace ?? HOME, about.key) === about.text
          : created !== null && truth.includes(created);
      if ((say === 'saved' || say === 'created' || say === 'partly') && !stored) throw new Broken('says-what-is-true');
      if (say === 'unchanged' && (stored || (about.kind === 'meta' && about.origin.workspace === HOME && server.gone.includes(about.key))))
        throw new Broken('says-what-is-true');
      if (say === 'refused' && truth.some((key) => !isAmong(late, { workspace: about.origin.workspace ?? HOME, key })))
        throw new Broken('says-what-is-true');
    }
    // 'gone' is said only when the place of the command was deleted, and never as an empty list.
    if (state.write.at === 'unsure' && before.write.at === 'checking') {
      const { command, found } = state.write;
      if ((found === 'gone') !== (event.type === 'lookGone') || (found === null) !== (event.type === 'lookFailed'))
        throw new Broken('says-what-is-true');
      // While its roadmap is gone, an issue is neither there nor missing: every other word than 'gone' would offer to create it once more, in vain.
      // What is known was seen before, so it is no find. Neither is what was there before the first try, once anything of its workspace was seen. A list of another workspace says nothing about it.
      if (found !== null && (found === 'gone') !== isGone(server, command.origin)) throw new Broken('says-what-is-true');
      if (
        found !== null &&
        found !== 'gone' &&
        (unseen(server, command).some((ref) => !found.some((other) => isSameRef(other, ref))) ||
          found.some(
            (ref) =>
              !mayBeIt(server, command, ref) ||
              isAmong(command.known ?? [], ref) ||
              (command.known?.some(({ workspace }) => workspace === ref.workspace) && !isNew(server, command, ref)),
          ))
      )
        throw new Broken('says-what-is-true');
    }
    // An answer or a timer that the page no longer waits for changes nothing.
    if ('ticket' in event || event.type === 'hoverDue') {
      const { place, write } = before;
      const held = [
        readOf(place),
        ...(place.at === 'showing' && place.hover.at === 'waiting' ? [place.hover.timer] : []),
        ...('ticket' in write ? [write.ticket] : []),
      ];
      if (state !== before && !held.includes('ticket' in event ? event.ticket : event.timer)) throw new Broken('late-is-dropped');
    }
    const promise = promiseBroken(before, event, [state, effects]);
    if (promise !== null) throw new Broken(promise);
    if (byPerson && purposeOf(event, before, state) === false) throw new Broken('nothing-is-dead');
    const reachedNow = goal(event, before, state);
    if (reachedNow !== null) reached.add(reachedNow);
    const address = core.addressOf(state);
    const pushes = pushesAt(effects);
    const past = pushes ? [...world.past, address].slice(-limits.history) : [...world.past.slice(0, -1), address];
    const { scope: old } = core.addressOf(before); // it may only get the name of its workspace, from the board that was read
    if (
      event.type !== 'navigated' &&
      !pushes &&
      !isSameScope(old, address.scope) &&
      !(event.type === 'snapshotRead' && old !== null && old.kind !== 'sample' && isSameScope(named(old), address.scope))
    )
      throw new Broken('scope-is-address');
    // The page learns the result of a create from its answer, or from the person who says which one it is.
    const about =
      before.write.at === 'idle' || before.write.command.kind === 'meta' || state.write === before.write
        ? null
        : signature(before.write.command);
    const learns =
      event.type === 'foundOpened' || (event.type === 'answered' && (event.answer.at === 'done' || event.answer.at === 'partial'));
    const lost =
      about === null
        ? world.lost
        : event.type === 'answered' && event.answer.at === 'unknown'
          ? [...new Set([...world.lost, about])].sort()
          : learns
            ? world.lost.filter((other) => other !== about)
            : world.lost;
    // Then nothing of it is left in doubt. Only one that named no workspace settles nothing, because the page cannot tell where it went.
    if (
      learns &&
      before.write.at !== 'idle' &&
      before.write.command.origin.workspace !== null &&
      state.doubts.some((doubt) => doubt.origin.workspace !== null && signature(doubt) === about)
    )
      throw new Broken('says-what-is-true');
    const madeBy =
      event.type === 'answered' && event.answer.at === 'unknown' && before.write.at === 'sending'
        ? (before.write.command.origin.workspace ?? HOME)
        : null;
    const { write } = state;
    const shown = write.at === 'unsure' && write.found !== 'gone' ? (write.found ?? []) : [];
    // Its answer, or the person who has said which one it is, settles a create. Whatever else it has made is an issue like any other from then on.
    const settled =
      about === null || lost.includes(about) || before.write.at === 'idle' || before.write.command.kind === 'meta'
        ? null
        : before.write.command;
    const hidden = [...world.hidden, ...(madeBy === null ? [] : world.truth.map((key) => ({ workspace: madeBy, key })))].filter(
      (ref) => !isAmong(shown, ref) && (settled === null || !mayBeIt(server, settled, ref)),
    );
    return {
      state,
      server,
      late: world.late,
      lost,
      hidden,
      truth: state.write.at !== 'sending' || effects.some((effect) => effect.do === 'send') ? [] : world.truth,
      waiting: [...waiting, ...effects.filter((effect) => effect.do !== 'pushAddress').map((effect) => ({ effect, asked: server }))],
      past,
      future: pushes ? [] : world.future,
    };
  }

  function* moves(world: World): Generator<readonly [string, World]> {
    const { state, server } = world;
    const go = (event: Event, next = server, waiting = world.waiting) => {
      try {
        return [event.type, follow(world, event, update(state, event), next, waiting)] as const;
      } catch (error) {
        if (error instanceof Broken) error.by ||= JSON.stringify(event);
        throw error;
      }
    };
    if (limits.gone)
      for (const key of [K(2), K(1)])
        if (!server.gone.includes(key))
          yield [`somebody deletes ${key}`, { ...world, server: { ...server, gone: [...server.gone, key].sort() } }];
    if (limits.rival && !world.late.length) {
      const key = K(50);
      yield [
        `somebody creates ${sure(limits.texts[0])} in DEMO-4`,
        {
          ...world,
          late: [{ workspace: HOME, key }],
          server: {
            ...server,
            issues: [...server.issues, { key, title: cleanTitle(sure(limits.texts[0])), meta: '', parent: K(4), workspace: HOME }],
          },
        },
      ];
    }
    // A click may arrive that the page no longer offers, such as the second half of a double click, and an answer that nobody waits for. They change nothing.
    const offered = choices(state, world);
    const { write } = state;
    const nothing = (event: Event, name: Invariant) => {
      if (update(state, event)[0] !== state) {
        const error = new Broken(name);
        error.by = `late ${event.type}`;
        throw error;
      }
    };
    for (const event of [
      { type: 'checkedAgain' },
      { type: 'createdAnyway' },
      { type: 'unsureDismissed' },
      { type: 'foundOpened', ref: { workspace: HOME, key: K(2) } },
    ] satisfies Event[]) {
      if (
        offered.some(({ type }) => type === event.type) ||
        (event.type === 'createdAnyway' && write.at === 'unsure' && write.found !== 'gone' && write.found?.length === 0)
      )
        continue;
      nothing(event, 'no-blind-resend');
    }
    // The card under the pointer may have left the board just now.
    for (const type of ['pointed', 'cardOpened'] as const) nothing({ type, key: K(9) }, 'open-is-on-board');
    if (state.form.at === 'closed') {
      nothing({ type: 'titleTyped', title: 'c' }, 'typing-is-safe');
      nothing({ type: 'formSubmitted' }, 'person-sends');
    }
    // Blanks are no title.
    if (state.form.at !== 'closed') {
      const [blank] = still(update(state, { type: 'titleTyped', title: ' ' }));
      if (update(blank, { type: 'formSubmitted' })[0] !== blank) {
        const error = new Broken('person-sends');
        error.by = 'a title of blanks';
        throw error;
      }
    }
    if (state.place.at !== 'showing') {
      nothing({ type: 'cardClosed' }, 'address-is-drawer');
      nothing({ type: 'pointed', key: K(2) }, 'open-is-on-board');
    }
    if (state.place.at === 'choosing' || state.place.at === 'locating')
      nothing({ type: 'navigated', to: { scope: null, card: null } }, 'card-is-not-a-scope');
    if ('ticket' in write)
      for (const event of [
        { type: 'answered', ticket: NOBODY, answer: { at: 'unknown', retryAfter: null } },
        { type: 'looked', ticket: NOBODY, entries: [] },
        { type: 'lookFailed', ticket: NOBODY },
      ] satisfies Event[])
        nothing(event, 'late-is-dropped');
    // While `limits.waiting` answers are under way, the person waits too. Writes have room of their own.
    if (
      world.waiting.filter(({ effect }) => effect.do === 'readSnapshot' || effect.do === 'readRoadmaps' || effect.do === 'wake').length <
      limits.waiting
    ) {
      for (const event of offered) yield [JSON.stringify(event), go(event)[1]];
      const all = [...world.past, ...world.future];
      for (const [index, to] of all.entries()) {
        if (index === world.past.length - 1) continue;
        const name = `go ${index - world.past.length + 1}`;
        let after: World;
        try {
          const step = update(state, { type: 'navigated', to });
          const { place } = state;
          if (
            place.at === 'showing' &&
            isSameScope(place.board.scope, to.scope) &&
            (to.card === null || place.board.cards.some((card) => card.key === to.card)) &&
            step[1].length
          )
            throw new Broken('card-is-not-a-scope');
          if (!sameAddress(core.addressOf(step[0]), to)) throw new Broken('address-is-drawer');
          after = follow(world, { type: 'navigated', to }, step);
        } catch (error) {
          if (error instanceof Broken) error.by = name;
          throw error;
        } // without it the path would end with the step before this one
        yield [name, { ...after, past: all.slice(0, index + 1), future: all.slice(index + 1) }];
      }
    }
    for (const [index, request] of world.waiting.entries()) {
      const { effect, asked, created } = request;
      const rest = world.waiting.filter((_, at) => at !== index);
      if (request.lost && effect.do === 'send') {
        if (effect.command.kind === 'issue' && isGone(server, effect.command.origin)) continue;
        const real = applied(server, effect.command);
        yield [
          'the server applies the lost write late',
          {
            ...world,
            server: real.server,
            ...(real.created
              ? {
                  late: [...world.late, { workspace: effect.command.origin.workspace ?? HOME, key: real.created }],
                  hidden:
                    effect.command.kind !== 'meta' && world.lost.includes(signature(effect.command))
                      ? [...world.hidden, { workspace: effect.command.origin.workspace ?? HOME, key: real.created }]
                      : world.hidden,
                }
              : {}),
            waiting: rest,
          },
        ];
        continue;
      }
      switch (effect.do) {
        case 'readSnapshot':
          for (const at of asked === server ? [server] : [server, asked])
            if (!isGone(at, effect.scope))
              yield go({ type: 'snapshotRead', ticket: effect.ticket, board: boardOf(at, effect.scope), generatedAt: MADE }, server, rest);
          yield go({ type: 'readFailed', ticket: effect.ticket }, server, rest);
          break;
        case 'readRoadmaps':
          for (const at of isOld(asked, server) ? [server, asked] : [server])
            yield go({ type: 'roadmapsRead', ticket: effect.ticket, roadmaps: roadmapsOf(at), home: homeOf(at) }, server, rest);
          yield go({ type: 'readFailed', ticket: effect.ticket }, server, rest);
          break;
        case 'pushAddress': // never waits: the page does it at once
          break;
        case 'wake':
          yield go({ type: 'hoverDue', timer: effect.timer }, server, rest);
          break;
        case 'look': {
          if (isGone(server, effect.where)) {
            yield go({ type: 'lookGone', ticket: effect.ticket }, server, rest);
            yield go({ type: 'lookFailed', ticket: effect.ticket }, server, rest);
            break;
          }
          yield go(lookedAt(server, effect), server, rest);
          yield go({ type: 'lookFailed', ticket: effect.ticket }, server, rest);
          break;
        }
        case 'send': {
          const { ticket, command } = effect;
          const answer = (name: string, value: (Event & { type: 'answered' })['answer']) =>
            [name, go({ type: 'answered', ticket, answer: value }, server, rest)[1]] as const;
          // A write to something that was deleted is refused, or its answer is lost. It is never applied.
          const missing =
            command.kind === 'meta'
              ? command.origin.workspace !== 'W2' && server.gone.includes(command.key)
              : command.kind === 'issue' && isGone(server, command.origin);
          if (created === undefined && missing) yield answer('refused, it was deleted', { at: 'refused', code: 'linear_issue_not_found' });
          else if (created === undefined) {
            const real = applied(server, command);
            yield [
              'the server applies the write',
              {
                ...world,
                server: real.server,
                truth: real.created ? [...world.truth, real.created] : world.truth,
                waiting: world.waiting.map((request, at) => (at === index ? { ...request, created: real.created } : request)),
              },
            ];
            yield answer('refused', { at: 'refused', code: 'invalid_argument' });
            if (limits.late && command.kind !== 'meta' && !world.late.length && !rest.some(({ lost }) => lost))
              yield [
                'answer lost, still on its way',
                go(
                  { type: 'answered', ticket, answer: { at: 'unknown', retryAfter: null } },
                  server,
                  world.waiting.map((other, at) => (at === index ? { ...other, lost: true } : other)),
                )[1],
              ];
          } else {
            yield answer('done', { at: 'done', created });
            if (command.kind === 'issue' && created)
              yield answer('partial', { at: 'partial', created, missing: ['blocked-by:DEMO-2', 'blocks:DEMO-9'] });
          }
          if (command.kind !== 'meta' && !world.lost.includes(signature(command)) && world.lost.length >= (limits.unsure ?? Infinity))
            break;
          yield answer(created === undefined ? 'answer lost, not applied' : 'answer lost, applied', { at: 'unknown', retryAfter: null });
          if (limits.pause)
            yield answer(created === undefined ? 'rate limit, not applied' : 'rate limit, applied', {
              at: 'unknown',
              retryAfter: toSeconds('60'),
            });
        }
      }
    }
  }

  /** Whoever leaves a question and asks for the same again, right away and wherever they are, is not asked about the same things. Otherwise nobody could ever create it. These steps keep the promises too. */
  function asksTwice(from: State, server: Server): Invariant | Promised | null {
    if (from.write.at !== 'unsure' || from.write.found === null || from.write.found === 'gone' || from.write.found.length === 0)
      return null;
    const { command, found } = from.write;
    const kept: (Promised | null)[] = [];
    let step: Step = [from, []];
    const tell = (event: Event): Step => {
      const [before] = step;
      step = still(update(before, event));
      kept.push(promiseBroken(before, event, step));
      return step;
    };
    tell({ type: 'unsureDismissed' });
    const [{ form }] = tell({ type: command.kind === 'issue' ? 'issueFormOpened' : 'roadmapFormOpened' });
    if (form.at === command.kind) {
      tell({ type: 'titleTyped', title: command.title });
      const look = tell({ type: 'formSubmitted' })[1].find((effect) => effect.do === 'look');
      if (look !== undefined) tell(lookedAt(server, look));
    }
    const [{ write }] = step;
    const promise = kept.find((name) => name !== null) ?? null;
    return (
      promise ??
      (write.at === 'unsure' && write.found !== null && write.found !== 'gone' && write.found.some((ref) => isAmong(found, ref))
        ? 'every-write-ends'
        : null)
    );
  }

  /** Rules about one state. */
  function rule({ state, past, waiting: requests, server, late }: World): Invariant | Promised | null {
    const { place, form, write, drafts } = state;
    const waiting = requests.filter(({ lost }) => !lost).map(({ effect }) => effect);
    // What lands late, or is deleted by somebody else, shows up in the next read. Until then a board may still hold what was deleted and lack what came late, and nothing else.
    if (
      write.at !== 'sending' &&
      write.at !== 'checking' &&
      (place.at === 'choosing' || (place.at === 'showing' && place.board.kind === 'live')) &&
      place.fresh
    ) {
      const board = place.at === 'showing' && place.board.kind === 'live' ? place.board : null;
      const roadmaps = place.at === 'choosing' ? place.roadmaps : [];
      const shown: readonly Ref[] = board
        ? [...board.cards.map(({ key }) => key), ...board.parents].map((key) => ({ workspace: board.scope.workspace, key }))
        : roadmaps;
      const seen = (ref: Ref) => isAmong(shown, ref) || !isAmong(late, ref);
      const known: Server = {
        ...server,
        gone: server.gone.filter((key) => !isAmong(shown, { workspace: HOME, key })),
        issues: server.issues.filter(seen),
        roadmaps: server.roadmaps.filter(seen),
      };
      if (
        JSON.stringify(board ? [board.cards, board.parents] : roadmaps) !==
        JSON.stringify(board ? [cardsOf(known, board.scope), parentsOf(known, board.scope)] : roadmapsOf(known))
      )
        return 'fresh-is-fresh';
    }
    if (!sameAddress(core.addressOf(state), sure(past.at(-1)))) return 'address-is-drawer';
    // The open card and the hovered card are on the board that is shown.
    if (
      place.at === 'showing' &&
      [place.open, place.hover.at === 'none' ? null : place.hover.card].some(
        (key) => key !== null && !place.board.cards.some((card) => card.key === key),
      )
    )
      return 'open-is-on-board';
    if (form.at === 'issue' && (place.at !== 'showing' || place.board.kind !== 'live' || !place.board.parents.includes(form.parent)))
      return 'no-dead-end';
    if (
      (place.at === 'opening' || place.at === 'locating' || (place.at === 'showing' && place.read !== null)) &&
      !waiting.some((effect) => 'ticket' in effect && effect.ticket === readOf(place))
    )
      return 'loading-forever';
    if (
      (write.at === 'sending' || write.at === 'checking') &&
      !waiting.some((effect) => (effect.do === 'send' || effect.do === 'look') && effect.ticket === write.ticket)
    )
      return 'busy-forever';
    if (waiting.filter((effect) => effect.do === 'send').length > 1) return 'two-writes';
    const twice = asksTwice(state, server);
    if (twice !== null) return twice;
    if (
      [...drafts.keys()].some((key) => !/^W\d\//.test(key)) ||
      (place.at === 'showing' && place.board.kind === 'sample' && core.draftShown(state) !== null)
    )
      return 'sample-is-clean';
    // The drawer shows the text of this issue, and never the one of its namesake in another workspace.
    if (core.draftShown(state) !== (typedOf(state) ?? null)) return 'typing-is-safe';
    return null;
  }
  return { moves, rule, scopes };
}

export function explore(core: Core, limits: Limits, max = 1_000_000): Result {
  const reached = new Set<string>();
  const began = performance.now();
  const { moves, rule, scopes } = machine(core, limits, reached);

  // Every world gets a number. Worlds that differ only in the numbers of their tickets are one.
  const seen = new Seen();
  const from: number[] = [];
  const by: string[] = [];
  const idle: boolean[] = [];
  const edges: number[] = [];
  /** The text of everything `Shared`. Two that say the same have the same number, and 0 is none of them. */
  const texts: string[] = [];
  const numbers = new Map<string, Numbered>();
  const known = new WeakMap<Shared, Numbered>();
  const numberOf = (value: Shared): Numbered => {
    const old = known.get(value);
    if (old !== undefined) return old;
    const text = JSON.stringify(value satisfies Fields<Shared>);
    const number: Numbered = numbers.get(text) ?? `@${texts.push(text)}`;
    numbers.set(text, number);
    known.set(value, number);
    return number;
  };
  const numbersOf = (values: readonly Shared[]): readonly Numbered[] => values.map(numberOf);
  const textOf = (number: unknown): unknown =>
    typeof number === 'string' && number.startsWith('@') ? JSON.parse(texts[Number(number.slice(1)) - 1] ?? 'null') : number;
  function keyOf({ state, past, future, waiting, server, truth, late, lost, hidden, ...more }: World): string {
    const names = new Map<Ticket, Renumbered>();
    const renumber = (ticket: Ticket): Renumbered => {
      const known = names.get(ticket);
      if (known !== undefined) return known;
      const name: Renumbered = `#${names.size}`;
      names.set(ticket, name);
      return name;
    };
    function rename(ticket: Ticket): Renumbered;
    function rename(ticket: Ticket | null): Renumbered | null;
    function rename(ticket: Ticket | null): Renumbered | null {
      return ticket === null ? null : renumber(ticket);
    }
    // The whole state counts. Only `next` is left out, because it does nothing but number tickets, and the tickets are renumbered.
    const { next: _next, ...rest } = state;
    const { place, write, notice } = rest;
    const keyed = {
      ...rest,
      doubts: numbersOf(rest.doubts),
      drafts: list(rest.drafts),
      notice: notice !== null && 'about' in notice ? { ...notice, about: numberOf(notice.about) } : notice,
      place:
        place.at === 'showing'
          ? {
              ...place,
              board: numberOf(place.board),
              read: place.read && { ...place.read, ticket: rename(place.read.ticket) },
              hover: place.hover.at === 'waiting' ? { ...place.hover, timer: rename(place.hover.timer) } : place.hover,
            }
          : 'read' in place
            ? { ...place, read: { ...place.read, ticket: rename(place.read.ticket) } }
            : place,
      write:
        'ticket' in write
          ? { ...write, command: numberOf(write.command), ticket: rename(write.ticket) }
          : 'command' in write
            ? { ...write, command: numberOf(write.command) }
            : write,
    } satisfies Keyed<Omit<State, 'next'>>;
    const stateIsWhole: Holds<typeof keyed, Keyed<Omit<State, 'next'>>> = true;
    const worldIsWhole: None<keyof typeof more> = true;
    const requestIsWhole: None<Exclude<keyof Request, 'effect' | 'asked' | 'created' | 'lost'>> = true;
    void stateIsWhole;
    void worldIsWhole;
    void requestIsWhole;
    const outside = { server: numberOf(server), truth, late, lost, hidden, past, future } satisfies Keyed<Omit<World, 'state' | 'waiting'>>;
    return JSON.stringify([
      keyed,
      outside.server,
      outside.truth,
      outside.late,
      outside.lost,
      outside.hidden,
      outside.past,
      outside.future,
      waiting.map(({ effect, asked, created, lost: still }) =>
        still
          ? ['lost', 'command' in effect ? numberOf(effect.command) : 0]
          : [
              effect.do === 'send'
                ? { ...effect, command: numberOf(effect.command), ticket: rename(effect.ticket) }
                : 'ticket' in effect
                  ? { ...effect, ticket: rename(effect.ticket) }
                  : effect.do === 'wake'
                    ? rename(effect.timer)
                    : effect,
              effect.do === 'readSnapshot' && asked !== server
                ? numberOf(asked)
                : effect.do === 'readRoadmaps' && isOld(asked, server)
                  ? roadmapsOf(asked)
                  : 0,
              created === undefined ? 'not applied yet' : created,
            ],
      ),
    ]);
  }
  /** Reads a key back. Only `asked` of a request is left to the types, because the key shortens it on purpose. */
  function checkKey({ state: { next: _next, ...state }, waiting, ...more }: World, key: string): void {
    const [page, server, truth, late, lost, hidden, past, future, requests] = listed(
      JSON.parse(key, (name: string, value: unknown) =>
        name === 'doubts' ? listed(value).map(textOf) : ['board', 'command', 'about'].includes(name) ? textOf(value) : value,
      ),
    );
    const held = {
      state,
      ...more,
      waiting: waiting.map(({ effect, created, lost: still }) =>
        still
          ? ['command' in effect ? effect.command : 'read']
          : [effect.do === 'wake' ? effect.timer : effect, created === undefined ? 'not applied yet' : created],
      ),
    };
    const said = {
      state: page,
      server: textOf(server),
      truth,
      late,
      lost,
      hidden,
      past,
      future,
      waiting: listed(requests).map((one) => {
        const [first, second, third] = listed(one);
        return first === 'lost' ? [second === 0 ? 'read' : textOf(second)] : [first, third];
      }),
    };
    const place = lostIn(held, said, new Map(), '');
    if (place !== null) throw new Error(`the key does not say what the world holds: ${place}`);
  }
  const path = (at: number, last: readonly string[] = []) => {
    const steps = [...last];
    for (let n = at; n !== -1; n = from[n] ?? -1) steps.unshift(sure(by[n]));
    return steps;
  };
  let frontier: (readonly [number, World])[] = [];
  let depth = 0;
  let count = 0;
  const done = (invariant: string | null, steps: readonly string[] = []): Result => ({
    found: invariant === null ? null : { invariant, path: steps },
    states: seen.size,
    moves: count,
    depth,
    ms: performance.now() - began,
    complete: invariant === null && frontier.length === 0,
  });
  const visit = (world: World, parent: number, name: string): readonly [number, World] | number => {
    const id = seen.size;
    const key = keyOf(world);
    const old = seen.add(key);
    if (old !== -1) return old;
    if (id % 32 === 0) checkKey(world, key);
    from.push(parent);
    by.push(name);
    idle.push(world.state.write.at === 'idle');
    return [id, world];
  };
  const server = startOf(limits);
  for (const address of [
    { scope: null, card: null },
    ...scopes.map((scope) => ({ scope, card: null })),
    { scope: SCOPES.A, card: K(2) },
  ] satisfies Address[]) {
    const [first, effects] = still(core.start(address));
    const state: State = learnsHome(limits) ? first : still({ ...first, home: homeOf(server) });
    // The browser has opened this address. With one more entry in the history, Back would lead to the same page.
    if (pushesAt(effects)) return done('scope-is-address', [`open ${JSON.stringify(address)}`]);
    const made = visit(
      {
        state,
        past: [address],
        future: [],
        waiting: effects.map((effect) => ({ effect, asked: server })),
        server,
        truth: [],
        late: [],
        lost: [],
        hidden: [],
      },
      -1,
      `open ${JSON.stringify(address)}`,
    );
    if (typeof made !== 'number') frontier.push(made);
  }
  while (frontier.length && seen.size < max) {
    const next: (readonly [number, World])[] = [];
    depth += 1;
    for (const [id, world] of frontier) {
      let name = 'go';
      try {
        for (const [label, after] of moves(world)) {
          name = label;
          count += 1;
          const made = visit(after, id, label);
          edges.push(id, typeof made === 'number' ? made : made[0]);
          if (typeof made === 'number') continue;
          const broken = rule(after);
          if (broken) return done(broken, path(made[0]));
          next.push(made);
        }
      } catch (error) {
        return done(
          error instanceof Broken ? error.message : `uncaught ${error instanceof Error ? error.message : String(error)}`,
          path(id, [error instanceof Broken && error.by ? error.by : name]),
        );
      }
    }
    frontier = next;
  }
  if (frontier.length) return done(null);
  // From every state some way leads to an idle write. A state without one is a trap, such as a missing button.
  const heads = new Int32Array(seen.size).fill(-1);
  const links = new Int32Array(edges.length / 2);
  for (let e = 0; e < links.length; e += 1) {
    const to = edges[2 * e + 1] ?? 0;
    links[e] = heads[to] ?? -1;
    heads[to] = e;
  }
  const free = new Uint8Array(seen.size);
  const stack: number[] = [];
  idle.forEach((yes, id) => {
    if (yes) {
      free[id] = 1;
      stack.push(id);
    }
  });
  for (let id = stack.pop(); id !== undefined; id = stack.pop())
    for (let e = heads[id] ?? -1; e !== -1; e = links[e] ?? -1) {
      const source = edges[2 * e] ?? 0;
      if (!free[source]) {
        free[source] = 1;
        stack.push(source);
      }
    }
  const trap = free.indexOf(0);
  if (trap !== -1) return done('every-write-ends' satisfies Invariant, path(trap));
  const dead = goalsOf(limits).filter((name) => !reached.has(name));
  return dead.length ? done('nothing-is-dead' satisfies Invariant, dead) : done(null);
}

export function walk(
  core: Core,
  limits: Limits,
): (picks: readonly number[], log?: (label: string, world: unknown) => void) => string | null {
  const { moves, rule, scopes } = machine(core, limits, new Set());

  const server = startOf(limits);
  const starts: readonly Address[] = [
    { scope: null, card: null },
    ...scopes.map((scope) => ({ scope, card: null })),
    { scope: SCOPES.A, card: K(2) },
  ];
  return (picks, log) => {
    const address = sure(starts[(picks[0] ?? 0) % starts.length]);
    const [state, effects] = still(core.start(address));
    if (pushesAt(effects)) return 'scope-is-address';
    let world: World = {
      state,
      past: [address],
      future: [],
      waiting: effects.map((effect) => ({ effect, asked: server })),
      server,
      truth: [],
      late: [],
      lost: [],
      hidden: [],
    };
    try {
      for (const pick of picks.slice(1)) {
        const all = [...moves(world)];
        if (!all.length) return null;
        const [label, after] = sure(all[pick % all.length]);
        world = after;
        log?.(label, world);
        const broken = rule(world);
        if (broken) return broken;
      }
    } catch (error) {
      if (error instanceof Broken) log?.(`BROKEN BY ${error.by ?? '?'}`, world);
      return error instanceof Broken ? error.message : `uncaught ${error instanceof Error ? error.message : String(error)}`;
    }
    return null;
  };
}
