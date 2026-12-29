// What the engine never sends, and the page still has to survive.
import assert from 'node:assert/strict';
import * as edges from '../src/core/edges.ts';
import * as layout from '../src/core/layout.ts';
import { named } from './named.mjs';

const { check, runAll, first } = named();
/** What is wrong with the functions of core/layout.ts and core/edges.ts, or null. */
export const wrongIn = first;
const spot = (n, laneIndex, col) => ({ identifier: `DEMO-${n}`, laneIndex, col, row: 0 });
const edge = (from, to) => ({ id: `DEMO-${from}->DEMO-${to}:hard`, from: `DEMO-${from}`, to: `DEMO-${to}`, kind: 'hard', directed: true });

check(
  'an issue without a lane or a column is not drawn, and its edges end as if it were not on the board',
  ({ layoutBoard, routeEdges }) => {
    const grid = {
      dag: { columns: 2, tentativeCol: null },
      lanes: [{ name: 'A', index: 0, rows: 1, issues: ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4'] }],
      issues: [spot(1, 0, 0), spot(2, 0, 1), spot(3, 7, 0), spot(4, 0, 7)],
    };
    const drawn = layoutBoard(grid, 1440);
    assert.deepEqual([...drawn.cards.keys()], ['DEMO-1', 'DEMO-2']);
    const lines = routeEdges(drawn, [edge(1, 2), edge(3, 2), edge(1, 4)]);
    assert.deepEqual(
      lines.map(({ id, dot }) => [id, dot !== null]),
      [
        ['DEMO-1->DEMO-2:hard', false],
        ['DEMO-3->DEMO-2:hard', true],
      ],
    );
  },
);

check('a board without issues is as wide as the window and as high as its empty lanes', ({ layoutBoard, METRICS }) => {
  const lanes = ['A', 'B'].map((name, index) => ({ name, index, rows: 1, issues: [] }));
  const { width, height, cards } = layoutBoard({ dag: { columns: 0, tentativeCol: null }, lanes, issues: [] }, 800);
  assert.deepEqual([width, height, cards.size], [800, METRICS.headerH + 2 * METRICS.emptyLaneH, 0]);
});

check('tentative issues stand on the right, and on the left when there is nothing else', ({ layoutBoard, METRICS }) => {
  const lanes = [{ name: 'A', index: 0, rows: 1, issues: ['DEMO-1'] }];
  const at = (columns) => layoutBoard({ dag: { columns, tentativeCol: columns - 1 }, lanes, issues: [spot(1, 0, columns - 1)] }, 2000);
  assert.equal(at(1).colX[0], METRICS.labelW + METRICS.padLeft);
  assert.equal(at(2).colX[1], 2000 - METRICS.padRight - METRICS.cardW);
});

if (import.meta.main) runAll({ ...layout, ...edges });
