import assert from 'node:assert/strict';
import test from 'node:test';

import { routeEdges } from '../dashboard/public/js/core/edges.mjs';
import { METRICS, layoutBoard } from '../dashboard/public/js/core/layout.mjs';
import { cycleEdgeIds, edgeClasses, reach } from '../dashboard/public/js/core/model.mjs';
import { readGolden } from '../test-support/demo.mjs';
import { bigDemo, buildDemo, cycleDemo, randomDemo, richDemo, snapshotOf } from '../test-support/ui-fixtures.mjs';

const WIDTHS = [0, 900, 1440, 2560];
const golden = readGolden();
const randomSnapshots = await Promise.all(Array.from({ length: 300 }, (_, index) => {
  const seed = index + 1;
  return snapshotOf(randomDemo({ seed, count: 5 + ((seed * 7) % 60), links: 10 + ((seed * 13) % 140), lanes: 1 + (seed % 7) }));
}));

// ---------------------------------------------------------------------------------------------
// Checks over drawn paths
// ---------------------------------------------------------------------------------------------

/** Points along a path of M, L, H and C commands, at most 20 px apart on straight parts. */
function pointsOf(d) {
  const points = [];
  let [x, y] = [0, 0];
  for (const [, command, text] of d.matchAll(/([MLHC])([^MLHCZ]*)/g)) {
    const values = text.trim().split(/\s+/).map(Number);
    if (command === 'M') points.push([...values]);
    else if (command === 'C') {
      const [ax, ay, bx, by, ex, ey] = values;
      for (let step = 1; step < 24; step += 1) {
        const t = step / 24;
        const u = 1 - t;
        const at = (p0, p1, p2, p3) => u ** 3 * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t ** 3 * p3;
        points.push([at(x, ax, bx, ex), at(y, ay, by, ey)]);
      }
      points.push([ex, ey]);
    } else {
      const [ex, ey] = command === 'H' ? [values[0], y] : values;
      const steps = Math.max(1, Math.ceil(Math.hypot(ex - x, ey - y) / 20));
      for (let step = 1; step <= steps; step += 1) points.push([x + ((ex - x) * step) / steps, y + ((ey - y) * step) / steps]);
    }
    [x, y] = points.at(-1);
  }
  return points;
}

/** Everything wrong with the drawn paths. Touching the border of a card is fine, entering it is not. */
function problemsOf({ width, height, cards }, routes) {
  const problems = [];
  for (const { id, d, head } of routes) {
    if (/NaN|undefined|Infinity/.test(`${d}${head}`)) problems.push(`${id} is not a path`);
    for (const [x, y] of pointsOf(d)) {
      if (x < 0 || y < 0 || x > width || y > height) problems.push(`${id} leaves the board`);
      for (const [key, card] of cards) {
        if (x > card.x + 0.6 && x < card.x + card.w - 0.6 && y > card.y + 0.6 && y < card.y + card.h - 0.6) problems.push(`${id} crosses ${key}`);
      }
    }
  }
  return problems;
}

const startOf = ({ d }) => /^M([\d.]+) ([\d.]+)/.exec(d).slice(1).map(Number);
const tipOf = ({ d, head }) => (head ? /L([\d.]+) ([\d.]+)L/.exec(head).slice(1).map(Number) : pointsOf(d).at(-1));

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------

test('the golden roadmap has fixed positions, with tentative issues at the right edge of a wide board', () => {
  const wide = layoutBoard(golden, { viewportWidth: 1600 });
  assert.deepEqual([wide.width, wide.height, wide.colX], [1600, 786, [148, 412, 676, 1340]]);
  assert.deepEqual([...wide.cards].map(([key, { x, y }]) => [key, x, y]), [
    ['DEMO-3', 148, 56], ['DEMO-4', 412, 56], ['DEMO-5', 412, 244], ['DEMO-6', 412, 432], ['DEMO-7', 676, 620], ['DEMO-8', 1340, 620],
  ]);
  const narrow = layoutBoard(golden);
  assert.deepEqual([narrow.width, narrow.colX.at(-1)], [1224, 964]);
});

