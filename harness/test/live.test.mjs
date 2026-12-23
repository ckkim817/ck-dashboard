// Read-only check against the real Orca and Linear. Not part of a normal run:
//   ROADMAP_LIVE=1 ROADMAP_LIVE_PARENT=<parent issue key> node --test test/live.test.mjs
// ROADMAP_LIVE_EDGES may list hard edges that must exist, for example "DEMO-3->DEMO-4,DEMO-3->DEMO-5".

import assert from 'node:assert/strict';
import test from 'node:test';

import { runCli } from '../test-support/cli.mjs';

const { ROADMAP_LIVE, ROADMAP_LIVE_PARENT: parent, ROADMAP_LIVE_EDGES = '' } = process.env;
const skip = ROADMAP_LIVE === '1' && parent ? false : 'set ROADMAP_LIVE=1 and ROADMAP_LIVE_PARENT=<key> to run';

test('live roadmap snapshot', { skip }, async () => {
  const { code, json } = await runCli(['status', '--parent', parent, '--json'], { env: process.env, now: undefined });
  assert.equal(code, 0, JSON.stringify(json.error));
  const { result } = json;
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.roadmap.identifier, parent.toUpperCase());
  assert.deepEqual(result.dag.cycles, []);
  const edges = new Set(result.edges.map(({ id }) => id));
  for (const edge of ROADMAP_LIVE_EDGES.split(',').map((item) => item.trim()).filter(Boolean)) {
    assert.ok(edges.has(`${edge}:hard`), `missing ${edge}`);
  }
});
