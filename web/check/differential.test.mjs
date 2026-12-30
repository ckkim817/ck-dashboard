// The coordinates and the cycles of v2 against v1 and the engine. The only file that imports the screen of v1, so it goes when v1 goes, or with the first change of the coordinates.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as v1Edges from '../../harness/dashboard/public/js/core/edges.mjs';
import * as v1Layout from '../../harness/dashboard/public/js/core/layout.mjs';
import { wouldCycle as v1WouldCycle } from '../../harness/dashboard/public/js/core/model.mjs';
import { buildDag } from '../../harness/lib/dag.mjs';
import { randomDemo, snapshotOf } from '../../harness/test-support/ui-fixtures.mjs';
import * as cycleOfV2 from '../src/core/cycle.ts';
import * as edgesOfV2 from '../src/core/edges.ts';
import * as layoutOfV2 from '../src/core/layout.ts';

const WIDTHS = [0, 640, 1024, 1440, 1920, 2560, 5120];
const OUTSIDE = 'DEMO-900';
/** The engine rarely makes an edge that leaves the board, so each board gets one of each kind, and one that goes out. */
const leaving = ({ issues }) => {
  const key = issues[0].identifier;
  return [
    ['hard', OUTSIDE, key],
    ['soft', OUTSIDE, key],
    ['hard', key, OUTSIDE],
  ].map(([kind, from, to]) => ({ id: `${from}->${to}:${kind}`, from, to, kind, directed: true }));
};
/** Two curves with a level part between them: neither end of the line has the height of that part. */
const IN_A_CHANNEL = /^M[^CH]+C[^CH]+H[^CH]+C/;

/** Every board with its edges. Made once, because check/judges.mjs asks for them again with every mutant. */
let known = null;
const boards = () =>
  (known ??= Promise.all(
    Array.from({ length: 300 }, async (_, i) => {
      const seed = i + 1;
      const count = 1 + ((seed * 7) % 60);
      const snapshot = await snapshotOf(randomDemo({ seed, count, links: Math.floor(count * (seed % 4) * 0.8), lanes: 1 + (seed % 6) }));
      return { snapshot, edges: [...snapshot.edges, ...leaving(snapshot)], width: WIDTHS[seed % WIDTHS.length] };
    }),
  ));

/** The functions of v2, or changed ones, against v1. Returns how many edges were drawn, and how often each kind was among them. */
export async function sameAsV1({ layoutBoard, METRICS, routeEdges }) {
  assert.deepEqual({ ...METRICS }, { ...v1Layout.METRICS });
  const seen = {
    'a tentative column': 0,
    'an empty lane': 0,
    'an edge within a column': 0,
    'an edge to the left': 0,
    'an edge through a channel': 0,
    'an edge from outside': 0,
  };
  let lines = 0;
  for (const [index, { snapshot, edges, width }] of (await boards()).entries()) {
    const [old, now] = [v1Layout.layoutBoard(snapshot, { viewportWidth: width }), layoutBoard(snapshot, width)];
    assert.deepEqual(now, old, `the cards of seed ${index + 1}`);
    const drawn = routeEdges(now, edges);
    assert.deepEqual(drawn, v1Edges.routeEdges(old, edges), `the edges of seed ${index + 1}`);
    lines += drawn.length;
    if (snapshot.dag.tentativeCol !== null) seen['a tentative column'] += 1;
    seen['an empty lane'] += now.lanes.filter(({ empty }) => empty).length;
    for (const { edge, d, dot } of drawn) {
      const step = (now.cards.get(edge.to)?.col ?? 0) - (now.cards.get(edge.from)?.col ?? -1);
      if (dot !== null) seen['an edge from outside'] += 1;
      else if (step === 0) seen['an edge within a column'] += 1;
      else if (step < 0) seen['an edge to the left'] += 1;
      if (IN_A_CHANNEL.test(d)) seen['an edge through a channel'] += 1;
    }
  }
  return { lines, seen };
}
/** Every graph of four issues, and every edge that it lacks, against the engine and v1. Returns how often such an edge closes a cycle. */
export function sameCycles({ wouldCycle }) {
  const keys = ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4'];
  const pairs = keys.flatMap((from) => keys.filter((to) => to !== from).map((to) => [from, to]));
  const edgeOf = ([from, to]) => ({ id: `${from}->${to}:hard`, from, to, kind: 'hard', directed: true });
  const blocks = (to) => ({ relationship: 'blocks', relatedIssue: { identifier: to } });
  const listOf = (bits) => pairs.filter((_, i) => (bits >> i) & 1);
  /** The cycles that the engine finds in each graph, by the number of the graph. */
  const cycles = Array.from({ length: 2 ** pairs.length }, (_, bits) =>
    buildDag({
      issues: keys.map((identifier) => ({
        identifier,
        status: 'todo',
        relations: listOf(bits)
          .filter(([one]) => one === identifier)
          .map(([, other]) => blocks(other)),
      })),
    }).cycles.map(({ nodes }) => nodes),
  );
  /** Both ends are in one cycle once the edge is there, and an edge is part of a cycle exactly then. */
  const closes = (bits, ends) => cycles[bits].some((nodes) => ends.every((key) => nodes.includes(key)));
  const answers = { graphs: 0, yes: 0, no: 0 };
  for (const bits of cycles.keys()) {
    const list = listOf(bits);
    answers.graphs += 1;
    for (const [i, pair] of pairs.entries()) {
      if (list.includes(pair)) continue;
      const path = wouldCycle(list.map(edgeOf), ...pair);
      assert.equal(path !== null, closes(bits | (1 << i), pair), `${pair.join(' -> ')} in ${JSON.stringify(list)}`);
      assert.deepEqual(path, v1WouldCycle(list.map(edgeOf), ...pair));
      answers[path === null ? 'no' : 'yes'] += 1;
    }
  }
  const edge = edgeOf(['DEMO-1', 'DEMO-2']);
  for (const [one, path] of [
    [edge, ['DEMO-1', 'DEMO-2', 'DEMO-1']],
    [{ ...edge, kind: 'soft' }, null],
    [{ ...edge, directed: false }, null],
  ])
    assert.deepEqual(wouldCycle([one], 'DEMO-2', 'DEMO-1'), path);
  return answers;
}

if (import.meta.main) {
  await boards(); // not inside of a test: node:test follows every promise from the first test on, and that costs more than the boards
  test('300 boards have the coordinates of v1', async () => {
    const { lines, seen } = await sameAsV1({ ...layoutOfV2, ...edgesOfV2 });
    console.log(`300 boards, ${lines} edges: ${JSON.stringify(seen)}`);
    const missing = Object.keys(seen).filter((kind) => seen[kind] === 0);
    assert.deepEqual(missing, [], 'a kind that no board had');
  });
  test('every graph of four issues has the cycles of the engine', () => {
    const { graphs, yes, no } = sameCycles(cycleOfV2);
    console.log(`${graphs} graphs, ${yes} new edges close a cycle, ${no} do not`);
    assert.equal(graphs, 4096);
    assert.ok(yes > 0 && no > 0);
  });
}
