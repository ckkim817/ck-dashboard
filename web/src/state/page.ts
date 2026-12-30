// Every state the page can be in, and the one function that moves it. No clock, no DOM, no fetch:
// effects are data, and `transport` runs them.
import type { Grid } from '../core/layout.ts';
import { keep, keepEach } from '../core/keep.ts';
import {
  assertNever,
  cleanTitle,
  draftKey,
  isSameRef,
  isSameScope,
  nextTicket,
  type DraftKey,
  type IssueKey,
  type LiveScope,
  type NonEmpty,
  type Ref,
  type RoadmapList,
  type RoadmapScope,
  type SampleScope,
  type Scope,
  type Seconds,
  type Ticket,
} from '../core/ids.ts';

export type Address = { readonly scope: Scope | null; readonly card: IssueKey | null };
export type Card = { readonly key: IssueKey; readonly title: string; readonly meta: string };
export type LiveBoard = {
  readonly kind: 'live';
  readonly scope: LiveScope;
  readonly cards: readonly Card[];
  readonly parents: readonly IssueKey[];
  readonly grid: Grid;
};
export type SampleBoard = { readonly kind: 'sample'; readonly scope: SampleScope; readonly cards: readonly Card[]; readonly grid: Grid };
export type Board = LiveBoard | SampleBoard;
export type Roadmap = Ref & { readonly title: string };
/** What a look brings: the cards of a board, or the roadmaps of the list. */
export type Entry = Ref & { readonly title: string; readonly meta: string };
/** A read under way. `fresh`: what it brings is what the server has, as far as this page knows. A read from before a write of unknown result may be older. */
type Read = { readonly ticket: Ticket; readonly fresh: boolean };

type Hover =
  | { readonly at: 'none' }
  | { readonly at: 'waiting'; readonly card: IssueKey; readonly timer: Ticket }
  | { readonly at: 'on'; readonly card: IssueKey };
export type Place =
  | { readonly at: 'locating'; readonly read: Read }
  | { readonly at: 'choosing'; readonly roadmaps: readonly Roadmap[]; readonly fresh: boolean }
  | { readonly at: 'opening'; readonly scope: Scope; readonly wanted: IssueKey | null; readonly read: Read }
  | { readonly at: 'failed'; readonly scope: Scope | null; readonly wanted: IssueKey | null }
  /** `show` is the card that opens when the running read brings it: the one that was just created.
   *  `fresh` is the claim of `Read` for the board on the screen. */
  | {
      readonly at: 'showing';
      readonly board: Board;
      /** When the server made what is shown, as it wrote it. A 304 brings a new one for the very same board. */
      readonly generatedAt: string;
      readonly open: IssueKey | null;
      readonly hover: Hover;
      readonly read: Read | null;
      readonly show: IssueKey | null;
      readonly fresh: boolean;
    };

/** `origin` is the one place that surely shows what a command did, so that is where the page looks: the board of its roadmap, never the one of a team or a project.
 *  `from` is the board on which a person asked for it, and the only one on which the new card opens by itself.
 *  `known` is what `origin` held before, to recognise what is new. It is null when the page had no new list of exactly that place.
 *  In a doubt it also holds what the person has seen since. */
export type Create =
  | {
      readonly kind: 'issue';
      readonly origin: RoadmapScope;
      readonly from: LiveScope;
      readonly title: string;
      readonly known: readonly Ref[] | null;
    }
  | { readonly kind: 'roadmap'; readonly origin: RoadmapList; readonly title: string; readonly known: readonly Ref[] | null };
export type Command = Create | { readonly kind: 'meta'; readonly origin: LiveScope; readonly key: IssueKey; readonly text: string };
/** At most one write lives at a time, wherever the person goes meanwhile. */
export type Write =
  | { readonly at: 'idle' }
  | { readonly at: 'sending'; readonly command: Command; readonly ticket: Ticket }
  /** No clear answer: the page looks at the origin of the command, never at the board on the screen.
   *  `again`: a person asked to create it once more, so it is sent when this look finds nothing. */
  | { readonly at: 'checking'; readonly command: Command; readonly ticket: Ticket; readonly again: boolean }
  /** Only a person can go on, and can always leave. `found` is null when the page could not look, and 'gone' when its `origin` was deleted. */
  | { readonly at: 'unsure'; readonly command: Create; readonly found: readonly Ref[] | 'gone' | null };
