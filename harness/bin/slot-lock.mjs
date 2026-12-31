#!/usr/bin/env node
// Runs one command while holding a slot of a machine-wide pool.
// stdout belongs to the command; everything slot-lock says goes to stderr, except --help.

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { POOLS, createPool, graceFor, isHeld, parseHeld, parseProcesses } from '../lib/slot-lock.mjs';

const RETRY_MS = 250;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

// Own failures use the numbers of sysexits.h, because test commands use 1, 2 and 3 themselves.
const EXIT = { usage: 64, internal: 70, slotTimeout: 75, notExecutable: 126, notFound: 127 };

const USAGE = `Usage:
  slot-lock --pool <cpu|heavy|browser> [--wait <seconds>] -- <command> [args...]
  slot-lock --help

Waits for a free slot of the pool, runs the command and exits with its code.

  cpu      ${POOLS.cpu} slots, for commands that use several cores: tests, types, lint, build
  heavy    ${POOLS.heavy} slots, for long browser suites and large searches
  browser  ${POOLS.browser} slot, for a step that needs the browser alone

  --wait   seconds to wait for a slot, 0 tries once. Default: 600

Slots are in SLOT_LOCK_DIR, by default ~/.local/state/slot-lock.

Exit codes: the code of the command, 128 + n after signal n, 64 usage error, 70 slot-lock failed,
75 no slot in time (the command did not run), 126 command not executable, 127 command not found`;

const say = (message, code) => process.stderr.write(`slot-lock: ${message} [${code}]\n`);
const nowInSeconds = () => Math.round(Date.now() / 1000);
const exitCodeOf = (signal) => 128 + os.constants.signals[signal];

/** Every process of this machine, or null when `ps` does not answer. */
export function readProcesses() {
  const { status, stdout } = spawnSync('ps', ['-A', '-o', 'pid=,pgid=,stat=,lstart='], {
    env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 5000,
  });
  return status === 0 ? parseProcesses(stdout) : null;
}

/** Splits at the first `--`: what follows belongs to the command, also `--help`. `null` is a usage error. */
function parse(argv) {
  const end = argv.indexOf('--');
  const own = end < 0 ? argv : argv.slice(0, end);
  if (own.includes('--help') || own[0] === '-h') return { help: true };
  const refuse = (message) => {
    say(`${message}; see --help`, 'usage');
    return null;
  };
  let values;
  try {
    ({ values } = parseArgs({ args: own, options: { pool: { type: 'string' }, wait: { type: 'string', default: '600' } }, strict: true }));
  } catch (error) {
    return refuse(error.message);
  }
  if (!Object.hasOwn(POOLS, values.pool ?? '')) return refuse(`--pool must be one of ${Object.keys(POOLS).join(', ')}`);
  if (!/^\d+$/.test(values.wait)) return refuse('--wait must be a whole number of seconds');
  const command = end < 0 ? [] : argv.slice(end + 1);
  if (!command[0]) return refuse('a command is required after --');
  return { pool: values.pool, wait: Number(values.wait), command };
}

/** Follows the three signals from the start, so that none of them can end this process and leave a slot behind. */
function watchSignals() {
  const state = { signal: null, onSignal: () => {}, waiting: new AbortController() };
  const follow = (signal) => {
    if (state.signal) return;
    state.signal = signal;
    state.waiting.abort();
    state.onSignal(signal);
  };
  for (const signal of SIGNALS) process.on(signal, follow);
  state.unwatch = () => { for (const signal of SIGNALS) process.off(signal, follow); };
  return state;
}

/** Tries until there is a slot, the time is over or a signal arrives. */
async function acquire(slots, wait, stop) {
  const end = performance.now() + wait * 1000;
  while (!stop.signal) {
    const lock = slots.tryAcquire();
    if (lock) return lock;
    const left = end - performance.now();
    if (left <= 0) return null;
    await delay(Math.min(RETRY_MS, left), null, { signal: stop.waiting.signal }).catch(() => {});
  }
  return null;
}

