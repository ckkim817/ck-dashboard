// The table of promises, one wrong step at a time. Each of these steps starts from a state that the page can really be in, and in each of
// these places the step of the real reducer has to pass: a promise that refuses everything would look strong.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { draftKey, toIssueKey } from '../src/core/ids.ts';
import { update } from '../src/state/page.ts';
import { PROMISES, broken } from '../src/state/promises.ts';

const K = (n) => toIssueKey(`DEMO-${n}`);
const ref = (n) => ({ workspace: 'W1', key: K(n) });
const A = { kind: 'parent', id: 'DEMO-1', workspace: 'W1' };
const P = { kind: 'project', id: 'PROJECT', workspace: 'W1' };
const NONE = { at: 'none' };
const boardA = { kind: 'live', scope: A, cards: [{ key: K(2), title: 'two', meta: 'old' }], parents: [K(1), K(9)] };
const boardP = { kind: 'live', scope: P, cards: [{ key: K(3), title: 'three', meta: '' }], parents: [K(1), K(9)] };
const at = (board, more = {}) => ({
  at: 'showing',
  board,
  generatedAt: '10:00',
  open: null,
  hover: NONE,
  read: null,
  show: null,
  fresh: true,
  ...more,
});
const base = {
  place: at(boardA, { open: K(2) }),
  form: { at: 'closed' },
  inputs: { issue: 'new-issue', roadmap: 'new-roadmap' },
  write: { at: 'idle' },
  doubts: [],
  home: null,
  drafts: new Map([[draftKey(A, K(2)), 'edited-meta']]),
  notice: null,
  next: 10,
};
const issue = { kind: 'issue', origin: A, from: A, title: 'new-issue', known: [ref(2)] };
const roadmap = { kind: 'roadmap', origin: { kind: 'roadmaps', workspace: 'W1' }, title: 'new-roadmap', known: null };
const meta = { kind: 'meta', origin: A, key: K(2), text: 'edited-meta' };
const fromProject = { ...issue, from: P, known: null };
const sending = (command, more = {}) => ({ ...base, write: { at: 'sending', command, ticket: 5 }, ...more });
const checking = (command, more = {}) => ({
  ...base,
  write: { at: 'checking', command, ticket: 5, again: false },
  doubts: [command],
  ...more,
});
const unsure = (command, found, more = {}) => ({ ...base, write: { at: 'unsure', command, found }, doubts: [command], ...more });
const lost = { type: 'answered', ticket: 5, answer: { at: 'unknown', retryAfter: null } }; // 503 shutting_down, a timeout, a cut line
const paused = { type: 'answered', ticket: 5, answer: { at: 'unknown', retryAfter: 60 } };
const partial = { type: 'answered', ticket: 5, answer: { at: 'partial', created: K(99), missing: ['blocked-by:DEMO-3', 'blocks:DEMO-4'] } };
const said = (say, about, more = {}) => ({ say, about, created: null, missing: [], ...more });
const resend = (b) => [
  { ...b, notice: null, write: { at: 'sending', command: b.write.command, ticket: b.next }, next: b.next + 1 },
  [{ do: 'send', command: b.write.command, ticket: b.next }],
];
const inDoubt = (b) => ({ ...b, doubts: [b.write.command] });
const submit = (b, command, effects = (it) => [{ do: 'send', command: it, ticket: b.next }]) => [
  { ...b, notice: null, write: { at: 'sending', command, ticket: b.next }, next: b.next + 1 },
  effects(command),
];
const form = { ...base, place: at(boardA), form: { at: 'issue', parent: K(1) } };
const formP = { ...base, place: at(boardP), form: { at: 'issue', parent: K(1) } };
const read = {
  type: 'snapshotRead',
  ticket: 7,
  generatedAt: '10:01',
  board: {
    kind: 'live',
    scope: A,
    cards: [
      { key: K(2), title: 'SERVER_TITLE', meta: 'SERVER_META' },
      { key: K(5), title: 'five', meta: '' },
    ],
    parents: [K(1), K(9)],
  },
};
const reading = { ...base, place: at(boardA, { open: K(2), read: { ticket: 7, fresh: true } }) };
const locating = { ...base, place: { at: 'locating', read: { ticket: 7, fresh: true } } };
const saved = { type: 'answered', ticket: 5, answer: { at: 'done', created: null } };
const made = { type: 'answered', ticket: 5, answer: { at: 'done', created: K(20) } };
const entry = { ...ref(2), title: 'two', meta: 'edited-meta' };
/** The step of the real reducer for another event. */
const asFor = (event) => (b) => update(b, event);
/** The step of the real reducer that leaves out the read of the screen. */
const unread = (b, e) => {
  const [s, out] = update(b, e);
  return [{ ...s, place: b.place, next: b.next + 1 }, out.filter((effect) => effect.do === 'look')];
};
/** The step of the real reducer, changed afterwards. */
const but = (change) => (b, e) => {
  const [state, effects] = update(b, e);
  return change(state, effects, b);
};

