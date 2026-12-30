// node web/check/plant-tests.mjs [harness]: the four mistakes that the small tests have to notice, one at a time. A copy without a mistake has to pass all of them.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { bench } from './bench.mjs';
import { functionsOf, property } from './properties.mjs';
import { answers, widths as schemaErrors } from './schemas.mjs';
import { seedsOf } from './seeds.mjs';
import { overlaps } from './widths.mjs';
/** [name, folder, file, from, to, the test, what it has to say] */
const PLANTS = [
  [
    'U5 the order of the edges moves a line',
    'core',
    'edges.ts',
    '    runs.sort((a, b) => a.left - b.left || byId(a.route, b.route));\n',
    '',
    'properties',
    'the order of the edges changes no line',
  ],
  [
    'an endless Retry-After is taken',
    'core',
    'ids.ts',
    '/^\\d+$/.test(header) && Number(header) > 0 ? (Math.min(Number(header), LONGEST)',
    'Number(header) > 0 ? (Number(header)',
    'properties',
    'a wait is null or fits a timer',
  ],
  [
    'one width in 701 brings two columns too close',
    'core',
    'layout.ts',
    'x + tentativeGap',
    'x + tentativeGap - (viewportWidth % 701 === 97 ? 30 : 0)',
    'widths',
    'columns, ',
  ],
  [
    'the soft edges are missing',
    'core',
    'schema.ts',
    "kind: v.picklist(['hard', 'soft'])",
    "kind: v.picklist(['hard'])",
    'schemas',
    'kind',
  ],
];
const web = path.join(import.meta.dirname, '..');
const began = performance.now();
let bad = 0;
const wrong = (text) => {
  bad += 1;
  console.log(`WRONG ${text.split('\n')[0]}`);
};
const { put, remove } = bench(web);
const real = { ...(await functionsOf()), ...(await import('../src/core/schema.ts')) };
const all = await answers(path.resolve(process.argv[2] ?? path.join(web, '../harness')));
/** What each test says first about a set of functions, or null. */
const TESTS = {
  properties: (functions, seed) => property(functions, { seed }),
  widths: ({ layoutBoard }) => overlaps(layoutBoard).wrong[0] ?? null,
  schemas: (functions) => schemaErrors(functions, all)[0]?.join(': ') ?? null,
};
const seeds = seedsOf(
  'properties',
  PLANTS.filter(([, , , , , test]) => test === 'properties').map(([name]) => name),
  wrong,
);
try {
  for (const [name, test] of Object.entries(TESTS)) {
    const said = await test(real, 1);
    if (said !== null) wrong(`the copy without a mistake already fails: ${name}: ${said}`);
  }
  if (bad === 0)
    for (const [name, folder, file, from, to, test, says] of PLANTS) {
      const text = readFileSync(path.join(web, 'src', folder, file), 'utf8');
      const places = text.split(from).length - 1;
      if (places !== 1) {
        wrong(`${name}: ${places} places for ${from.trim().slice(0, 60)}`);
        continue;
      }
      const made = {
        ...real,
        ...(await import(
          put(
            folder,
            file,
            text.replace(from, () => to),
          ).url
        )),
      };
      const isFound = async (seed) => (await TESTS[test](made, seed))?.includes(says) ?? false;
      if (test === 'properties') await seeds.check(name, isFound);
      else if (await isFound()) console.log(`found ${name}: ${test}`);
      else wrong(`${name}: ${test} says ${(await TESTS[test](made)) ?? 'nothing'}`);
    }
} finally {
  remove();
}
console.log(`${bad ? 'FAIL' : 'ok'} ${PLANTS.length} planted, ${bad} wrong, ${((performance.now() - began) / 1000).toFixed(1)} s`);
process.exitCode = bad ? 1 : 0;