test('tentative issues start on the left when there is nothing else', async () => {
  const snapshot = await snapshotOf(buildDemo({ lanes: ['가'], issues: [{ key: 'DEMO-2', lane: '가', title: '제안', tentative: true }] }));
  assert.equal(snapshot.dag.tentativeCol, 0);
  assert.deepEqual(layoutBoard(snapshot, { viewportWidth: 1600 }).colX, [148]);
});

test('cards never overlap and stay in their lane, and lanes follow each other without a gap', () => {
  let count = 0;
  randomSnapshots.forEach((snapshot, index) => {
    const layout = layoutBoard(snapshot, { viewportWidth: WIDTHS[index % WIDTHS.length] });
    const cards = [...layout.cards.values()];
    count += cards.length;
    assert.equal(cards.length, snapshot.issues.length);
    for (const issue of snapshot.issues) {
      const card = layout.cards.get(issue.identifier);
      const lane = layout.lanes[issue.laneIndex];
      assert.equal(lane.name, issue.lane);
      assert.ok(card.y >= lane.y && card.y + card.h <= lane.y + lane.height, `${issue.identifier} leaves its lane`);
      assert.ok(card.x >= METRICS.labelW && card.x + card.w <= layout.width, `${issue.identifier} leaves the board`);
    }
    cards.forEach((a, i) => cards.slice(i + 1).forEach((b) => {
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `overlap in random roadmap ${index + 1}`);
    }));
    assert.deepEqual(layout.lanes.map(({ name }) => name), snapshot.lanes.map(({ name }) => name));
    let bottom = METRICS.headerH;
    for (const lane of layout.lanes) {
      assert.equal(lane.y, bottom);
      bottom += lane.height;
    }
    assert.equal(layout.height, bottom);
  });
  assert.ok(count > 10_000);
});

test('empty lanes are thin, and a roadmap without lanes and issues is fine', async () => {
  const lanes = await snapshotOf(buildDemo({ lanes: ['가', '나'] }));
  const drawn = layoutBoard(lanes, { viewportWidth: 1000 }).lanes;
  assert.deepEqual(drawn.map(({ y, height, empty }) => [y, height, empty]), [[34, 56, true], [90, 56, true]]);
  const layout = layoutBoard(await snapshotOf(buildDemo({})), { viewportWidth: 1000 });
  assert.deepEqual([layout.width, layout.height, layout.lanes, layout.cards.size], [1000, 34, [], 0]);
  assert.deepEqual(routeEdges(layout, []), []);
});

// ---------------------------------------------------------------------------------------------
// Edges
// ---------------------------------------------------------------------------------------------

test('no line crosses a card or leaves the board, whatever the graph and the width', () => {
  const seen = { total: 0, far: 0, back: 0, sameColumn: 0 };
  for (const snapshot of randomSnapshots) {
    for (const viewportWidth of WIDTHS) {
      const layout = layoutBoard(snapshot, { viewportWidth });
      const routes = routeEdges(layout, snapshot.edges);
      assert.deepEqual(problemsOf(layout, routes), []);
      for (const { edge } of routes) {
        const span = layout.cards.get(edge.to).col - layout.cards.get(edge.from).col;
        seen.total += 1;
        if (Math.abs(span) > 1) seen.far += 1;
        if (span < 0) seen.back += 1;
        if (span === 0) seen.sameColumn += 1;
      }
    }
  }
  // The random graphs have to contain the hard cases, or the check above says nothing.
  assert.ok(seen.total > 60_000 && seen.far > 20_000 && seen.back > 1000 && seen.sameColumn > 1000, JSON.stringify(seen));
});

