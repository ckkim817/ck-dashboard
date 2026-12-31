import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs, {
  appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync,
  rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { describe } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { readProcesses } from '../bin/slot-lock.mjs';
import { openFilesLinux } from '../bin/snap-ctl.mjs';
import { BANNED_PUNCT, GUARDS } from '../lib/skills.mjs';
import { createPool } from '../lib/slot-lock.mjs';
import { nextId, storeName } from '../lib/snap.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'bin', 'snap-ctl.mjs');
const SECRET = 'synthetic-secret-value';
const ID = /^\d{8}T\d{9}-[0-9a-f]{6}$/;
const NO_ID = '20200101T000000000-abcdef';
const MAC = process.platform === 'darwin';
/** Permissions do not stop root. */
const NOT_ROOT = { skip: process.getuid() === 0 && 'needs a user who is not root' };

const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|SNAP_|CLAUDE|XDG_)/.test(name)));

// ---------------------------------------------------------------------------------------------
// The contract of --json, checked on every answer in this file
// ---------------------------------------------------------------------------------------------

const isPaths = (value) => Array.isArray(value) && value.every((entry) => typeof entry === 'string');
const isId = (value) => ID.test(value);
const isCount = (value) => Number.isInteger(value) && value >= 0;
const isFlag = (value) => typeof value === 'boolean';
const isText = (value) => typeof value === 'string';
const isTime = (value) => new Date(value).toISOString() === value;
const isListOf = (fields) => (value) => Array.isArray(value) && value.every((entry) => matches(entry, fields));
const isGitState = (value) => value === null || matches(value, {
  branch: (name) => name === null || isText(name), head: (sha) => sha === null || /^[0-9a-f]{40}$/.test(sha),
  index: (sha) => /^[0-9a-f]{64}$/.test(sha), operations: isPaths,
});
function matches(value, fields) {
  assert.deepEqual(Object.keys(value).sort(), Object.keys(fields).sort());
  for (const [name, check] of Object.entries(fields)) assert.ok(check(value[name]), `${name}: ${JSON.stringify(value[name])}`);
  return true;
}

const REASONS = ['nested_repo', 'too_large', 'busy_db', 'unreadable', 'unsupported_name'];
const isStores = isListOf({ store: isText, expired: isCount, kept: isCount, removed: isFlag });
const RESULTS = {
  save: { id: isId, created: isFlag, root: isText, files: isCount, sensitive: isFlag, skipped: isListOf({ path: isText, reason: (value) => REASONS.includes(value) }) },
  list: {
    root: isText,
    snapshots: isListOf({ id: isId, createdAt: isTime, seenAt: isTime, label: isText, files: isCount, sensitive: isFlag, skipped: isCount }),
  },
  restore: { id: isId, before: (value) => value === null || isId(value), dryRun: isFlag, written: isPaths, deleted: isPaths, untouched: isPaths },
  gc: { dryRun: isFlag, stores: isStores },
};
const EXITS = {
  git_failed: 1, restore_incomplete: 1, internal: 1, usage: 2, invalid_argument: 2, snapshot_not_found: 3, git_state_changed: 3, path_blocked: 3,
  db_in_use: 3, store_busy: 3, unsafe_root: 3, unsafe_store: 3,
};
const DATA = {
  git_state_changed: { saved: isGitState, current: isGitState, steps: isPaths },
  path_blocked: { paths: isPaths },
  db_in_use: { files: isPaths, pids: (value) => value.every(isCount) },
  store_busy: { store: isText },
  restore_incomplete: { before: isId, paths: isPaths },
};
const seenCodes = new Set();

// ---------------------------------------------------------------------------------------------
// Workspaces and processes
// ---------------------------------------------------------------------------------------------

