// What `ckTrace()` gives: enough to run the page again, small enough to send, and nothing that a person has written.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bench } from './bench.mjs';
import { named } from './named.mjs';
import { replay, unpack } from './replay.mjs';
import * as page from '../src/state/page.ts';
import * as theTrace from '../src/state/trace.ts';

const { check, runAll, first } = named();
/** What is wrong with the functions of state/trace.ts, or null. */
export const wrongIn = first;
const sourceOf = (file) => readFileSync(new URL(`../src/state/${file}`, import.meta.url), 'utf8');
/** The text of a source with one change in it. */
function planted(file, from, to) {
  const text = sourceOf(file);
  assert.equal(text.split(from).length - 1, 1, `the place for the bug in ${file}`);
  return text.replace(from, () => to);
}

const A = { kind: 'parent', id: 'DEMO-9001', workspace: 'W-private' };
const boardWith = (title, more = {}) => ({
  kind: 'live',
  scope: A,
  cards: [{ key: 'DEMO-9002', title, meta: 'private meta' }],
  parents: ['DEMO-9001'],
  grid: {
    dag: { columns: 1, tentativeCol: null },
    lanes: [{ name: 'private lane', index: 0, rows: 1, issues: ['DEMO-9002'] }],
    issues: [{ identifier: 'DEMO-9002', laneIndex: 0, col: 0, row: 0 }],
    edges: [{ id: 'DEMO-9002->DEMO-9004:hard', from: 'DEMO-9002', to: 'DEMO-9004', kind: 'hard', directed: true }],
  },
  ...more,
});
/** A page that writes down everything. `send` returns what the page asks for. */
function pageWith({ recorder }, { start, update }) {
  let [state, effects] = start({ scope: A, card: null });
  const notes = recorder(state);
  let ms = 0;
  const send = (event) => {
    const before = state;
    [state, effects] = update(before, event);
    notes.note(before, event, state, (ms += 1));
    return effects;
  };
  const read = (board) => {
    const { ticket } = effects.find((effect) => effect.do === 'readSnapshot') ?? send({ type: 'refreshed' })[0];
    send({ type: 'snapshotRead', ticket, board, generatedAt: '2026-01-20T08:00:00.000Z' });
  };
  return { send, read, take: notes.take, ticketOf: () => state.write.ticket };
}
const secretsIn = (text) => ['9001', '9002', '9004', 'private', 'typed', 'salary', '4711', '815'].filter((secret) => text.includes(secret));

check('a page without an event gives the state that it has', (trace) => {
  const [state] = page.start({ scope: A, card: null });
  const taken = trace.recorder(state).take();
  assert.deepEqual(taken, { start: state, events: [], end: state });
  assert.deepEqual(replay(unpack(trace.pack(taken, 'b')).run), { first: null, isSame: true });
});

check('only the last 2,000 events stay, and they still end in the same state', (trace) => {
  const { send, read, take } = pageWith(trace, page);
  read(boardWith('one'));
  for (let i = 0; i < 2500; i += 1) send({ type: 'pointed', key: i % 2 ? null : 'DEMO-9002' });
  const taken = take();
  assert.equal(taken.events.length, 2000);
  assert.deepEqual(replay(unpack(trace.pack(taken, 'b')).run), { first: null, isSame: true });
});

/** How many boards a trace holds after 400 different ones. */
function boardsIn(trace) {
  const { read, take } = pageWith(trace, page);
  for (let i = 0; i < 400; i += 1) read(boardWith(`title ${i}`));
  const { start, events, end } = take();
  const boards = [start.place.board, ...events.map(({ event }) => event.board), end.place.board];
  assert.deepEqual(replay(unpack(trace.pack({ start, events, end }, 'b')).run), { first: null, isSame: true });
  return new Set(boards.filter((board) => board !== undefined)).size;
}
check('after 400 boards a trace holds 8 of them at most', (trace) => assert.equal(boardsIn(trace), 8));

