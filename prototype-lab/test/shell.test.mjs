import assert from 'node:assert/strict';
import test from 'node:test';

import { BANS, FINDS } from '../src/content/bans.mjs';
import { sourceOf } from '../src/model/load.mjs';
import { formatAddress, parseAddress } from '../src/shell/address.mjs';
import { titleNear } from '../src/shell/hand.mjs';
import { commandOf } from '../src/shell/keys.mjs';
import { MARKS, readNotes, saveNotes, STORE, toMarkdown } from '../src/shell/notes.mjs';
import { WORLDS } from '../src/worlds/index.mjs';

// ---- the address

test('an address is the whole state, and says the same after a round trip', () => {
  const text = '?w=4&data=rich&parent=DEMO-1&done=DEMO-5,DEMO-6&inspect=DEMO-4&from=9&poll=2';
  assert.deepEqual(parseAddress(text), {
    world: 4, data: 'rich', parent: 'DEMO-1', done: ['DEMO-5', 'DEMO-6'], inspect: 'DEMO-4', from: 9, poll: 2,
  });
  assert.equal(formatAddress(parseAddress(text)), text);
  assert.equal(formatAddress(parseAddress('')), '?w=1&data=demo');
});

test('whatever is wrong in an address becomes the default', () => {
  const plain = parseAddress('');
  for (const text of ['?w=6', '?w=0', '?w=two', '?data=secret', '?inspect=<b>', '?done=,,x', '?poll=-1', '?from=1e9', '?parent=demo']) {
    assert.deepEqual(parseAddress(text), plain, text);
  }
  assert.equal(parseAddress('?inspect=demo-5').inspect, 'DEMO-5');
});

test('Live needs the key of a roadmap', () => {
  assert.equal(sourceOf('live', null), null);
  assert.equal(sourceOf('live', 'DEMO-1'), '/api/snapshot?parent=DEMO-1');
  assert.deepEqual(['demo', 'cycle', 'busy'].map((kind) => sourceOf(kind)), ['/api/demo', '/lab/specimen/cycle', '/lab/specimen/busy']);
});

// ---- the hand

test('a title is its words and the space between them, and the nearest title wins', () => {
  const box = (left, top, right, bottom) => [left, top, right, top, right, bottom, left, bottom];
  const titles = [
    { key: 'DEMO-1', quads: [box(100, 100, 300, 140), box(100, 152, 220, 192)] },
    { key: 'DEMO-2', quads: [box(310, 100, 400, 140)] },
    { key: 'DEMO-3', quads: [[600, 100, 700, 200, 600, 300, 500, 200]] }, // stands on its corner
    { key: 'DEMO-4', quads: [] }, // not on the screen
  ];
  const at = (x, y) => titleNear(titles, x, y);
  assert.deepEqual(at(200, 120), { key: 'DEMO-1', away: 0 });
  assert.deepEqual(at(200, 147), { key: 'DEMO-1', away: 5 }); // between two lines
  assert.deepEqual([at(303, 120).key, at(306, 120).key], ['DEMO-1', 'DEMO-2']);
  assert.deepEqual(at(395, 120), { key: 'DEMO-2', away: 0 });
  assert.equal(at(260, 170).key, null); // beside the short line
  assert.deepEqual(at(560, 180), { key: 'DEMO-3', away: 0 });
  assert.equal(at(515, 115).key, null); // in the box around it, but far from it
  assert.ok(Math.abs(at(546, 146).away - Math.hypot(4, 4)) < 1e-9);
  assert.equal(titleNear([], 0, 0).key, null);
});

// ---- keys

const press = (code, rest = {}) => commandOf({ code, target: null, ...rest });
const field = { matches: (selector) => selector.includes('input') };

test('keys are read by their place, also while Hangul is typed', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((no) => press(`Digit${no}`)), [1, 2, 3, 4, 5].map((no) => ({ does: 'world', no })));
  assert.deepEqual([press('BracketLeft'), press('BracketRight')].map(({ step }) => step), [-1, 1]);
  assert.equal(press('KeyB', { key: 'ㅠ' }).does, 'bans');
  assert.deepEqual(['KeyD', 'KeyN', 'KeyH', 'Escape', 'Space'].map((code) => press(code).does), ['data', 'notes', 'hide', 'back', 'rehearse']);
  assert.equal(press('Digit6'), null);
});

test('whoever writes, or uses a shortcut of the browser, gives no command', () => {
  assert.equal(press('Digit1', { target: field }), null);
  assert.equal(press('Escape', { target: field }).does, 'back');
  assert.equal(press('KeyB', { isComposing: true }), null);
  for (const modifier of ['metaKey', 'ctrlKey', 'altKey']) assert.equal(press('KeyD', { [modifier]: true }), null);
});

// ---- notes

const storage = (text = null) => ({ text, getItem() { return this.text; }, setItem(name, value) { assert.equal(name, STORE); this.text = value; } });

test('notes come back, new finds join, and broken ones start afresh', () => {
  const store = storage();
  const notes = readNotes(store);
  Object.assign(notes.press[0], { mark: MARKS[0], note: '키가 곧 남은 일' });
  notes.sun.push({ find: '긴 그림자', mark: MARKS[2], note: '' });
  saveNotes(store, notes);
  assert.deepEqual(readNotes(store), notes);
  assert.deepEqual(readNotes(storage('{')), readNotes(storage()));
  const strange = readNotes(storage(JSON.stringify({ sun: [{ find: 7 }, { find: FINDS.sun[0], mark: 'x' }], dial: 'x' })));
  assert.deepEqual(strange, readNotes(storage()));
});

test('all five worlds become one Markdown text with three marks each', () => {
  const notes = readNotes(storage());
  Object.assign(notes.dial[0], { mark: '섞는다', note: ' 물꼬의\n단 ' });
  const text = toMarkdown(notes);
  for (const { name } of WORLDS) assert.match(text, new RegExp(`^### \\d\\. ${name}$`, 'm'));
  for (const mark of MARKS) assert.equal(text.match(new RegExp(`^\\* ${mark}: `, 'gm')).length, 5);
  assert.ok(text.includes(`* 섞는다: ${FINDS.dial[0]} (물꼬의 단)`));
});

// ---- content

test('ten bans, and every world says what it does instead', () => {
  assert.deepEqual(BANS.map((ban) => ban.no), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(WORLDS.map((world) => world.name), ['문장', '눌림', '합', '물꼬', '볕']);
  for (const ban of BANS) {
    for (const text of [ban.title, ban.usual, ban.fails, ...WORLDS.map(({ id }) => ban.instead[id])]) assert.ok(text?.trim(), `ban ${ban.no}`);
    assert.equal(Object.keys(ban.instead).length, WORLDS.length);
  }
  for (const { id } of WORLDS) assert.ok(FINDS[id].length >= 2);
});
