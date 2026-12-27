// Slots that limit how many heavy commands run at once on this machine, shared by every agent and worktree.
// This module starts no process: `kill` and the process list come in from the caller.
//
//   <dir>/<pool>/<number>/<owner>     a slot in use
//   <dir>/<pool>/new-<owner>/<owner>  the same folder, a moment before it is renamed into place
//
// An owner is an empty file, and its name says everything: <pid>-<start>-<random>, and once the command runs also
// -<group>-<group start>. A rename onto a folder that is not empty fails, so only one process gets a slot. The
// random part makes removing a dead owner safe: a new owner in the same slot always has another name.

import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Slots per pool. Constants, because processes with different limits could not share a slot. */
export const POOLS = { cpu: 3, heavy: 2, browser: 1 };

/** Seconds between a start time from `ps` and one from our own clock that still mean the same process. */
const START_TOLERANCE = 5;
const GRACE_SECONDS = 5;

const OWNER = /^(\d+)-(\d+)-[0-9a-f]+(?:-(\d+)-(\d+))?$/;
const STAGING = 'new-';

// ---------------------------------------------------------------------------------------------
// Which owners are alive
// ---------------------------------------------------------------------------------------------

/**
 * Reads the output of `ps -A -o pid=,pgid=,stat=,lstart=`, taken with LC_ALL=C and TZ=UTC. `lstart` names no time
 * zone, so it is added here. `null` means the output cannot be trusted.
 */
export function parseProcesses(output) {
  const rows = output.trim().split('\n').map((line) => {
    const [pid, pgid, stat, ...start] = line.trim().split(/\s+/);
    return { pid: Number(pid), pgid: Number(pgid), stat, start: Date.parse(`${start.join(' ')} UTC`) / 1000 };
  });
  return rows.every(({ pid, pgid, start }) => pid >= 0 && pgid >= 0 && Number.isFinite(start)) ? rows : null;
}

/** `id` is a pid, or a negative process group. */
function exists(id, kill) {
  try {
    kill(id, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

/**
 * Whether the owner with this file name still uses its slot. A command that outlives its killed slot-lock does.
 * In doubt the answer is yes: a slot that stays taken costs time, a slot taken twice breaks the limit.
 */
export function isAlive(name, { kill, processes }) {
  const match = OWNER.exec(name);
  if (!match) return true;
  const [pid, start, group, groupStart] = match.slice(1).map((value) => (value === undefined ? null : Number(value)));
  if (!exists(pid, kill) && (group === null || !exists(-group, kill))) return false;

  const table = processes();
  if (table === null) return true;
  // A zombie still answers `kill`, but it does nothing any more. `ps` shows it as Z, Z+ and so on.
  const running = table.filter(({ stat }) => !stat.startsWith('Z'));
  const startedAt = (row, seconds) => Math.abs(row.start - seconds) <= START_TOLERANCE;
  if (running.some((row) => row.pid === pid && startedAt(row, start))) return true;
  if (group === null) return false;
  const leader = running.find((row) => row.pid === group);
  return leader ? startedAt(leader, groupStart) : running.some((row) => row.pgid === group);
}

// ---------------------------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------------------------

/** Runs `action`; `undefined` when it fails with one of `codes`, which mean that another process was faster. */
function unless(codes, action) {
  try {
    return action();
  } catch (error) {
    if (codes.includes(error.code)) return undefined;
    throw error;
  }
}

const entriesOf = (folder) => unless(['ENOENT'], () => readdirSync(folder)) ?? [];
const removeFolder = (folder) => unless(['ENOENT', 'ENOTEMPTY', 'EEXIST'], () => rmdirSync(folder));

function removeOwner(folder, name) {
  unless(['ENOENT'], () => unlinkSync(path.join(folder, name)));
  removeFolder(folder);
}

/** `self` is the pid of this process and the second it started, not the second it asks for a slot. */
export function createPool({ dir, pool, size = POOLS[pool], self, kill, processes }) {
  const root = path.join(dir, pool);
  const slotFolders = () => entriesOf(root).filter((entry) => /^\d+$/.test(entry));

  function removeDeadOwners() {
    // Every name is read before the process list, so a live owner is always in that list.
    const slots = slotFolders().map((entry) => ({ folder: path.join(root, entry), names: entriesOf(path.join(root, entry)) }));
    const staged = entriesOf(root).filter((entry) => entry.startsWith(STAGING));
    let table;
    const probe = { kill, processes: () => (table === undefined ? (table = processes()) : table) };
    for (const { folder, names } of slots) {
      for (const name of names) if (!isAlive(name, probe)) removeOwner(folder, name);
      if (!names.length) removeFolder(folder);
    }
    // A staging folder may be empty because its live owner is about to fill it, so only its name counts.
    for (const entry of staged) {
      const name = entry.slice(STAGING.length);
      if (!isAlive(name, probe)) removeOwner(path.join(root, entry), name);
    }
  }

  function take(slot) {
    const owner = `${self.pid}-${self.start}-${randomUUID().replaceAll('-', '')}`;
    const staging = path.join(root, `${STAGING}${owner}`);
    let taken = false;
    try {
      mkdirSync(staging, { mode: 0o700 });
      writeFileSync(path.join(staging, owner), '', { flag: 'wx' });
      taken = unless(['ENOTEMPTY', 'EEXIST', 'ENOENT'], () => {
        renameSync(staging, slot);
        return true;
      }) === true;
    } finally {
      if (!taken) removeOwner(staging, owner);
    }
    if (!taken) return null;

    let name = owner;
    return {
      /** Records the process group of the command, so that the slot stays taken while only the command is left. */
      setGroup(group, start) {
        const next = `${owner}-${group}-${start}`;
        unless(['ENOENT'], () => {
          renameSync(path.join(slot, name), path.join(slot, next));
          name = next;
        });
      },
      release: () => removeOwner(slot, name),
    };
  }

  return {
    /** A slot, or null when all are in use. */
    tryAcquire() {
      mkdirSync(root, { recursive: true, mode: 0o700 });
      removeDeadOwners();
      for (let number = 0; number < size; number += 1) {
        const slot = path.join(root, String(number));
        const lock = entriesOf(slot).length ? null : take(slot);
        if (lock) return lock;
      }
      return null;
    },
    /** Pids of the slot-lock processes that hold a slot. */
    holders: () => slotFolders().flatMap((entry) => entriesOf(path.join(root, entry))).map((name) => name.split('-')[0]),
  };
}

// ---------------------------------------------------------------------------------------------
// slot-lock inside slot-lock
// ---------------------------------------------------------------------------------------------

/** The `[dir, pool]` pairs in SLOT_LOCK_HELD. Anything else counts as none. */
export function parseHeld(value) {
  try {
    const pairs = JSON.parse(value);
    return Array.isArray(pairs) && pairs.every((pair) => Array.isArray(pair) && pair.length === 2) ? pairs : [];
  } catch {
    return [];
  }
}

/** The same pool in another folder is another lock. */
export const isHeld = (held, dir, pool) => held.some(([heldDir, heldPool]) => heldDir === dir && heldPool === pool);

/**
 * Milliseconds between the first signal and SIGKILL. An inner slot-lock gets less, because the SIGKILL of the outer
 * one ends it but not its command, which has a process group of its own.
 */
export const graceFor = (held) => Math.max(1, GRACE_SECONDS - held.length) * 1000;
