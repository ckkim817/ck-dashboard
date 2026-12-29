// Runs a part of the gate while it holds a slot of this machine. The lock is harness/bin/slot-lock.mjs, web/ has none of its own.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { availableParallelism, homedir, loadavg } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [SLOT_LOCK, PART] = ['../../harness/bin/slot-lock.mjs', 'part.mjs'].map((file) => fileURLToPath(new URL(file, import.meta.url)));
/** Nothing is known about the code: there was no slot, or not enough time. Neither passed nor failed. */
export const TOO_BUSY = 75;

/**
 * The folder of the slots, by the rule of `slot-lock --help`, and a mark that only the gates with this folder have. Its real name is what counts:
 * a link to it or another home folder may lead to the same slots. As a hash no mark is the beginning of another one.
 */
const slotsHere = () => {
  const folder = path.resolve(process.env.SLOT_LOCK_DIR || path.join(homedir(), '.local/state/slot-lock'));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return { folder, mark: createHash('sha256').update(realpathSync.native(folder)).digest('hex').slice(0, 16) };
};

/**
 * `browser` is for what opens a browser, `cpu` for the rest, `heavy` for what takes minutes. A part takes one pool and never waits for another one,
 * so no two gates can wait for each other. `env` is all that the part gets. slot-lock gets the environment of the gate and the folder that the mark
 * is made of: with the empty HOME of a part every gate would have slots of its own.
 */
export async function inSlot(pool, file, args = [], { env = {}, cwd = '.', wait = 600, limit = 300 } = {}) {
  const { folder, mark } = slotsHere();
  const all = { ...env, CK_SLOT: `${pool}-${mark}` };
  const part = [
    '/usr/bin/env',
    '-i',
    ...Object.entries(all).map(([name, value]) => `${name}=${value}`),
    process.execPath,
    '--import',
    PART,
    file,
  ];
  const child = spawn(process.execPath, [SLOT_LOCK, '--pool', pool, '--wait', String(wait), '--', ...part, ...args], {
    cwd,
    env: { ...process.env, SLOT_LOCK_DIR: folder },
  });
  let [text, timer, isLate] = ['', null, false];
  const stop = () => {
    isLate = true;
    child.stdin.destroy();
    // slot-lock passes it on, and kills what is left after 5 s.
    child.kill();
  };
  child.stdout.setEncoding('utf8').on('data', (some) => {
    // part.mjs writes an empty line first: the part has its slot and begins.
    text += timer === null ? some.slice(1) : some;
    timer ??= setTimeout(stop, limit * 1000);
  });
  child.stderr.setEncoding('utf8').on('data', (some) => (text += some));
  // A part that has lost its slot-lock is still writing until it has ended, so this waits for it as well.
  const code = await new Promise((resolve) => child.once('close', (number) => resolve(number ?? 1)));
  clearTimeout(timer);
  if (!isLate) return { code, text };
  const load = loadavg().map((value) => value.toFixed(2));
  return { code: TOO_BUSY, text: `${text}not ready after ${limit} s; loadavg ${load.join(' ')} on ${availableParallelism()} cores\n` };
}
