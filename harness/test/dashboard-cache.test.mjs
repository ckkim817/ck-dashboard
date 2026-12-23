import assert from 'node:assert/strict';
import test from 'node:test';

import { createCache } from '../dashboard/cache.mjs';

/** A cache with a clock that only moves by hand, and a `read` that counts loads. */
function setup() {
  let time = 0;
  let loads = 0;
  const cache = createCache({ clock: () => time });
  const read = (key, options = {}) => cache.read(key, { ttlMs: 100, load: async () => { loads += 1; return `${key}#${loads}`; }, ...options });
  return { cache, read, advance: (ms) => { time += ms; }, loads: () => loads };
}

const outcomes = async (reads) => (await Promise.all(reads)).map(({ outcome }) => outcome);

test('an entry is served until its time to live ends', async () => {
  const { read, advance } = setup();
  assert.deepEqual(await read('a'), { value: 'a#1', outcome: 'miss' });
  advance(99);
  assert.deepEqual(await read('a'), { value: 'a#1', outcome: 'hit' });
  advance(1);
  assert.deepEqual(await read('a'), { value: 'a#2', outcome: 'miss' });
});

test('the time to live starts when the load ends', async () => {
  const { read, advance } = setup();
  await read('a', { load: async () => { advance(500); return 'slow'; } });
  advance(99);
  assert.equal((await read('a')).outcome, 'hit');
});

test('simultaneous reads of one key share one load', async () => {
  const { read, loads } = setup();
  assert.deepEqual(await outcomes([read('a'), read('a'), read('b'), read('a', { refresh: true })]), ['miss', 'join', 'miss', 'join']);
  assert.equal(loads(), 2);
});

test('refresh loads again although the entry is fresh', async () => {
  const { read } = setup();
  await read('a');
  assert.deepEqual(await read('a', { refresh: true }), { value: 'a#2', outcome: 'miss' });
  assert.deepEqual(await read('a'), { value: 'a#2', outcome: 'hit' });
});

test('a failure reaches everyone who waited and is not kept', async () => {
  const { read } = setup();
  const failure = new Error('down');
  const load = () => { throw failure; };
  const results = await Promise.allSettled([read('a', { load }), read('a', { load }), read('a', { load })]);
  assert.deepEqual(results.map(({ reason }) => reason), [failure, failure, failure]);
  assert.equal((await read('a')).outcome, 'miss');
});

test('clear drops entries and detaches running loads', async () => {
  const { cache, read } = setup();
  await read('kept');
  const gate = Promise.withResolvers();
  const old = read('a', { load: () => gate.promise });
  cache.clear();
  assert.equal((await read('kept')).outcome, 'miss');

  const fresh = await read('a', { load: async () => 'new' });
  assert.deepEqual(fresh, { value: 'new', outcome: 'miss' });
  gate.resolve('old');
  assert.deepEqual(await old, { value: 'old', outcome: 'miss' });
  assert.deepEqual(await read('a'), { value: 'new', outcome: 'hit' });
});

test('a detached load that ends first does not unregister its successor', async () => {
  const { cache, read } = setup();
  const [first, second] = [Promise.withResolvers(), Promise.withResolvers()];
  const old = read('a', { load: () => first.promise });
  cache.clear();
  const current = read('a', { load: () => second.promise });
  first.resolve('old');
  await old;
  const joined = read('a');
  second.resolve('new');
  assert.deepEqual([await current, await joined], [{ value: 'new', outcome: 'miss' }, { value: 'new', outcome: 'join' }]);
});

test('the 21st key pushes out the least recently used one', async () => {
  const { read } = setup();
  for (let i = 1; i <= 20; i += 1) await read(`k${i}`);
  assert.equal((await read('k1')).outcome, 'hit'); // now k2 is the oldest
  await read('k21');
  assert.deepEqual(await outcomes([read('k1'), read('k3'), read('k21')]), ['hit', 'hit', 'hit']);
  assert.equal((await read('k2')).outcome, 'miss');
});