test('the check above does find plain curves that cross cards', async () => {
  const snapshot = await snapshotOf(richDemo());
  const layout = layoutBoard(snapshot, { viewportWidth: 1440 });
  const naive = snapshot.edges.filter((edge) => !edge.external).map((edge) => {
    const [from, to] = [layout.cards.get(edge.from), layout.cards.get(edge.to)];
    const [x1, y1, x2, y2] = [from.x + from.w, from.y + from.h / 2, to.x, to.y + to.h / 2];
    const middle = (x1 + x2) / 2;
    return { id: edge.id, d: `M${x1} ${y1}C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`, head: null };
  });
  assert.match(problemsOf(layout, naive).join('\n'), /crosses DEMO-/);
  assert.deepEqual(problemsOf(layout, routeEdges(layout, snapshot.edges)), []);
});

test('lines leave the side of a card and end just before the next one', () => {
  const route = routeEdges(layoutBoard(golden, { viewportWidth: 1600 }), golden.edges).find(({ id }) => id === 'DEMO-3->DEMO-4:hard');
  assert.equal(startOf(route)[0], 352);
  assert.equal(tipOf(route)[0], 407);

  for (const snapshot of randomSnapshots.slice(0, 60)) {
    const layout = layoutBoard(snapshot);
    for (const drawn of routeEdges(layout, snapshot.edges)) {
      const [from, to] = [layout.cards.get(drawn.edge.from), layout.cards.get(drawn.edge.to)];
      const gap = drawn.edge.directed ? 5 : 0;
      const backward = to.col < from.col;
      assert.equal(startOf(drawn)[0], backward ? from.x : from.x + from.w, drawn.id);
      assert.equal(tipOf(drawn)[0], to.col > from.col ? to.x - gap : to.x + to.w + gap, drawn.id);
      assert.equal(drawn.head === null, !drawn.edge.directed, drawn.id);
    }
  }
});

test('lines at one side of a card are 16 px apart, or closer when there are many', () => {
  let crowded = 0;
  for (const snapshot of randomSnapshots) {
    const layout = layoutBoard(snapshot);
    const sides = new Map();
    const add = (key, side, y) => {
      const id = `${key} ${side}`;
      sides.set(id, { card: layout.cards.get(key), heights: [...(sides.get(id)?.heights ?? []), y] });
    };
    for (const route of routeEdges(layout, snapshot.edges)) {
      const span = layout.cards.get(route.edge.to).col - layout.cards.get(route.edge.from).col;
      add(route.edge.from, span < 0 ? 'left' : 'right', startOf(route)[1]);
      add(route.edge.to, span > 0 ? 'left' : 'right', tipOf(route)[1]);
    }
    for (const { card, heights } of sides.values()) {
      heights.sort((a, b) => a - b);
      assert.ok(heights[0] >= card.y + 29.9 && heights.at(-1) <= card.y + card.h - 29.9);
      if (heights.length > 6) crowded += 1;
      else heights.slice(1).forEach((y, index) => assert.ok(Math.abs(y - heights[index] - 16) < 0.11, heights.join(' ')));
    }
  }
  assert.ok(crowded > 20, 'the random graphs need crowded sides');
});

test('lines share a height in a free band only when they pass different columns', async () => {
  // Seven issues in one row and three lines that skip a card. The one on the right comes first in the snapshot.
  const row = ['DEMO-8', 'DEMO-7', 'DEMO-6', 'DEMO-5', 'DEMO-4', 'DEMO-3', 'DEMO-2'];
  const steps = row.slice(1).map((key, index) => [row[index], key]);
  const skips = [['DEMO-8', 'DEMO-6'], ['DEMO-7', 'DEMO-5'], ['DEMO-4', 'DEMO-2']];
  const snapshot = await snapshotOf(buildDemo({
    lanes: ['A'],
    issues: row.map((key) => ({ key, title: key, lane: 'A' })),
    links: [...steps, ...skips].map(([from, to]) => [from, 'blocks', to]),
  }));
  const routes = routeEdges(layoutBoard(snapshot), snapshot.edges);
  const [left, middle, right] = skips.map(([from, to]) => {
    const { d } = routes.find(({ id }) => id === `${from}->${to}:hard`);
    return / ([\d.]+)H/.exec(d)[1]; // the height of the straight part
  });
  assert.equal(left, right);
  assert.notEqual(middle, left);
});