export type Answer =
  | { readonly at: 'done'; readonly created: IssueKey | null }
  | { readonly at: 'partial'; readonly created: IssueKey; readonly missing: NonEmpty<string> }
  | { readonly at: 'refused'; readonly code: string }
  /** `retryAfter`: Linear wants a pause and this much of it is left, whichever answer has said so. Until then the page asks for nothing by itself. */
  | { readonly at: 'unknown'; readonly retryAfter: Seconds | null };
export type Notice =
  | {
      readonly say: 'saved' | 'created' | 'partly' | 'refused' | 'unchanged' | 'unknown';
      readonly about: Command;
      readonly created: IssueKey | null;
      readonly missing: readonly string[];
    }
  /** The roadmap that was chosen in the dialog is gone. The dialog has closed, and what was typed is kept. */
  | { readonly say: 'parentGone'; readonly parent: IssueKey };

/** `parent` is the chosen roadmap. The list to choose from is always the one of the board, never a copy. */
type Form = { readonly at: 'closed' } | { readonly at: 'issue'; readonly parent: IssueKey } | { readonly at: 'roadmap' };
/** What was typed outlives the dialog. Only the success of exactly this text clears it. */
type Inputs = { readonly issue: string; readonly roadmap: string };
export type State = {
  readonly place: Place;
  readonly form: Form;
  readonly inputs: Inputs;
  readonly write: Write;
  /** Creates that were sent and whose result this page never learned. The same one again is looked up before it is sent. */
  readonly doubts: readonly Create[];
  /** The only workspace of the last list of roadmaps, or null when it had several, or when none was read yet. A new roadmap goes there by name when it is asked for outside of a board. */
  readonly home: string | null;
  readonly drafts: ReadonlyMap<DraftKey, string>;
  readonly notice: Notice | null;
  readonly next: Ticket;
};

export type Event =
  // a person
  | { readonly type: 'scopeChosen'; readonly scope: Scope }
  | { readonly type: 'cardOpened'; readonly key: IssueKey }
  | { readonly type: 'cardClosed' }
  | { readonly type: 'pointed'; readonly key: IssueKey | null }
  | { readonly type: 'metaTyped'; readonly text: string }
  | { readonly type: 'metaSaved' }
  | { readonly type: 'issueFormOpened' }
  | { readonly type: 'roadmapFormOpened' }
  | { readonly type: 'formClosed' }
  | { readonly type: 'titleTyped'; readonly title: string }
  | { readonly type: 'formSubmitted' }
  | { readonly type: 'refreshed' }
  | { readonly type: 'checkedAgain' }
  | { readonly type: 'createdAnyway' }
  | { readonly type: 'foundOpened'; readonly ref: Ref }
  | { readonly type: 'unsureDismissed' }
  // the browser
  | { readonly type: 'navigated'; readonly to: Address }
  | { readonly type: 'hoverDue'; readonly timer: Ticket }
  // the server. `home`: the only workspace that is connected, else null
  | { readonly type: 'snapshotRead'; readonly ticket: Ticket; readonly board: Board; readonly generatedAt: string }
  | { readonly type: 'roadmapsRead'; readonly ticket: Ticket; readonly roadmaps: readonly Roadmap[]; readonly home: string | null }
  | { readonly type: 'readFailed'; readonly ticket: Ticket }
  | { readonly type: 'answered'; readonly ticket: Ticket; readonly answer: Answer }
  | { readonly type: 'looked'; readonly ticket: Ticket; readonly entries: readonly Entry[] }
  | { readonly type: 'lookFailed'; readonly ticket: Ticket }
  | { readonly type: 'lookGone'; readonly ticket: Ticket };

export type Effect =
  /** `refresh`: past the cache of the server, which may be older than a write that took effect late. */
  | { readonly do: 'readSnapshot'; readonly scope: Scope; readonly refresh: boolean; readonly ticket: Ticket }
  | { readonly do: 'readRoadmaps'; readonly refresh: boolean; readonly ticket: Ticket }
  | { readonly do: 'send'; readonly command: Command; readonly ticket: Ticket }
  /** `where` is the origin of the write. It always goes past the cache. */
  | { readonly do: 'look'; readonly where: Command['origin']; readonly ticket: Ticket }
  | { readonly do: 'wake'; readonly timer: Ticket }
  | { readonly do: 'pushAddress' };
