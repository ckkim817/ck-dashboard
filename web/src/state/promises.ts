// What each event promises. One table, three uses: the explorer checks it on every move, the walk on every step, and the page while it runs.
import {
  assertNever,
  cleanTitle,
  draftKey,
  isSameRef,
  isSameScope,
  type IssueKey,
  type Ref,
  type Scope,
  type Ticket,
} from '../core/ids.ts';
import {
  addressOf,
  draftShown,
  isSameCreate,
  mayBeSame,
  type Command,
  type Create,
  type Effect,
  type Event,
  type Place,
  type State,
  type Step,
} from './page.ts';
type Check = (before: State, event: Event, after: State, effects: readonly Effect[]) => boolean;
/** The read that a place waits for, or null. */
const readOf = ({ place }: State) => ('read' in place ? place.read : null);
/** Whether the page waits for this. An answer counts only under the number that its own kind waits for, and what a person or the browser asks for always does. */
function isExpected(b: State, e: Event): boolean {
  const { place, write } = b;
  if (e.type === 'hoverDue') return place.at === 'showing' && place.hover.at === 'waiting' && place.hover.timer === e.timer;
  if (!('ticket' in e)) return true;
  if (e.type === 'answered') return write.at === 'sending' && write.ticket === e.ticket;
  if (e.type === 'looked' || e.type === 'lookFailed' || e.type === 'lookGone') return write.at === 'checking' && write.ticket === e.ticket;
  const isItsPlace = e.type === 'readFailed' || (e.type === 'roadmapsRead') === (place.at === 'locating');
  return isItsPlace && readOf(b)?.ticket === e.ticket;
}
/** The place whose read has come or failed, or null. */
const waiting = (b: State, e: Event) =>
  (e.type === 'snapshotRead' || e.type === 'roadmapsRead' || e.type === 'readFailed') && 'read' in b.place && isExpected(b, e)
    ? b.place
    : null;
const isRead = (effect: Effect) => effect.do === 'readSnapshot' || effect.do === 'readRoadmaps';
const looks = (effects: readonly Effect[]): boolean => effects.some((effect) => effect.do === 'look');
/** What is on the screen is read again, past the cache of the server. A board stays there meanwhile. */
const isReadAgain = ({ place: from }: State, { place: to }: State, effects: readonly Effect[]): boolean =>
  (from.at !== 'showing' || to.at === 'showing') && effects.some((effect) => isRead(effect) && effect.refresh);
/** The command that this event ends with success, or null. */
function success(b: State, e: Event, a: State): Command | null {
  if (e.type !== 'answered' && e.type !== 'looked') return null;
  if ((b.write.at !== 'sending' && b.write.at !== 'checking') || a.write.at !== 'idle' || a.notice === null || a.notice === b.notice)
    return null;
  return ['saved', 'created', 'partly'].includes(a.notice.say) ? b.write.command : null;
}
/** The new roadmap, when somebody still waits for it in the dialog. Then it opens. Nobody else is moved. */
function awaitedRoadmap(b: State, e: Event, a: State): Scope | null {
  const [done, { notice }] = [success(b, e, a), a];
  const isAwaited = done?.kind === 'roadmap' && b.form.at === 'roadmap' && cleanTitle(b.inputs.roadmap) === done.title;
  if (!isAwaited || notice === null || notice.say === 'parentGone' || notice.created === null) return null;
  return { kind: 'parent', id: notice.created, workspace: done.origin.workspace };
}
/** The new card that waits to open, or null. */
const later = ({ place }: State): IssueKey | null => (place.at === 'showing' ? place.show : null);
/** What the server has said about this place, as the screen shows it. */
const said = ({ place }: State) => (place.at === 'showing' ? place.board : place.at === 'choosing' ? place.roadmaps : null);
/** What was read is shown as it came. Whatever has not changed may stay the same object, so that React need not draw it again (2.3). */
const asRead = (shown: unknown, read: unknown): boolean => shown === read || JSON.stringify(shown) === JSON.stringify(read);
/** The card under the pointer, or null. */
const under = ({ place }: State): IssueKey | null => (place.at === 'showing' && place.hover.at !== 'none' ? place.hover.card : null);
const isIn = (list: readonly Ref[] | null | undefined, ref: Ref): boolean => list?.some((other) => isSameRef(other, ref)) ?? false;
/** `list` holds what all of `parts` hold, each of it once. */
const isUnion = (list: readonly Ref[] | null, parts: readonly Ref[]): boolean =>
  parts.every((ref) => isIn(list, ref)) && (list ?? []).every((ref, at) => isIn(parts, ref) && !isIn(list?.slice(0, at), ref));
