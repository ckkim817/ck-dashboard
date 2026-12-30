// From an answer of the server to the board that the page keeps, and what a new read may leave as it is.
import assert from 'node:assert/strict';
import { buildDemo, snapshotOf } from '../../harness/test-support/ui-fixtures.mjs';
import * as keeping from '../src/core/keep.ts';
import * as board from '../src/state/board.ts';
import { start, update } from '../src/state/page.ts';
import { named } from './named.mjs';

const { check, runAll, first } = named();
/** What is wrong with the functions of state/board.ts and core/keep.ts, or null. */
export const wrongIn = first;
const A = { kind: 'parent', id: 'DEMO-1', workspace: null };
const snapshot = await snapshotOf(
  buildDemo({
    lanes: ['A', 'B'],
    issues: [2, 3, 4].map((n) => ({ key: `DEMO-${n}`, title: `title ${n}`, lane: n === 4 ? 'B' : 'A' })),
    links: [['DEMO-2', 'blocks', 'DEMO-3']],
  }),
);
/** A page that shows this snapshot and then reads another one. Returns both places. */
function readTwice({ toBoard }, one, two, times = ['10:00', '10:01']) {
  const [opening, [{ ticket }]] = start({ scope: A, card: null });
  const [showing] = update(opening, { type: 'snapshotRead', ticket, board: toBoard(A, one), generatedAt: times[0] });
  const [reading, [again]] = update(showing, { type: 'refreshed' });
  const [after] = update(reading, { type: 'snapshotRead', ticket: again.ticket, board: toBoard(A, two), generatedAt: times[1] });
  return [showing.place, after.place];
}

check('a new title makes one new card, and everything else stays the same object', (api) => {
  const issues = snapshot.issues.map((issue) => (issue.identifier === 'DEMO-3' ? { ...issue, title: 'another title' } : issue));
  const [before, after] = readTwice(api, snapshot, structuredClone({ ...snapshot, issues }));
  assert.equal(after.board.cards[1].title, 'another title');
  assert.deepEqual(
    after.board.cards.map((card, index) => card === before.board.cards[index]),
    [true, false, true],
  );
  assert.equal(after.board.grid, before.board.grid);
});

check('a read without a change keeps the whole board, and only the time is new', (api) => {
  const [before, after] = readTwice(api, snapshot, structuredClone(snapshot));
  assert.equal(after.board, before.board);
  assert.deepEqual([before.generatedAt, after.generatedAt], ['10:00', '10:01']);
});

check('a new edge leaves every card alone', (api) => {
  const [before, after] = readTwice(api, snapshot, structuredClone({ ...snapshot, edges: [] }));
  assert.ok(after.board.cards.every((card, index) => card === before.board.cards[index]));
  assert.deepEqual([before.board.grid.edges.length, after.board.grid.edges.length], [1, 0]);
});

check('a board has the names that the server uses, and what was asked for where the server names nothing', ({ toBoard }) => {
  const named = {
    workspace: { id: 'W1', name: 'One' },
    team: { id: 'T', key: 'DEMO', name: 'Demo' },
    parent: 'DEMO-1',
    project: { id: 'P', name: 'Project' },
  };
  const nothing = { workspace: null, team: null, parent: null, project: null };
  const scopeOf = (kind, id, workspace, scope) => toBoard({ kind, id, workspace }, { ...snapshot, scope }).scope;
  assert.deepEqual(scopeOf('parent', 'demo-1', null, named), { kind: 'parent', id: 'DEMO-1', workspace: 'W1' });
  assert.deepEqual(scopeOf('team', 'demo', null, named), { kind: 'team', id: 'DEMO', workspace: 'W1' });
  assert.deepEqual(scopeOf('project', 'Project', null, named), { kind: 'project', id: 'P', workspace: 'W1' });
  for (const kind of ['parent', 'team', 'project'])
    assert.deepEqual(scopeOf(kind, 'typed', 'W2', nothing), { kind, id: 'typed', workspace: 'W2' });
});

check('the roadmap of a board is the only one to choose, and any other board offers what it knows', ({ toBoard }) => {
  const roadmap = { ...snapshot.roadmap, identifier: 'DEMO-1' };
  assert.deepEqual(toBoard(A, { ...snapshot, roadmap }).parents, ['DEMO-1']);
  assert.deepEqual(toBoard(A, { ...snapshot, roadmap: null, roadmaps: [roadmap, { ...roadmap, identifier: 'DEMO-9' }] }).parents, [
    'DEMO-1',
    'DEMO-9',
  ]);
});

check('the grid holds what the layout reads, and nothing that a person has written but the names of the lanes', ({ toSample }) => {
  const { grid } = toSample({ kind: 'sample' }, snapshot);
  assert.deepEqual(Object.keys(grid), ['dag', 'lanes', 'issues', 'edges']);
  assert.deepEqual(grid.issues, [
    { identifier: 'DEMO-2', laneIndex: 0, col: 0, row: 0 },
    { identifier: 'DEMO-3', laneIndex: 0, col: 1, row: 0 },
    { identifier: 'DEMO-4', laneIndex: 1, col: 0, row: 0 },
  ]);
  assert.doesNotMatch(JSON.stringify(grid), /title/);
});

check('only a single workspace with a name is the home', ({ toHome }) => {
  const homeOf = (...ids) => toHome({ workspaces: ids.map((id) => ({ id })) });
  assert.deepEqual([homeOf('W1'), homeOf('W1', 'W2'), homeOf(), homeOf('')], ['W1', null, null, null]);
});

check('what says the same stays the old object, item by item', ({ keep, keepEach }) => {
  const held = [
    { key: 'a', n: 1 },
    { key: 'b', n: 1 },
  ];
  assert.equal(keep(held, structuredClone(held)), held);
  const next = [
    { key: 'c', n: 1 },
    { key: 'b', n: 2 },
    { key: 'a', n: 1 },
  ];
  assert.equal(keep(held, next), next);
  assert.deepEqual(
    keepEach(held, next).map((item) => [held.indexOf(item), next.indexOf(item)]),
    [
      [-1, 0],
      [-1, 1],
      [0, -1],
    ],
  );
});

if (import.meta.main) runAll({ ...board, ...keeping });
