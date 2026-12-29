// Every dependency has to be seen, and nothing may look like one that is none. Here on the layouts alone, with a pretended font.
// `npm run audit` asks the same on the real screen.

import assert from 'node:assert/strict';
import test from 'node:test';

import { modelOf, SNAPSHOTS } from './support.mjs';
import { toModel } from '../src/model/state.mjs';
import { layOut as dial } from '../src/worlds/dial/rings.mjs';
import { createPicture } from '../src/worlds/dial/picture.mjs';
import { restScene, sluicesOf } from '../src/worlds/paddy/rest.mjs';
import { createTerrain } from '../src/worlds/paddy/terrain.mjs';
import { contactsOf, layOut as wall } from '../src/worlds/press/wall.mjs';
import { compose } from '../src/worlds/sentence/grammar.mjs';
import { shadesOf } from '../src/worlds/sun/walls.mjs';
import { restYard } from '../src/worlds/sun/yard.mjs';
import { judgeEdges } from '../tools/edges.mjs';

const [WIDTH, HEIGHT] = [1600, 1000];
const FACTS = {
  sentence: (model) => compose(model).flatMap(({ edges }) => edges.map(([from, to]) => ({ from, to }))),
  press: (model) => contactsOf(wall(model, WIDTH, HEIGHT)),
  dial: (model) => createPicture(dial(model, WIDTH, HEIGHT), model).slips(),
  paddy: (model) => sluicesOf(restScene(model, createTerrain(WIDTH, HEIGHT))),
  sun: (model) => shadesOf(restYard(model, { width: WIDTH, height: HEIGHT, unit: 1 })),
};
/** The demo with titles as long as a tracker allows. No world may lose itself in all the ways to break them. */
const wordy = structuredClone(SNAPSHOTS.demo);
for (const issue of wordy.issues) issue.title = Array(60).fill(issue.title).join(' ').slice(0, 250).trim();
const ROADMAPS = {
  demo: [modelOf('demo'), 7],
  'demo without DEMO-5': [modelOf('demo', 'DEMO-5'), 5],
  cycle: [modelOf('cycle'), 4],
  rich: [modelOf('rich'), 7],
  busy: [modelOf('busy'), 2],
  'very long titles': [toModel(wordy), 7],
};

for (const [world, factsOf] of Object.entries(FACTS)) {
  for (const [name, [model, waits]] of Object.entries(ROADMAPS)) {
    test(`${world} tells the truth about ${name}`, () => {
      assert.deepEqual(judgeEdges(world, model, factsOf(model)), { count: waits, problems: [] });
    });
  }

  test(`${world}: a picture of another roadmap is noticed`, () => {
    const facts = factsOf(ROADMAPS['demo without DEMO-5'][0]);
    assert.notDeepEqual(judgeEdges(world, ROADMAPS.demo[0], facts).problems, []);
    assert.notDeepEqual(judgeEdges(world, ROADMAPS['demo without DEMO-5'][0], factsOf(ROADMAPS.demo[0])).problems, []);
  });
}

test('a wait that follows from two others is not a contact of its own', () => {
  const issue = (key, blockers) => ({ key, state: blockers.length ? 'blocked' : 'ready', blockers, upstream: new Set(), unknown: false });
  const issues = [issue('A', []), issue('B', ['A']), issue('C', ['A', 'B'])];
  const model = { issues, get: (key) => issues.find((other) => other.key === key) };
  const touch = (from, to) => ({ from, to, gap: 5, shared: 100 });
  assert.deepEqual(judgeEdges('press', model, [touch('A', 'B'), touch('B', 'C')]).problems, []);
  assert.deepEqual(judgeEdges('press', model, [touch('A', 'B')]).problems, ['B before C: shown 0 times']);
  assert.deepEqual(judgeEdges('press', model, [touch('A', 'B'), { ...touch('B', 'C'), gap: 9 }]).problems, ['B before C: 9.0 px apart']);
});