/** The creates in doubt after a step about this one: each is still there with all that it knew, and knows `news` too when it may be this one. Only the one that is `gone` is missing, and with it no doubt that merely may be the same. */
function remembers({ doubts }: State, after: readonly Create[], about: Create, news: readonly Ref[], gone: boolean): boolean {
  const kept = gone ? doubts.filter((doubt) => !isSameCreate(doubt, about)) : doubts;
  return (
    after.length === kept.length &&
    kept.every((doubt) =>
      after.some(
        (now) => isSameCreate(now, doubt) && isUnion(now.known, [...(doubt.known ?? []), ...(mayBeSame(doubt, about) ? news : [])]),
      ),
    )
  );
}
/** Nobody knows where a create went that named no workspace, so nothing takes it out of doubt. */
const isNamed = ({ origin }: Create): boolean => origin.workspace !== null;
/** The new list of exactly the place where a create belongs, when the screen shows it: the cards of its board, or the roadmaps. */
function listOf({ place }: State, command: Create): readonly Ref[] | null {
  if (command.kind === 'roadmap') return place.at === 'choosing' && place.fresh ? place.roadmaps : null;
  if (place.at !== 'showing' || !place.fresh || !isSameScope(place.board.scope, command.origin)) return null;
  return place.board.cards.map(({ key }) => ({ workspace: command.origin.workspace, key }));
}
/** What is on the screen, or on its way to it, counts as what the server has. */
const claimsNew = (place: Place): boolean =>
  place.at !== 'failed' && (('fresh' in place && place.fresh) || ('read' in place && place.read !== null && place.read.fresh));
