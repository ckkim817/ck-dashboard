// Every planted bug names the world and the rule that must catch it. node web/check/corpus.mjs [a part of the names] [--list]: with a part of the names only those are tried, and each is listed with its states and steps, as --list does for all.
// `without the promises`: a promise always comes first there, and the rule about the world has to find the bug on its own.
// The count cannot be made up: a bug without a line in expect.txt, a line without a bug, two bugs that change the source the same way, and a rule that no bug breaks are all wrong, and then nothing is explored.
import { readFileSync } from 'node:fs';
import { bench } from './bench.mjs';
import { INVARIANTS, explore } from './explore.ts';
import { PROMISES } from '../src/state/promises.ts';
import { LARGE, SMALL } from './worlds.ts';
import { PLANTS, planted } from './plant.mjs';
const lines = readFileSync(new URL('../expect.txt', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => {
    const m = /^(.*): ([a-z-]+) in "([a-z0-9 ]+)"( without the promises)?$/.exec(l);
    if (!m) throw new Error(`expect.txt: ${l}`);
    return [m[1], [m[2], m[3], m[4] !== undefined]];
  });
const expect = new Map(lines);
const source = readFileSync(new URL('../src/state/page.ts', import.meta.url), 'utf8');
const only = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
const list = only !== undefined || process.argv.includes('--list');
let tried = 0;
let bad = 0;
const wrong = (text) => {
  bad += 1;
  console.log(`WRONG ${text}`);
};
const began = performance.now();
let slow = 0;
const texts = new Map();
const names = new Set(PLANTS.map(([name]) => name));
if (names.size !== PLANTS.length || expect.size !== lines.length) wrong('two planted bugs or two lines of expect.txt have the same name');
for (const [name] of lines) if (!names.has(name)) wrong(`${name}: a line in expect.txt without a planted bug`);
for (const rule of [...INVARIANTS, ...Object.keys(PROMISES)])
  if (!lines.some(([, [caught]]) => caught === rule)) wrong(`${rule}: a rule that no planted bug breaks`);
const bugs = PLANTS.map((bug) => {
  const [name] = bug;
  const text = planted(source, bug);
  if (texts.has(text)) wrong(`${name}: the same change as "${texts.get(text)}"`);
  texts.set(text, name);
  const [rule, world, alone] = expect.get(name) ?? [];
  const limits = SMALL[world] ?? LARGE[world];
  if (!limits) wrong(`${name}: expect.txt names no world for it`);
  return { name, text, rule, world, limits, alone };
});
if (!bad) {
  const { put, remove } = bench();
  try {
    for (const { name, text, rule, world, limits, alone } of bugs) {
      if (only && !name.includes(only)) continue;
      tried += 1;
      const core = await import(put('state', 'page.ts', text).url);
      const out = explore(alone ? { ...core, broken: () => null } : core, limits);
      slow = Math.max(slow, out.ms);
      if (list)
        console.log(
          `${String(out.states).padStart(5)} states ${String(out.found?.path.length).padStart(3)} steps  ${String(out.found?.invariant).padEnd(20)} ${String(world).padEnd(11)} ${name}`,
        );
      if (out.found?.invariant !== rule) wrong(`${name}: expected ${rule}, got ${out.found?.invariant}`);
      else console.log(`found ${name}: ${rule} in "${world}"${alone ? ' without the promises' : ''}`);
    }
  } finally {
    remove();
  }
}
if (only && !tried) wrong(`no planted bug with "${only}"`);
console.log(
  `${bad ? 'FAIL' : 'ok'} ${only ? tried : PLANTS.length} planted, ${bad} wrong, ${((performance.now() - began) / 1000).toFixed(2)} s, slowest ${slow.toFixed(0)} ms`,
);
process.exitCode = bad ? 1 : 0;
