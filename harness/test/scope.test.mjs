// The size check of the low-fast-track skill, run against real commits in temporary repositories.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const SCRIPT = path.join(import.meta.dirname, '../skills/low-fast-track/scripts/scope.mjs');
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: '1',
};

const lines = (count) => 'x\n'.repeat(count);

/** A repository on `main` with `files` committed, checked out on the new branch `work`. */
function createRepo(t, files = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'scope-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => {
    const { status, stdout, stderr } = spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
    assert.equal(status, 0, stderr);
    return stdout.trim();
  };
  const commit = (changed) => {
    for (const [file, content] of Object.entries(changed)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), content);
    }
    git('add', '-A');
    git('commit', '-qm', 'change');
  };
  const scope = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' });
    return { code: status, out: stdout ? JSON.parse(stdout) : null, stderr };
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@example.com');
  commit({ 'README.md': 'demo\n', ...files });
  git('switch', '-qc', 'work');
  return { git, commit, scope };
}

test('five files and 150 lines are within the limit', (t) => {
  const { git, commit, scope } = createRepo(t);
  commit(Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((name) => [`lib/${name}.mjs`, lines(30)])));
  assert.deepEqual(scope('main', 'HEAD'), {
    code: 0,
    out: {
      mergeBase: git('rev-parse', 'main'),
      head: git('rev-parse', 'HEAD'),
      files: ['lib/a.mjs', 'lib/b.mjs', 'lib/c.mjs', 'lib/d.mjs', 'lib/e.mjs'],
      lines: 150,
      binary: [],
      removedTestLines: [],
      limit: { files: 5, lines: 150 },
      within: true,
    },
    stderr: '',
  });
});

test('a sixth file or line 151 is over the limit', (t) => {
  const files = createRepo(t);
  files.commit(Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((name) => [`${name}.mjs`, lines(1)])));
  const six = files.scope('main', 'HEAD');
  assert.deepEqual([six.code, six.out.within, six.out.files.length, six.out.lines], [3, false, 6, 6]);

  // Added and removed lines count together: 76 out and 75 in.
  const long = createRepo(t, { 'a.mjs': lines(76) });
  long.commit({ 'a.mjs': 'y\n'.repeat(75) });
  const over = long.scope('main', 'HEAD');
  assert.deepEqual([over.code, over.out.within, over.out.files.length, over.out.lines], [3, false, 1, 151]);
});

test('new tests and lockfiles add no lines, but a lockfile is a file', (t) => {
  const { commit, scope } = createRepo(t);
  commit({ 'a.mjs': lines(3), 'test/a.test.mjs': lines(900), 'package-lock.json': lines(500) });
  const { code, out } = scope('main', 'HEAD');
  assert.deepEqual([code, out.files, out.lines, out.removedTestLines], [0, ['a.mjs', 'package-lock.json'], 3, []]);
});

test('lines removed from an existing test are listed and do not change the exit code', (t) => {
  const { commit, scope } = createRepo(t, { 'test/a.test.mjs': lines(10) });
  commit({ 'a.mjs': lines(1), 'test/a.test.mjs': lines(8) });
  const { code, out } = scope('main', 'HEAD');
  assert.deepEqual([code, out.removedTestLines], [0, [{ file: 'test/a.test.mjs', removed: 2 }]]);
});

test('a binary file is over the limit by itself', (t) => {
  const { commit, scope } = createRepo(t);
  commit({ 'font.woff2': Buffer.from([0, 1, 2, 0]) });
  const { code, out } = scope('main', 'HEAD');
  assert.deepEqual([code, out.within, out.binary, out.lines], [3, false, ['font.woff2'], 0]);
});

test('no committed change is not a pass', (t) => {
  const { code, out } = createRepo(t).scope('main', 'HEAD');
  assert.deepEqual([code, out.within, out.files], [3, false, []]);
});

test('a stacked branch measured from its parent leaves the parent out', (t) => {
  const { git, commit, scope } = createRepo(t);
  commit({ 'parent.mjs': lines(200) });
  git('switch', '-qc', 'child');
  commit({ 'child.mjs': lines(2) });
  const fromParent = scope('work', 'HEAD');
  assert.deepEqual([fromParent.code, fromParent.out.files, fromParent.out.lines], [0, ['child.mjs'], 2]);
  assert.equal(scope('main', 'HEAD').code, 3);
});

test('a base that moved after the branch started changes nothing', (t) => {
  const { git, commit, scope } = createRepo(t);
  commit({ 'a.mjs': lines(2) });
  const before = scope('main', 'work');
  git('switch', '-q', 'main');
  commit({ 'other.mjs': lines(400) });
  assert.deepEqual(scope('main', 'work'), before);
  assert.equal(before.code, 0);
});

test('a plain rename counts as two files with all their lines', (t) => {
  const { git, commit, scope } = createRepo(t, { 'old.mjs': lines(40) });
  git('mv', 'old.mjs', 'new.mjs');
  commit({});
  const { code, out } = scope('main', 'HEAD');
  assert.deepEqual([code, out.files, out.lines], [0, ['new.mjs', 'old.mjs'], 80]);
});

test('wrong usage exits 2 and an unknown ref exits 1', (t) => {
  const { scope } = createRepo(t);
  for (const args of [[], ['main'], ['main', 'HEAD', 'extra'], ['main', '']]) {
    const { code, out, stderr } = scope(...args);
    assert.deepEqual([code, out], [2, null]);
    assert.match(stderr, /^Usage: scope\.mjs <base> <head>/);
  }
  const { code, out, stderr } = scope('gone', 'HEAD');
  assert.deepEqual([code, out], [1, null]);
  assert.notEqual(stderr, '');
});
