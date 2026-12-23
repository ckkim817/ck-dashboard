import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const SCRIPT = path.join(import.meta.dirname, '..', 'skills', 'stacked-pr', 'scripts', 'patch-key.mjs');
const FULL_SHA = /^[0-9a-f]{40}$/;
const NUMBERS = Array.from({ length: 40 }, (_, index) => `${index + 1}\n${index % 5 === 4 ? '\n' : ''}`).join('');

const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
const SETUP_ENV = {
  ...BASE_ENV,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  ...Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((role) => [[`GIT_${role}_NAME`, 'Test'], [`GIT_${role}_EMAIL`, 'test@example.com']])),
};

function tempDir(t) {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'patch-key-test-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function createRepo(t, { format = 'sha1' } = {}) {
  const dir = path.join(tempDir(t), 'repo');
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: dir, env: SETUP_ENV, encoding: 'utf8' });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  mkdirSync(dir);
  git('init', '-q', '-b', 'main', `--object-format=${format}`);
  const write = (file, content) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
  };
  /** Writes files, commits them and returns the SHA. */
  const commit = (files) => {
    for (const [file, content] of Object.entries(files)) write(file, content);
    git('add', '-A');
    git('commit', '-q', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  return { dir, git, write, commit };
}

const run = (cwd, args, env = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env: { ...BASE_ENV, ...env }, encoding: 'utf8' });

function keyOf(cwd, base, head, env) {
  const result = run(cwd, [base, head], env);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).patchKey;
}

test('patches that differ only in indentation or in binary content have different keys', (t) => {
  const repo = createRepo(t);
  const base = repo.commit({ 'a.py': 'def f():\n    a()\n    b()\n', 'b.bin': Buffer.from([0, 1]) });
  const variant = (files) => {
    repo.git('checkout', '-q', '--detach', base);
    return keyOf(repo.dir, base, repo.commit(files));
  };
  const inside = variant({ 'a.py': 'def f():\n    a()\n    if x:\n        b()\n        c()\n' });
  const outside = variant({ 'a.py': 'def f():\n    a()\n    if x:\n        b()\n    c()\n' });
  assert.notEqual(inside, outside);
  assert.notEqual(variant({ 'b.bin': Buffer.from([0, 2]) }), variant({ 'b.bin': Buffer.from([0, 3, 4]) }));
});

test('the key survives a rebase over a distant change and over a squash-merged parent', (t) => {
  const repo = createRepo(t);
  repo.commit({ 'f.txt': NUMBERS });
  repo.git('checkout', '-q', '-b', 'parent');
  repo.commit({ 'f.txt': NUMBERS.replace('2\n', 'two\n') });
  const parent = repo.commit({ 'f.txt': NUMBERS.replace('2\n', 'TWO\n') });
  repo.git('checkout', '-q', '-b', 'child');
  repo.commit({ 'f.txt': NUMBERS.replace('2\n', 'TWO\n').replace('30\n', 'thirty\n') });
  const before = keyOf(repo.dir, 'parent', 'child');

  repo.git('checkout', '-q', 'main');
  repo.git('merge', '-q', '--squash', 'parent');
  repo.commit({ 'other.txt': 'unrelated\n' });
  repo.git('rebase', '-q', '--onto', 'main', parent, 'child');
  assert.equal(keyOf(repo.dir, 'main', 'child'), before);

  repo.git('checkout', '-q', 'main');
  repo.commit({ 'f.txt': NUMBERS.replace('2\n', 'TWO\n').replace('10\n', 'ten\n') });
  repo.git('rebase', '-q', 'main', 'child');
  assert.equal(keyOf(repo.dir, 'main', 'child'), before);

  repo.git('checkout', '-q', 'child');
  repo.commit({ 'f.txt': NUMBERS.replace('2\n', 'TWO\n').replace('10\n', 'ten\n').replace('30\n', 'THIRTY\n') });
  assert.notEqual(keyOf(repo.dir, 'main', 'child'), before);
});