/** What can change while the screen stays: a part of the state, the address, or one of the parts of the board that is shown. `place` is another screen. */
type Part = Exclude<keyof State, 'next'> | 'address' | 'hover' | 'read' | 'show' | 'fresh' | 'generatedAt';
const READS: readonly Part[] = ['place', 'read', 'fresh']; // the screen is read again or gets old, or its read has failed
const ENDS: readonly Part[] = ['write', 'notice'];
/** What a write takes along when it has worked: only what was its own. */
const WORKED: Readonly<Record<Command['kind'], readonly Part[]>> = {
  meta: ['drafts'],
  issue: ['doubts', 'inputs', 'form', 'show'],
  roadmap: ['doubts', 'inputs', 'form'],
};
/** The business of each event. */
const MAY: Readonly<Record<Event['type'], readonly Part[]>> = {
  scopeChosen: ['place', 'address', 'form'],
  navigated: ['place', 'address', 'show', 'form'],
  cardOpened: ['address', 'show'],
  cardClosed: ['address', 'show'],
  pointed: ['hover'],
  hoverDue: ['hover'],
  metaTyped: ['drafts'],
  metaSaved: ['write', 'notice'],
  issueFormOpened: ['form'],
  roadmapFormOpened: ['form'],
  formClosed: ['form'],
  titleTyped: ['inputs'],
  formSubmitted: ENDS,
  refreshed: ['place', 'read'],
  checkedAgain: ['write'],
  createdAnyway: ['write'],
  unsureDismissed: ['write', 'doubts'],
  foundOpened: ['write', 'notice', 'doubts', 'inputs', 'form', 'place', 'address', 'show'],
  snapshotRead: ['place', 'generatedAt', 'address', 'hover', 'read', 'show', 'fresh', 'form', 'notice'],
  roadmapsRead: ['place', 'home'],
  readFailed: ['show', ...READS],
  answered: ENDS,
  looked: ENDS,
  lookFailed: ENDS,
  lookGone: ENDS,
};
/** The one unsaved text, the one title and the one create in doubt that this event is about. */
function subject(b: State, e: Event) {
  const command = b.write.at === 'idle' ? null : b.write.command;
  const { place, form } = b;
  return {
    text:
      e.type === 'metaTyped'
        ? place.at === 'showing' && place.board.kind === 'live' && place.open !== null
          ? draftKey(place.board.scope, place.open)
          : null
        : command?.kind === 'meta'
          ? draftKey(command.origin, command.key)
          : null,
    title: e.type === 'titleTyped' ? form.at : command?.kind,
    create: command === null || command.kind === 'meta' ? null : command,
  };
}
/** Whether an event has done what it is there for. What is not there, such as a card that has gone, changes nothing. */
function isDone(b: State, e: Event, a: State, effects: readonly Effect[]): boolean {
  const { place: from } = b;
  const { place: to } = a;
  const board = from.at === 'showing' ? from.board : null;
  const isThere = (key: IssueKey): boolean => board !== null && board.cards.some((card) => card.key === key);
  switch (e.type) {
    case 'scopeChosen':
      return to.at === 'opening' && to.wanted === null && isSameScope(to.scope, e.scope) && effects.some(isRead);
    case 'navigated': {
      const { scope, card } = e.to;
      const now = addressOf(a);
      if (!isSameScope(now.scope, scope) || (scope !== null && now.card !== card)) return false;
      // Whoever stays in a place does not wait for it again, unless the card is not on the board yet.
      const isHere = isSameScope(addressOf(b).scope, scope) && (board === null || card === null || isThere(card));
      return effects.some(isRead) !== isHere && later(a) === null;
    }
    // Whoever chooses a card or closes one does not wait for the new one any longer.
    case 'cardOpened':
      return isThere(e.key) ? to.at === 'showing' && to.open === e.key && to.show === null : a === b;
    case 'cardClosed':
      return board === null ? a === b : to.at === 'showing' && to.open === null && to.show === null;
    case 'pointed':
      if (board === null || (e.key !== null && !isThere(e.key))) return a === b;
      if (e.key === null) return to.at === 'showing' && to.hover.at === 'none';
      return to.at === 'showing' && to.hover.at === 'waiting' && to.hover.card === e.key && effects.length === 1; // the wait begins now
    case 'hoverDue':
      return to.at === 'showing' && to.hover.at === 'on';
    case 'metaTyped': {
      const { text } = subject(b, e);
      return text === null ? a === b : a.drafts.get(text) === e.text;
    }
    case 'issueFormOpened': {
      const parent = board?.kind === 'live' ? board.parents[0] : undefined;
      return parent === undefined ? a === b : a.form.at === 'issue' && a.form.parent === parent;
    }
    case 'roadmapFormOpened':
      return a.form.at === 'roadmap';
    case 'formClosed':
      return a.form.at === 'closed';
    case 'titleTyped':
      return b.form.at === 'closed' ? a === b : a.inputs[b.form.at] === e.title;
    case 'refreshed':
      return from.at === 'opening' || from.at === 'locating' ? a === b : isReadAgain(b, a, effects);
    case 'checkedAgain':
    case 'createdAnyway':
    case 'unsureDismissed':
      return b.write.at === 'unsure' || a === b; // without the question there is nothing to answer
    // The promises about writes and reads say what these have to do.
    case 'metaSaved':
    case 'formSubmitted':
    case 'foundOpened':
    case 'answered':
    case 'looked':
    case 'lookFailed':
    case 'lookGone':
    case 'snapshotRead':
    case 'roadmapsRead':
    case 'readFailed':
      return true;
    default:
      return assertNever(e);
  }
}
/** What goes out is what the page keeps in mind and waits for, under the same number. An answer that nobody waits for was asked for in vain. */
function awaited({ place, write }: State, effect: Exclude<Effect, { readonly do: 'pushAddress' }>): boolean {
  switch (effect.do) {
    case 'readSnapshot':
      return (
        (place.at === 'opening' || place.at === 'showing') &&
        place.read?.ticket === effect.ticket &&
        isSameScope(place.at === 'opening' ? place.scope : place.board.scope, effect.scope)
      );
    case 'readRoadmaps':
      return place.at === 'locating' && place.read.ticket === effect.ticket;
    case 'send':
      return write.at === 'sending' && write.ticket === effect.ticket && write.command === effect.command;
    case 'look':
      return write.at === 'checking' && write.ticket === effect.ticket && write.command.origin === effect.where;
    case 'wake':
      return place.at === 'showing' && place.hover.at === 'waiting' && place.hover.timer === effect.timer;
    default:
      return assertNever(effect);
  }
}
/** The numbers that the page waits for: a read, a write or a look, and a timer. */
const awaits = ({ place, write }: State): readonly Ticket[] => [
  ...('read' in place && place.read !== null ? [place.read.ticket] : []),
  ...('ticket' in write ? [write.ticket] : []),
  ...(place.at === 'showing' && place.hover.at === 'waiting' ? [place.hover.timer] : []),
];
/** The names of the parts that are not the same value any more. */
function moved<T extends object>(from: T, to: T): string[] {
  const names: string[] = [];
  for (const name in to) if (to[name] !== from[name]) names.push(name);
  return names;
}
export const PROMISES = {
  'submits-what-is-typed': (b, e, a, effects) => {
    const { place, form } = b;
    const { scope } = addressOf(b);
    const { write } = a;
    if (effects.some((effect) => effect.do === 'send' && !awaited(a, effect))) return false;
    if (b.write.at !== 'idle') return a === b || (e.type !== 'metaSaved' && e.type !== 'formSubmitted'); // one write at a time
    // The text of the open card, for exactly the issue and the workspace of the board that shows it. Without an unsaved text there is nothing to do.
    if (e.type === 'metaSaved') {
      const text = draftShown(b);
      if (text === null) return a === b;
      return (
        write.at === 'sending' &&
        write.command.kind === 'meta' &&
        place.at === 'showing' &&
        write.command.key === place.open &&
        isSameScope(write.command.origin, scope) &&
        write.command.text === text
      );
    }
    if (e.type !== 'formSubmitted') return true;
    const title = form.at === 'closed' ? '' : cleanTitle(b.inputs[form.at]);
    if (title === '') return a === b;
    if (write.at === 'idle') return false;
    // It names the workspace of the board. A roadmap that is asked for where there is none names the only one, as soon as the page knows it.
    const { command } = write;
    const workspace = scope === null || scope.kind === 'sample' ? null : scope.workspace;
    if (
      command.kind === 'meta' ||
      command.kind !== form.at ||
      command.title !== title ||
      command.origin.workspace !== (command.kind === 'issue' ? workspace : (workspace ?? b.home))
    )
      return false;
    if (command.kind === 'issue' && (form.at !== 'issue' || command.origin.id !== form.parent || !isSameScope(command.from, scope)))
      return false;
    // The same create, left in doubt, is looked up first. It takes along all that is known of it: the list from before its first try and what the person has seen since, never the list of now. Every other one is sent at once.
    const doubts = b.doubts.filter((doubt) => mayBeSame(doubt, command));
    if (doubts.length > 0)
      return (
        write.at === 'checking' &&
        write.again &&
        (command.known === null) === doubts.every(({ known }) => known === null) &&
        isUnion(
          command.known,
          doubts.flatMap(({ known }) => known ?? []),
        )
      );
    if (write.at !== 'sending') return false;
    // The list from before goes along exactly when the screen shows a new one of the place where the command looks, and then all of it.
    const { known } = command;
    const list = listOf(b, command);
    return list === null ? known === null : known?.length === list.length && list.every((one) => isIn(known, one));
  },
  'new-write-clears-notice': (b, e, a) =>
    a.write === b.write || (a.write.at !== 'sending' && e.type !== 'formSubmitted') || a.notice === null,
  // The page says what the answer says, about the command that was sent, wherever the person is by now. It says nothing new while nothing has ended.
  'notice-fits-command': (b, e, { notice, write, form }) => {
    if (
      notice !== null &&
      notice !== b.notice &&
      !(notice.say === 'parentGone'
        ? waiting(b, e) !== null && b.form.at === 'issue' && b.form.parent === notice.parent && form.at === 'closed'
        : b.write.at !== 'idle' && b.write.command === notice.about && write.at === 'idle')
    )
      return false;
    const told = notice === null || notice.say === 'parentGone' ? null : notice;
    const made = told?.say === 'created' || told?.say === 'partly';
    if (
      told !== null &&
      ((told.say === 'partly') !== told.missing.length > 0 ||
        (told.created !== null && !made) ||
        (made && told.about.kind === 'meta') ||
        (told.say === 'saved' && told.about.kind !== 'meta'))
    )
      return false;
    if (e.type !== 'answered' || e.answer.at === 'unknown' || b.write.at !== 'sending' || b.write.ticket !== e.ticket) return true;
    const { command } = b.write;
    const { answer } = e;
    const say = answer.at === 'refused' ? 'refused' : command.kind === 'meta' ? 'saved' : answer.at === 'partial' ? 'partly' : 'created';
    return (
      write.at === 'idle' &&
      told !== null &&
      told.about === command &&
      told.say === say &&
      (answer.at === 'refused' || told.created === answer.created) &&
      (answer.at !== 'partial' ||
        (told.missing.length === answer.missing.length && answer.missing.every((link) => told.missing.includes(link))))
    );
  },
  'dialog-stays-open': (b, e, a) => {
    // Whoever leaves closes it. In the list of roadmaps nobody leaves by going there, and a card that nobody has found takes nobody away.
    if (['navigated', 'scopeChosen', 'formClosed', 'foundOpened'].includes(e.type))
      return a.form.at === 'closed' || (a === b && (e.type === 'foundOpened' || b.place.at === 'choosing' || b.place.at === 'locating'));
    if (a.form.at !== 'closed' && a.form.at !== b.form.at) return e.type === `${a.form.at}FormOpened`; // only its own button opens it
    if (b.form.at === 'closed') return true;
    // When its roadmap is gone it closes and says so. It never changes to another one by itself.
    if (
      e.type === 'snapshotRead' &&
      waiting(b, e) !== null &&
      b.form.at === 'issue' &&
      !(e.board.kind === 'live' && e.board.parents.includes(b.form.parent))
    )
      return a.form.at === 'closed' && a.notice?.say === 'parentGone' && a.notice.parent === b.form.parent;
    if (a.form.at !== 'closed') return b.form.at !== 'issue' || a.form.at !== 'issue' || a.form.parent === b.form.parent;
    const done = success(b, e, a);
    return done !== null && done.kind === b.form.at && done.title === cleanTitle(b.inputs[b.form.at]);
  },
  'clears-what-was-sent': (b, e, a) => {
    const done = success(b, e, a);
    if (done === null) return true;
    if (done.kind === 'meta') {
      const [old, now] = [b, a].map(({ drafts }) => drafts.get(draftKey(done.origin, done.key)));
      return now === (old === done.text ? undefined : old); // what was typed since then stays
    }
    const { notice } = a;
    const { workspace } = done.origin;
    if (
      !remembers(
        b,
        a.doubts,
        done,
        notice !== null && notice.say !== 'parentGone' && notice.created !== null && workspace !== null
          ? [{ workspace, key: notice.created }]
          : [],
        isNamed(done),
      )
    )
      return false;
    const same = cleanTitle(b.inputs[done.kind]) === done.title;
    return a.inputs[done.kind] === (same ? '' : b.inputs[done.kind]) && (!same || b.form.at !== done.kind || a.form.at === 'closed');
  },
  // The new card opens on the board where it was asked for, and a new roadmap for somebody who still waits in the dialog. Nobody else is moved.
  'created-card-opens-at-home': (b, e, a) => {
    // Nothing else makes a card wait.
    const done = success(b, e, a);
    if (done === null || done.kind === 'meta' || a.notice === null || a.notice.say === 'parentGone')
      return later(a) === null || later(a) === later(b);
    const { place } = b;
    const { created } = a.notice;
    if (done.kind === 'issue')
      return (
        a.place.at !== 'showing' ||
        a.place.show ===
          (created !== null && place.at === 'showing' && place.open === null && isSameScope(place.board.scope, done.from)
            ? created
            : later(b))
      );
    const scope = awaitedRoadmap(b, e, a);
    return scope === null || (a.place.at === 'opening' && a.place.wanted === null && isSameScope(a.place.scope, scope));
  },
  // What is asked for now is new. A board is as new as the read that brought it, and no newer. No write changes the sample, so only a person asks for it.
  'read-board-is-fresh': (b, e, a, effects) => {
    const [reads, old, now] = [effects.filter(isRead), readOf(b), readOf(a)];
    if (reads.length > 0 && !now?.fresh) return false;
    // A read under way stays what it is, and the read of this place. Only an answer that wants a pause makes it old.
    if (
      reads.length === 0 &&
      now !== null &&
      !(
        now.ticket === old?.ticket &&
        (now.fresh === old.fresh || e.type === 'answered') &&
        a.place.at === b.place.at &&
        isSameScope(addressOf(a).scope, addressOf(b).scope)
      )
    )
      return false;
    if (
      !['navigated', 'scopeChosen', 'refreshed'].includes(e.type) &&
      reads.some((effect) => effect.do === 'readSnapshot' && effect.scope.kind === 'sample')
    )
      return false;
    // Whoever goes somewhere gets what the server has in its cache. What is read again comes past it.
    const goes = ['navigated', 'scopeChosen', 'foundOpened'].includes(e.type) || !isSameScope(addressOf(b).scope, addressOf(a).scope);
    if (reads.some(({ refresh }) => refresh === goes)) return false;
    // After a write, and with every look for one, the screen is read again and does not count as new until then.
    if ((success(b, e, a) !== null && awaitedRoadmap(b, e, a) === null) || looks(effects)) {
      const isStill = b.place.at === 'failed' || addressOf(b).scope?.kind === 'sample';
      if (isStill ? a.place !== b.place : !isReadAgain(b, a, effects) || ('fresh' in a.place && a.place.fresh)) return false;
    }
    const from = waiting(b, e);
    if (from === null) return true;
    if (e.type === 'roadmapsRead' && from.at === 'locating')
      return a.place.at === 'choosing' && a.place.fresh === from.read.fresh && a.home === e.home;
    if (e.type !== 'snapshotRead' || from.at === 'locating') return true;
    const wanted = from.at === 'opening' ? from.wanted : (from.open ?? from.show); // a card that the person opened wins over the new one
    return (
      a.place.at === 'showing' &&
      a.place.fresh === from.read?.fresh &&
      a.place.read === null &&
      a.place.show === null &&
      a.place.hover.at === 'none' &&
      a.place.open === (e.board.cards.some(({ key }) => key === wanted) ? wanted : null)
    );
  },
  // Only a read that has failed makes a place fail. A board that is there stays.
  'failed-read-keeps-address': (b, e, a) => {
    const from = e.type === 'readFailed' ? waiting(b, e) : null;
    if (from === null) return a.place.at !== 'failed' || b.place.at === 'failed';
    const { scope, card } = addressOf(b);
    if (from.at !== 'showing') return a.place.at === 'failed' && a.place.wanted === card && isSameScope(a.place.scope, scope);
    return (
      a.place.at === 'showing' &&
      a.place.board === from.board &&
      a.place.open === from.open &&
      a.place.read === null &&
      a.place.show === null &&
      !a.place.fresh
    );
  },
  'found-card-opens': (b, e, a) => {
    if (e.type !== 'foundOpened') return true;
    if (b.write.at !== 'unsure' || b.write.found === null || b.write.found === 'gone' || !isIn(b.write.found, e.ref)) return a === b; // nobody has found it
    const { command, found } = b.write;
    const { place } = a;
    const { workspace, key } = e.ref;
    const { place: old } = b;
    if (
      a.write.at !== 'idle' ||
      a.notice !== null ||
      !remembers(b, a.doubts, command, found, isNamed(command)) ||
      a.inputs[command.kind] !== (cleanTitle(b.inputs[command.kind]) === command.title ? '' : b.inputs[command.kind])
    )
      return false;
    if (command.kind === 'roadmap')
      return place.at === 'opening' && place.wanted === null && isSameScope(place.scope, { kind: 'parent', id: key, workspace });
    // On the board that shows it nobody is moved. Everybody else goes to its roadmap.
    return old.at === 'showing' &&
      old.board.kind === 'live' &&
      old.board.scope.workspace === workspace &&
      old.board.cards.some((card) => card.key === key)
      ? place.at === 'showing' && place.board === old.board && place.open === key && place.show === null
      : place.at === 'opening' && place.wanted === key && isSameScope(place.scope, command.origin);
  },
  // Nobody knows whether a write took effect: a cut line, a timeout, the 503 of a server that shuts down. Then the page looks and sends nothing, unless Linear wants a pause.
  // What the look has brought decides. A value that is there is never called unknown, and a repeat goes out exactly when a person has asked for it and nobody unseen has turned up.
  'look-decides': (b, e, a) => {
    if (b.write.at === 'idle') return true;
    const { command } = b.write;
    const looks = (again: boolean) => a.write.at === 'checking' && a.write.command === command && a.write.again === again;
    if (b.write.at === 'sending') {
      if (e.type !== 'answered' || e.answer.at !== 'unknown' || b.write.ticket !== e.ticket) return true;
      return e.answer.retryAfter === null
        ? looks(false)
        : command.kind === 'meta'
          ? a.write.at === 'idle' && a.notice?.say === 'unknown'
          : a.write.at === 'unsure' && a.write.command === command && a.write.found === null;
    }
    if (b.write.at === 'unsure') {
      // The question offers another look while nothing is known, and a last look before the create is repeated when nothing was found.
      const count = b.write.found === null || b.write.found === 'gone' ? null : b.write.found.length;
      return e.type === 'checkedAgain'
        ? count === null
          ? looks(false)
          : a === b
        : e.type !== 'createdAnyway' || (count === 0 ? looks(true) : a === b);
    }
    if (!('ticket' in e) || b.write.ticket !== e.ticket) return true;
    const { again } = b.write;
    // A look that brought nothing decides nothing.
    if (e.type !== 'looked')
      return command.kind === 'meta'
        ? a.write.at === 'idle' && a.notice?.say === 'unknown'
        : a.write.at === 'unsure' && a.write.found === (e.type === 'lookGone' ? 'gone' : null);
    if (command.kind === 'meta') {
      const card = e.entries.find(({ key }) => key === command.key);
      return (
        a.write.at === 'idle' && a.notice?.say === (card === undefined ? 'unknown' : card.meta === command.text ? 'saved' : 'unchanged')
      );
    }
    const unseen = e.entries.filter((entry) => cleanTitle(entry.title) === command.title && !isIn(command.known, entry));
    const found = a.write.at === 'unsure' && a.write.found !== 'gone' ? a.write.found : null;
    return again && unseen.length === 0
      ? a.write.at === 'sending'
      : found !== null && found.length === unseen.length && unseen.every((entry) => isIn(found, entry));
  },
  // Nobody has to wait for the server to leave a question. The page keeps in mind what is still unknown, with the list from before it, and what the person has seen.
  'question-can-be-left': (b, e, a) => {
    if (e.type === 'answered' && e.answer.at === 'unknown' && b.write.at === 'sending' && b.write.ticket === e.ticket) {
      const { command } = b.write;
      const others = a.doubts.filter((doubt) => doubt !== command);
      return command.kind === 'meta' || (others.length === a.doubts.length - 1 && remembers(b, others, command, [], true));
    }
    if (e.type !== 'unsureDismissed' || b.write.at !== 'unsure') return true;
    const { command, found } = b.write;
    return a.write.at === 'idle' && remembers(b, a.doubts, command, found === null || found === 'gone' ? [] : found, false);
  },
  // Until the pause is over, the page asks for nothing by itself, wherever the person is: not with the answer that wants it, and not when something arrives that was under way.
  'pause-is-kept': (b, e, a, effects) => {
    if (['snapshotRead', 'roadmapsRead', 'readFailed', 'lookFailed', 'lookGone', 'hoverDue'].includes(e.type)) return effects.length === 0;
    if (a === b || e.type !== 'answered' || e.answer.at !== 'unknown' || e.answer.retryAfter === null) return true;
    // Nobody looks, the read under way goes on, and nothing from before the write counts as new. No write changes the sample, so nothing changes there.
    if (effects.length > 0 || a.next !== b.next || (a.write.at !== 'idle' && !(a.write.at === 'unsure' && a.write.found === null)))
      return false;
    return (
      readOf(a)?.ticket === readOf(b)?.ticket &&
      moved(b.place, a.place).every((name) => name === 'read' || name === 'fresh') &&
      (addressOf(b).scope?.kind === 'sample' && b.place.at !== 'failed' ? a.place === b.place : !claimsNew(a.place))
    );
  },
  // No optimistic update. What the screen shows of the server (a board with its cards, roadmaps and name, or the list of roadmaps) is the very object from before,
  // and when the read arrives that the page waits for, all of what it has brought.
  'board-is-served': (b, e, a) => {
    const shown = said(a);
    const served = waiting(b, e) === null ? null : e.type === 'snapshotRead' ? e.board : e.type === 'roadmapsRead' ? e.roadmaps : null;
    if (e.type === 'snapshotRead' && served !== null && a.place.at === 'showing' && a.place.generatedAt !== e.generatedAt) return false;
    return served === null ? shown === null || shown === said(b) : asRead(shown, served);
  },
  // The frame: a step does what it is there for and leaves alone what is not its business. A refresh that wipes every unsaved text does its own job too.
  'nothing-else-moves': (b, e, a, effects) => {
    if (!isExpected(b, e)) return a === b && effects.length === 0; // too late, or never asked for
    if (!isDone(b, e, a, effects)) return false;
    const { place: from } = b;
    const { place: to } = a;
    const [old, now] = [addressOf(b), addressOf(a)];
    const goes = !isSameScope(old.scope, now.scope) || old.card !== now.card;
    const stays = from.at === 'showing' && to.at === 'showing' && from.board === to.board;
    const parts = moved(b, a).filter((name) => name !== 'next' && !(stays && name === 'place'));
    if (stays) parts.push(...moved(from, to).filter((name) => name !== 'open')); // the open card is a part of the address
    if (goes) parts.push('address');
    const done = success(b, e, a);
    const lost = e.type === 'answered' && e.answer.at === 'unknown';
    const may: readonly string[] = [
      ...MAY[e.type],
      ...(done !== null ? WORKED[done.kind] : lost ? ['doubts'] : []),
      ...(done !== null || lost || looks(effects) ? READS : []),
      ...(awaitedRoadmap(b, e, a) !== null ? ['address'] : []),
    ];
    const { text, title, create } = subject(b, e);
    if (parts.some((name) => !may.includes(name) || (name === 'doubts' && create === null))) return false; // a save has nothing to do with the creates in doubt
    if (under(a) !== null && under(a) !== (e.type === 'pointed' ? e.key : under(b))) return false; // the timer lights up the card that was pointed at
    // Of the unsaved texts and the typed titles, only what the event is about. What happens to each create in doubt is the business of `remembers`.
    if (
      a.drafts !== b.drafts &&
      [...b.drafts.keys(), ...a.drafts.keys()].some((key) => key !== text && a.drafts.get(key) !== b.drafts.get(key))
    )
      return false;
    if ((title !== 'issue' && a.inputs.issue !== b.inputs.issue) || (title !== 'roadmap' && a.inputs.roadmap !== b.inputs.roadmap))
      return false;
    if (b.write.at !== 'idle' && a.write.at !== 'idle' && a.write.command !== b.write.command) return false; // what was asked for stays the same until it ends
    // A notice goes when the person asks for the next write, or takes what was found.
    if (
      b.notice !== null &&
      a.notice === null &&
      !effects.some((effect) => effect.do === 'send') &&
      e.type !== 'formSubmitted' &&
      e.type !== 'foundOpened'
    )
      return false;
    // The history gets a new entry exactly when the page itself opens another address. With Back and Forward the browser is there already, and a card that opens or closes on its board changes the entry that is there.
    const enters = goes && to.at === 'opening' && e.type !== 'navigated';
    if (effects.filter((effect) => effect.do === 'pushAddress').length !== Number(enters)) return false;
    // What has come is not waited for any more. What goes out is exactly what the page begins to wait for, each of it once and under a number of its own.
    const [before, after] = [awaits(b), awaits(a)];
    const came = 'ticket' in e ? e.ticket : e.type === 'hoverDue' ? e.timer : null;
    if (came !== null && after.includes(came)) return false;
    const begun = after.filter((ticket) => !before.includes(ticket));
    const out = effects.filter((effect) => effect.do !== 'pushAddress');
    return (
      a.next === b.next + begun.length &&
      begun.every((ticket) => ticket >= b.next && ticket < a.next) &&
      out.length === begun.length &&
      out.every((effect) => awaited(a, effect)) &&
      begun.every((ticket) => out.some((effect) => (effect.do === 'wake' ? effect.timer : effect.ticket) === ticket))
    );
  },
} as const satisfies Readonly<Record<string, Check>>;
export type Promised = keyof typeof PROMISES;
/** The first promise of a table that this step breaks. The compiler knows the names, so no cast is needed. */
function firstBroken<T extends Readonly<Record<string, Check>>>(table: T, ...step: Parameters<Check>): Extract<keyof T, string> | null {
  for (const name in table) if (!table[name]?.(...step)) return name;
  return null;
}
export const broken = (before: State, event: Event, [after, effects]: Step): Promised | null =>
  firstBroken(PROMISES, before, event, after, effects);
