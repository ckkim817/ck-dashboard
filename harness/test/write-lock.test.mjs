// The locks of roadmap-ctl and the dashboard server, with real folders and processes. Every test has a folder of its own, never the one of the user.

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { readProcesses } from '../bin/slot-lock.mjs';
import { addDependency, removeDependency, setMeta } from '../lib/mutations.mjs';
import { createOrcaClient } from '../lib/orca.mjs';
import { parseRoadmapMeta } from '../lib/roadmap-meta.mjs';
import { createWriteLock } from '../lib/write-lock.mjs';
import { FakeOrcaError, createFakeOrca, findIssue, loadDemo } from '../test-support/demo.mjs';

const urlOf = (file) => JSON.stringify(new URL(file, import.meta.url).href);

function tempDir(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'write-lock-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

const lockIn = (dir, options) => createWriteLock({ env: { SLOT_LOCK_DIR: dir }, ...options });
const orcaIn = (dir, { overrides, ...options } = {}) => Object.assign(createFakeOrca(loadDemo(), overrides), { lockWrites: lockIn(dir, options) });
const ownersIn = (dir, name) => readdirSync(path.join(dir, `roadmap-${name}`, '0'));

const META_WRITES = {
  setMeta: (orca) => setMeta({ orca, id: 'DEMO-3', patch: { order: 3 } }),
  'soft add': (orca) => addDependency({ orca, id: 'DEMO-3', kind: 'soft', other: 'DEMO-8' }),
  'soft remove': (orca) => removeDependency({ orca, id: 'DEMO-8', kind: 'soft', other: 'DEMO-7' }),
};
const RELATION_WRITES = {
  'hard add': (orca) => addDependency({ orca, id: 'DEMO-8', kind: 'blocks', other: 'DEMO-6' }),
  'forced add': (orca) => addDependency({ orca, id: 'DEMO-8', kind: 'blocks', other: 'DEMO-6', force: true }),
};

test('a change that gets no lock ends with write_busy and never calls Orca', async (t) => {
  const dir = tempDir(t);
  for (const [name, writes] of [['meta', META_WRITES], ['dependencies', RELATION_WRITES]]) {
    const { release } = await lockIn(dir)(name);
    for (const [title, write] of Object.entries(writes)) {
      const orca = orcaIn(dir, { waitMs: 30 });
      const started = performance.now();
      await assert.rejects(write(orca), { name: 'RoadmapError', code: 'write_busy', data: { holders: [String(process.pid)] } }, title);
      assert.ok(performance.now() - started >= 30, title);
      assert.deepEqual(orca.calls, [], title);
    }
    release();
  }
});

test('the two locks do not wait for each other', async (t) => {
  const dir = tempDir(t);
  for (const [name, writes] of [['dependencies', META_WRITES], ['meta', RELATION_WRITES]]) {
    const { release } = await lockIn(dir)(name);
    for (const [title, write] of Object.entries(writes)) assert.equal((await write(orcaIn(dir, { waitMs: 0 }))).changed, true, title);
    release();
  }
});

test('without another value a change waits for 60 seconds', async (t) => {
  const dir = tempDir(t);
  const { release } = await lockIn(dir)('meta');
  const times = [1000, 60_999, 61_000];
  t.mock.method(performance, 'now', () => times.shift());
  assert.deepEqual(await lockIn(dir)('meta'), { holders: [String(process.pid)] });
  t.mock.restoreAll();
  assert.deepEqual(times, []);
  release();
});

test('a change that fails gives its lock back', async (t) => {
  const dir = tempDir(t);
  const fail = () => { throw new FakeOrcaError('linear_timeout'); };
  for (const write of [META_WRITES.setMeta, RELATION_WRITES['hard add']]) {
    await assert.rejects(write(orcaIn(dir, { overrides: { saveIssue: fail, addRelation: fail } })), { code: 'linear_timeout' });
    assert.equal((await write(orcaIn(dir, { waitMs: 0 }))).changed, true);
  }
  for (const name of ['meta', 'dependencies']) assert.equal(existsSync(path.join(dir, `roadmap-${name}`, '0')), false);
});

test('the lock of a killed process is free at once', async (t) => {
  const dir = tempDir(t);
  const code = `import { createWriteLock } from ${urlOf('../lib/write-lock.mjs')};
    await createWriteLock()('meta');
    console.log('held');
    setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, SLOT_LOCK_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill('SIGKILL'));
  await once(child.stdout, 'data');
  await assert.rejects(META_WRITES.setMeta(orcaIn(dir, { waitMs: 0 })), { code: 'write_busy', data: { holders: [String(child.pid)] } });
  child.kill('SIGKILL');
  await once(child, 'exit');
  assert.equal((await META_WRITES.setMeta(orcaIn(dir, { waitMs: 2000 }))).changed, true);
});

test('a clock that moves does not make a living owner look dead', async (t) => {
  const dir = tempDir(t);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 3_600_000);
  const { release } = await lockIn(dir)('meta');
  t.mock.restoreAll();
  const [owner] = ownersIn(dir, 'meta');
  const { start } = readProcesses().find(({ pid }) => pid === process.pid);
  assert.ok(Math.abs(Number(owner.split('-')[1]) - start) <= 5, `${owner} ${start}`);
  release();
});

test('without a folder for the locks nothing is changed', async (t) => {
  const file = path.join(tempDir(t), 'file');
  writeFileSync(file, '');
  for (const write of [META_WRITES.setMeta, RELATION_WRITES['hard add'], RELATION_WRITES['forced add']]) {
    const orca = orcaIn(path.join(file, 'locks'));
    await assert.rejects(write(orca), { code: 'ENOTDIR' });
    assert.deepEqual(orca.calls, []);
  }
});

test('the real client brings the locks, in SLOT_LOCK_DIR or below the home folder', async (t) => {
  const dir = tempDir(t);
  const { release } = await createOrcaClient({ command: 'no-such-orca', env: { SLOT_LOCK_DIR: dir } }).lockWrites('meta');
  assert.equal(ownersIn(dir, 'meta').length, 1);
  release();
  const home = tempDir(t);
  const second = await createWriteLock({ env: {}, homedir: () => home })('meta');
  assert.equal(ownersIn(path.join(home, '.local', 'state', 'slot-lock'), 'meta').length, 1);
  second.release();
});

test('six processes that change one issue at once keep all six values', async (t) => {
  // Linear is one file here. A process reads and writes the whole of it, as a save replaces the whole body of an issue.
  const contender = `
    import { readFileSync, renameSync, writeFileSync } from 'node:fs';
    import { setTimeout as delay } from 'node:timers/promises';
    import { setMeta } from ${urlOf('../lib/mutations.mjs')};
    import { createWriteLock } from ${urlOf('../lib/write-lock.mjs')};
    import { createFakeOrca } from ${urlOf('../test-support/demo.mjs')};
    const [file, number, start] = process.argv.slice(1);
    const call = (name) => async (...args) => {
      await delay(10);
      const demo = JSON.parse(readFileSync(file, 'utf8'));
      const result = await createFakeOrca(demo)[name](...args);
      if (name === 'saveIssue') {
        writeFileSync(file + number, JSON.stringify(demo));
        renameSync(file + number, file);
      }
      await delay(10);
      return result;
    };
    const orca = { lockWrites: createWriteLock(), getIssue: call('getIssue'), saveIssue: call('saveIssue') };
    await delay(Math.max(0, start - Date.now()));
    const { changed } = await setMeta({ orca, id: 'DEMO-3', patch: { ['value' + number]: Number(number) } });
    console.log(changed);`;
  const file = path.join(tempDir(t), 'linear.json');
  writeFileSync(file, JSON.stringify(loadDemo()));
  const env = { ...process.env, SLOT_LOCK_DIR: tempDir(t) };
  const start = String(Date.now() + 500);
  const answers = await Promise.all(Array.from({ length: 6 }, async (_, number) => (
    await promisify(execFile)(process.execPath, ['--input-type=module', '-e', contender, file, String(number), start], { env })).stdout));
  assert.deepEqual(answers, Array(6).fill('true\n'));
  const { meta } = parseRoadmapMeta(findIssue(JSON.parse(readFileSync(file, 'utf8')), 'DEMO-3').description);
  assert.deepEqual(Array.from({ length: 6 }, (_, number) => meta[`value${number}`]), [0, 1, 2, 3, 4, 5]);
});