function start(file, args, { cwd, env, input = '' } = {}) {
  let child;
  const done = new Promise((resolve) => {
    child = execFile(file, args, { cwd, env, maxBuffer: 2 ** 28 }, (error, stdout, stderr) => {
      assert.doesNotMatch(stdout + stderr, new RegExp(SECRET), 'a secret was printed');
      resolve({ code: child.exitCode, signal: child.signalCode, stdout, stderr });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
  return { child, done };
}

/** A script that runs main() with replaced parts, for what a test cannot get from the real machine. */
const driver = (deps) => `const { main } = await import(${JSON.stringify(pathToFileURL(CLI).href)});
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
const real = (command, args, options) => {
  const { status, stdout, stderr } = spawnSync(command, args, { ...options, maxBuffer: 2 ** 28 });
  return { status, stdout, stderr: stderr.toString() };
};
process.exitCode = await main(JSON.parse(process.argv[1]), { ${deps} });`;

function workspace(t, { repo = true, ready = true, name = 'project' } = {}) {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'snap-test-')));
  t.after(() => {
    execFileSync('chmod', ['-R', 'u+rwX', base]);
    rmSync(base, { recursive: true, force: true });
  });
  const root = path.join(base, name);
  const home = path.join(base, 'snapshots');
  const user = path.join(base, 'user');
  for (const folder of [root, user]) mkdirSync(folder, { recursive: true });
  if (ready) {
    // As after a first run, because tmutil takes ten seconds on a new folder.
    mkdirSync(home, { mode: 0o700 });
    writeFileSync(path.join(home, '.snap-ctl.json'), '{ "version": 1 }\n');
    writeFileSync(path.join(home, '.metadata_never_index'), '');
  }
  const env = { ...cleanEnv, HOME: user, SNAP_HOME: home };
  const at = (file, folder = root) => path.join(folder, file);
  const w = {
    base, root, home, env, at,
    write(file, content = `${file}\n`, mode = 0o644) {
      mkdirSync(path.dirname(at(file)), { recursive: true });
      writeFileSync(at(file), content);
      chmodSync(at(file), mode);
    },
    read: (file) => readFileSync(at(file), 'utf8'),
    has: (file) => lstatSync(at(file), { throwIfNoEntry: false }) !== undefined,
    mode: (file) => lstatSync(at(file)).mode & 0o777,
    remove: (file) => rmSync(at(file), { recursive: true, force: true }),
    git: (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(),
    commit(message = 'change') {
      w.git(['add', '-A']);
      w.git(['commit', '-q', '--allow-empty', '-m', message]);
      return w.git(['rev-parse', 'HEAD']);
    },
    start: (args, { deps, ...options } = {}) => (deps === undefined
      ? start(process.execPath, [CLI, ...args], { cwd: root, env, ...options })
      : start(process.execPath, ['--input-type=module', '-e', driver(deps), JSON.stringify(args)], { cwd: root, env, ...options })),
    run: (args, options) => w.start(args, options).done,
    /** Runs a command that has to work and returns its result. */
    async ok(args, options) {
      const { code, stdout, stderr } = await w.run([...args, '--json'], options);
      assert.equal(code, 0, `${args.join(' ')}: ${stderr}`);
      const answer = JSON.parse(stdout);
      assert.deepEqual(Object.keys(answer), ['ok', 'result']);
      assert.equal(answer.ok, true);
      matches(answer.result, RESULTS[args[0]]);
      return Object.assign(answer.result, { stderr: () => stderr });
    },
    /** Runs a command that has to fail with one of `codes` and returns the error. */
    async fails(args, codes, options) {
      const { code: exit, stdout, stderr } = await w.run([...args, '--json'], options);
      const answer = JSON.parse(stdout);
      assert.deepEqual(Object.keys(answer), ['ok', 'error'], stdout);
      const { code, message, data } = answer.error;
      assert.ok([codes].flat().includes(code), `${args.join(' ')}: ${code} ${message}`);
      assert.equal(answer.ok, false);
      assert.equal(exit, EXITS[code]);
      assert.ok(stderr.split('\n').some((line) => line.endsWith(` [${code}]`)), stderr);
      if (DATA[code]) matches(data, { ...DATA[code], ...(code === 'store_busy' && args[0] === 'gc' && { stores: isStores }) });
      else assert.equal(data, undefined);
      seenCodes.add(code);
      return answer.error;
    },
    stores: () => readdirSync(home).filter((entry) => !entry.startsWith('.')),
    store: (folder = root) => path.join(home, storeName(folder)),
    shadow: (args, folder = root) => execFileSync('git', [`--git-dir=${path.join(w.store(folder), 'git')}`, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }).toString(),
    refs: (folder = root) => (existsSync(path.join(w.store(folder), 'git')) ? w.shadow(['for-each-ref'], folder) : ''),
    names: (id, folder = root) => w.shadow(['ls-tree', '-r', '-z', '--name-only', `refs/snap/${id}:files`], folder).split('\0').filter(Boolean),
    fsck: (folder = root) => assert.doesNotMatch(w.shadow(['fsck', '--full', '--strict'], folder), /error|missing|corrupt/),
  };
  if (repo) {
    w.git(['init', '-q', '-b', 'main']);
    w.git(['config', 'user.name', 'demo']);
    w.git(['config', 'user.email', 'demo@example.com']);
    // Otherwise git commit leaves a process behind that writes to .git while a test compares it.
    w.git(['config', 'maintenance.auto', 'false']);
  }
  return w;
}

/** Everything in a folder: kind, permissions and content, and with `times` also when it changed. */
function dump(folder, { times = false, skip = [] } = {}) {
  const found = {};
  const visit = (relative) => {
    const file = path.join(folder, relative);
    const stat = lstatSync(file, { bigint: true });
    const kind = stat.isDirectory() ? 'folder' : stat.isSymbolicLink() ? `link ${readlinkSync(file)}`
      : stat.isFile() ? createHash('sha1').update(readFileSync(file)).digest('hex') : 'special';
    // The permissions of a link itself mean nothing, and Linux cannot change them.
    if (relative) found[relative] = [kind, ...(stat.isSymbolicLink() ? [] : [(Number(stat.mode) & 0o777).toString(8)]), ...(times ? [String(stat.mtimeNs)] : [])].join(' ');
    if (stat.isDirectory()) for (const name of readdirSync(file)) if (!skip.includes(name)) visit(path.join(relative, name));
  };
  visit('');
  return found;
}
const files = (w) => dump(w.root, { skip: ['.git'] });

/** Checks that a refused command changed nothing in the folder, its .git and the snapshots. */
async function changesNothing(w, action) {
  const state = () => ({ files: dump(w.root, { times: true }), refs: w.refs() });
  const before = state();
  const result = await action();
  assert.deepEqual(state(), before);
  return result;
}

/** Starts a node script and waits until it writes `ready`. */
async function background(t, script, args = []) {
  const child = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', script, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  await once(child.stdout, 'data');
  child.stop = async () => {
    const exit = once(child, 'exit');
    child.kill('SIGKILL');
    await exit;
  };
  return child;
}

const OPEN_DB = `import { DatabaseSync } from 'node:sqlite';
const [file, mode, value, pad] = process.argv.slice(1);
const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode = ' + mode + '; PRAGMA wal_autocheckpoint = 0; CREATE TABLE IF NOT EXISTS t (v TEXT, pad BLOB)');
if (value) db.prepare('INSERT INTO t VALUES (?, zeroblob(?))').run(value, Number(pad ?? 0));
db.prepare('SELECT count(*) FROM t').get();
console.log('ready');
setInterval(() => {}, 1000);`;

/** Writes one row and dies without closing the database, so that its -wal stays. */
async function crashAfterWriting(t, file, value, { mode = 'WAL', pad = 0 } = {}) {
  await (await background(t, OPEN_DB, [file, mode, value, String(pad)])).stop();
}

/** Reads a copy, because opening a database can change its files. */
async function rows(w, name) {
  const { DatabaseSync } = await import('node:sqlite');
  const copy = mkdtempSync(path.join(w.base, 'copy-'));
  for (const end of ['', '-wal', '-journal']) if (w.has(name + end)) writeFileSync(path.join(copy, `db${end}`), readFileSync(w.at(name + end)));
  const db = new DatabaseSync(path.join(copy, 'db'));
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  const values = db.prepare('SELECT v FROM t ORDER BY rowid').all().map(({ v }) => v);
  db.close();
  return values;
}

function holdLock(folder) {
  const self = { pid: process.pid, start: Math.round(Date.now() / 1000 - process.uptime()) };
  const lock = createPool({ dir: folder, pool: 'lock', size: 1, self, kill: process.kill, processes: readProcesses }).tryAcquire();
  assert.ok(lock);
  return lock;
}

const HOUR = 3600_000;
const atTime = (time) => ({ deps: `now: () => new Date(${time})` });
const hookInput = (cwd, extra) => JSON.stringify({ session_id: 'demo', hook_event_name: 'UserPromptSubmit', cwd, prompt: 'PROMPT-TEXT', ...extra });

describe('snap-ctl', { concurrency: Math.max(4, os.availableParallelism() >> 1) }, () => {
  // --- the ten attacks ------------------------------------------------------------------------

  test('AC1 save without any allowed file is quiet', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    const { code, stdout, stderr } = await w.run(['save']);
    assert.equal(code, 0);
    assert.equal(stderr, '');
    assert.match(stdout, /^saved \S+ {2}1 file in /);
  });

  test('AC2 eight saves at once in one store all work and hold their own file', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    await w.ok(['save']);
    const script = `import { execFileSync } from 'node:child_process'; import fs from 'node:fs';
      fs.writeFileSync(process.argv[1], process.argv[1]);
      process.stdout.write(execFileSync(process.execPath, [${JSON.stringify(CLI)}, 'save', '--json']));`;
    const results = await Promise.all(Array.from({ length: 8 }, (_, number) => start(process.execPath,
      ['--input-type=module', '-e', script, `own-${number}.txt`], { cwd: w.root, env: w.env }).done));
    results.forEach(({ code, stdout, stderr }, number) => {
      assert.equal(code, 0, stderr);
      assert.ok(w.names(JSON.parse(stdout).result.id).includes(`own-${number}.txt`));
    });
    w.fsck();
  });

  test('AC3 eight saves at once create one SNAP_HOME, one store and one snapshot', async (t) => {
    const w = workspace(t, { ready: false });
    w.write('a.txt');
    const results = await Promise.all(Array.from({ length: 8 }, () => w.ok(['save'])));
    assert.equal(new Set(results.map(({ id }) => id)).size, 1);
    assert.equal(results.filter(({ created }) => created).length, 1);
    assert.equal(w.stores().length, 1);
    assert.equal((await w.ok(['list'])).snapshots.length, 1);
    w.fsck();
  });

  test('AC4 a missing, malformed or unknown id changes nothing', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    const sha = w.commit();
    await w.ok(['save']);
    w.write('a.txt', 'changed\n');
    await changesNothing(w, async () => {
      await w.fails(['restore'], 'usage');
      for (const id of ['HEAD', '--exec=x', sha.slice(0, 7), '']) await w.fails(['restore', id], ['usage', 'invalid_argument']);
      await w.fails(['restore', '--', '--exec=x'], ['usage', 'invalid_argument']);
      await w.fails(['restore', NO_ID], 'snapshot_not_found');
    });
    // Without a store nothing is created either.
    const empty = workspace(t);
    await empty.fails(['restore', NO_ID], 'snapshot_not_found');
    assert.deepEqual((await empty.ok(['list'])).snapshots, []);
    assert.deepEqual(empty.stores(), []);
  });

  for (const [name, changes] of Object.entries({
    'git checkout -b': [['checkout', '-q', '-b', 'other']],
    'git commit': [['commit', '-q', '--allow-empty', '-m', 'agent']],
    'git add': [['add', 'a.txt']],
    'all three': [['checkout', '-q', '-b', 'other'], ['commit', '-q', '--allow-empty', '-m', 'agent'], ['add', 'a.txt']],
  })) test(`AC5 restore stops after ${name}`, async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    w.commit();
    const { id } = await w.ok(['save']);
    w.write('a.txt', 'changed\n');
    for (const args of changes) w.git(args);
    const { data } = await changesNothing(w, () => w.fails(['restore', id], 'git_state_changed'));
    assert.notDeepEqual(data.saved, data.current);
    assert.equal(data.steps.at(-1), `snap-ctl restore ${id} --worktree-only`);
    const repository = dump(w.at('.git'), { times: true });
    await w.ok(['restore', id, '--worktree-only']);
    assert.equal(w.read('a.txt'), 'a.txt\n');
    assert.deepEqual(dump(w.at('.git'), { times: true }), repository);
  });

  describe('AC6 the steps bring the repository back', { concurrency: true }, () => {
    async function follow(t, { prepare = () => {}, change }) {
      const w = workspace(t);
      w.write('a.txt');
      w.commit('first');
      prepare(w);
      w.write('a.txt', 'edited before the snapshot\n');
      const saved = { files: files(w), ref: w.git(['rev-parse', '--symbolic-full-name', 'HEAD']), head: w.git(['rev-parse', 'HEAD']) };
      const { id } = await w.ok(['save']);
      const commits = change(w);
      const { data: { steps } } = await w.fails(['restore', id], 'git_state_changed');
      const bin = path.join(w.base, 'bin');
      mkdirSync(bin);
      symlinkSync(CLI, path.join(bin, 'snap-ctl'));
      for (const step of steps) {
        const { code, stderr } = await start('/bin/sh', ['-c', step], { cwd: w.root, env: { ...w.env, PATH: `${bin}:${w.env.PATH}` } }).done;
        assert.equal(code, 0, `${step}: ${stderr}`);
      }
      assert.deepEqual({ files: files(w), ref: w.git(['rev-parse', '--symbolic-full-name', 'HEAD']), head: w.git(['rev-parse', 'HEAD']) }, saved);
      assert.equal(w.git(['rev-parse', `snap-rescue-${id}`]), commits.current);
      return { w, id, commits, steps };
    }
    const agentCommit = (w, file) => {
      w.write(file, 'agent\n');
      return w.commit('agent');
    };

    test('AC6 after moving to another branch', (t) => follow(t, {
      change: (w) => {
        w.git(['checkout', '-q', '-b', 'other']);
        return { current: agentCommit(w, 'b.txt') };
      },
    }));
    test('AC6 after a commit on the same branch', (t) => follow(t, { change: (w) => ({ current: agentCommit(w, 'a.txt') }) }));
    test('AC6 when HEAD was detached', (t) => follow(t, {
      prepare: (w) => w.git(['checkout', '-q', '--detach']),
      change: (w) => {
        w.git(['checkout', '-q', '-b', 'other']);
        return { current: agentCommit(w, 'b.txt') };
      },
    }));
    test('AC6 when the saved branch was deleted', (t) => follow(t, {
      prepare: (w) => w.git(['checkout', '-q', '-b', 'topic']),
      change: (w) => {
        w.git(['checkout', '-q', 'main']);
        w.git(['branch', '-q', '-D', 'topic']);
        return { current: agentCommit(w, 'b.txt') };
      },
    }));
    test('AC6 when the saved branch got new commits', async (t) => {
      const { w, id, commits } = await follow(t, {
        change: (w) => {
          const base = agentCommit(w, 'b.txt');
          w.git(['checkout', '-q', '-b', 'other']);
          return { base, current: agentCommit(w, 'c.txt') };
        },
      });
      assert.equal(w.git(['rev-parse', `snap-rescue-${id}-base`]), commits.base);
    });
    test('AC6 a branch name with shell characters stays one word', (t) => follow(t, {
      prepare: (w) => w.git(['checkout', '-q', '-b', "it's;$(id)&x"]),
      change: (w) => {
        w.git(['checkout', '-q', 'main']);
        return { current: agentCommit(w, 'b.txt') };
      },
    }));
  });

  describe('AC6 no git command is suggested when it could break something', { concurrency: true }, () => {
    async function onlyExplains(w, id, reason) {
      const { data: { steps } } = await w.fails(['restore', id], 'git_state_changed');
      assert.equal(steps.length, 2);
      assert.match(steps[0], reason);
      assert.equal(steps.some((step) => step.startsWith('git ')), false);
      assert.equal(steps[1], `snap-ctl restore ${id} --worktree-only`);
    }
    for (const operation of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply']) {
      test(`AC6 ${operation} when saved or now`, async (t) => {
        const w = workspace(t);
        w.write('a.txt');
        const sha = w.commit();
        const begin = () => (operation.startsWith('rebase') ? mkdirSync(w.at(`.git/${operation}`)) : writeFileSync(w.at(`.git/${operation}`), `${sha}\n`));
        const clean = await w.ok(['save']);
        begin();
        await onlyExplains(w, clean.id, new RegExp(`${operation} is in progress now`));
        const during = await w.ok(['save']);
        w.remove(`.git/${operation}`);
        await onlyExplains(w, during.id, new RegExp(`${operation} was in progress`));
      });
    }
    test('AC6 git init after the snapshot, and a .git that is gone', async (t) => {
      const w = workspace(t, { repo: false });
      w.write('a.txt');
      const plain = await w.ok(['save']);
      w.git(['init', '-q']);
      await onlyExplains(w, plain.id, /was not a git repository/);
      const repository = await w.ok(['save']);
      w.remove('.git');
      await onlyExplains(w, repository.id, /not a git repository any more/);
    });
    test('AC6 no commit when it was saved', async (t) => {
      const w = workspace(t);
      w.write('a.txt');
      const { id } = await w.ok(['save']);
      w.commit();
      await onlyExplains(w, id, /had no commit/);
    });
    test('AC6 another worktree uses the saved branch', async (t) => {
      const w = workspace(t);
      w.write('a.txt');
      w.commit();
      const { id } = await w.ok(['save']);
      w.git(['checkout', '-q', '-b', 'other']);
      w.git(['worktree', 'add', '-q', path.join(w.base, 'second'), 'main']);
      await onlyExplains(w, id, /another worktree uses refs\/heads\/main/);
    });
    test('AC6 save works in the middle of a merge conflict', async (t) => {
      const w = workspace(t);
      w.write('a.txt', 'base\n');
      w.commit();
      w.git(['checkout', '-q', '-b', 'other']);
      w.write('a.txt', 'theirs\n');
      w.commit();
      w.git(['checkout', '-q', 'main']);
      w.write('a.txt', 'ours\n');
      w.commit();
      assert.throws(() => w.git(['merge', 'other']));
      const conflict = w.read('a.txt');
      const { id } = await w.ok(['save']);
      w.write('a.txt', 'lost\n');
      await w.ok(['restore', id]);
      assert.equal(w.read('a.txt'), conflict);
    });
  });

  test('AC7 permissions, deleted files and new files come back as they were', async (t) => {
    const w = workspace(t);
    w.write('.gitignore', '.env*\ndist/\n');
    w.write('.env', `KEY=${SECRET}\n`, 0o600);
    w.write('group.txt', 'group\n', 0o640);
    w.write('run.sh', '#!/bin/sh\n', 0o755);
    w.write('plain/deep/file.txt');
    w.write('private/key.txt');
    w.write('open/file.txt');
    chmodSync(w.at('private'), 0o700);
    w.commit();
    const saved = files(w);
    const { id, sensitive } = await w.ok(['save']);
    assert.equal(sensitive, true);

    for (const name of ['.env', 'group.txt', 'plain']) w.remove(name);
    chmodSync(w.at('run.sh'), 0o644);
    chmodSync(w.at('private'), 0o755);
    chmodSync(w.at('open'), 0o700);
    w.write('new.txt');
    w.write('new/deep/file.txt');
    w.write('.env.evil', SECRET);
    w.write('dist/bad.js');
    w.write('nested/inner.txt');
    w.git(['init', '-q'], w.at('nested'));

    const planned = await w.ok(['restore', id, '--dry-run']);
    assert.equal(planned.before, null);
    const result = await w.ok(['restore', id]);
    for (const name of ['written', 'deleted', 'untouched']) assert.deepEqual(result[name], planned[name], name);
    assert.deepEqual(result.deleted, ['.env.evil', 'new.txt', 'new/deep/file.txt']);
    assert.deepEqual(result.untouched, ['dist/', 'nested/']);
    assert.deepEqual(result.written, ['.env', 'group.txt', 'open/', 'plain/deep/file.txt', 'private/', 'run.sh']);
    assert.ok(w.has('dist/bad.js') && w.has('nested/inner.txt') && w.has('nested/.git'));
    assert.equal(w.mode('.env'), 0o600);
    assert.equal(w.mode('plain/deep'), 0o755);
    for (const name of ['dist', 'nested']) w.remove(name);
    assert.deepEqual(files(w), saved);
  });

  const CHECKOUT_FAILS = {
    deps: `exec: (command, args, options) => (args.includes('checkout-index')
      ? { status: 1, stdout: Buffer.alloc(0), stderr: 'disk full' } : real(command, args, options))`,
  };
  const readOnly = (w, ...folders) => { for (const name of folders) chmodSync(w.at(name), 0o500); };

  test('AC7 files in read-only folders come back, and the folders stay read-only', NOT_ROOT, async (t) => {
    const w = workspace(t);
    w.write('.gitignore', '*.log\n');
    for (const name of ['ro/a.txt', 'ro/in/b.txt', 'ro/in/gone.txt']) w.write(name);
    readOnly(w, 'ro/in', 'ro');
    const saved = files(w);
    const { id } = await w.ok(['save']);

    for (const name of ['ro', 'ro/in']) chmodSync(w.at(name), 0o700);
    w.write('ro/a.txt', 'changed\n');
    w.remove('ro/in/gone.txt');
    w.write('ro/in/new.txt');
    // The ignored file keeps this folder alive. The snapshot does not know the folder.
    w.write('extra/keep.log');
    w.write('extra/new.txt');
    readOnly(w, 'ro/in', 'ro', 'extra');
    const changed = files(w);

    const planned = await changesNothing(w, () => w.ok(['restore', id, '--dry-run']));
    const { data } = await w.fails(['restore', id], 'restore_incomplete', CHECKOUT_FAILS);
    assert.deepEqual(files(w), changed);
    const result = await w.ok(['restore', id]);
    for (const name of ['written', 'deleted', 'untouched']) assert.deepEqual(result[name], planned[name], name);
    const { extra, 'extra/keep.log': kept, ...rest } = files(w);
    assert.deepEqual(rest, saved);
    assert.equal(extra, 'folder 500');
    for (const before of [result.before, id, data.before]) await w.ok(['restore', before]);
    assert.deepEqual(files(w), changed);
  });

  test('AC8 a new file that was hidden later stays and is reported', async (t) => {
    const w = workspace(t);
    w.write('.gitignore', '*.log\n');
    const { id } = await w.ok(['save']);
    w.write('made.tmp');
    w.write('.gitignore', '*.log\n*.tmp\n');
    const { untouched, deleted } = await w.ok(['restore', id]);
    // It is not in before-restore, so deleting it could not be undone.
    assert.deepEqual({ untouched, deleted }, { untouched: ['made.tmp'], deleted: [] });
    assert.ok(w.has('made.tmp'));
  });

  test('AC8 files of a folder that is not ignored any more are not deleted', async (t) => {
    const w = workspace(t);
    w.write('.gitignore', 'build/\n');
    w.write('build/old.js');
    const { id } = await w.ok(['save']);
    w.write('.gitignore', '');
    const { deleted } = await w.ok(['restore', id]);
    assert.deepEqual(deleted, []);
    assert.equal(w.read('build/old.js'), 'build/old.js\n');
  });

  for (const [name, hide] of Object.entries({
    'hidden by .gitignore': (w) => w.write('.gitignore', 'note.txt\n'),
    'larger than the limit': (w) => w.write('note.txt', Buffer.alloc(1.5 * 2 ** 20, 'x')),
  })) test(`AC8 an edited file that is ${name} comes back from before-restore`, async (t) => {
    const w = workspace(t);
    w.env.SNAP_MAX_FILE_MIB = '1';
    w.write('note.txt');
    const { id } = await w.ok(['save']);
    w.write('note.txt', 'edited\n');
    hide(w);
    const edited = files(w);
    const { before } = await w.ok(['restore', id]);
    assert.equal(w.read('note.txt'), 'note.txt\n');
    await w.ok(['restore', before]);
    assert.deepEqual(files(w), edited);
  });

  test('AC9 a folder with an ignored file in the place of a file blocks', async (t) => {
    const w = workspace(t);
    w.write('.gitignore', '*.log\n');
    w.write('a');
    const { id } = await w.ok(['save']);
    w.remove('a');
    w.write('a/keep.log');
    const { data } = await changesNothing(w, () => w.fails(['restore', id], 'path_blocked'));
    assert.deepEqual(data.paths, ['a/keep.log']);
    w.remove('a/keep.log');
    w.write('a/new.txt');
    const { deleted } = await w.ok(['restore', id]);
    assert.deepEqual(deleted, ['a/new.txt']);
    assert.equal(w.read('a'), 'a\n');
  });

  test('AC9 a folder that became a link does not lead out of the root', async (t) => {
    const w = workspace(t);
    w.write('sub/a.txt');
    w.write('sub/b.txt');
    const { id } = await w.ok(['save']);
    const outside = path.join(w.base, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'a.txt'), 'not yours\n');
    const before = dump(outside, { times: true });
    w.remove('sub');
    symlinkSync(outside, w.at('sub'));
    await w.ok(['restore', id]);
    assert.deepEqual(dump(outside, { times: true }), before);
    assert.equal(w.read('sub/a.txt'), 'sub/a.txt\n');
    assert.equal(lstatSync(w.at('sub')).isDirectory(), true);
  });

  /** A folder outside of the root, with these files in its folder `sub`. */
  function outsideOf(w, mode, names) {
    const outside = path.join(w.base, 'outside');
    mkdirSync(path.join(outside, 'sub'), { recursive: true });
    for (const name of names) writeFileSync(path.join(outside, 'sub', name), 'not yours\n');
    chmodSync(path.join(outside, 'sub'), mode);
    return outside;
  }

  for (const [name, options] of Object.entries({ works: undefined, 'fails half way': CHECKOUT_FAILS })) {
    test(`AC9 a read-only folder behind a new link keeps its permissions when restore ${name}`, NOT_ROOT, async (t) => {
      const w = workspace(t);
      w.write('dir/sub/a.txt');
      const saved = files(w);
      const { id } = await w.ok(['save']);
      const outside = outsideOf(w, 0o500, ['keep.txt']);
      const before = dump(outside);
      w.remove('dir');
      symlinkSync(outside, w.at('dir'));
      if (options) await w.fails(['restore', id], 'restore_incomplete', options);
      else await w.ok(['restore', id]);
      assert.deepEqual(dump(outside), before);
      if (!options) assert.deepEqual(files(w), saved);
    });
  }

  for (const [name, { mode, theirs, ours, skip }] of Object.entries({
    'keeps its permissions': { mode: 0o500, theirs: ['keep.txt'], ours: 'x.txt', ...NOT_ROOT },
    'stays when it is empty': { mode: 0o755, theirs: [], ours: 'x.txt' },
    'keeps the -shm of a database': { mode: 0o755, theirs: ['app.db-shm'], ours: 'app.db' },
  })) test(`AC9 a folder behind a link that comes back ${name}`, { skip }, async (t) => {
    const w = workspace(t);
    const outside = outsideOf(w, 0o755, theirs);
    const before = dump(outside);
    symlinkSync(outside, w.at('dir'));
    const saved = files(w);
    const { id } = await w.ok(['save']);
    unlinkSync(w.at('dir'));
    w.write(`dir/sub/${ours}`);
    for (const folder of ['dir/sub', 'dir']) chmodSync(w.at(folder), mode);
    const changed = files(w);
    const result = await w.ok(['restore', id]);
    assert.deepEqual(dump(outside), before);
    assert.deepEqual(files(w), saved);
    await w.ok(['restore', result.before]);
    assert.deepEqual(dump(outside), before);
    assert.deepEqual(files(w), changed);
  });

  for (const [name, block] of Object.entries({
    'an ignored file': (w) => w.write('sub', 'ignored\n'),
    'a large file': (w) => {
      w.write('.gitignore', '');
      w.write('sub', Buffer.alloc(1.5 * 2 ** 20, 'x'));
    },
    'an ignored link': (w) => symlinkSync('nowhere', w.at('sub')),
  })) test(`AC9 ${name} in the place of a folder is saved first`, async (t) => {
    const w = workspace(t);
    w.env.SNAP_MAX_FILE_MIB = '1';
    w.write('.gitignore', 'sub\n');
    w.write('sub/a.txt');
    w.git(['add', '-f', '.']);
    w.git(['commit', '-q', '-m', 'first']);
    const { id } = await w.ok(['save']);
    w.remove('sub');
    block(w);
    const blocked = files(w);
    const { before, deleted } = await w.ok(['restore', id]);
    assert.equal(w.read('sub/a.txt'), 'sub/a.txt\n');
    assert.deepEqual(deleted, ['sub']);
    await w.ok(['restore', before]);
    assert.deepEqual(files(w), blocked);
  });

  for (const [name, block] of Object.entries({
    'an unreadable file': (w) => w.write('sub', 'x\n', 0o000),
    'a FIFO': (w) => execFileSync('mkfifo', [w.at('sub')]),
    'a nested repository': (w) => {
      w.write('sub/a.txt', 'edited\n');
      w.git(['init', '-q'], w.at('sub'));
    },
  })) test(`AC9 ${name} in the place of a folder blocks`, async (t) => {
    const w = workspace(t);
    w.write('sub/a.txt');
    const { id } = await w.ok(['save']);
    w.remove('sub');
    block(w);
    const kind = lstatSync(w.at('sub'));
    const { data } = await w.fails(['restore', id], 'path_blocked');
    assert.match(data.paths.join(), /^sub\/?$/);
    const after = lstatSync(w.at('sub'));
    assert.deepEqual([after.ino, after.mode, after.mtimeMs], [kind.ino, kind.mode, kind.mtimeMs]);
    if (name === 'a nested repository') assert.equal(w.read('sub/a.txt'), 'edited\n');
    assert.equal((await w.ok(['list'])).snapshots.length, 1);
  });

  for (const end of ['sqlite', 'sqlite3', 'db']) test(`AC10 a .${end} database in WAL mode goes back to the saved rows`, async (t) => {
    const w = workspace(t);
    w.env.SNAP_MAX_FILE_MIB = '1';
    const name = `app.${end}`;
    w.write('.gitignore', `*.${end}*\n`);
    await crashAfterWriting(t, w.at(name), 'v1');
    assert.ok(w.has(`${name}-wal`));
    const { id, sensitive } = await w.ok(['save']);
    assert.equal(sensitive, true);
    assert.deepEqual(w.names(id), ['.gitignore', name, `${name}-wal`]);
    await crashAfterWriting(t, w.at(name), 'v2_bad', { pad: 2 ** 21 });
    assert.ok(statSync(w.at(`${name}-wal`)).size > 2 ** 20);
    const { before } = await w.ok(['restore', id]);
    assert.equal(w.has(`${name}-shm`), false);
    assert.deepEqual(await rows(w, name), ['v1']);
    await w.ok(['restore', before]);
    assert.deepEqual(await rows(w, name), ['v1', 'v2_bad']);
  });

  test('AC10 a -wal that did not exist when it was saved does not stay', async (t) => {
    const w = workspace(t);
    w.write('.gitignore', '*.db*\n');
    await crashAfterWriting(t, w.at('app.db'), 'v1', { mode: 'DELETE' });
    const { id } = await w.ok(['save']);
    await crashAfterWriting(t, w.at('app.db'), 'v2_bad');
    assert.ok(w.has('app.db-wal'));
    await w.ok(['restore', id]);
    assert.equal(w.has('app.db-wal'), false);
    assert.deepEqual(await rows(w, 'app.db'), ['v1']);
  });

  test('AC11 a database that a process has open is not replaced', async (t) => {
    const w = workspace(t);
    w.write('.gitignore', '*.db*\n');
    w.write('a.txt');
    await crashAfterWriting(t, w.at('app.db'), 'v1');
    const { id } = await w.ok(['save']);

    const idle = await background(t, `import fs from 'node:fs'; fs.openSync(process.argv[1]); console.log('ready'); setInterval(() => {}, 1000);`, [w.at('app.db')]);
    w.write('a.txt', 'changed\n');
    await w.ok(['restore', id]);
    assert.equal(w.read('a.txt'), 'a.txt\n');
    await idle.stop();

    const server = await background(t, OPEN_DB, [w.at('app.db'), 'WAL', 'v2_bad']);
    w.write('a.txt', 'changed\n');
    const { data } = await changesNothing(w, () => w.fails(['restore', id], 'db_in_use'));
    assert.deepEqual(data, { files: ['app.db'], pids: [server.pid] });
    const { before } = await w.ok(['restore', id, '--ignore-open-db']);
    assert.deepEqual(await rows(w, 'app.db'), ['v1']);
    await server.stop();
    await w.ok(['restore', before]);
    assert.deepEqual(await rows(w, 'app.db'), ['v1', 'v2_bad']);
    await w.ok(['restore', id]);
    assert.deepEqual(await rows(w, 'app.db'), ['v1']);
  });

  test('AC11 a link in the place of a database is replaced, also when a process has its target open', async (t) => {
    const w = workspace(t);
    w.write('app.db', 'saved\n');
    const { id } = await w.ok(['save']);
    const other = path.join(w.base, 'other.db');
    writeFileSync(other, 'not yours\n');
    await background(t, `import fs from 'node:fs'; fs.openSync(process.argv[1]); console.log('ready'); setInterval(() => {}, 1000);`, [other]);
    for (const target of [path.join(w.base, 'nowhere'), other]) {
      w.remove('app.db');
      symlinkSync(target, w.at('app.db'));
      await w.ok(['restore', id]);
      assert.equal(lstatSync(w.at('app.db')).isFile(), true);
      assert.equal(w.read('app.db'), 'saved\n');
    }
    assert.equal(readFileSync(other, 'utf8'), 'not yours\n');
  });

  test('AC11 an open database behind a link in the middle of the path does not stop restore', async (t) => {
    const w = workspace(t);
    w.write('dir/sub/app.db', 'saved\n');
    const saved = files(w);
    const { id } = await w.ok(['save']);
    const outside = outsideOf(w, 0o755, ['app.db']);
    const before = dump(outside);
    const theirs = path.join(outside, 'sub', 'app.db');
    await background(t, `import fs from 'node:fs'; fs.openSync(process.argv[1]); console.log('ready'); setInterval(() => {}, 1000);`, [theirs]);
    w.remove('dir');
    symlinkSync(outside, w.at('dir'));
    await w.ok(['restore', id]);
    assert.deepEqual(files(w), saved);
    assert.deepEqual(dump(outside), before);
  });

  test('AC11 a database in a folder that nobody can look into any more stops restore', NOT_ROOT, async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    const { id } = await w.ok(['save']);
    w.write('dir/sub/app.db');
    // The folder is closed after its files were listed, and before the databases are checked.
    const { data } = await w.fails(['restore', id], 'db_in_use', {
      deps: `exec: (command, args, options) => {
        if (args.includes('diff-tree')) fs.chmodSync('dir', 0);
        return real(command, args, options);
      }`,
    });
    assert.deepEqual(data, { files: ['dir/sub/app.db'], pids: [] });
    chmodSync(w.at('dir'), 0o755);
    assert.equal(w.read('dir/sub/app.db'), 'dir/sub/app.db\n');
  });

  /** A /proc with one process, 12, that has these files open. */
  function procOf(w, ...targets) {
    const proc = mkdtempSync(path.join(w.base, 'proc-'));
    mkdirSync(path.join(proc, '12', 'fd'), { recursive: true });
    targets.forEach((target, i) => symlinkSync(target, path.join(proc, '12', 'fd', String(i))));
    return proc;
  }

  test('AC11 on Linux a file that is gone is open nowhere', (t) => {
    const w = workspace(t, { repo: false });
    w.write('app.db');
    const [file, gone, below, closed] = ['app.db', 'gone.db', 'app.db/x.db', 'closed'].map((name) => w.at(name));
    assert.deepEqual(openFilesLinux([gone, below], procOf(w, closed, file)), { pids: [], files: [] });
    assert.deepEqual(openFilesLinux([gone, file], procOf(w, closed, file)), { pids: [12], files: [file] });
    assert.deepEqual(openFilesLinux([gone, file], procOf(w, closed)), { pids: [], files: [] });
  });

  test('AC11 on Linux nobody looks through /proc when every file is gone', (t) => {
    const w = workspace(t, { repo: false });
    w.write('app.db');
    const gone = [w.at('gone.db'), w.at('app.db/x.db')];
    const proc = procOf(w, w.at('app.db'));
    // Other tests of this process run at the same time, so nothing may wait before the real function is back.
    const { mock } = t.mock.method(fs, 'readdirSync');
    syncBuiltinESMExports();
    try {
      assert.deepEqual(openFilesLinux(gone, proc), { pids: [], files: [] });
      assert.equal(mock.callCount(), 0);
      assert.deepEqual(openFilesLinux([...gone, w.at('app.db')], proc), { pids: [12], files: [w.at('app.db')] });
      assert.ok(mock.callCount() > 0);
    } finally {
      mock.restore();
      syncBuiltinESMExports();
    }
  });

  test('AC11 on Linux nobody can tell who has a file open that cannot be looked at', NOT_ROOT, (t) => {
    const w = workspace(t, { repo: false });
    w.write('app.db');
    w.write('closed/app.db');
    chmodSync(w.at('closed'), 0o000);
    assert.equal(openFilesLinux([w.at('app.db'), w.at('closed/app.db')], procOf(w, w.at('app.db'))), null);
  });

  /** Changes the database while git reads it, `times` times. A separate writer can pause for longer than one read takes. */
  const changingDb = (times) => ({
    deps: `exec: (command, args, options) => {
      const result = real(command, args, options);
      if (args.includes('--add') && (globalThis.changes = (globalThis.changes ?? 0) + 1) <= ${times}) fs.appendFileSync('app.db', 'x');
      return result;
    }`,
  });

  test('AC12 a database that changes while it is read is read again', async (t) => {
    const w = workspace(t);
    w.write('app.db', 'start');
    for (const times of [1, 3]) {
      const { id, skipped } = await w.ok(['save'], changingDb(times));
      assert.deepEqual(skipped, []);
      assert.equal(w.shadow(['cat-file', 'blob', `refs/snap/${id}:files/app.db`]), w.read('app.db'));
    }
    assert.equal(w.read('app.db'), 'startxxxx');
  });

  test('AC12 a database that keeps changing is skipped as a whole and left alone', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    w.write('app.db', 'start');
    w.write('app.db-journal', 'journal');
    const { id, skipped } = await w.ok(['save'], changingDb(Infinity));
    assert.deepEqual(skipped, [{ path: 'app.db', reason: 'busy_db' }]);
    assert.deepEqual(w.names(id), ['a.txt']);
    w.write('app.db-wal', 'later');
    w.write('a.txt', 'changed\n');
    const kept = () => ['app.db', 'app.db-wal', 'app.db-journal'].map((name) => lstatSync(w.at(name), { bigint: true })).map(({ ino, size, mtimeNs }) => [ino, size, mtimeNs]);
    const before = kept();
    await w.ok(['restore', id]);
    assert.equal(w.read('a.txt'), 'a.txt\n');
    assert.deepEqual(kept(), before);
  });

  test('AC13 a linked worktree has its own store, also from a subfolder', async (t) => {
    const w = workspace(t);
    w.write('sub/a.txt');
    w.commit();
    const linked = path.join(w.base, 'linked');
    w.git(['worktree', 'add', '-q', '-b', 'topic', linked]);
    const main = await w.ok(['save']);
    const cwd = path.join(linked, 'sub');
    const saved = await w.ok(['save'], { cwd });
    assert.equal(main.root, w.root);
    assert.equal(saved.root, linked);
    assert.equal(w.stores().length, 2);
    assert.deepEqual(w.names(saved.id, linked), ['sub/a.txt']);
    writeFileSync(path.join(cwd, 'a.txt'), 'changed\n');
    writeFileSync(path.join(linked, 'new.txt'), 'new\n');
    const { written, deleted } = await w.ok(['restore', saved.id], { cwd });
    assert.deepEqual({ written, deleted }, { written: ['sub/a.txt'], deleted: ['new.txt'] });
    assert.equal(readFileSync(path.join(cwd, 'a.txt'), 'utf8'), 'sub/a.txt\n');
    assert.equal(lstatSync(path.join(linked, '.git')).isFile(), true);
  });

  test('AC14 links come back as links', async (t) => {
    const w = workspace(t);
    w.write('real.txt');
    w.write('folder/in.txt');
    const links = { file: 'real.txt', dir: 'folder', broken: 'nowhere', '.env': '/etc/hosts' };
    for (const [name, target] of Object.entries(links)) symlinkSync(target, w.at(name));
    const saved = files(w);
    const { id } = await w.ok(['save']);
    for (const replace of [() => {}, (name) => w.write(name, 'a file now\n')]) {
      for (const name of Object.keys(links)) {
        unlinkSync(w.at(name));
        replace(name);
      }
      await w.ok(['restore', id]);
      assert.deepEqual(files(w), saved);
    }
  });

  test('AC15 a nested repository is left alone', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    w.write('vendor/lib/code.js');
    w.git(['init', '-q'], w.at('vendor/lib'));
    const { id, skipped } = await w.ok(['save']);
    assert.deepEqual(skipped, [{ path: 'vendor/lib/', reason: 'nested_repo' }]);
    w.write('vendor/lib/code.js', 'changed\n');
    w.write('a.txt', 'changed\n');
    const { untouched } = await w.ok(['restore', id]);
    assert.deepEqual(untouched, ['vendor/lib/']);
    assert.equal(w.read('vendor/lib/code.js'), 'changed\n');
    assert.equal(w.read('a.txt'), 'a.txt\n');
  });

  test('AC16 the same state is one snapshot, also when it is empty', async (t) => {
    const w = workspace(t, { repo: false });
    for (const content of [null, 'a']) {
      if (content) w.write('a.txt', content);
      const first = await w.ok(['save', '--label', 'first'], atTime(Date.parse('2030-01-01T00:00:00Z') + (content ? HOUR : 0)));
      const count = w.refs().split('\n').length;
      const again = await w.ok(['save', '--label', 'second'], atTime(Date.parse('2030-01-01T05:00:00Z')));
      assert.deepEqual([first.created, again.created, again.id], [true, false, first.id]);
      assert.equal(w.refs().split('\n').length, count);
      const [entry] = (await w.ok(['list'])).snapshots;
      assert.equal(entry.label, 'first');
      assert.equal(entry.createdAt, `2030-01-01T0${content ? 1 : 0}:00:00.000Z`);
      assert.equal(entry.seenAt, '2030-01-01T05:00:00.000Z');
    }
    const [{ id }] = (await w.ok(['list'])).snapshots;
    w.write('.gitignore', '*.log\n');
    w.write('b.txt');
    w.remove('a.txt');
    await w.ok(['restore', id]);
    assert.deepEqual(Object.keys(files(w)), ['a.txt']);
  });

  test('AC16 a folder that is gone can be brought back', async (t) => {
    const w = workspace(t, { repo: false });
    w.write('deep/a.txt');
    const saved = files(w);
    const { id } = await w.ok(['save']);
    rmSync(w.root, { recursive: true });
    await w.ok(['restore', id, '--dir', w.root], { cwd: w.base });
    assert.deepEqual(files(w), saved);
  });

  test('AC17 no file name needs care', async (t) => {
    const names = ['-bad.txt', '--new', 'a b.txt', 'line\nbreak.txt', '한글 이름.txt', '[id].tsx', 'i.tsx', ':(top)x', '"quoted"', '*'];
    for (const chosen of [0, 1]) {
      const w = workspace(t);
      const [here, absent] = [names.filter((_, at) => at % 2 === chosen), names.filter((_, at) => at % 2 !== chosen)];
      w.write('fixed.txt');
      for (const name of here) w.write(name);
      const saved = files(w);
      const { id } = await w.ok(['save']);
      for (const name of here) w.remove(name);
      for (const name of absent) w.write(name);
      const { written, deleted } = await w.ok(['restore', id]);
      assert.deepEqual(files(w), saved);
      assert.deepEqual(written, [...here].sort());
      assert.deepEqual(deleted.map((name) => name.normalize('NFC')), [...absent].sort());
    }
    const w = workspace(t);
    w.write('[id].tsx');
    w.write('i.tsx');
    const { id } = await w.ok(['save']);
    w.write('[id].tsx', 'changed\n');
    assert.deepEqual((await w.ok(['restore', id])).written, ['[id].tsx']);
  });

  test('AC17 a new spelling of the same file is not deleted', async (t) => {
    const w = workspace(t, { repo: false });
    w.write('Name.txt');
    const { id } = await w.ok(['save']);
    renameSync(w.at('Name.txt'), w.at('name.txt'));
    await w.ok(['restore', id]);
    assert.equal(w.read('Name.txt'), 'Name.txt\n');
    assert.equal(Object.keys(files(w)).length, 1);
  });

  // --- secrets and cleaning -------------------------------------------------------------------

  test('AC18 the real tmutil excludes SNAP_HOME', { skip: !MAC && 'needs macOS' }, async (t) => {
    const w = workspace(t, { ready: false });
    await w.ok(['save']);
    assert.match(execFileSync('/usr/bin/tmutil', ['isexcluded', w.home], { encoding: 'utf8' }), /^\[Excluded\]/);
    assert.ok(existsSync(path.join(w.home, '.metadata_never_index')));
  });

  test('AC18 tmutil is only used on macOS, and a failure is tried again', async (t) => {
    const w = workspace(t, { ready: false });
    const log = path.join(w.base, 'tmutil.log');
    const withTmutil = (platform, status) => ({
      deps: `platform: '${platform}', exec: (command, args, options) => {
        if (!command.endsWith('tmutil')) return real(command, args, options);
        fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n');
        return { status: ${status}, stdout: Buffer.alloc(0), stderr: 'no' };
      }`,
    });
    const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
    await w.ok(['save'], withTmutil('linux', 0));
    assert.deepEqual(calls(), []);
    const failed = await w.ok(['save'], withTmutil('darwin', 1));
    assert.match(failed.stderr(), /\[backup_exclusion_failed\]\n$/);
    assert.equal((await w.ok(['save'], withTmutil('darwin', 0))).stderr(), '');
    await w.ok(['save'], withTmutil('darwin', 0));
    assert.deepEqual(calls(), Array(2).fill(`addexclusion ${w.home}`));
  });

  test('AC19 SNAP_HOME and the store are private', async (t) => {
    const w = workspace(t);
    w.write('.env', SECRET);
    await w.ok(['save']);
    chmodSync(w.home, 0o755);
    chmodSync(w.store(), 0o755);
    const { snapshots: [{ id }] } = await w.ok(['list']);
    w.write('b.txt');
    await w.ok(['restore', id]);
    w.write('c.txt');
    await w.ok(['save']);
    assert.equal(statSync(w.home).mode & 0o777, 0o700);
    assert.equal(statSync(w.store()).mode & 0o777, 0o700);
    for (const [name, entry] of Object.entries(dump(w.store()))) assert.match(entry, / [0-7]?00$/, name);
  });

  for (const name of ['프로젝트', '-x', '.config']) test(`AC19 gc finds the store of a folder named ${name}`, async (t) => {
    const w = workspace(t, { name });
    w.write('a.txt');
    await w.ok(['save'], atTime(Date.now() - 8 * 24 * HOUR));
    assert.match(w.stores()[0], /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}-[0-9a-f]{16}$/);
    const { stores } = await w.ok(['gc']);
    assert.deepEqual(stores, [{ store: storeName(w.root), expired: 1, kept: 0, removed: true }]);
    assert.deepEqual(w.stores(), []);
  });

  test('AC19 a SNAP_HOME that could be something else is refused', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    const foreign = path.join(w.base, 'foreign');
    mkdirSync(foreign);
    writeFileSync(path.join(foreign, 'thesis.txt'), 'mine\n');
    chmodSync(foreign, 0o755);
    const places = [foreign, w.at('snapshots'), w.base];
    for (const cloud of ['Dropbox', 'Mobile Documents', 'CloudStorage', 'OneDrive - Demo']) {
      mkdirSync(path.join(w.base, cloud));
      places.push(path.join(w.base, cloud, 'snapshots'));
    }
    const before = dump(w.base, { times: true });
    for (const place of places) await w.fails(['save'], 'unsafe_store', { env: { ...w.env, SNAP_HOME: place } });
    await w.fails(['gc'], 'unsafe_store', { env: { ...w.env, SNAP_HOME: foreign } });
    assert.deepEqual(dump(w.base, { times: true }), before);
  });

  test('AC19 the home folder, what is above it and .git are refused', async (t) => {
    const w = workspace(t);
    const env = { ...w.env, HOME: w.at('me') };
    mkdirSync(env.HOME);
    for (const dir of [env.HOME, w.root, '/', w.at('.git')]) await w.fails(['save', '--dir', dir], 'unsafe_root', { env });
    assert.deepEqual(w.stores(), []);
  });

  test('AC20 snapshots expire after 72 hours or 7 days', async (t) => {
    const w = workspace(t);
    const [secret, plain] = [path.join(w.base, 'secret'), path.join(w.base, 'plain')];
    for (const folder of [secret, plain]) mkdirSync(folder);
    writeFileSync(path.join(secret, '.env'), SECRET);
    writeFileSync(path.join(plain, '.env.example'), 'KEY=\n');
    const begin = Date.parse('2030-01-04T09:00:00Z');
    assert.equal((await w.ok(['save', '--dir', secret], atTime(begin))).sensitive, true);
    assert.equal((await w.ok(['save', '--dir', plain], atTime(begin))).sensitive, false);
    const kept = async (hours) => Object.fromEntries((await w.ok(['gc'], atTime(begin + hours * HOUR))).stores.map((entry) => [entry.store.split('-')[0], entry.kept]));
    assert.deepEqual(await kept(72), { plain: 1, secret: 1 });
    assert.deepEqual(await kept(72.1), { plain: 1, secret: 0 });
    assert.deepEqual(await kept(168), { plain: 1 });
    assert.deepEqual(await kept(168.1), { plain: 0 });
  });

  test('AC20 a state seen on Friday and on Monday stays', async (t) => {
    const w = workspace(t);
    w.write('.env', SECRET);
    const friday = Date.parse('2030-01-04T18:00:00Z');
    const { id } = await w.ok(['save'], atTime(friday));
    // The save itself cleans the store, after it has seen the state again.
    assert.equal((await w.ok(['save'], atTime(friday + 80 * HOUR))).id, id);
    assert.deepEqual((await w.ok(['gc'], atTime(friday + 81 * HOUR))).stores[0].kept, 1);
  });

  test('AC20 only the newest 50 stay', async (t) => {
    const w = workspace(t);
    const loop = `let time = Date.parse('2030-01-01T00:00:00Z');
      for (let i = 0; i < 51; i += 1) {
        fs.writeFileSync('a.txt', String(i));
        await main(['save'], { now: () => new Date(time += 1000), stdout: { write() {} } });
      }`;
    const { code, stderr } = await start(process.execPath, ['--input-type=module', '-e', driver('').replace(/process\.exitCode[^]*$/, loop)], { cwd: w.root, env: w.env }).done;
    assert.equal(code, 0, stderr);
    const first = (await w.ok(['list'])).snapshots.map(({ id }) => id);
    assert.equal(first.length, 51);
    const later = atTime(Date.parse('2030-01-01T01:00:00Z'));
    assert.deepEqual((await w.ok(['gc', '--dry-run'], later)).stores, [{ store: storeName(w.root), expired: 1, kept: 50, removed: false }]);
    assert.deepEqual((await w.ok(['gc'], later)).stores, [{ store: storeName(w.root), expired: 1, kept: 50, removed: false }]);
    assert.deepEqual((await w.ok(['list'])).snapshots.map(({ id }) => id), first.slice(0, 50));
  });

  test('AC20 save cleans its own store, and once a day', async (t) => {
    const w = workspace(t);
    const begin = Date.parse('2030-01-01T00:00:00Z');
    const saveAt = async (hours) => {
      w.write('.env', `${SECRET} ${hours}`);
      await w.ok(['save'], atTime(begin + hours * HOUR));
      return (await w.ok(['list'])).snapshots.length;
    };
    assert.equal(await saveAt(0), 1);
    assert.equal(await saveAt(1), 2);
    // Cleaned at 72.5 hours: the first is gone. The second is over its time at 74, but the day is not over yet.
    assert.equal(await saveAt(72.5), 2);
    assert.equal(await saveAt(74), 3);
    assert.equal(await saveAt(97), 3);
    assert.equal(readFileSync(path.join(w.store(), 'gc.stamp'), 'utf8'), '2030-01-05T01:00:00.000Z\n');
  });

  test('AC20 save cleans the other stores, but does not wait for them', async (t) => {
    const w = workspace(t);
    const other = path.join(w.base, 'other');
    mkdirSync(other);
    writeFileSync(path.join(other, '.env'), SECRET);
    w.write('a.txt');
    const begin = Date.parse('2030-01-01T00:00:00Z');
    await w.ok(['save', '--dir', other], atTime(begin));
    const lock = holdLock(w.store(other));
    try {
      const started = performance.now();
      assert.equal((await w.ok(['save'], atTime(begin + 100 * HOUR))).stderr(), '');
      assert.ok(performance.now() - started < 8000);
      assert.equal(w.stores().length, 2);
    } finally {
      lock.release();
    }
    await w.ok(['save'], atTime(begin + 101 * HOUR));
    assert.deepEqual(w.stores(), [storeName(w.root)]);
  });

  test('AC20 a store that cannot be cleaned is a warning', async (t) => {
    const w = workspace(t);
    const other = path.join(w.base, 'other');
    mkdirSync(other);
    const begin = Date.parse('2030-01-01T00:00:00Z');
    await w.ok(['save', '--dir', other], atTime(begin));
    await w.ok(['save'], atTime(begin));
    writeFileSync(path.join(w.store(other), 'git', 'HEAD'), 'broken\n');
    const { stderr } = await w.ok(['save'], atTime(begin + 30 * HOUR));
    assert.match(stderr(), /could not be cleaned: git for-each-ref failed.*\[gc_failed\]\n$/);
  });

  test('AC21 the content of a removed secret is gone', async (t) => {
    const w = workspace(t);
    const secrets = (number) => `KEY=${SECRET}-${number}\n`;
    const has = (number) => {
      const oid = createHash('sha1').update(`blob ${secrets(number).length}\0${secrets(number)}`).digest('hex');
      try {
        w.shadow(['cat-file', '-e', oid]);
        return true;
      } catch {
        return false;
      }
    };
    const begin = Date.parse('2030-01-01T00:00:00Z');
    w.write('.env', secrets(1));
    await w.ok(['save'], atTime(begin));
    w.write('.env', secrets(2));
    await w.ok(['save'], atTime(begin + 48 * HOUR));
    const late = atTime(begin + 73 * HOUR);
    const store = storeName(w.root);
    assert.deepEqual((await changesNothing(w, () => w.ok(['gc', '--dry-run'], late))).stores, [{ store, expired: 1, kept: 1, removed: false }]);
    assert.deepEqual([has(1), has(2)], [true, true]);
    assert.deepEqual((await w.ok(['gc'], late)).stores, [{ store, expired: 1, kept: 1, removed: false }]);
    assert.deepEqual([has(1), has(2)], [false, true]);
    w.fsck();
    await w.ok(['save'], late);

    await w.fails(['gc', '--purge'], 'usage');
    assert.equal(has(2), true);
    assert.deepEqual((await w.ok(['gc', '--purge', '--dir', w.root])).stores, [{ store, expired: 1, kept: 0, removed: true }]);
    assert.deepEqual(w.stores(), []);
    assert.deepEqual((await w.ok(['gc', '--purge', '--dir', w.root])).stores, []);
    // The expired last snapshot takes the store with it too, and the store can start again.
    await w.ok(['save'], atTime(begin));
    assert.deepEqual((await w.ok(['gc', '--dry-run'])).stores, (await w.ok(['gc'], atTime(begin + 73 * HOUR))).stores.map((entry) => ({ ...entry, expired: 0, kept: 1, removed: false })));
    assert.deepEqual(w.stores(), []);
  });

  test('AC22 no command and no error prints a secret', async (t) => {
    // start() checks this for every command in this file; here each one runs next to a secret, for people and as JSON.
    const w = workspace(t);
    w.write('.env', `KEY=${SECRET}\n`);
    w.write('app.db', SECRET);
    w.write('sub/a.txt', SECRET);
    w.commit(SECRET);
    const { id } = await w.ok(['save']);
    const each = async (args, code, options) => {
      const { stdout, stderr } = await w.run(args, options);
      assert.ok(code ? stderr.includes(`[${code}]`) : !stderr, stderr);
      await (code ? w.fails(args, code, options) : w.ok(args, options));
      return stdout;
    };
    w.write('.env', `KEY=${SECRET}-2\n`);
    assert.match(await each(['restore', id, '--dry-run']), /\.env/);
    await each(['restore', id]);
    await each(['save']);
    await each(['list']);
    await each(['gc', '--dry-run']);
    await each(['gc']);
    w.git(['commit', '-q', '--allow-empty', '-m', SECRET]);
    await each(['restore', id], 'git_state_changed');
    w.write('app.db', `${SECRET}-2`);
    const reader = await background(t, `import fs from 'node:fs'; fs.openSync(process.argv[1]); console.log('ready'); setInterval(() => {}, 1000);`, [w.at('app.db')]);
    await each(['restore', id, '--worktree-only'], 'db_in_use');
    await reader.stop();
    w.remove('sub');
    execFileSync('mkfifo', [w.at('sub')]);
    await each(['restore', id, '--worktree-only'], 'path_blocked');
    await each(['restore', NO_ID], 'snapshot_not_found');
    await each(['save', '--dir', '/'], 'unsafe_root');
    writeFileSync(w.at('.git/HEAD'), 'broken\n');
    await each(['save'], 'git_failed');
  });

  // --- hook -----------------------------------------------------------------------------------

  test('AC23 save --hook uses the cwd of the input and stays quiet', async (t) => {
    const w = workspace(t);
    const elsewhere = path.join(w.base, 'elsewhere');
    mkdirSync(elsewhere);
    w.write('sub/a.txt');
    const { code, stdout, stderr } = await w.run(['save', '--hook'], {
      cwd: elsewhere, env: { ...w.env, CLAUDE_PROJECT_DIR: elsewhere }, input: hookInput(w.at('sub')),
    });
    assert.deepEqual({ code, stdout, stderr }, { code: 0, stdout: '', stderr: '' });
    const { snapshots } = await w.ok(['list']);
    assert.deepEqual(snapshots.map(({ label, files: number }) => [label, number]), [['turn', 1]]);
    assert.deepEqual(w.stores(), [storeName(w.root)]);
    for (const line of w.shadow(['cat-file', '--batch-all-objects', '--batch-check=%(objectname) %(objecttype)']).trim().split('\n')) {
      const [oid, type] = line.split(' ');
      assert.doesNotMatch(w.shadow(['cat-file', type, oid]), /PROMPT-TEXT/);
    }
  });

  test('AC23 a hook that fails exits with 1 and says one line', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    const cases = [
      [['save', '--hook'], '{ broken'],
      [['save', '--hook'], 'null'],
      [['save', '--hook'], hookInput(undefined)],
      [['save', '--hook'], hookInput('relative')],
      [['save', '--hook'], hookInput(path.join(w.base, 'missing'))],
      [['save', '--hook', '--wrong'], hookInput(w.root)],
      [['save', '--hook', '--json'], hookInput(w.root)],
      [['save', '--hook', '--dir', w.root], hookInput(w.root)],
      [['wrong', '--hook'], hookInput(w.root)],
    ];
    for (const [args, input] of cases) {
      const { code, stdout, stderr } = await w.run(args, { input });
      assert.deepEqual([code, stdout], [1, ''], `${args.join(' ')} ${input}`);
      assert.match(stderr, /^snap-ctl: [^\n]+ \[(?:usage|invalid_argument)\]\n$/);
      assert.doesNotMatch(stderr, /PROMPT-TEXT/);
    }
    assert.deepEqual(w.stores(), []);
  });

  test('AC24 --skip-worktrees saves the main checkout only', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    w.commit();
    const linked = path.join(w.base, 'linked');
    w.git(['worktree', 'add', '-q', '-b', 'topic', linked]);
    const run = async (cwd) => {
      const { code, stdout, stderr } = await w.run(['save', '--hook', '--skip-worktrees'], { input: hookInput(cwd) });
      assert.deepEqual([code, stdout, stderr], [0, '', '']);
      return w.stores();
    };
    assert.deepEqual(await run(linked), []);
    assert.deepEqual(await run(w.root), [storeName(w.root)]);
    await w.fails(['save', '--skip-worktrees'], 'usage');
  });

  // --- robustness -----------------------------------------------------------------------------

  test('AC26 a save after a killed save needs no help', async (t) => {
    const w = workspace(t);
    for (let number = 0; number < 300; number += 1) w.write(`many/${number}.txt`);
    await w.ok(['save']);
    for (const wait of [40, 60, 80, 100, 120, 150, 180, 220]) {
      for (let number = 0; number < 50; number += 1) w.write(`many/${number}.txt`, `${wait} ${number}`);
      const { child, done } = w.start(['save']);
      await delay(wait);
      child.kill('SIGKILL');
      await done;
      const { id } = await w.ok(['save']);
      assert.equal(w.names(id).length, 300);
      assert.equal(w.shadow(['cat-file', 'blob', `refs/snap/${id}:files/many/7.txt`]), `${wait} 7`);
      assert.deepEqual(readdirSync(path.join(w.store(), 'git')).filter((name) => /^(?:index|restore)\.|\.lock$/.test(name)), []);
    }
    w.fsck();
  });

  test('AC26 what a killed save can leave behind is cleaned up', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    await w.ok(['save']);
    const store = path.join(w.store(), 'git');
    renameSync(path.join(store, 'index'), path.join(store, 'index.99999'));
    for (const name of ['index.99999.lock', 'index.lock', 'HEAD.lock', 'packed-refs.lock', 'config.lock', 'restore.99999']) writeFileSync(path.join(store, name), '');
    w.write('b.txt');
    const { id } = await w.ok(['save']);
    assert.deepEqual(w.names(id), ['a.txt', 'b.txt']);
    assert.deepEqual(readdirSync(store).filter((name) => /^(?:index|restore)\.|\.lock$/.test(name)), []);
    // A store whose creation was cut off starts again.
    rmSync(path.join(store, 'info'), { recursive: true });
    assert.equal((await w.ok(['save'])).created, true);
  });

  test('AC26 what cannot be read is named and the rest is saved', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    w.write('closed.txt', 'x', 0o000);
    w.write('closed/in.txt');
    chmodSync(w.at('closed'), 0o000);
    const { id, skipped, stderr } = await w.ok(['save']);
    assert.deepEqual(skipped, [{ path: 'closed.txt', reason: 'unreadable' }, { path: 'closed/', reason: 'unreadable' }]);
    assert.match(stderr(), /closed\.txt \[unreadable\]\n/);
    assert.deepEqual(w.names(id), ['a.txt']);
    w.write('a.txt', 'changed\n');
    const { untouched, deleted } = await w.ok(['restore', id]);
    assert.deepEqual({ untouched, deleted }, { untouched: ['closed.txt', 'closed/'], deleted: [] });
  });

  test('AC26 a store that stays locked is store_busy, and gc finishes the others', async (t) => {
    const w = workspace(t);
    const other = path.join(w.base, 'other');
    mkdirSync(other);
    w.write('a.txt');
    const { id } = await w.ok(['save']);
    await w.ok(['save', '--dir', other]);
    const lock = holdLock(w.store());
    try {
      const [gc, hook] = await Promise.all([
        w.fails(['gc'], 'store_busy'),
        w.run(['save', '--hook'], { input: hookInput(w.root) }),
        ...[['save'], ['list'], ['restore', id]].map((args) => w.fails(args, 'store_busy')),
      ]);
      assert.equal(gc.data.store, storeName(w.root));
      assert.deepEqual(gc.data.stores.map(({ store }) => store), [storeName(other)]);
      assert.deepEqual([hook.code, hook.stdout], [1, '']);
      assert.match(hook.stderr, /^snap-ctl: [^\n]+ \[store_busy\]\n$/);
    } finally {
      lock.release();
    }
  });

  test('AC27 the repository of the project is never touched', async (t) => {
    const w = workspace(t);
    const foreign = path.join(w.base, 'foreign');
    mkdirSync(foreign);
    w.git(['init', '-q'], foreign);
    w.write('.gitignore', '.env\n');
    w.write('.env', SECRET);
    w.write('a.txt');
    w.write('b.txt');
    w.commit();
    // A stale index is what git would refresh on the way.
    utimesSync(w.at('a.txt'), 1, 1);
    w.git(['config', 'core.fsmonitor', 'true']);
    const before = [dump(w.at('.git'), { times: true }), dump(foreign, { times: true })];
    const env = { ...w.env, GIT_DIR: path.join(foreign, '.git'), GIT_INDEX_FILE: path.join(foreign, '.git', 'other-index'), GIT_WORK_TREE: foreign };
    const { id, root } = await w.ok(['save'], { env });
    assert.equal(root, w.root);
    assert.deepEqual(w.names(id), ['.env', '.gitignore', 'a.txt', 'b.txt']);
    w.write('a.txt', 'changed\n');
    w.write('new.txt');
    await w.ok(['list'], { env });
    await w.ok(['restore', id, '--dry-run'], { env });
    const { written, deleted } = await w.ok(['restore', id], { env });
    assert.deepEqual({ written, deleted }, { written: ['a.txt'], deleted: ['new.txt'] });
    await w.fails(['restore', NO_ID], 'snapshot_not_found', { env });
    await w.ok(['gc'], { env });
    assert.deepEqual([dump(w.at('.git'), { times: true }), dump(foreign, { times: true })], before);
  });

  test('AC28 bytes come back as they were, whatever .gitattributes says', async (t) => {
    const w = workspace(t);
    w.git(['config', 'core.autocrlf', 'true']);
    w.git(['config', 'filter.upper.clean', 'tr a-z A-Z']);
    w.git(['config', 'filter.upper.smudge', 'tr A-Z a-z']);
    w.write('.gitattributes', '*.sh text eol=lf\n*.bat text eol=crlf\n*.up filter=upper\n*.id ident\n*.u16 working-tree-encoding=UTF-16\n');
    const contents = { 'crlf.txt': 'a\r\nb\r\n', 'mixed.sh': 'a\r\nb\n', 'unix.bat': 'a\nb\n', 'x.up': 'MiXed\n', 'x.id': '$Id$\n', 'x.u16': 'plain' };
    for (const [name, content] of Object.entries(contents)) w.write(name, content);
    const saved = files(w);
    const { id } = await w.ok(['save']);
    for (const name of Object.keys(contents)) w.write(name, 'changed');
    const edited = files(w);
    const { before } = await w.ok(['restore', id]);
    assert.deepEqual(files(w), saved);
    await w.ok(['restore', before]);
    assert.deepEqual(files(w), edited);
  });

  test('AC28 a large file is skipped unless git tracks it', async (t) => {
    const w = workspace(t);
    const large = Buffer.alloc(1.5 * 2 ** 20, 'x');
    w.env.SNAP_MAX_FILE_MIB = '1';
    w.write('tracked.bin', large);
    w.commit();
    w.write('loose.bin', large);
    const { id, skipped } = await w.ok(['save']);
    assert.deepEqual(skipped, [{ path: 'loose.bin', reason: 'too_large' }]);
    assert.deepEqual(w.names(id), ['tracked.bin']);
    w.write('tracked.bin', 'small');
    const { untouched } = await w.ok(['restore', id]);
    assert.deepEqual(untouched, ['loose.bin']);
    assert.ok(w.has('loose.bin'));
    assert.equal(statSync(w.at('tracked.bin')).size, large.length);
    for (const value of ['0', '-1', '1.5', 'x']) await w.fails(['save'], 'invalid_argument', { env: { ...w.env, SNAP_MAX_FILE_MIB: value } });
  });

  test('AC29 what goes wrong half way is restore_incomplete', async (t) => {
    const w = workspace(t);
    w.write('a.txt');
    w.write('b.txt');
    const { id } = await w.ok(['save']);
    w.write('a.txt', 'changed\n');
    const changed = files(w);
    const afterCheckout = (action) => ({
      deps: `exec: (command, args, options) => {
        const result = real(command, args, options);
        if (args.includes('checkout-index')) ${action};
        return result;
      }`,
    });
    const wrong = await w.fails(['restore', id], 'restore_incomplete', afterCheckout("fs.appendFileSync('a.txt', 'more')"));
    assert.deepEqual(wrong.data.paths, ['a.txt']);
    const failed = await w.fails(['restore', id], 'restore_incomplete', afterCheckout("return { ...result, status: 1, stderr: 'disk full' }"));
    assert.deepEqual(failed.data.paths, []);
    assert.match(failed.message, /disk full/);
    await w.ok(['restore', wrong.data.before]);
    assert.deepEqual(files(w), changed);
  });

  test('AC29 usage, internal and git errors keep their codes', async (t) => {
    const w = workspace(t);
    for (const args of [[], ['wrong'], ['save', 'extra'], ['list', '--wrong'], ['restore', NO_ID, NO_ID], ['gc', '--dir', w.root], ['save', '--dir', ''],
      ['gc', '--purge', '--dry-run', '--dir', w.root]]) await w.fails(args, 'usage');
    await w.fails(['save', '--dir', path.join(w.base, 'missing')], 'invalid_argument');
    writeFileSync(path.join(w.base, 'file'), '');
    await w.fails(['save', '--dir', path.join(w.base, 'file')], 'invalid_argument');
    await w.fails(['save'], 'internal', { env: { ...w.env, SNAP_HOME: path.join(w.base, 'file', 'home') } });
    writeFileSync(w.at('.git/HEAD'), 'broken\n');
    await w.fails(['save'], 'git_failed');
    // A folder below a broken repository is not taken for a plain folder.
    mkdirSync(w.at('sub'));
    await w.fails(['save', '--dir', w.at('sub')], 'git_failed');
    assert.deepEqual(w.stores(), []);
    const help = await w.run(['--help']);
    assert.deepEqual([help.code, help.stderr], [0, '']);
    assert.match(JSON.parse((await w.run(['--help', '--json'])).stdout).result.usage, /^Usage:/);
  });

  test('AC29 text for people has no control characters and shortens long lists', async (t) => {
    const w = workspace(t, { repo: false });
    w.write('a.txt');
    await w.ok(['save', '--label', 'one\u001b[31m\ntwo\u202e']);
    const { snapshots: [{ id, label }] } = await w.ok(['list']);
    assert.equal(label, 'one [31m two');
    assert.match((await w.run(['list'])).stdout, new RegExp(`^${id} .* 1 file {2}one \\[31m two\\n$`));
    for (let number = 0; number < 25; number += 1) w.write(`new\u001b${number}.txt`);
    const { stdout } = await w.run(['restore', id]);
    assert.match(stdout, /^deleted \(25\):\n(?: {2}new \d+\.txt\n){20} {2}and 5 more\nrestored /);
    assert.match((await w.run(['gc'])).stdout, /^project-[0-9a-f]{16} {2}0 expired, 2 kept\n$/);
  });

  test('AC29 a line break in a name does not make a new line for people', async (t) => {
    const w = workspace(t, { repo: false });
    const { id } = await w.ok(['save']);
    w.write('line\nbreak.txt');
    const { stdout } = await w.run(['restore', id, '--dry-run']);
    assert.equal(stdout, 'deleted (1):\n  line break.txt\nDry run: nothing was changed\n');
    assert.deepEqual((await w.ok(['restore', id, '--dry-run'])).deleted, ['line\nbreak.txt']);
  });

  test('AC4 ids stay in order when the clock goes back', () => {
    const first = nextId(new Date('2030-01-01T00:00:00.000Z'), null);
    assert.match(first, /^20300101T000000000-[0-9a-f]{6}$/);
    assert.match(nextId(new Date('2029-01-01T00:00:00.000Z'), first), /^20300101T000000001-/);
    assert.match(nextId(new Date('2030-01-01T00:00:01.000Z'), first), /^20300101T000001000-/);
  });
});

