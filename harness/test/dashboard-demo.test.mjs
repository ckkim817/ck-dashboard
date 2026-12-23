import assert from 'node:assert/strict';
import test from 'node:test';

import { demoSnapshot } from '../dashboard/demo-snapshot.mjs';
import { readGolden } from '../test-support/demo.mjs';

const snapshot = demoSnapshot();
const count = (matches) => snapshot.issues.filter(matches).length;

test('the demo is a sample snapshot with the keys of the golden file', () => {
  const golden = readGolden();
  assert.equal(snapshot.source, 'sample');
  assert.deepEqual(Object.keys(snapshot), Object.keys(golden));
  for (const issue of snapshot.issues) assert.deepEqual(Object.keys(issue), Object.keys(golden.issues[0]));
  assert.deepEqual(Object.keys(snapshot.roadmap), Object.keys(golden.roadmap));
  assert.deepEqual(demoSnapshot(), snapshot);
});

test('the demo shows every kind of card', () => {
  assert.equal(snapshot.roadmap.identifier, 'DEMO-1');
  assert.equal(snapshot.lanes.length, 4);
  assert.ok(snapshot.issues.length >= 10);
  assert.ok(count((issue) => issue.status === 'done') >= 2);
  assert.ok(count((issue) => issue.status === 'active') >= 2);
  assert.ok(count((issue) => issue.isReady) >= 2);
  assert.ok(count((issue) => issue.isBlocked) >= 2);
  assert.ok(count((issue) => issue.tentative) >= 1);
  assert.ok(count((issue) => issue.inFlight) >= 1);
  assert.ok(snapshot.lanes.some((lane) => lane.rows >= 2));
  assert.deepEqual(new Set(snapshot.edges.map((edge) => edge.kind)), new Set(['hard', 'soft']));
  assert.deepEqual(new Set(snapshot.issues.map((issue) => issue.complexity)), new Set(['low', 'medium', 'high']));
  assert.deepEqual(snapshot.warnings.filter(({ severity }) => severity !== 'info'), []);
});

test('the demo contains only invented data', () => {
  const text = JSON.stringify(snapshot);
  const keys = text.match(/\b[A-Z][A-Z0-9]*-\d+\b/g);
  assert.ok(keys.length > 50);
  assert.deepEqual(keys.filter((key) => !key.startsWith('DEMO-')), []);
  assert.deepEqual([...new Set(text.match(/https?:\/\/[^/"]+/g))], ['https://example.com']);
  assert.doesNotMatch(text, /[\u2014\u00b7]/);
  for (const { keyLabel, tentative } of snapshot.issues) {
    assert.match(keyLabel, tentative ? /^제안 \/ [A-Z]\d$/ : /^DEMO-\d+ \/ [A-Z]\d$/);
  }
});