export type Step = readonly [State, readonly Effect[]];

const NONE: Hover = { at: 'none' };
const CLOSED: Form = { at: 'closed' };
const IDLE: Write = { at: 'idle' };
/** What the look has found, or null when there is no list to choose from. */
const listOf = (write: Write): readonly Ref[] | null => (write.at === 'unsure' && write.found !== 'gone' ? write.found : null);
const renewed = (held: Board, next: Board): Board =>
  keep(held, { ...next, cards: keepEach(held.cards, next.cards), grid: keep(held.grid, next.grid) });
const has = (board: Board, key: IssueKey | null): boolean => key !== null && board.cards.some((card) => card.key === key);
const refsOf = (list: readonly Ref[]): readonly Ref[] => list.map(({ workspace, key }) => ({ workspace, key }));
const isIn = (list: readonly Ref[] | null, ref: Ref): boolean => list !== null && list.some((other) => isSameRef(other, ref));
/** This title in this roadmap once more, or as a roadmap once more, in whatever workspace. */
const isNamesake = (a: Create, b: Create): boolean =>
  a.title === b.title && (a.kind === 'issue' ? b.kind === 'issue' && a.origin.id === b.origin.id : b.kind === 'roadmap');
/** By what they name themselves. What the page learns later about the workspaces changes nothing: they may come and go while it is open. */
export const isSameCreate = (a: Create, b: Create): boolean => isNamesake(a, b) && a.origin.workspace === b.origin.workspace;
/** One that named no workspace may have gone to any. */
export const mayBeSame = (a: Create, b: Create): boolean =>
  isNamesake(a, b) && (a.origin.workspace === null || b.origin.workspace === null || a.origin.workspace === b.origin.workspace);
const without = (doubts: readonly Create[], command: Create): readonly Create[] => doubts.filter((doubt) => !isSameCreate(doubt, command));
/** Each of them once. Otherwise the lists would grow with every try. */
const union = (known: readonly Ref[] | null, refs: readonly Ref[]): readonly Ref[] => [
  ...(known ?? []),
  ...refs.filter((ref) => !isIn(known, ref)),
];
/** What the person has seen, or the page has made, is new to no doubt that may be about this create. Otherwise the next try would ask about it again, and again. */
const learned = (state: State, command: Create, refs: readonly Ref[]): State =>
  refs.length === 0
    ? state
    : {
        ...state,
        doubts: state.doubts.map((doubt) => (mayBeSame(doubt, command) ? { ...doubt, known: union(doubt.known, refs) } : doubt)),
      };
/** The create is settled, and with it the doubt about exactly this one. One that only may be the same stays, and so does every one that named no workspace: nobody knows where it went. */
const settled = (state: State, command: Create, refs: readonly Ref[]): readonly Create[] => {
  const { doubts } = learned(state, command, refs);
  return command.origin.workspace === null ? doubts : without(doubts, command);
};

/** The address is derived and never stored. */
export function addressOf({ place }: State): Address {
  switch (place.at) {
    case 'locating':
    case 'choosing':
      return { scope: null, card: null };
    case 'opening':
    case 'failed':
      return { scope: place.scope, card: place.wanted };
    case 'showing':
      return { scope: place.board.scope, card: place.open };
    default:
      return assertNever(place);
  }
}

/** The unsaved text that the drawer shows. */
export const draftShown = ({ place, drafts }: State): string | null =>
  place.at === 'showing' && place.board.kind === 'live' && place.open !== null
    ? (drafts.get(draftKey(place.board.scope, place.open)) ?? null)
    : null;

