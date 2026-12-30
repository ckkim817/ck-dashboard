// Runs first in every part that slot.mjs starts (`node --import`).
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { isMainThread } from 'node:worker_threads';

/** A worker thread of the part gets this file too, and it has no stdin of its own. */
if (isMainThread) await begin();

async function begin() {
  // The gate holds the other end of stdin, so this ends however the gate ends, and Playwright ends its browser then.
  process.stdin
    .resume()
    .on('end', () => process.exit(1))
    .unref();

  // Playwright starts a browser in a process group of its own, so slot-lock does not see it. When its part is killed, the pipe between them closes
  // and the browser ends by itself in 0.1 to 0.3 s (never start one with `--remote-debugging-port`). Until then the next part does not begin.
  // shell.mjs gives every browser the argument `--ck-slot=<CK_SLOT>`.
  const mark = `--ck-slot=${process.env.CK_SLOT}`;
  const stop = (text, code) => {
    console.log(`\n${text}`);
    process.exit(code);
  };
  /** The live browsers with this mark, as a word of its own. `ps` is called by its full path, because a part may have no PATH. */
  const left = () => {
    const { error, status, stdout } = spawnSync('/bin/ps', ['-A', '-ww', '-o', 'pid=,stat=,command='], {
      encoding: 'utf8',
      maxBuffer: 2 ** 28,
    });
    if (status !== 0)
      stop(`Nobody can say whether an earlier browser is still there: /bin/ps: ${error?.message ?? `exit code ${status}`}`, 1);
    const rows = stdout.split('\n').map((line) => line.trim().split(/\s+/));
    // `Z` has ended, and `E` on macOS is about to.
    return rows.filter(([, state, ...words]) => words.includes(mark) && !/[EZ]/.test(state)).map(([pid]) => pid);
  };
  for (let tries = 0; mark.startsWith('--ck-slot=browser-'); tries += 1) {
    const pids = left();
    if (pids.length === 0) break;
    if (tries === 50) stop(`The browser of an earlier gate does not end. Look at it and end it: pid ${pids.join(' ')}`, 75);
    await delay(100);
  }
  console.log('');
}
