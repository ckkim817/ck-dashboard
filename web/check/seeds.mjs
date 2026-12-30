// The seed that finds each planted bug of a random test, so that nobody has to look for it again. check/seeds.json: { simulation, properties }.
import { readFileSync } from 'node:fs';
const LAST = 120;
/** `names` are the bugs of one group. A bug without a seed and a seed without a bug are both wrong. `isFound(seed)` runs the test once. */
export function seedsOf(group, names, wrong) {
  const seeds = JSON.parse(readFileSync(new URL('seeds.json', import.meta.url), 'utf8'))[group];
  for (const name of Object.keys(seeds)) if (!names.includes(name)) wrong(`${name}: a seed without a planted bug`);
  const first = async (isFound) => {
    for (let n = 1; n <= LAST; n += 1) if (await isFound(n)) return n;
    return null;
  };
  const check = async (name, isFound) => {
    const seed = seeds[name];
    if (seed !== undefined && (await isFound(seed))) {
      console.log(`found ${name}: ${group} with seed ${seed}`);
      return;
    }
    const next = await first(isFound);
    wrong(`${name}: seed ${seed ?? '(none)'} does not find it, ${next === null ? `and none up to ${LAST} does` : `seed ${next} does`}`);
  };
  return { first, check };
}
