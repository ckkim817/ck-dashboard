// One change at a time on this machine: a change reads an issue, decides and then writes, and Orca has no write that is refused
// when the issue changed in between. Every roadmap-ctl and every dashboard server shares these locks. They are pools of slot-lock with one slot.

import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { readProcesses } from '../bin/slot-lock.mjs';
import { createPool } from './slot-lock.mjs';

const WAIT_MS = 60_000;
const RETRY_MS = 250;

// Taken once, when the process starts. After the machine slept or its clock moved, a new calculation can differ from what `ps` says, and then
// the others would take a server that holds a lock for dead.
const SELF = { pid: process.pid, start: Math.round(Date.now() / 1000 - process.uptime()) };

/** Returns `lockWrites(name)`: it waits for that lock and answers `{ release }`, or `{ holders }` with their pids when the time is over. */
export function createWriteLock({ env = process.env, homedir = os.homedir, waitMs = WAIT_MS } = {}) {
  return async function lockWrites(name) {
    const dir = path.resolve(env.SLOT_LOCK_DIR || path.join(homedir(), '.local', 'state', 'slot-lock'));
    const pool = createPool({ dir, pool: `roadmap-${name}`, size: 1, self: SELF, kill: process.kill, processes: readProcesses });
    const end = performance.now() + waitMs;
    for (;;) {
      const lock = pool.tryAcquire();
      if (lock) return { release: lock.release };
      const left = end - performance.now();
      if (left <= 0) return { holders: pool.holders() };
      await delay(Math.min(RETRY_MS, left));
    }
  };
}
