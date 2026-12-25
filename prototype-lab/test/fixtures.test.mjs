import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { SNAPSHOTS } from './support.mjs';
import { specimen, SPECIMENS } from '../tools/fixtures.mjs';

/** Two runs differ only in the time at which they were made. */
const timeless = (text) => text.replace(/"generatedAt":"[^"]*"/g, '');

for (const name of Object.keys(SPECIMENS)) {
  test(`fixtures/${name}.json is what the engine of the repository makes today`, async () => {
    const saved = readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8');
    assert.equal(timeless(saved), timeless(await specimen(name)), 'run node tools/fixtures.mjs');
  });
}

test('rich has an issue with 98 criteria, one that was canceled, and one of which nothing is known', () => {
  const of = (key) => SNAPSHOTS.rich.issues.find((issue) => issue.identifier === key);
  assert.deepEqual([of('DEMO-4').ac.total, of('DEMO-4').ac.checked], [98, 24]);
  assert.equal(of('DEMO-13').status, 'canceled');
  assert.deepEqual([of('DEMO-17').depsUnknown, of('DEMO-17').unmetHardDeps], [true, []]);
});

test('busy has three long titles in flight, and one issue waits for two of them', () => {
  const live = SNAPSHOTS.busy.issues.filter((issue) => issue.inFlight);
  assert.equal(live.length, 3);
  assert.ok(live.every((issue) => issue.title.length > 30));
  assert.equal(SNAPSHOTS.busy.issues.filter((issue) => issue.unmetHardDeps.length === 2).length, 1);
  assert.equal(SNAPSHOTS.busy.issues.filter((issue) => issue.status === 'done').length, 7);
});
