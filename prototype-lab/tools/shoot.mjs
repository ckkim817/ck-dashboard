// npm run shoot: stills for the eye, into shots/, which git ignores. Every world with every roadmap, at rest and with an issue
// open, on four sizes of the screen, without colours, and while somebody drags. Ends with 1 when the console of a page says
// anything. `npm run shoot -- sun` takes those of one world.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { toModel } from '../src/model/state.mjs';
import { WORLDS } from '../src/worlds/index.mjs';
import { openChrome } from './browser.mjs';
import { pooled, readAll, startLab } from './lab.mjs';

const OUT = path.join(import.meta.dirname, '../shots');
const OPEN = { demo: 'DEMO-5', cycle: 'DEMO-4', rich: 'DEMO-4' }; // elsewhere it is the lead
const SMALL_OR_LARGE = [[1280, 800], [1920, 1080], [834, 1112]];
const only = process.argv.slice(2);

const lab = await startLab();
const browser = await openChrome();
const problems = [];
let count = 0;
try {
  const roadmaps = Object.entries(await readAll(lab.origin)).map(([data, snapshot]) => ({ data, key: OPEN[data] ?? toModel(snapshot).lead?.key }));
  const stills = WORLDS.flatMap((world, index) => {
    const still = (name, query, options = {}) => ({
      world, file: `${index + 1}-${world.id}-${name}.png`, url: `${lab.origin}/?w=${index + 1}&data=${query}`, ...options,
    });
    return [
      ...roadmaps.flatMap(({ data, key }) => [still(data, data), ...(key ? [still(`${data}-open`, `${data}&inspect=${key}`)] : [])]),
      ...SMALL_OR_LARGE.map(([width, height]) => still(`demo-${width}x${height}`, 'demo', { width, height })),
      still('rich-grey', 'rich', { isGrey: true }),
      still('demo-dragged', 'demo', { dragged: 'DEMO-5' }),
    ];
  }).filter(({ world }) => !only.length || only.includes(world.id));
  mkdirSync(OUT, { recursive: true });

  await pooled(6, stills, async ({ file, url, width, height, isGrey, dragged }) => {
    const page = await browser.open(url, { width, height });
    await page.ready(40_000);
    if (isGrey) await page.send('Emulation.setEmulatedVisionDeficiency', { type: 'achromatopsia' });
    if (dragged) await page.evaluate(`lab.world.rehearse('${dragged}', 0.6)`);
    writeFileSync(path.join(OUT, file), await page.picture({ moving: true }));
    if (page.log.length) problems.push(`${file}: ${page.log.join(' | ').slice(0, 300)}`);
    await page.close();
    count += 1;
  });
} finally {
  await Promise.all([browser.close(), lab.stop()]);
}
console.log(problems.length ? problems.join('\n') : `${count} stills in ${path.relative(process.cwd(), OUT)}, and no console has said anything`);
process.exitCode = problems.length ? 1 : 0;