test('five kinds of lines look different, and only hard prerequisites outside the view are drawn', async () => {
  const rich = await snapshotOf(richDemo());
  const layout = layoutBoard(rich, { viewportWidth: 1440 });
  const routes = new Map(routeEdges(layout, rich.edges).map((route) => [route.id, route]));
  const classesOf = (id) => edgeClasses(routes.get(id).edge, cycleEdgeIds(rich));
  assert.equal(classesOf('DEMO-8->DEMO-11:hard'), 'edge edge-hard');
  assert.equal(classesOf('DEMO-5->DEMO-8:hard'), 'edge edge-hard is-done');
  assert.equal(classesOf('DEMO-4->DEMO-14:soft'), 'edge edge-soft');
  assert.equal(classesOf('DEMO-6->DEMO-10:soft'), 'edge edge-related');
  assert.equal(routes.get('DEMO-6->DEMO-10:soft').head, null);

  const { x } = layout.cards.get('DEMO-9');
  const stub = routes.get('DEMO-90->DEMO-9:hard');
  assert.equal(stub.dot[0], x - 20);
  assert.equal(startOf(stub)[0], x - 20);
  assert.equal(tipOf(stub)[0], x - 5);
  assert.equal([...routes.values()].filter(({ dot }) => dot).length, 1);

  const cycle = await snapshotOf(cycleDemo());
  const inCycle = cycle.edges.filter((edge) => edgeClasses(edge, cycleEdgeIds(cycle)).endsWith('is-cycle')).map(({ id }) => id);
  assert.deepEqual(inCycle, ['DEMO-3->DEMO-4:hard', 'DEMO-4->DEMO-5:hard', 'DEMO-5->DEMO-3:hard']);

  // An issue outside the view that waits for one inside, or is only related to it, has no line.
  const demo = buildDemo({
    lanes: ['가'], issues: [{ key: 'DEMO-2', lane: '가', title: 'a' }], outside: [{ key: 'DEMO-80', title: 'b' }, { key: 'DEMO-81', title: 'c' }],
    links: [['DEMO-2', 'blocks', 'DEMO-80'], ['DEMO-2', 'related', 'DEMO-81']],
  });
  const lonely = await snapshotOf(demo);
  assert.equal(lonely.edges.length, 2);
  assert.deepEqual(routeEdges(layoutBoard(lonely), lonely.edges), []);
});

test('a path through the graph follows every step in both directions and ends in a cycle too', async () => {
  const { nodes, edges } = reach(golden.edges, 'DEMO-5');
  assert.deepEqual([...nodes].sort(), ['DEMO-3', 'DEMO-5', 'DEMO-7', 'DEMO-8']);
  assert.deepEqual([...edges].sort(), ['DEMO-3->DEMO-5:hard', 'DEMO-5->DEMO-7:hard', 'DEMO-7->DEMO-8:soft']);

  const cycle = await snapshotOf(cycleDemo());
  assert.deepEqual([...reach(cycle.edges, 'DEMO-4').nodes].sort(), ['DEMO-2', 'DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6']);

  // Related issues count next to the issue only, not further along.
  const rich = await snapshotOf(richDemo());
  assert.ok(reach(rich.edges, 'DEMO-6').nodes.has('DEMO-10'));
  assert.ok(!reach(rich.edges, 'DEMO-12').edges.has('DEMO-6->DEMO-10:soft'));
});

test('layout and routing of the largest snapshot are fast', async () => {
  const snapshot = await snapshotOf(bigDemo());
  assert.equal(snapshot.issues.length, 250);
  assert.ok(snapshot.edges.length > 550);
  const start = performance.now();
  routeEdges(layoutBoard(snapshot, { viewportWidth: 1440 }), snapshot.edges);
  assert.ok(performance.now() - start < 100);
});