test('git settings, attributes and environment variables do not change the key', async (t) => {
  const repo = createRepo(t);
  repo.commit({ 'sub/f.txt': NUMBERS, '한글.txt': 'x\n', 'a.py': 'a()\n', 'b.bin': Buffer.from([0, 1]) });
  repo.git('checkout', '-q', '-b', 'change');
  repo.commit({
    'sub/f.txt': NUMBERS.replace('4\n', 'four\n').replace('16\n', 'sixteen\n'),
    '한글.txt': 'x\ny\n',
    'a.py': 'a()\n    b()\n',
    'b.bin': Buffer.from([0, 2]),
  });
  const expected = keyOf(repo.dir, 'main', 'change');

  const settings = [
    'diff.interHunkContext=10', 'diff.suppressBlankEmpty=true', 'core.quotePath=false', 'diff.noprefix=true',
    'diff.context=1', 'diff.algorithm=histogram', 'diff.mnemonicPrefix=true', 'color.ui=always', 'diff.external=false',
  ];
  for (const setting of settings) {
    const [name, value] = setting.split('=');
    await t.test(`repo-local ${setting}`, () => {
      repo.git('config', name, value);
      try {
        assert.equal(keyOf(repo.dir, 'main', 'change'), expected);
      } finally {
        repo.git('config', '--unset', name);
      }
    });
  }
  await t.test('diff.relative in a subfolder', () => {
    repo.git('config', 'diff.relative', 'true');
    assert.equal(keyOf(path.join(repo.dir, 'sub'), 'main', 'change'), expected);
    repo.git('config', '--unset', 'diff.relative');
  });
  await t.test('.git/info/attributes', () => {
    const file = path.join(repo.dir, '.git', 'info', 'attributes');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '*.txt -diff\n');
    assert.equal(keyOf(repo.dir, 'main', 'change'), expected);
    rmSync(file);
  });
  await t.test('uncommitted .gitattributes', () => {
    repo.write('.gitattributes', '*.txt -diff\n');
    assert.equal(keyOf(repo.dir, 'main', 'change'), expected);
    rmSync(path.join(repo.dir, '.gitattributes'));
  });
  await t.test('user-level attributes', () => {
    const config = tempDir(t);
    mkdirSync(path.join(config, 'git'));
    writeFileSync(path.join(config, 'git', 'attributes'), '*.txt -diff\n');
    assert.equal(keyOf(repo.dir, 'main', 'change', { XDG_CONFIG_HOME: config }), expected);
  });
  await t.test('GIT_DIFF_OPTS', () => {
    assert.equal(keyOf(repo.dir, 'main', 'change', { GIT_DIFF_OPTS: '-u1' }), expected);
  });
  await t.test('GIT_CONFIG_COUNT', () => {
    const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'diff.interHunkContext', GIT_CONFIG_VALUE_0: '10' };
    assert.equal(keyOf(repo.dir, 'main', 'change', env), expected);
  });
  await t.test('linked worktree', () => {
    const worktree = path.join(repo.dir, '..', 'linked');
    repo.git('worktree', 'add', '-q', '--detach', worktree, 'change');
    assert.equal(keyOf(worktree, 'main', 'HEAD'), expected);
  });
  await t.test('shallow clone', () => {
    const clone = path.join(repo.dir, '..', 'shallow');
    repo.git('checkout', '-q', 'main');
    repo.commit({ 'later.txt': 'later\n' });
    repo.git('clone', '-q', '--no-single-branch', '--depth', '2', `file://${repo.dir}`, clone);
    assert.equal(keyOf(clone, 'origin/main', 'origin/change'), expected);
  });
});

test('a repository with SHA-256 objects works', (t) => {
  const repo = createRepo(t, { format: 'sha256' });
  repo.commit({ a: '1\n' });
  repo.commit({ a: '2\n' });
  const { status, stdout } = run(repo.dir, ['HEAD~1', 'HEAD']);
  assert.equal(status, 0);
  assert.match(JSON.parse(stdout).head, /^[0-9a-f]{64}$/);
});

test('text that is not UTF-8 is not altered on the way', (t) => {
  const repo = createRepo(t);
  const base = repo.commit({ 'a.txt': 'x\n' });
  const first = keyOf(repo.dir, base, repo.commit({ 'a.txt': Buffer.from([0xb0, 0xa1, 0x0a]) }));
  repo.git('checkout', '-q', '--detach', base);
  assert.notEqual(keyOf(repo.dir, base, repo.commit({ 'a.txt': Buffer.from([0xb0, 0xa2, 0x0a]) })), first);
});

test('output has full commit SHAs, and the exit code tells failures apart', (t) => {
  const repo = createRepo(t);
  const base = repo.commit({ a: '1\n' });
  repo.git('checkout', '-q', '-b', 'topic');
  const head = repo.commit({ a: '2\n' });
  repo.git('checkout', '-q', '--orphan', 'unrelated');
  repo.commit({ z: 'z\n' });
  repo.git('checkout', '-q', 'topic');

  for (const ref of ['HEAD', 'topic', head.slice(0, 8)]) {
    const { status, stdout } = run(repo.dir, ['main', ref]);
    assert.equal(status, 0);
    assert.equal(stdout.split('\n').length, 2);
    const result = JSON.parse(stdout);
    assert.deepEqual(Object.keys(result), ['mergeBase', 'head', 'patchKey']);
    assert.deepEqual([result.mergeBase, result.head], [base, head]);
    assert.match(result.patchKey, FULL_SHA);
  }

  const failures = [
    [['topic', 'topic'], 3], [['main'], 2], [[], 2], [['main', 'topic', 'x'], 2], [['main', ''], 2],
    [['main', 'missing'], 1], [['main', '--all'], 1], [['main', 'unrelated'], 1],
  ];
  for (const [args, code] of failures) {
    const { status, stdout, stderr } = run(repo.dir, args);
    assert.equal(status, code, args.join(' '));
    assert.equal(stdout, '');
    assert.notEqual(stderr, '');
    assert.doesNotMatch(stderr, /\n\s+at /);
  }
  assert.equal(run(tempDir(t), ['main', 'topic']).status, 1);
});

test('a run leaves nothing behind and does not touch the repository', (t) => {
  const repo = createRepo(t);
  repo.commit({ a: '1\n' });
  repo.git('checkout', '-q', '-b', 'topic');
  repo.commit({ a: '2\n' });
  appendFileSync(path.join(repo.dir, 'a'), 'uncommitted\n');
  const temporary = tempDir(t);
  const state = () => [
    repo.git('status', '--porcelain'), repo.git('for-each-ref'), readdirSync(path.join(repo.dir, '.git'), { recursive: true }).sort(),
  ];
  const before = state();
  for (const args of [['main', 'topic'], ['topic', 'topic'], ['main', 'missing']]) run(repo.dir, args, { TMPDIR: temporary });
  assert.deepEqual(state(), before);
  assert.deepEqual(readdirSync(temporary), []);
});