/** [what goes wrong, state before, event, wrong step] */
const WRONG = [
  ['503 shutting_down on a create: sent again at once', sending(issue), lost, resend],
  ['the same, but the doubt is kept in mind', sending(issue), lost, (b) => resend(inDoubt(b))],
  ['503 shutting_down on a saved text: sent again at once', sending(meta), lost, resend],
  ['a roadmap is sent again although Linear wants a pause', sending(roadmap), paused, (b) => resend(inDoubt(b))],
  [
    'the page looks for the lost create and sends it once more in the same step',
    sending(issue),
    lost,
    but((s, out, b) => [s, [...out, { do: 'send', command: b.write.command, ticket: 77 }]]),
  ],
  [
    'the page waits for a look that it never sent',
    sending(issue),
    lost,
    but((s, out) => [s, out.filter((effect) => effect.do !== 'look')]),
  ],
  [
    '503 shutting_down on a create: called refused',
    sending(issue),
    lost,
    (b) => [{ ...b, write: { at: 'idle' }, notice: said('refused', b.write.command) }, []],
  ],
  [
    'the same, but the doubt is kept in mind',
    sending(issue),
    lost,
    (b) => [{ ...inDoubt(b), write: { at: 'idle' }, notice: said('refused', b.write.command) }, []],
  ],
  [
    'a lost answer to a saved text: called saved without a look',
    sending(meta),
    lost,
    (b) => [{ ...b, write: { at: 'idle' }, notice: said('saved', b.write.command) }, []],
  ],
  [
    'a lost create becomes "nothing found" without a look',
    sending(issue),
    lost,
    (b) => [{ ...inDoubt(b), write: { at: 'unsure', command: b.write.command, found: [] } }, []],
  ],
  ['a lost create is forgotten without a word', sending(issue), lost, (b) => [{ ...inDoubt(b), write: { at: 'idle' } }, []]],
  [
    'the first look already sends the create again when it finds nothing',
    sending(issue),
    lost,
    but((s, out) => [{ ...s, write: { ...s.write, again: true } }, out]),
  ],
  [
    'a deleted roadmap: "nothing found", so it may be created there',
    checking(issue),
    { type: 'lookGone', ticket: 5 },
    (b) => [{ ...b, write: { at: 'unsure', command: b.write.command, found: [] } }, []],
  ],
  [
    'a deleted roadmap: "could not look"',
    checking(issue),
    { type: 'lookGone', ticket: 5 },
    (b) => [{ ...b, write: { at: 'unsure', command: b.write.command, found: null } }, []],
  ],
  ['a deleted roadmap: "look again" does nothing', unsure(issue, 'gone'), { type: 'checkedAgain' }, (b) => [b, []]],
  ['"look again" does nothing after a look that failed', unsure(issue, null), { type: 'checkedAgain' }, (b) => [b, []]],
  [
    '"look again" sends the create again when it finds nothing',
    unsure(issue, null),
    { type: 'checkedAgain' },
    but((s, out) => [{ ...s, write: { ...s.write, again: true } }, out]),
  ],
  ['"create anyway" does nothing', unsure(issue, []), { type: 'createdAnyway' }, (b) => [b, []]],
  ['"create anyway" sends without a last look', unsure(issue, []), { type: 'createdAnyway' }, resend],
  [
    '"create anyway" works in a deleted roadmap',
    unsure(issue, 'gone'),
    { type: 'createdAnyway' },
    (b) => update({ ...b, write: { ...b.write, found: [] } }, { type: 'createdAnyway' }),
  ],
  [
    '"create anyway" works although one was found',
    unsure(issue, [ref(20)]),
    { type: 'createdAnyway' },
    (b) => update({ ...b, write: { ...b.write, found: [] } }, { type: 'createdAnyway' }),
  ],
  ['the question cannot be left', unsure(issue, 'gone'), { type: 'unsureDismissed' }, (b) => [b, []]],
  ['the found card does not open', unsure(issue, [ref(20)]), { type: 'foundOpened', ref: ref(20) }, (b) => [b, []]],
  [
    'a card opens that nobody has found',
    unsure(issue, [ref(20)]),
    { type: 'foundOpened', ref: ref(21) },
    (b) => update({ ...b, write: { ...b.write, found: [ref(21)] } }, { type: 'foundOpened', ref: ref(21) }),
  ],
  [
    'two links are missing: called created, and sent once more',
    sending(issue, { place: at(boardA) }),
    partial,
    (b) => {
      const [s, out] = update(b, { ...partial, answer: { at: 'done', created: K(99) } });
      return [s, [...out, { do: 'send', command: b.write.command, ticket: b.next }]];
    },
  ],
  [
    'two links are missing: called created',
    sending(issue, { place: at(boardA) }),
    partial,
    (b) => update(b, { ...partial, answer: { at: 'done', created: K(99) } }),
  ],
  [
    'two links are missing: called refused',
    sending(issue, { place: at(boardA) }),
    partial,
    (b) => [{ ...b, write: { at: 'idle' }, notice: said('refused', b.write.command) }, []],
  ],
  [
    'two links are missing: only the first is told',
    sending(issue, { place: at(boardA) }),
    partial,
    (b) => update(b, { ...partial, answer: { ...partial.answer, missing: partial.answer.missing.slice(0, 1) } }),
  ],
  [
    'two links are missing: the first is told twice',
    sending(issue, { place: at(boardA) }),
    partial,
    (b) => update(b, { ...partial, answer: { ...partial.answer, missing: [partial.answer.missing[0], partial.answer.missing[0]] } }),
  ],
  [
    'another roadmap, an empty list from before, and nothing is sent',
    form,
    { type: 'formSubmitted' },
    (b) => submit(b, { ...issue, origin: { ...A, id: K(2) }, known: [] }, () => []),
  ],
  [
    'the issue goes to another roadmap of the board',
    form,
    { type: 'formSubmitted' },
    (b) => submit(b, { ...issue, origin: { ...A, id: K(9) }, known: null }),
  ],
  ['the list from before is empty', form, { type: 'formSubmitted' }, (b) => submit(b, { ...issue, known: [] })],
  ['the list from before belongs to another board', form, { type: 'formSubmitted' }, (b) => submit(b, { ...issue, known: [ref(3)] })],
  ['the page says that it sends, and nothing is sent', form, { type: 'formSubmitted' }, (b) => submit(b, issue, () => [])],
  [
    'it is sent twice',
    form,
    { type: 'formSubmitted' },
    (b) =>
      submit(b, issue, (it) => [
        { do: 'send', command: it, ticket: b.next },
        { do: 'send', command: it, ticket: b.next },
      ]),
  ],
  [
    'what is sent is not what the page keeps in mind',
    form,
    { type: 'formSubmitted' },
    (b) => submit(b, issue, (it) => [{ do: 'send', command: { ...it, title: 'other' }, ticket: b.next }]),
  ],
  ['an empty text is saved', base, { type: 'metaSaved' }, (b) => submit(b, { ...meta, text: '' })],
  ['the text is saved on another card', base, { type: 'metaSaved' }, (b) => submit(b, { ...meta, key: K(3) })],
  ['the page says that it saves, and nothing is sent', base, { type: 'metaSaved' }, (b) => submit(b, meta, () => [])],
  ['the save button does nothing', base, { type: 'metaSaved' }, (b) => [b, []]],
  [
    'the board is changed in place before the server has answered',
    base,
    { type: 'metaSaved' },
    (b) => {
      b.place.board.cards[0].meta = 'OPTIMISTIC';
      b.place.board.cards.push({ key: K(88), title: 'OPTIMISTIC', meta: '' });
      return update(b, { type: 'metaSaved' });
    },
  ],
  [
    'a roadmap that no read has brought stands in the list of the board',
    base,
    { type: 'roadmapFormOpened' },
    (b) => [{ ...b, place: { ...b.place, board: { ...b.place.board, parents: [...b.place.board.parents, K(77)] } } }, []],
  ],
  [
    'the saved text stands on the board before the read',
    sending(meta),
    { type: 'answered', ticket: 5, answer: { at: 'done', created: null } },
    but((s, out) => [
      { ...s, place: { ...s.place, board: { ...s.place.board, cards: [{ ...s.place.board.cards[0], meta: 'edited-meta' }] } } },
      out,
    ]),
  ],
  [
    'the new card stands on the board before the read',
    sending(issue, { place: at(boardA) }),
    { type: 'answered', ticket: 5, answer: { at: 'done', created: K(20) } },
    but((s, out) => [
      {
        ...s,
        place: { ...s.place, board: { ...s.place.board, cards: [...s.place.board.cards, { key: K(20), title: 'new-issue', meta: '' }] } },
      },
      out,
    ]),
  ],
  [
    'the read brings a new text, and the old card stays',
    reading,
    read,
    but((s, out, b) => [
      { ...s, place: { ...s.place, board: { ...s.place.board, cards: [b.place.board.cards[0], s.place.board.cards[1]] } } },
      out,
    ]),
  ],
  [
    'the read brings another roadmap, and the old list stays',
    { ...reading, place: { ...reading.place, board: { ...boardA, parents: [K(1)] } } },
    read,
    but((s, out, b) => [{ ...s, place: { ...s.place, board: { ...s.place.board, parents: b.place.board.parents } } }, out]),
  ],
  [
    'the read brings two cards in another order',
    reading,
    read,
    but((s, out) => [{ ...s, place: { ...s.place, board: { ...s.place.board, cards: s.place.board.cards.toReversed() } } }, out]),
  ],
  [
    'the first read of a board loses a card',
    { ...base, place: { at: 'opening', scope: A, wanted: null, read: { ticket: 7, fresh: true } } },
    read,
    but((s, out) => [{ ...s, place: { ...s.place, board: { ...s.place.board, cards: s.place.board.cards.slice(0, 1) } } }, out]),
  ],
  [
    'the read arrives, and the old board stays',
    reading,
    read,
    but((s, out, b) => [{ ...s, place: { ...s.place, board: b.place.board } }, out]),
  ],
  [
    'the read arrives, and the time is still the old one',
    reading,
    read,
    but((s, out, b) => [{ ...s, place: { ...s.place, generatedAt: b.place.generatedAt } }, out]),
  ],
  [
    'Back leads to another board',
    base,
    { type: 'navigated', to: { scope: P, card: null } },
    asFor({ type: 'navigated', to: { scope: { ...P, id: 'ELSE' }, card: null } }),
  ],
  [
    'the timer lights up another card',
    { ...base, place: at({ ...boardA, cards: read.board.cards }, { hover: { at: 'waiting', card: K(2), timer: 8 } }) },
    { type: 'hoverDue', timer: 8 },
    but((s, out) => [{ ...s, place: { ...s.place, hover: { at: 'on', card: K(5) } } }, out]),
  ],
  ['the page waits for a read that it never asked for', { ...base, place: at(boardA) }, { type: 'refreshed' }, but((s) => [s, []])],
  ['the same board is asked for twice', { ...base, place: at(boardA) }, { type: 'refreshed' }, but((s, out) => [s, [...out, ...out]])],
  [
    'project: the page looks for the lost create on the project',
    sending(fromProject, { place: at(boardP) }),
    lost,
    but((s, out) => [s, out.map((effect) => (effect.do === 'look' ? { ...effect, where: P } : effect))]),
  ],
  [
    'project: the cards of the project count as those of the roadmap',
    formP,
    { type: 'formSubmitted' },
    (b) => submit(b, { ...fromProject, known: [ref(3)] }),
  ],
  ['project: the command belongs to the project', formP, { type: 'formSubmitted' }, (b) => submit(b, { ...fromProject, origin: P })],
  [
    'project: the found card opens on the project, which does not hold it',
    unsure(fromProject, [ref(20)], { place: at(boardP) }),
    { type: 'foundOpened', ref: ref(20) },
    (b) => {
      const [s] = update(b, { type: 'foundOpened', ref: ref(20) });
      return [
        { ...s, place: { ...s.place, scope: P } },
        [{ do: 'readSnapshot', scope: P, refresh: false, ticket: s.place.read.ticket }, { do: 'pushAddress' }],
      ];
    },
  ],
  [
    'a new write leaves the old notice',
    { ...form, notice: said('refused', issue) },
    { type: 'formSubmitted' },
    but((s, out, b) => [{ ...s, notice: b.notice }, out]),
  ],
  [
    'the dialog closes while somebody types',
    form,
    { type: 'titleTyped', title: 'new-issues' },
    but((s, out) => [{ ...s, form: { at: 'closed' } }, out]),
  ],
  [
    'the new card does not open',
    sending(issue, { place: at(boardA) }),
    { type: 'answered', ticket: 5, answer: { at: 'done', created: K(20) } },
    but((s, out) => [{ ...s, place: { ...s.place, show: null } }, out]),
  ],
  ['a board that has just been read counts as old', reading, read, but((s, out) => [{ ...s, place: { ...s.place, fresh: false } }, out])],
  [
    'a read that fails closes the open card',
    reading,
    { type: 'readFailed', ticket: 7 },
    but((s, out) => [{ ...s, place: { ...s.place, open: null } }, out]),
  ],
  [
    'the page reads while Linear wants a pause',
    sending(meta),
    paused,
    but((s, _, b) => [
      { ...s, place: { ...s.place, read: { ticket: b.next, fresh: true } }, next: b.next + 1 },
      [{ do: 'readSnapshot', scope: A, refresh: true, ticket: b.next }],
    ]),
  ],
  // An answer that nobody waits for: too late, or asked for by another page.
  ['an old answer ends the write', sending(meta), { ...saved, ticket: 4 }, asFor(saved)],
  ['an old lost answer starts a look', sending(issue), { ...lost, ticket: 4 }, asFor(lost)],
  [
    'an old look decides',
    checking(issue),
    { type: 'looked', ticket: 4, entries: [entry] },
    asFor({ type: 'looked', ticket: 5, entries: [entry] }),
  ],
  ['an old look that failed decides', checking(issue), { type: 'lookFailed', ticket: 4 }, asFor({ type: 'lookFailed', ticket: 5 })],
  ['an old look at a deleted roadmap decides', checking(issue), { type: 'lookGone', ticket: 4 }, asFor({ type: 'lookGone', ticket: 5 })],
  ['an old board is shown', reading, { ...read, ticket: 4 }, asFor(read)],
  [
    'an old list of roadmaps is shown',
    locating,
    { type: 'roadmapsRead', ticket: 4, roadmaps: [] },
    asFor({ type: 'roadmapsRead', ticket: 7, roadmaps: [] }),
  ],
  ['an old read that failed ends the new one', reading, { type: 'readFailed', ticket: 4 }, asFor({ type: 'readFailed', ticket: 7 })],
  [
    'an old timer lights up the card',
    { ...base, place: at(boardA, { hover: { at: 'waiting', card: K(2), timer: 8 } }) },
    { type: 'hoverDue', timer: 4 },
    asFor({ type: 'hoverDue', timer: 8 }),
  ],
  // What a place or a write waits for has come, or never will. Then it does not wait any more.
  ['the list of roadmaps fails, and the page waits for ever', locating, { type: 'readFailed', ticket: 7 }, (b) => [b, []]],
  [
    'the look after a lost answer waits under the number of that answer',
    sending(issue),
    lost,
    but((s, out) => [
      { ...s, write: { ...s.write, ticket: lost.ticket } },
      out.map((effect) => (effect.do === 'look' ? { ...effect, ticket: lost.ticket } : effect)),
    ]),
  ],
  [
    'a look finds the saved text, and nobody can write any more',
    checking(meta, { doubts: [] }),
    { type: 'looked', ticket: 5, entries: [entry] },
    but((s, out, b) => [{ ...s, write: b.write }, out]),
  ],
  [
    'a look at a saved text fails, and nobody can write any more',
    checking(meta, { doubts: [] }),
    { type: 'lookFailed', ticket: 5 },
    but((s, out, b) => [{ ...s, write: b.write }, out]),
  ],
  // After a write the old board does not count as new.
  ['the text is saved, and the screen is not read again', sending(meta), saved, unread],
  ['the issue is there, a card is open, and the screen is not read again', sending(issue), made, unread],
  ['nobody knows whether the issue is there, and the screen is not read again', sending(issue), lost, unread],
  [
    'the text is saved, and the screen is read again from the cache',
    sending(meta),
    saved,
    but((s, out) => [s, out.map((effect) => ({ ...effect, refresh: false }))]),
  ],
  [
    'the text is saved, and the old board counts as new',
    sending(meta),
    saved,
    but((s, out) => [{ ...s, place: { ...s.place, fresh: true } }, out]),
  ],
  // Nothing is sent that nobody has asked for just now, or that may be there already.
  ['the same create is in doubt, and it is sent at once', { ...form, doubts: [issue] }, { type: 'formSubmitted' }, (b) => submit(b, issue)],
  [
    'the dialog has closed, and Enter sends its title once more',
    { ...form, form: { at: 'closed' } },
    { type: 'formSubmitted' },
    (b) => submit(b, issue),
  ],
  [
    'the question is left while the write is on its way',
    sending(issue),
    { type: 'unsureDismissed' },
    (b) => [{ ...b, write: { at: 'idle' }, doubts: [issue] }, []],
  ],
  // Each event does what it is there for.
  [
    'somebody closes the card, and the new one still waits to open',
    { ...reading, place: at(boardA, { read: { ticket: 7, fresh: true }, show: K(20) }) },
    { type: 'cardClosed' },
    (b) => [b, []],
  ],
  [
    'the dialog stays open on a roadmap that is gone, and nobody says so',
    { ...form, place: at(boardA, { read: { ticket: 7, fresh: true } }) },
    { ...read, board: { ...read.board, parents: [K(9)] } },
    but((s, out, b) => [{ ...s, form: b.form, notice: b.notice }, out]),
  ],
  [
    'the page goes to another board and takes the read of the last one along',
    { ...base, place: { at: 'opening', scope: P, wanted: null, read: { ticket: 7, fresh: true } } },
    { type: 'navigated', to: { scope: A, card: null } },
    (b) => [{ ...b, place: { ...b.place, scope: A } }, []],
  ],
  ['the address enters the history twice', base, { type: 'scopeChosen', scope: P }, but((s, out) => [s, [...out, { do: 'pushAddress' }]])],
  [
    'a new read gets a number that was used before',
    { ...base, place: at(boardA) },
    { type: 'refreshed' },
    but((s, out) => [{ ...s, place: { ...s.place, read: { ticket: 3, fresh: true } } }, out.map((effect) => ({ ...effect, ticket: 3 }))]),
  ],
];