test('AC29 every error code was seen', () => {
  assert.deepEqual([...seenCodes].sort(), Object.keys(EXITS).sort());
});

// --- guide ------------------------------------------------------------------------------------

const HEADINGS = ['언제 무엇을 쓰나', 'snap-ctl', 'Claude Code 연결', '/rewind와 함께 쓰기', 'APFS 폴더 복제', '되돌릴 수 없는 것', '비밀 값'];

/** Every part of the guide that people rely on. */
const GUIDE_TEXTS = {
  'the PreToolUse warning': '`PreToolUse(Bash)`에 `"onFailure": "block"`으로 연결하지 않는다',
  'stop before a restore': 'DB를 연 프로세스와 dev server를 먼저 멈춘다',
  'stop before the swap': 'dev server, DB, watcher를 멈추고',
  'the .git of a worktree': '`.git`은 원래 저장소를 가리키는 파일',
  'the .git of the main checkout': 'mv "$P/.git" "$P.broken/.git.at-backup" && mv "$P.broken/.git" "$P/.git"',
  'the clone': 'test ! -e "$B" && cp -cRp "$P" "$B"',
  'the rescue branch': 'git branch "$R" HEAD',
  'the base branch': 'git branch "$R-base" "$REF"',
  'the way to HEAD': 'git symbolic-ref HEAD "$REF"',
  'the reset': 'git reset -q --mixed "$SHA"',
  'no backup': '백업이 아니다',
  'the checkpoint of a worker': '규칙 13에 따라 위험한 단계 직전에만',
  'the cleaning delay': '`snap-ctl`을 전혀 실행하지 않으면 지워지지 않는다',
};