/**
 * Runs the command and returns the exit code. `shared` means that an outer slot-lock holds the slot: then the command
 * stays in the group of that one, which also ends what is left of it.
 */
async function run([file, ...args], { env, shared, grace, stop, onStart }) {
  const child = spawn(file, args, { stdio: 'inherit', detached: !shared, env });
  if (child.pid === undefined) {
    const [error] = await new Promise((resolve) => { child.once('error', (...given) => resolve(given)); });
    say(`${file} could not be started: ${error.message}`, 'spawn');
    return error.code === 'ENOENT' ? EXIT.notFound : EXIT.notExecutable;
  }
  const target = shared ? child.pid : -child.pid;
  /** False when nothing is there to get the signal. EPERM is what macOS answers for a group of zombies. */
  const send = (signal) => {
    try {
      return process.kill(target, signal);
    } catch (error) {
      if (['ESRCH', 'EPERM'].includes(error.code)) return false;
      throw error;
    }
  };
  let hardStop = null;
  const end = (signal) => {
    if (hardStop) return;
    hardStop = setTimeout(send, grace, 'SIGKILL');
    send(signal);
  };
  stop.onSignal = end;
  onStart(child.pid);

  const code = await new Promise((resolve) => {
    child.once('exit', (exitCode, signal) => resolve(exitCode ?? exitCodeOf(signal)));
  });
  const stopped = stop.signal;
  if (!shared && send(0)) {
    end('SIGTERM');
    const limit = performance.now() + grace + 1000;
    while (send(0) && performance.now() < limit) await delay(20);
  }
  clearTimeout(hardStop);
  return stopped ? exitCodeOf(stopped) : code;
}

export async function main(argv, { env = process.env, homedir = os.homedir } = {}) {
  // Taken once, before any waiting: this is when the process started, and `ps` must agree with it later.
  const self = { pid: process.pid, start: Math.round(Date.now() / 1000 - process.uptime()) };
  const request = parse(argv);
  if (request === null) return EXIT.usage;
  if (request.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }

  const stop = watchSignals();
  try {
    return await runInSlot(request, { env, homedir, self, stop });
  } finally {
    // Only now is the slot free. Without the handlers a signal ends this process at once.
    stop.unwatch();
  }
}

async function runInSlot({ pool, wait, command }, { env, homedir, self, stop }) {
  const held = parseHeld(env.SLOT_LOCK_HELD);
  let dir;
  let shared;
  let slots;
  let lock = null;
  try {
    const wanted = path.resolve(env.SLOT_LOCK_DIR || path.join(homedir(), '.local', 'state', 'slot-lock'));
    mkdirSync(wanted, { recursive: true, mode: 0o700 });
    dir = realpathSync(wanted);
    shared = isHeld(held, dir, pool);
    slots = createPool({ dir, pool, self, kill: process.kill, processes: readProcesses });
    if (!shared) lock = await acquire(slots, wait, stop);
  } catch (error) {
    say(error.message, 'internal');
    return EXIT.internal;
  }
  if (stop.signal) {
    lock?.release();
    return exitCodeOf(stop.signal);
  }
  if (!shared && !lock) {
    const load = os.loadavg().map((value) => value.toFixed(2)).join(' ');
    say(`no ${pool} slot within ${wait} s, held by pid ${slots.holders().join(', ') || 'none'}; `
      + `loadavg ${load} on ${os.availableParallelism()} cores; the command did not run`, 'slot_timeout');
    return EXIT.slotTimeout;
  }

  // From here on the command counts: a problem with the slot is reported, but never hides the result.
  const keepGoing = (action) => {
    try {
      action();
    } catch (error) {
      say(error.message, 'internal');
    }
  };
  try {
    return await run(command, {
      shared,
      stop,
      grace: graceFor(held),
      env: { ...env, SLOT_LOCK_HELD: JSON.stringify(shared ? held : [...held, [dir, pool]]) },
      onStart: (group) => keepGoing(() => lock?.setGroup(group, nowInSeconds())),
    });
  } finally {
    keepGoing(() => lock?.release());
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