/** The explorer freezes what the reducer gets, so that a change in place throws. */
const freeze = (value) => {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const part of Object.values(value)) freeze(part);
  }
  return value;
};
const refusing = new Set();
describe('the promises refuse a step in which', () => {
  for (const [name, before, event, wrong] of WRONG)
    it(name, () => {
      const state = freeze(structuredClone(before));
      assert.equal(broken(state, event, update(state, event)), null);
      try {
        const promise = broken(state, event, wrong(state, event));
        assert.notEqual(promise, null);
        refusing.add(promise);
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        assert.match(error.message, /read only|not extensible/);
      }
    });
});
it('each promise refuses at least one of them', () => assert.deepEqual([...refusing].sort(), Object.keys(PROMISES).sort()));

const choosing = { ...base, place: { at: 'choosing', roadmaps: [{ ...ref(1), title: 'one' }], fresh: true } };
/** [what is rare, state, event]: nothing happens. Neither the small worlds nor the bugs above come here. */
const RARE = [
  ['somebody clicks a card that a read has just taken away', base, { type: 'cardOpened', key: K(5) }],
  ['the pointer comes from a card that a read has just taken away', base, { type: 'pointed', key: K(5) }],
  ['a key arrives after the dialog has closed', base, { type: 'titleTyped', title: 'late' }],
  [
    'the list of roadmaps is chosen once more, with the dialog open',
    { ...choosing, form: { at: 'roadmap' } },
    { type: 'navigated', to: { scope: null, card: null } },
  ],
  [
    'the same while that list is on its way',
    { ...locating, form: { at: 'roadmap' } },
    { type: 'navigated', to: { scope: null, card: null } },
  ],
  ['the question is answered after another look has found something', unsure(issue, [ref(20)]), { type: 'checkedAgain' }],
];
describe('the promises accept it when', () => {
  for (const [name, before, event] of RARE)
    it(name, () => {
      const state = freeze(structuredClone(before));
      const step = update(state, event);
      assert.equal(broken(state, event, step), null);
      assert.ok(step[0] === state && step[1].length === 0);
    });
});