/** `push`: the page itself takes the person there. An address that is there already gets no second entry in the history, or Back would seem to do nothing. */
function open(state: State, scope: Scope | null, wanted: IssueKey | null, push = false, refresh = false): Step {
  const ticket = state.next;
  const read: Read = { ticket, fresh: true };
  const old = addressOf(state);
  const extra: readonly Effect[] = push && !(isSameScope(old.scope, scope) && old.card === wanted) ? [{ do: 'pushAddress' }] : [];
  const next = nextTicket(ticket);
  return scope === null
    ? [{ ...state, form: CLOSED, next, place: { at: 'locating', read } }, [{ do: 'readRoadmaps', refresh, ticket }]]
    : [
        { ...state, form: CLOSED, next, place: { at: 'opening', scope, wanted, read } },
        [{ do: 'readSnapshot', scope, refresh, ticket }, ...extra],
      ];
}

export const start = (address: Address): Step =>
  open(
    {
      place: { at: 'choosing', roadmaps: [], fresh: false },
      form: CLOSED,
      inputs: { issue: '', roadmap: '' },
      write: IDLE,
      doubts: [],
      home: null,
      drafts: new Map(),
      notice: null,
      next: nextTicket(0),
    },
    address.scope,
    address.card,
  );

/** The only place that sends. A person asks for it: directly, or by the look before a create is repeated. */
function send(state: State, command: Command): Step {
  const ticket = state.next;
  return [
    { ...state, notice: null, write: { at: 'sending', command, ticket }, next: nextTicket(ticket) },
    [{ do: 'send', command, ticket }],
  ];
}

/** After a write, what is on the screen is read again, never from the cache: another board may hold the same card, the list of roadmaps shows
 *  their progress, and a read under way may be older than the write. Nobody is moved. Only a person who is still where the create was asked for, with no card open, gets the new card opened. */
function reread(state: State, command: Command, created: IssueKey | null): Step {
  const { place, next: ticket } = state;
  const read: Read = { ticket, fresh: true };
  const next = nextTicket(ticket);
  if (place.at === 'choosing' || place.at === 'locating')
    return [{ ...state, next, place: { at: 'locating', read } }, [{ do: 'readRoadmaps', refresh: true, ticket }]];
  if (place.at !== 'opening' && place.at !== 'showing') return [state, []];
  const scope = place.at === 'opening' ? place.scope : place.board.scope;
  if (scope.kind === 'sample') return [state, []];
  const effects: readonly Effect[] = [{ do: 'readSnapshot', scope, refresh: true, ticket }];
  if (place.at === 'opening') return [{ ...state, next, place: { ...place, read } }, effects];
  // The new card opens when this read brings it. One that waits already goes on waiting, because nobody has gone anywhere.
  const show =
    created !== null && place.open === null && command.kind === 'issue' && isSameScope(scope, command.from) ? created : place.show;
  return [{ ...state, next, place: { ...place, read, show, fresh: false } }, effects];
}

/** Looks whether a command took effect, always at its origin. The board on the screen is read again too, and the server makes one read of both when they are the same. */
function look(state: State, command: Command, again = false): Step {
  const ticket = state.next;
  const next: State = { ...state, write: { at: 'checking', command, ticket, again }, next: nextTicket(ticket) };
  const [after, effects] = reread(next, command, null);
  return [after, [{ do: 'look', where: command.origin, ticket }, ...effects]];
}

/** What is on the screen, and what is on its way to it, may be older than a write. The sample never is. */
function aged(place: Place): Place {
  switch (place.at) {
    case 'choosing':
      return { ...place, fresh: false };
    case 'locating':
      return { ...place, read: { ...place.read, fresh: false } };
    case 'opening':
      return place.scope.kind === 'sample' ? place : { ...place, read: { ...place.read, fresh: false } };
    case 'showing':
      return place.board.kind === 'sample' ? place : { ...place, read: place.read && { ...place.read, fresh: false }, fresh: false };
    case 'failed':
      return place;
    default:
      return assertNever(place);
  }
}

/** Nobody knows whether the command took effect, and Linear wants a pause. The page starts nothing and stops nothing, wherever the person is:
 *  a read under way goes on, and what it brings says that it may be old. The poll after the pause reads again. */
const pause = (state: State, command: Command): Step => doubtful({ ...state, place: aged(state.place) }, command, null);

/** The page could not find out. Saving a value twice does no harm, so the person may simply save again. A create becomes a question. */
const doubtful = (state: State, command: Command, found: 'gone' | null): Step =>
  command.kind === 'meta' ? say(state, 'unknown', command) : [{ ...state, write: { at: 'unsure', command, found } }, []];

