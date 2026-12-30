// Every feature at once, the world that the explorer cannot finish.
// node web/check/walk.mjs [--ms 10000] [--seed 1] [--core <file>]: walks at random until the time is up. On a busy computer it goes on until it has its minimum.
// The limit is three times the time, counted in what this process has worked itself: other programs may make the walk longer, but not wrong. With too few steps even then there is no result: exit 75, not 1 and not 0. The last line is the verdict.
import * as fc from 'fast-check';
import { parseArgs } from 'node:util';
import { BusyError, exitOf } from '../scripts/busy.mjs';
import { walk } from './explore.ts';
export const ALL = {
  parts: ['hover', 'meta', 'issue', 'roadmap'],
  scopes: ['A', 'T', 'P', 'EMPTY', 'OTHER', 'BARE', 'SAMPLE'],
  history: 3,
  waiting: 2,
  texts: ['A  a ', 'two'],
  made: 1,
  late: true,
  gone: true,
  again: true,
  pause: true,
  rival: true,
};
export const MIN_STEPS = 200_000;
const worked = () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}; // ms
/** Resolves with the number of walks and steps. Rejects with the shortest walk that breaks a rule, or when the time was not enough to walk far enough. */
export async function stroll(core, { ms, seed, minSteps = MIN_STEPS, path, options = {} }) {
  const step = walk(core, ALL);
  const began = worked();
  let walks = 0;
  let steps = 0;
  let rule = null;
  // The time limit is how this walk is meant to end, so it must not count as a failure: no `failOnInterrupt` here. When it comes before the first walk, fast-check throws all the same, and that is only too little time.
  for (let round = 0; round === 0 || (steps < minSteps && worked() - began < 3 * ms); round += 1) {
    const limit = Math.min(ms, Math.max(1, 3 * ms - (worked() - began)));
    const from = performance.now();
    const before = walks;
    await fc
      .assert(
        fc.property(fc.array(fc.nat(), { minLength: 10, maxLength: 60, size: 'max' }), (picks) => {
          walks += 1;
          steps += picks.length;
          const broken = step(picks);
          if (broken !== null) rule = broken;
          return broken === null;
        }),
        { seed: seed + round * 1_000_003, path, numRuns: Number.MAX_SAFE_INTEGER, plugins: [fc.interruptAfterTimeLimit(limit, options)] },
      )
      .catch((error) => {
        if (walks > before || performance.now() - from < limit) throw Object.assign(error, { rule, walks, steps });
      });
  }
  if (steps < minSteps)
    throw Object.assign(
      new BusyError(
        `only ${steps} of ${minSteps} steps in ${Math.round(worked() - began)} ms of its own work: this code or this computer is too slow`,
      ),
      { walks, steps },
    );
  return { walks, steps };
}
if (import.meta.main) {
  const { values: o } = parseArgs({
    options: {
      ms: { type: 'string', default: '10000' },
      seed: { type: 'string', default: '1' },
      core: { type: 'string', default: '../src/state/page.ts' },
    },
  });
  const seed = Number(o.seed);
  try {
    const { walks, steps } = await stroll(await import(o.core), { ms: Number(o.ms), seed });
    console.log(`ok seed ${seed}: ${walks} walks, ${steps} steps, ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
  } catch (error) {
    if (error.rule) console.log(`VIOLATION ${error.rule}\n${error.message}`);
    console.log(`${error.rule ? 'FAIL' : 'NO RESULT'} seed ${seed}: ${error.walks ?? 0} walks${error.rule ? '' : `, ${error.message}`}`);
    process.exitCode = exitOf(error);
  }
}
