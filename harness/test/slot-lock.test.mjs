import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { main, readProcesses } from '../bin/slot-lock.mjs';
import { POOLS, createPool, graceFor, isAlive, isHeld, parseHeld, parseProcesses } from '../lib/slot-lock.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'bin', 'slot-lock.mjs');
const LIB = path.join(ROOT, 'lib', 'slot-lock.mjs');

// No process has this pid: it is above the limit of every system.
const DEAD_PID = 2147483647;

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function tempDir(t) {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'slot-lock-test-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** Everything in the folder except the folders of the pools: slots, staging folders and owners. */
const leftIn = (dir) => readdirSync(dir, { recursive: true }).filter((entry) => entry.includes(path.sep));

async function until(check, message) {
  const end = performance.now() + 20_000;
  while (!check()) {
    assert.ok(performance.now() < end, `timed out: ${message}`);
    await delay(20);
  }
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

/** Starts slot-lock with real processes. SLOT_LOCK_HELD of an outer slot-lock is passed on, as it is in real life. */
function start(t, dir, args, { env = {}, nodeArgs = [] } = {}) {
  const child = spawn(process.execPath, [...nodeArgs, CLI, ...args], { env: { ...process.env, SLOT_LOCK_DIR: dir, ...env } });
  const output = { stdout: '', stderr: '' };
  for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', (chunk) => { output[name] += chunk; });
  child.stdin.on('error', () => {});
  const exited = new Promise((resolve) => { child.once('exit', (code, signal) => resolve(code ?? signal)); });
  const closed = new Promise((resolve) => { child.once('close', (code, signal) => resolve({ code: code ?? signal, ...output })); });
  t.after(async () => {
    child.stdin.end();
    child.kill('SIGTERM');
    await exited;
  });
  return {
    pid: child.pid, output, exited, closed,
    kill: (signal) => child.kill(signal),
    finish: () => child.stdin.end(),
    ready: () => until(() => output.stdout.includes('ready'), `ready, stderr: ${output.stderr}`),
    /** Pids that the command printed as `pid <n>`. */
    pids: () => [...output.stdout.matchAll(/pid (\d+)/g)].map(([, pid]) => Number(pid)),
  };
}

const run = (t, dir, args, options) => start(t, dir, args, options).closed;
const node = (script) => [process.execPath, '-e', script];

/** Runs until its stdin is closed. */
const HOLD = node("console.log('pid', process.pid); console.log('ready'); process.stdin.resume().on('end', () => process.exit(0));");
/** Ignores SIGTERM and never ends by itself. */
const STUBBORN = node("process.on('SIGTERM', () => {}); console.log('pid', process.pid); console.log('ready'); setInterval(() => {}, 1000);");
const nested = (...pools) => pools.flatMap((pool, index) => [...(index ? [process.execPath, CLI] : []), '--pool', pool, '--wait', '0', '--']);

const goneOf = (pids) => until(() => !pids.some(isRunning), `processes ${pids} are gone`);

/** The highest number of holders at the same time, from a log of + and -. */
function peakOf(log) {
  let holders = 0;
  return Math.max(...readFileSync(log, 'utf8').trim().split('\n').map((line) => { holders += line === '+' ? 1 : -1; return holders; }));
}

// ---------------------------------------------------------------------------------------------
// Which owners are alive
// ---------------------------------------------------------------------------------------------

test('an owner is judged by pid, start time, zombie state and the group of its command', async (t) => {
  const failWith = (code) => { throw Object.assign(new Error(code), { code }); };
  const row = (pid, start, stat = 'S', pgid = pid) => ({ pid, pgid, stat, start });
  const only = (...ids) => (id) => (ids.includes(id) ? true : failWith('ESRCH'));
  const never = () => assert.fail('the process list is not needed');
  // [name, kill, process list, alive]
  const cases = {
    'pid is gone': ['10-1000-a', only(), never, false],
    'pid and group are gone': ['10-1000-a-20-1001', only(), never, false],
    'same process': ['10-1000-a', only(10), () => [row(10, 1000)], true],
    'start time within the tolerance': ['10-1000-a', only(10), () => [row(10, 1005)], true],
    'pid was used again later': ['10-1000-a', only(10), () => [row(10, 1006)], false],
    'pid was used by an earlier process': ['10-1000-a', only(10), () => [row(10, 994)], false],
    'EPERM means that it exists': ['10-1000-a', () => failWith('EPERM'), () => [row(10, 1000)], true],
    'EPERM and another start time': ['10-1000-a', () => failWith('EPERM'), () => [row(10, 2000)], false],
    'zombie Z': ['10-1000-a', only(10), () => [row(10, 1000, 'Z')], false],
    'zombie Z+': ['10-1000-a', only(10), () => [row(10, 1000, 'Z+')], false],
    'only the command is left': ['10-1000-a-20-1001', only(-20), () => [row(20, 1001)], true],
    'only a child of the command is left': ['10-1000-a-20-1001', only(-20), () => [row(21, 1002, 'S', 20)], true],
    'the group number was used again': ['10-1000-a-20-1001', only(-20), () => [row(20, 5000)], false],
    'only zombies are left in the group': ['10-1000-a-20-1001', only(-20), () => [row(20, 1001, 'Z'), row(21, 1001, 'Z+', 20)], false],
    'the process list is not available': ['10-1000-a', only(10), () => null, true],
    'a name that nobody can read': ['.DS_Store', never, never, true],
  };
  for (const [name, [owner, kill, processes, alive]] of Object.entries(cases)) {
    await t.test(name, () => assert.equal(isAlive(owner, { kill, processes }), alive));
  }
  assert.throws(() => isAlive('10-1000-a', { kill: () => failWith('EINVAL'), processes: never }), { code: 'EINVAL' });
});

test('start times from ps are read as UTC in every time zone', async (t) => {
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  for (const TZ of ['UTC', 'Asia/Seoul', 'America/New_York']) {
    process.env.TZ = TZ;
    assert.deepEqual(parseProcesses('   10     9 Ss   Sun Dec 27 10:23:06 2026    \n 11 9 Z+ Fri Jan  1 00:00:00 2027\n'), [
      { pid: 10, pgid: 9, stat: 'Ss', start: Date.UTC(2026, 11, 27, 10, 23, 6) / 1000 },
      { pid: 11, pgid: 9, stat: 'Z+', start: Date.UTC(2027, 0, 1) / 1000 },
    ], TZ);
    const self = readProcesses().find(({ pid }) => pid === process.pid);
    assert.ok(Math.abs(self.start - (Date.now() / 1000 - process.uptime())) <= 5, TZ);
  }
});

test('output that is not a process list is not trusted', () => {
  for (const output of ['', 'ps: illegal option\n', '10 10 S not a date\n']) assert.equal(parseProcesses(output), null, output);
});

// ---------------------------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------------------------

/** A pool in which every pid except DEAD_PID is alive. */
const poolIn = (dir, options = {}) => createPool({
  dir, pool: 'cpu', self: { pid: process.pid, start: 1000 }, kill: process.kill, processes: () => null, ...options,
});

test('a pool gives out its slots, takes them back and removes dead owners', (t) => {
  const dir = tempDir(t);
  const pool = poolIn(dir);
  const locks = [pool.tryAcquire(), pool.tryAcquire(), pool.tryAcquire()];
  assert.ok(locks.every(Boolean));
  assert.equal(pool.tryAcquire(), null);
  assert.deepEqual(pool.holders(), Array(3).fill(String(process.pid)));

  locks[1].setGroup(DEAD_PID, 1001);
  assert.match(readdirSync(path.join(dir, 'cpu', '1'))[0], new RegExp(`^${process.pid}-1000-[0-9a-f]{32}-${DEAD_PID}-1001$`));
  locks[1].release();
  locks[1].release();
  assert.deepEqual(readdirSync(path.join(dir, 'cpu')).sort(), ['0', '2']);
  locks[0].release();
  locks[2].release();

  const dead = `${DEAD_PID}-1000-ab`;
  for (const folder of ['0', '1', '2', `new-${dead}`]) {
    mkdirSync(path.join(dir, 'cpu', folder));
    writeFileSync(path.join(dir, 'cpu', folder, dead), '');
  }
  mkdirSync(path.join(dir, 'cpu', `new-${DEAD_PID}-1000-cd`));
  pool.tryAcquire().release();
  assert.deepEqual(leftIn(dir), []);
});

test('an old handle never frees the slot of the next owner', (t) => {
  const dir = tempDir(t);
  const pool = poolIn(dir, { pool: 'browser' });
  const old = pool.tryAcquire();
  rmSync(path.join(dir, 'browser', '0'), { recursive: true });
  old.setGroup(5, 1000);
  const next = pool.tryAcquire();
  old.release();
  assert.equal(pool.holders().length, 1);
  assert.equal(pool.tryAcquire(), null);
  next.release();
  assert.deepEqual(leftIn(dir), []);
});

test('the staging folder of a live process stays, even while it is empty', (t) => {
  const dir = tempDir(t);
  const staging = path.join(dir, 'cpu', `new-${process.pid}-1000-ab`);
  mkdirSync(staging, { recursive: true });
  poolIn(dir).tryAcquire().release();
  assert.ok(existsSync(staging));
});

test('an owner that appears while the process list is read is not taken for dead', (t) => {
  const dir = tempDir(t);
  const owner = (slot, name) => {
    mkdirSync(path.join(dir, 'cpu', slot), { recursive: true });
    writeFileSync(path.join(dir, 'cpu', slot, name), '');
  };
  owner('0', `${process.pid}-1-ab`);
  const lock = poolIn(dir, { processes: () => { owner('1', `${process.ppid}-1000-cd`); return []; } }).tryAcquire();
  assert.deepEqual(readdirSync(path.join(dir, 'cpu', '1')), [`${process.ppid}-1000-cd`]);
  lock.release();
});

test('six processes never break the limit while they clean up after dead owners', async (t) => {
  // Every second round ends like a crash: the slot stays behind with an owner that is dead.
  const contender = `
    import { appendFileSync, readdirSync, renameSync } from 'node:fs';
    import { createPool } from ${JSON.stringify(LIB)};
    const [dir, log, size] = process.argv.slice(1);
    const pool = createPool({ dir, pool: 'cpu', size: Number(size), self: { pid: process.pid, start: 1 }, kill: process.kill, processes: () => null });
    for (let round = 0; round < 120; round += 1) {
      let lock;
      while (!(lock = pool.tryAcquire()));
      const slot = readdirSync(dir + '/cpu').map((folder) => dir + '/cpu/' + folder)
        .find((folder) => /\\d$/.test(folder) && !folder.includes('new-') && own(folder));
      appendFileSync(log, '+\\n');
      const end = performance.now() + 0.3;
      while (performance.now() < end);
      appendFileSync(log, '-\\n');
      if (round % 2) lock.release();
      else renameSync(slot + '/' + own(slot), slot + '/${DEAD_PID}-1-' + round.toString(16));
    }
    function own(folder) {
      try { return readdirSync(folder).find((name) => name.startsWith(process.pid + '-')); } catch { return undefined; }
    }`;
  for (const size of [1, 3]) {
    const dir = tempDir(t);
    const log = path.join(tempDir(t), 'log');
    const codes = await Promise.all(Array.from({ length: 6 }, () => new Promise((resolve) => {
      spawn(process.execPath, ['--input-type=module', '-e', contender, dir, log, String(size)], { stdio: ['ignore', 'inherit', 'inherit'] })
        .once('exit', resolve);
    })));
    assert.deepEqual(codes, Array(6).fill(0));
    assert.equal(readFileSync(log, 'utf8').length, 6 * 120 * 4);
    assert.ok(peakOf(log) <= size, `${peakOf(log)} holders of ${size}`);
    poolIn(dir, { size }).tryAcquire().release();
    assert.deepEqual(leftIn(dir), []);
  }
});

test('six slot-lock processes fill each pool exactly', { concurrency: true }, async (t) => {
  assert.deepEqual(POOLS, { cpu: 3, heavy: 2, browser: 1 });
  await Promise.all(Object.entries(POOLS).map(([pool, size]) => t.test(pool, async (t2) => {
    const dir = tempDir(t2);
    const log = path.join(tempDir(t2), 'log');
    writeFileSync(log, '');
    // Holds its slot until the pool was full once, and a little longer, so that one process too many would show.
    const job = node(`const fs = require('node:fs'); const log = ${JSON.stringify(log)};
      fs.appendFileSync(log, '+\\n');
      const timer = setInterval(() => {
        if (fs.readFileSync(log, 'utf8').split('+').length <= ${size}) return;
        clearInterval(timer);
        setTimeout(() => fs.appendFileSync(log, '-\\n'), 200);
      }, 20);`);
    const results = await Promise.all(Array.from({ length: 6 }, () => run(t2, dir, ['--pool', pool, '--', ...job])));
    assert.deepEqual(results.map(({ code, stderr }) => [code, stderr]), Array(6).fill([0, '']));
    assert.equal(peakOf(log), size);
    assert.deepEqual(leftIn(dir), []);
  })));
});

// ---------------------------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------------------------

test('exit codes', { concurrency: true }, async (t) => {
  const file = path.join(tempDir(t), 'not-executable');
  writeFileSync(file, 'text\n');
  const cpu = ['--pool', 'cpu', '--'];
  // [arguments, exit code, stderr]
  const cases = {
    success: [[...cpu, ...node('')], 0, /^$/],
    'code of the command': [[...cpu, ...node('process.exit(7)')], 7, /^$/],
    'command killed by SIGKILL': [[...cpu, ...node("process.kill(process.pid, 'SIGKILL')")], 137, /^$/],
    'command not found': [[...cpu, 'no-such-command-here'], 127, /\[spawn\]\n$/],
    'command not executable': [[...cpu, file], 126, /\[spawn\]\n$/],
    'no arguments': [[], 64, /\[usage\]\n$/],
    'unknown pool': [['--pool', 'gpu', '--', 'true'], 64, /cpu, heavy, browser.*\[usage\]\n$/],
    'inherited name as pool': [['--pool', 'constructor', '--', 'true'], 64, /\[usage\]\n$/],
    'wrong wait': [['--pool', 'cpu', '--wait', '1.5', '--', 'true'], 64, /\[usage\]\n$/],
    'unknown option': [['--pool', 'cpu', '--force', '--', 'true'], 64, /\[usage\]\n$/],
    'no command': [cpu, 64, /\[usage\]\n$/],
    'no --': [['--pool', 'cpu'], 64, /\[usage\]\n$/],
  };
  await Promise.all(Object.entries(cases).map(([name, [args, code, stderr]]) => t.test(name, async (t2) => {
    const dir = tempDir(t2);
    const result = await run(t2, dir, args);
    assert.deepEqual([result.code, result.stdout], [code, '']);
    assert.match(result.stderr, stderr);
    assert.deepEqual(leftIn(dir), []);
  })));
  await t.test('a folder that cannot be written', async (t2) => {
    const marker = path.join(tempDir(t2), 'ran');
    const result = await run(t2, path.join(file, 'slots'), [...cpu, 'touch', marker]);
    assert.deepEqual([result.code, existsSync(marker)], [70, false]);
    assert.match(result.stderr, /\[internal\]\n$/);
  });
});

test('--help belongs to slot-lock only before the first --', async (t) => {
  const dir = tempDir(t);
  const own = await run(t, dir, ['--help']);
  assert.deepEqual([own.code, own.stderr], [0, '']);
  assert.match(own.stdout, /^Usage:\n {2}slot-lock --pool/);
  const other = await run(t, dir, ['--pool', 'cpu', '--', process.execPath, '--help']);
  assert.equal(other.code, 0);
  assert.match(other.stdout, /^Usage: node /);
});

test('without SLOT_LOCK_DIR the slots are below the home folder', async (t) => {
  const home = tempDir(t);
  const { SLOT_LOCK_HELD, ...env } = process.env;
  delete env.SLOT_LOCK_DIR;
  assert.equal(await main(['--pool', 'cpu', '--', 'true'], { env, homedir: () => home }), 0);
  assert.deepEqual(readdirSync(path.join(home, '.local', 'state', 'slot-lock')), ['cpu']);
});

test('what the command leaves running is ended before the slot is free', async (t) => {
  const dir = tempDir(t);
  const command = start(t, dir, ['--pool', 'cpu', '--', 'sh', '-c', 'sleep 600 >/dev/null 2>&1 & echo "pid $!"; exit 3']);
  assert.equal(await command.exited, 3);
  await command.closed;
  assert.equal(command.pids().length, 1);
  await goneOf(command.pids());
  assert.deepEqual(leftIn(dir), []);
});

// ---------------------------------------------------------------------------------------------
// Waiting
// ---------------------------------------------------------------------------------------------

test('no slot in time is exit 75, and the command does not run', async (t) => {
  const dir = tempDir(t);
  const holder = start(t, dir, ['--pool', 'browser', '--', ...HOLD]);
  await holder.ready();
  const marker = path.join(tempDir(t), 'ran');
  for (const wait of ['0', '1']) {
    const { code, stdout, stderr } = await run(t, dir, ['--pool', 'browser', '--wait', wait, '--', 'touch', marker]);
    assert.deepEqual([code, stdout, existsSync(marker)], [75, '', false]);
    assert.match(stderr, new RegExp(
      `^slot-lock: no browser slot within ${wait} s, held by pid ${holder.pid}; loadavg \\d+\\.\\d\\d \\d+\\.\\d\\d \\d+\\.\\d\\d on \\d+ cores; .*\\[slot_timeout\\]\\n$`));
  }
  assert.equal((await run(t, dir, ['--pool', 'cpu', '--wait', '0', '--', 'true'])).code, 0, 'pools do not share slots');
  holder.finish();
  assert.equal((await holder.closed).code, 0);
  assert.deepEqual(leftIn(dir), []);
});

test('slow cases', { concurrency: true }, async (t) => {
  await Promise.all([
    t.test('a process that waited for more than 5 seconds keeps its slot', async (t2) => {
      const dir = tempDir(t2);
      const env = { TZ: 'Asia/Seoul' };
      const holder = start(t2, dir, ['--pool', 'browser', '--', ...HOLD], { env });
      await holder.ready();
      const waiter = start(t2, dir, ['--pool', 'browser', '--', ...HOLD], { env });
      await delay(6500);
      assert.equal(waiter.output.stdout, '');
      holder.finish();
      await waiter.ready();
      const [owner] = readdirSync(path.join(dir, 'browser', '0'));
      const [pid, started] = owner.split('-').map(Number);
      assert.equal(pid, waiter.pid);
      assert.ok(Math.abs(readProcesses().find((row) => row.pid === pid).start - started) <= 5);
      for (let i = 0; i < 3; i += 1) {
        assert.equal((await run(t2, dir, ['--pool', 'browser', '--wait', '0', '--', 'true'], { env })).code, 75);
      }
      waiter.finish();
      assert.equal((await waiter.closed).code, 0);
      assert.deepEqual(leftIn(dir), []);
    }),

    // [pools, the command, seconds before SIGKILL at the innermost slot-lock]
    ...[[['browser'], 5], [['browser', 'browser'], 4], [['cpu', 'browser', 'cpu'], 3]].map(([pools, seconds]) => (
      t.test(`a command in ${pools.join(' > ')} that ignores SIGTERM is killed`, async (t2) => {
        const dir = tempDir(t2);
        const outer = start(t2, dir, [...nested(...pools), ...STUBBORN], { env: { SLOT_LOCK_HELD: '' } });
        await outer.ready();
        const begin = performance.now();
        outer.kill('SIGTERM');
        await delay(500);
        outer.kill('SIGINT'); // ignored, because the command is being ended already
        assert.equal(await outer.exited, 143);
        assert.ok(performance.now() - begin > seconds * 1000 - 100, 'the command had its time to end');
        await goneOf(outer.pids());
        assert.deepEqual(leftIn(dir), []);
      })
    )),
  ]);
});

// ---------------------------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------------------------

test('main() takes its signal handlers away again, however it ends', async (t) => {
  const dir = tempDir(t);
  const { SLOT_LOCK_HELD, ...env } = { ...process.env, SLOT_LOCK_DIR: dir };
  const file = path.join(tempDir(t), 'file');
  writeFileSync(file, '');
  const self = { pid: process.pid, start: Math.round(Date.now() / 1000 - process.uptime()) };
  const lock = createPool({ dir, pool: 'browser', self, kill: process.kill, processes: readProcesses }).tryAcquire();
  t.after(() => lock.release());
  const handlers = () => ['SIGINT', 'SIGTERM', 'SIGHUP'].map((signal) => process.listeners(signal));
  const other = () => {};
  process.on('SIGTERM', other);
  t.after(() => process.off('SIGTERM', other));
  const before = handlers();
  for (const [code, args, more] of [
    [0, ['--pool', 'cpu', '--', 'true']],
    [127, ['--pool', 'cpu', '--', 'no-such-command-here']],
    [126, ['--pool', 'cpu', '--', file]],
    [75, ['--pool', 'browser', '--wait', '0', '--', 'true']],
    [70, ['--pool', 'cpu', '--', 'true'], { SLOT_LOCK_DIR: path.join(file, 'slots') }],
  ]) {
    assert.equal(await main(args, { env: { ...env, ...more } }), code);
    assert.deepEqual(handlers(), before, `exit ${code}`);
  }
});

test('a process that has called main() 11 times has no warning and still ends with SIGTERM', async (t) => {
  const script = `import { main } from ${JSON.stringify(pathToFileURL(CLI).href)};
    for (let i = 0; i < 11; i += 1) if (await main(['--pool', 'cpu', '--', 'true']) !== 0) process.exit(9);
    setTimeout(() => process.exit(8), 5000);
    process.kill(process.pid, 'SIGTERM');`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, SLOT_LOCK_DIR: tempDir(t) }, stdio: ['ignore', 'inherit', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const ended = await new Promise((resolve) => { child.once('close', (code, signal) => resolve(code ?? signal)); });
  assert.deepEqual([ended, stderr], ['SIGTERM', '']);
});

test('a signal ends the command with its children and frees the slot', { concurrency: true }, async (t) => {
  await Promise.all(Object.entries({ SIGINT: 130, SIGTERM: 143, SIGHUP: 129 }).map(([signal, code]) => t.test(signal, async (t2) => {
    const dir = tempDir(t2);
    const script = `const child = require('node:child_process').spawn('sleep', ['600'], { stdio: 'ignore' });
      console.log('pid', process.pid); console.log('pid', child.pid); console.log('ready'); setInterval(() => {}, 1000);`;
    const command = start(t2, dir, ['--pool', 'browser', '--', ...node(script)]);
    await command.ready();
    assert.ok(command.pids().length === 2 && command.pids().every(isRunning));
    command.kill(signal);
    assert.equal(await command.exited, code);
    await goneOf(command.pids());
    assert.deepEqual(leftIn(dir), []);
  })));
});

test('a signal ends a slot-lock that waits, and its command never runs', async (t) => {
  const dir = tempDir(t);
  const holder = start(t, dir, ['--pool', 'browser', '--', ...HOLD]);
  await holder.ready();
  // Tells when the last of the three signal handlers is in place.
  const announce = "process.on('newListener', (name) => { if (name === 'SIGHUP') setImmediate(() => console.log('ready')); });";
  const marker = path.join(tempDir(t), 'ran');
  const waiter = start(t, dir, ['--pool', 'browser', '--', 'touch', marker],
    { nodeArgs: ['--import', `data:text/javascript,${encodeURIComponent(announce)}`] });
  await waiter.ready();
  waiter.kill('SIGTERM');
  assert.deepEqual([(await waiter.closed).code, existsSync(marker)], [143, false]);
  holder.finish();
  await holder.closed;
  assert.deepEqual(leftIn(dir), []);
});

test('the slot of a killed slot-lock stays taken until its command ends', { concurrency: true }, async (t) => {
  await Promise.all([['browser'], ['browser', 'browser']].map((pools) => t.test(pools.join(' > '), async (t2) => {
    const dir = tempDir(t2);
    const killed = start(t2, dir, [...nested(...pools), ...STUBBORN], { env: { SLOT_LOCK_HELD: '' } });
    await killed.ready();
    const [command] = killed.pids();
    t2.after(() => isRunning(command) && process.kill(command, 'SIGKILL'));
    killed.kill('SIGKILL');
    assert.equal(await killed.exited, 'SIGKILL');
    const next = (wait) => run(t2, dir, ['--pool', 'browser', '--wait', wait, '--', 'true']);
    assert.equal((await next('0')).code, 75);
    assert.ok(isRunning(command));
    process.kill(command, 'SIGKILL');
    assert.equal((await next('20')).code, 0);
    assert.deepEqual(leftIn(dir), []);
  })));
});

// ---------------------------------------------------------------------------------------------
// slot-lock inside slot-lock
// ---------------------------------------------------------------------------------------------

test('a pool that is already held is not taken again', async (t) => {
  for (const pools of [['browser', 'browser'], ['cpu', 'browser', 'cpu']]) {
    const dir = tempDir(t);
    const { code, stdout, stderr } = await run(t, dir,
      [...nested(...pools), ...node('console.log(process.env.SLOT_LOCK_HELD); process.exit(5)')], { env: { SLOT_LOCK_HELD: '' } });
    assert.deepEqual([code, stderr], [5, '']);
    assert.deepEqual(JSON.parse(stdout), [...new Set(pools)].map((pool) => [dir, pool]));
    assert.deepEqual(leftIn(dir), []);
  }
});

test('the same pool in another folder is another lock', async (t) => {
  const [outer, inner] = [tempDir(t), tempDir(t)];
  const holder = start(t, inner, ['--pool', 'browser', '--', ...HOLD]);
  await holder.ready();
  const command = ['--pool', 'browser', '--', 'env', `SLOT_LOCK_DIR=${inner}`, process.execPath, CLI, ...nested('browser'), 'true'];
  assert.equal((await run(t, outer, command)).code, 75);
  holder.finish();
  await holder.closed;
  assert.equal((await run(t, outer, command)).code, 0);
  assert.deepEqual([leftIn(outer), leftIn(inner)], [[], []]);
});

test('SLOT_LOCK_HELD is a list of folder and pool, and anything else is none', () => {
  const held = [['/a', 'cpu'], ['/b', 'browser']];
  assert.deepEqual(parseHeld(JSON.stringify(held)), held);
  for (const value of [undefined, '', 'cpu', 'null', '{}', '["cpu"]', '[["/a"]]']) assert.deepEqual(parseHeld(value), [], value);
  assert.deepEqual([isHeld(held, '/a', 'cpu'), isHeld(held, '/b', 'cpu'), isHeld(held, '/a', 'browser')], [true, false, false]);
  assert.deepEqual([0, 1, 2, 9].map((count) => graceFor(Array(count))), [5000, 4000, 3000, 1000]);
});