/** A create that is still in doubt is looked up first, because it may have taken effect after all.
 *  What counts is the list from before the first try and what the person has seen since, never the list of now: that one may hold the lost one already. */
function submit(state: State, command: Create): Step {
  const doubts = state.doubts.filter((doubt) => mayBeSame(doubt, command));
  if (doubts.length === 0) return send(state, command);
  const known = doubts.reduce<readonly Ref[] | null>((all, doubt) => (doubt.known === null ? all : union(all, doubt.known)), null);
  return look({ ...state, notice: null }, { ...command, known }, true);
}

/** The command took effect. Whatever was typed since it was sent stays. */
function finish(state: State, command: Command, created: IssueKey | null, missing: readonly string[] = []): Step {
  const { form, inputs, drafts } = state;
  const { workspace } = command.origin;
  const made: readonly Ref[] = created === null || workspace === null ? [] : [{ workspace, key: created }];
  const notice: Notice = {
    say: command.kind === 'meta' ? 'saved' : missing.length ? 'partly' : 'created',
    about: command,
    created,
    missing,
  };
  switch (command.kind) {
    case 'meta': {
      const key = draftKey(command.origin, command.key);
      const left = new Map(drafts);
      if (left.get(key) === command.text) left.delete(key);
      return reread({ ...state, write: IDLE, notice, drafts: left }, command, null);
    }
    case 'issue': {
      const same = cleanTitle(inputs.issue) === command.title;
      return reread(
        {
          ...state,
          write: IDLE,
          notice,
          doubts: settled(state, command, made),
          inputs: same ? { ...inputs, issue: '' } : inputs,
          form: same && form.at === 'issue' ? CLOSED : form,
        },
        command,
        created,
      );
    }
    case 'roadmap': {
      const same = cleanTitle(inputs.roadmap) === command.title;
      const done: State = {
        ...state,
        write: IDLE,
        notice,
        doubts: settled(state, command, made),
        inputs: same ? { ...inputs, roadmap: '' } : inputs,
      };
      // Somebody who still waits in the dialog goes to the new roadmap. Everybody else stays where they are.
      return same && form.at === 'roadmap' && created !== null
        ? open(done, { kind: 'parent', id: created, workspace: command.origin.workspace }, null, true)
        : reread(done, command, null);
    }
    default:
      return assertNever(command);
  }
}

const say = (state: State, notice: 'refused' | 'unchanged' | 'unknown', about: Command): Step => [
  { ...state, write: IDLE, notice: { say: notice, about, created: null, missing: [] } },
  [],
];