check('a board that every read repeats is written once', (trace) => {
  const { read, take } = pageWith(trace, page);
  const board = boardWith('one');
  for (let i = 0; i < 100; i += 1) read(board);
  assert.equal(trace.pack(take(), 'b').match(/"cards"/g).length, 1);
});

check('no key, no name and nothing typed leaves the page', (trace) => {
  const { send, read, take, ticketOf } = pageWith(trace, page);
  read(boardWith('private title'));
  send({ type: 'cardOpened', key: 'DEMO-9002' });
  send({ type: 'metaTyped', text: 'typed meta' });
  send({ type: 'issueFormOpened' });
  send({ type: 'titleTyped', title: ' typed title ' });
  send({ type: 'formSubmitted' });
  send({ type: 'answered', ticket: ticketOf(), answer: { at: 'refused', code: 'not_found' } });
  const text = trace.pack(take(), 'b');
  assert.deepEqual(secretsIn(text), []);
  for (const ours of ['not_found', '"hard"', '"columns":1']) assert.ok(text.includes(ours), ours);
  assert.deepEqual(replay(unpack(text).run), { first: null, isSame: true });
});

check('what the table does not know is spoiled and never leaks', (trace) => {
  const { read, take } = pageWith(trace, page);
  // `phase: reviewing` are two words of ours, but here a person has chosen them.
  const meta = { salary: 4711, bonus: 4711, title: 815, note: 'private note', phase: 'reviewing' };
  read(boardWith('one', { cards: [{ key: 'DEMO-9002', title: 'one', meta }], 'private field': meta }));
  const text = trace.pack(take(), 'b');
  assert.deepEqual([...secretsIn(text), ...(text.includes('reviewing') ? ['reviewing'] : [])], []);
});

/** With a bug in the page or in the trace itself. */
function plant() {
  const { put, remove } = bench();
  after(remove);
  test('a trace that does not count the board on the screen holds one too many', async () => {
    const { url } = put('state', 'trace.ts', planted('trace.ts', 'new Set<object>(last === null ? [] : [last])', 'new Set<object>()'));
    assert.equal(boardsIn(await import(url)), 9);
  });
  test('the trace of a page that loses what was typed names the broken promise', async () => {
    const bug = planted(
      'page.ts',
      '      const same = cleanTitle(inputs.issue) === command.title;\n',
      '      const same = cleanTitle(inputs.issue) !== null;\n',
    );
    const { file } = put('state', 'page.ts', bug);
    const root = path.join(path.dirname(file), '../..');
    copyFileSync(file, path.join(root, 'src/state/page.ts'));
    mkdirSync(path.join(root, 'check'));
    copyFileSync(fileURLToPath(new URL('replay.mjs', import.meta.url)), path.join(root, 'check/replay.mjs'));
    const { send, read, take, ticketOf } = pageWith(theTrace, await import(pathToFileURL(file).href));
    read(boardWith('one'));
    send({ type: 'issueFormOpened' });
    send({ type: 'titleTyped', title: 'first' });
    send({ type: 'formSubmitted' });
    send({ type: 'titleTyped', title: 'second' });
    send({ type: 'answered', ticket: ticketOf(), answer: { at: 'done', created: 'DEMO-9003' } });
    const text = path.join(root, 'trace.json');
    writeFileSync(text, theTrace.pack(take(), 'b'));
    const run = (script) => spawnSync(process.execPath, [script, text], { encoding: 'utf8' });
    const { status, stdout } = run(path.join(root, 'check/replay.mjs'));
    assert.match(stdout, /^dialog-stays-open: broken by event 5, answered/m);
    assert.equal(status, 1);
    // The page without the bug ends elsewhere, so the file still says that something is wrong.
    assert.equal(run(fileURLToPath(new URL('replay.mjs', import.meta.url))).status, 2);
  });
}

if (import.meta.main) {
  runAll(theTrace);
  plant();
}