function guideProblems(guide, usage) {
  const problems = Object.entries(GUIDE_TEXTS).filter(([, text]) => !guide.includes(text)).map(([name]) => name);
  const headings = [...guide.replace(/^```[^]*?^```/gm, '').matchAll(/^## (.+)$/gm)].map(([, heading]) => heading);
  if (headings.join('\n') !== HEADINGS.join('\n')) problems.push('headings');
  try {
    const { hooks: { UserPromptSubmit: [{ hooks: [hook] }] } } = JSON.parse(/^```json\n([^]*?)^```/m.exec(guide)[1]);
    if (!/snap-ctl" save --hook --skip-worktrees >\/dev\/null$/.test(hook.command)) problems.push('hook command');
    if (hook.type !== 'command' || hook.onFailure !== 'continue' || !(hook.timeout > 10)) problems.push('hook settings');
  } catch {
    problems.push('hook');
  }
  const synopsis = usage.split('\n\n')[0];
  for (const [, command, rest] of guide.matchAll(/snap-ctl"? (save|list|restore|gc)([^`\n|]*)/g)) {
    const known = synopsis.split('\n').filter((line) => line.includes(`snap-ctl ${command} `)).join(' ');
    for (const option of rest.match(/--[a-z-]+/g) ?? []) if (!known.includes(option)) problems.push(`${command} ${option}`);
  }
  for (const [command] of guide.matchAll(/(?<=`|^)snap-ctl [a-z]+/gm)) if (!synopsis.includes(command)) problems.push(command);
  return problems;
}

test('AC33 the guide is complete, and a part that is missing is noticed', () => {
  const guide = readFileSync(path.join(ROOT, 'docs', 'rollback.md'), 'utf8');
  const usage = execFileSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  const check = (text) => guideProblems(text, usage);
  assert.deepEqual(check(guide), []);
  for (const [name, text] of Object.entries(GUIDE_TEXTS)) assert.deepEqual(check(guide.replaceAll(text, '')), [name]);
  for (const heading of HEADINGS) assert.deepEqual(check(guide.replace(`\n## ${heading}\n`, '\n')), ['headings'], heading);
  assert.deepEqual(check(guide.replace('"UserPromptSubmit"', '"PreToolUse"')), ['hook']);
  assert.deepEqual(check(guide.replace('"onFailure": "continue"', '"onFailure": "block"')), ['hook settings']);
  assert.deepEqual(check(guide.replace('save --hook', 'save')), ['hook command']);
  assert.deepEqual(check(guide.replace('--dry-run', '--preview')), ['restore --preview']);
  assert.deepEqual(check(guide.replace('snap-ctl list', 'snap-ctl show')), ['snap-ctl show']);
  for (const [name, pattern] of Object.entries({ ...GUARDS, BANNED_PUNCT })) assert.doesNotMatch(guide, pattern, name);
});

// --- the checkpoint rule of worker-rules ------------------------------------------------------

/** What rule 13 has to say, so that a worker neither overuses snap-ctl nor loses work with it. */
const RULE_TEXTS = {
  'own worktree': 'In a worktree only you edit',
  before: 'before a risky step',
  'on failure': 'instead of undoing it by hand',
  'small edits': 'Not for small edits',
  'read-only': 'never in a read-only task',
  'git state': 'Commit, stage or switch branches only once the step works',
  refused: '`git_state_changed` restored nothing',
  'merge in progress': 'end any merge or rebase',
  branch: 'return to the saved branch, add `--worktree-only`',
  'git status': 'read `git status` before you commit',
  dependencies: 'Reinstall changed `node_modules` after a restore',
  expiry: 'Old snapshots expire',
  fallback: 'No `snap-ctl`, or `save` fails: use plain git',
};
const RULE_COMMANDS = ["snap-ctl save --label '<step>'", 'snap-ctl restore <id>', 'snap-ctl list'];

/** Where rule 13 is incomplete, dangerous or not what `snap-ctl --help` offers. */
function checkpointProblems(skill, usage) {
  const rule = /^13\. \*\*Checkpoints\.\*\* [^]*?(?=^\d+\. |^#|(?![^]))/m.exec(skill)?.[0] ?? '';
  const synopsis = usage.split('\n\n')[0].split('\n');
  const optionsOf = (name) => synopsis.filter((line) => line.includes(`snap-ctl ${name} `)).flatMap((line) => line.match(/--[a-z-]+/g) ?? []);
  const problems = Object.entries(RULE_TEXTS).filter(([, text]) => !rule.includes(text)).map(([name]) => name);
  const commands = [...rule.matchAll(/`(snap-ctl [^`]+)`/g)].map(([, command]) => command);
  if (commands.join('\n') !== RULE_COMMANDS.join('\n')) problems.push('commands');
  for (const command of commands) {
    const [, name] = command.split(' ');
    if (!synopsis.some((line) => line.includes(`snap-ctl ${name} `))) problems.push(`no command ${name}`);
    for (const option of command.match(/--[a-z-]+/g) ?? []) if (!optionsOf(name).includes(option)) problems.push(`no option ${name} ${option}`);
  }
  if (!optionsOf('restore').includes('--worktree-only')) problems.push('no option restore --worktree-only');
  if (/--(?:ignore-open-db|purge|hook)/.test(rule)) problems.push('dangerous option');
  return problems;
}

test('rule 13 of worker-rules agrees with snap-ctl --help, and a part that is missing is noticed', () => {
  const skill = readFileSync(path.join(ROOT, 'skills', 'worker-rules', 'SKILL.md'), 'utf8');
  const usage = execFileSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  const replaced = (text, from, to) => {
    assert.ok(text.includes(from), `nothing to break: ${from}`);
    return text.replace(from, to);
  };
  const inRule = (from, to) => checkpointProblems(replaced(skill, from, to), usage);
  const inUsage = (from) => checkpointProblems(skill, replaced(usage, from, ''));
  assert.deepEqual(checkpointProblems(skill, usage), []);
  assert.equal(EXITS.git_state_changed, 3);
  for (const [name, text] of Object.entries(RULE_TEXTS)) assert.deepEqual(inRule(text, ''), [name]);
  assert.deepEqual(inRule('save --label', 'save --name'), ['commands', 'no option save --name']);
  assert.deepEqual(inRule('snap-ctl list', 'snap-ctl show'), ['commands', 'no command show']);
  assert.deepEqual(inUsage('[--label <text>]'), ['no option save --label']);
  assert.deepEqual(inUsage('[--worktree-only]'), ['no option restore --worktree-only']);
  for (const option of ['--ignore-open-db', '--purge', '--hook']) {
    assert.deepEqual(inRule('add `--worktree-only`', `add \`--worktree-only\` or \`${option}\``), ['dangerous option']);
  }
});

test('rule 13 of worker-rules brings the files back in a linked worktree and leaves commits and staged changes alone', async (t) => {
  const w = workspace(t);
  w.write('.gitignore', '.env\n*.db\n');
  w.write('a.txt', 'old\n');
  w.commit();
  const linked = path.join(w.base, 'linked');
  w.git(['worktree', 'add', '-q', '-b', 'topic', linked]);
  const put = (file, content) => writeFileSync(path.join(linked, file), content);
  const git = (...args) => w.git(args, linked);
  const inFolder = () => dump(linked, { skip: ['.git'] });
  const inGit = () => ({ head: git('rev-parse', 'HEAD'), branch: git('symbolic-ref', 'HEAD'), index: git('ls-files', '--stage') });
  const breakFiles = () => {
    for (const file of ['a.txt', '.env', 'local.db', 'new.txt']) put(file, 'broken\n');
    rmSync(path.join(linked, 'notes.txt'));
  };
  put('.env', 'A=1\n');
  put('local.db', 'rows\n');
  put('notes.txt', 'untracked\n');
  const saved = inFolder();
  const { id } = await w.ok(['save', '--label', 'before the refactor'], { cwd: linked });

  breakFiles();
  await w.ok(['restore', id], { cwd: linked });
  assert.deepEqual(inFolder(), saved);

  breakFiles();
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'half done');
  put('a.txt', 'staged\n');
  git('add', 'a.txt');
  const [failed, state] = [inFolder(), inGit()];
  await w.fails(['restore', id], 'git_state_changed', { cwd: linked });
  assert.deepEqual([inFolder(), inGit()], [failed, state]);
  await w.ok(['restore', id, '--worktree-only'], { cwd: linked });
  assert.deepEqual([inFolder(), inGit()], [saved, state]);
});