export function update(state: State, event: Event): Step {
  const { place, write } = state;
  const stay: Step = [state, []];
  switch (event.type) {
    case 'navigated': {
      const { scope, card } = event.to;
      if (!isSameScope(scope, addressOf(state).scope)) return open(state, scope, card);
      if (place.at === 'opening' || place.at === 'failed') return [{ ...state, form: CLOSED, place: { ...place, wanted: card } }, []];
      if (place.at !== 'showing') return stay;
      return card === null || has(place.board, card)
        ? [{ ...state, form: CLOSED, place: { ...place, open: card, show: null } }, []]
        : open(state, scope, card);
    }
    case 'scopeChosen':
      return open(state, event.scope, null, true);
    case 'cardOpened':
      return place.at === 'showing' && has(place.board, event.key)
        ? [{ ...state, place: { ...place, open: event.key, show: null } }, []]
        : stay;
    case 'cardClosed':
      return place.at === 'showing' ? [{ ...state, place: { ...place, open: null, show: null } }, []] : stay;
    case 'pointed': {
      if (place.at !== 'showing') return stay;
      if (event.key === null) return [{ ...state, place: { ...place, hover: NONE } }, []];
      if (!has(place.board, event.key)) return stay;
      return [
        { ...state, next: nextTicket(state.next), place: { ...place, hover: { at: 'waiting', card: event.key, timer: state.next } } },
        [{ do: 'wake', timer: state.next }],
      ];
    }
    case 'hoverDue':
      return place.at === 'showing' && place.hover.at === 'waiting' && place.hover.timer === event.timer
        ? [{ ...state, place: { ...place, hover: { at: 'on', card: place.hover.card } } }, []]
        : stay;
    case 'metaTyped':
      return place.at === 'showing' && place.open !== null && place.board.kind === 'live'
        ? [{ ...state, drafts: new Map(state.drafts).set(draftKey(place.board.scope, place.open), event.text) }, []]
        : stay;
    case 'metaSaved': {
      const text = draftShown(state);
      return write.at === 'idle' && text !== null && place.at === 'showing' && place.open !== null && place.board.kind === 'live'
        ? send(state, { kind: 'meta', origin: place.board.scope, key: place.open, text })
        : stay;
    }
    case 'issueFormOpened': {
      const parent = place.at === 'showing' && place.board.kind === 'live' ? place.board.parents[0] : undefined;
      return parent === undefined ? stay : [{ ...state, form: { at: 'issue', parent } }, []];
    }
    case 'roadmapFormOpened':
      return [{ ...state, form: { at: 'roadmap' } }, []];
    case 'formClosed':
      return [{ ...state, form: CLOSED }, []];
    case 'titleTyped':
      return state.form.at === 'closed' ? stay : [{ ...state, inputs: { ...state.inputs, [state.form.at]: event.title } }, []];
    case 'formSubmitted': {
      if (write.at !== 'idle') return stay;
      switch (state.form.at) {
        case 'closed':
          return stay;
        case 'issue': {
          const title = cleanTitle(state.inputs.issue);
          if (place.at !== 'showing' || place.board.kind !== 'live' || title === '') return stay;
          const { scope: from, cards } = place.board;
          const { workspace } = from;
          const origin: RoadmapScope = { kind: 'parent', id: state.form.parent, workspace };
          return submit(state, {
            kind: 'issue',
            origin,
            from,
            title,
            known: place.fresh && isSameScope(from, origin) ? cards.map(({ key }) => ({ workspace, key })) : null,
          });
        }
        case 'roadmap': {
          const title = cleanTitle(state.inputs.roadmap);
          const { scope } = addressOf(state);
          // Where there is no workspace, the only one is named right away. Another one may be connected before the answer arrives.
          const origin: RoadmapList = {
            kind: 'roadmaps',
            workspace: (scope === null || scope.kind === 'sample' ? null : scope.workspace) ?? state.home,
          };
          return title === ''
            ? stay
            : submit(state, {
                kind: 'roadmap',
                origin,
                title,
                known: place.at === 'choosing' && place.fresh ? refsOf(place.roadmaps) : null,
              });
        }
        default:
          return assertNever(state.form);
      }
    }
    case 'refreshed': {
      if (place.at === 'failed' || place.at === 'choosing') {
        const { scope, card } = addressOf(state);
        const [next, effects] = open(state, scope, card, false, true);
        return [{ ...next, form: state.form }, effects]; // nobody has moved, so an open dialog stays
      }
      if (place.at !== 'showing') return stay;
      return [
        { ...state, next: nextTicket(state.next), place: { ...place, read: { ticket: state.next, fresh: true } } },
        [{ do: 'readSnapshot', scope: place.board.scope, refresh: true, ticket: state.next }],
      ];
    }
    case 'checkedAgain':
      return write.at === 'unsure' && listOf(write) === null ? look(state, write.command) : stay;
    // The server may have applied the lost write since the last look, so the page looks once more before it sends.
    case 'createdAnyway':
      return write.at === 'unsure' && listOf(write)?.length === 0 ? look(state, write.command, true) : stay;
    case 'foundOpened': {
      const found = listOf(write);
      if (write.at !== 'unsure' || found === null || !isIn(found, event.ref)) return stay;
      // The person has decided that this is the one. The page claims nothing and goes there.
      const { command } = write;
      const { workspace, key } = event.ref;
      const inputs = cleanTitle(state.inputs[command.kind]) === command.title ? { ...state.inputs, [command.kind]: '' } : state.inputs;
      const next: State = { ...state, write: IDLE, notice: null, doubts: settled(state, command, found), inputs };
      if (command.kind === 'roadmap') return open(next, { kind: 'parent', id: key, workspace }, null, true);
      // The board on the screen may hold it too, such as the one of its team. Then nobody has to move.
      return place.at === 'showing' && place.board.kind === 'live' && place.board.scope.workspace === workspace && has(place.board, key)
        ? [{ ...next, form: CLOSED, place: { ...place, open: key, show: null } }, []]
        : open(next, command.origin, key, true);
    }
    case 'unsureDismissed': {
      if (write.at !== 'unsure') return stay;
      // What the person has seen is not new any more. Whatever else turns up with this title is.
      return [{ ...learned(state, write.command, listOf(write) ?? []), write: IDLE }, []];
    }
    case 'snapshotRead': {
      if (place.at === 'opening' && place.read.ticket === event.ticket) {
        return [
          {
            ...state,
            place: {
              at: 'showing',
              board: event.board,
              generatedAt: event.generatedAt,
              open: has(event.board, place.wanted) ? place.wanted : null,
              hover: NONE,
              read: null,
              show: null,
              fresh: place.read.fresh,
            },
          },
          [],
        ];
      }
      if (place.at === 'showing' && place.read?.ticket === event.ticket) {
        const card = place.show ?? place.open;
        const { form } = state;
        const next: State = {
          ...state,
          place: {
            ...place,
            board: renewed(place.board, event.board),
            generatedAt: event.generatedAt,
            open: has(event.board, card) ? card : null,
            hover: NONE,
            read: null,
            show: null,
            fresh: place.read.fresh,
          },
        };
        // The chosen roadmap may be gone. Another one is never chosen in its place without a word.
        return form.at !== 'issue' || (event.board.kind === 'live' && event.board.parents.includes(form.parent))
          ? [next, []]
          : [{ ...next, form: CLOSED, notice: { say: 'parentGone', parent: form.parent } }, []];
      }
      return stay;
    }
    case 'roadmapsRead':
      return place.at === 'locating' && place.read.ticket === event.ticket
        ? [{ ...state, home: event.home, place: { at: 'choosing', roadmaps: event.roadmaps, fresh: place.read.fresh } }, []]
        : stay;
    case 'readFailed': {
      if (place.at === 'opening' && place.read.ticket === event.ticket)
        return [{ ...state, place: { at: 'failed', scope: place.scope, wanted: place.wanted } }, []];
      if (place.at === 'locating' && place.read.ticket === event.ticket)
        return [{ ...state, place: { at: 'failed', scope: null, wanted: null } }, []];
      if (place.at === 'showing' && place.read?.ticket === event.ticket)
        return [{ ...state, place: { ...place, read: null, show: null, fresh: false } }, []];
      return stay;
    }
    case 'answered': {
      if (write.at !== 'sending' || write.ticket !== event.ticket) return stay;
      const { answer } = event;
      switch (answer.at) {
        case 'done':
          return finish(state, write.command, answer.created);
        case 'partial':
          return finish(state, write.command, answer.created, answer.missing);
        case 'refused':
          return say(state, 'refused', write.command);
        case 'unknown': {
          const { command } = write;
          const next: State = command.kind === 'meta' ? state : { ...state, doubts: [...without(state.doubts, command), command] };
          return answer.retryAfter === null ? look(next, command) : pause(next, command);
        }
        default:
          return assertNever(answer);
      }
    }
    case 'looked': {
      if (write.at !== 'checking' || write.ticket !== event.ticket) return stay;
      const { command } = write;
      if (command.kind === 'meta') {
        const card = event.entries.find(({ key }) => key === command.key);
        return card === undefined
          ? say(state, 'unknown', command)
          : card.meta === command.text
            ? finish(state, command, null)
            : say(state, 'unchanged', command);
      }
      const found = refsOf(event.entries.filter((entry) => cleanTitle(entry.title) === command.title && !isIn(command.known, entry)));
      return write.again && found.length === 0 ? send(state, command) : [{ ...state, write: { at: 'unsure', command, found } }, []];
    }
    case 'lookGone':
    case 'lookFailed': {
      if (write.at !== 'checking' || write.ticket !== event.ticket) return stay;
      return doubtful(state, write.command, event.type === 'lookGone' ? 'gone' : null);
    }
    default:
      return assertNever(event);
  }
}
