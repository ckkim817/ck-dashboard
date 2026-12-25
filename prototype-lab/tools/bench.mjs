// npm run bench: does every world keep its pace, while it rests and while somebody drags? One page after the other, 1440x900 at
// twice the pixels. First every frame comes as soon as the last one is drawn, which shows what a frame costs. Then frames come at
// the pace of the screen, which shows how many are late. `npm run bench -- sun` looks at one world.

import { toModel } from '../src/model/state.mjs';
import { WORLDS } from '../src/worlds/index.mjs';
import { openChrome } from './browser.mjs';
import { heaviest } from './hand.mjs';
import { readAll, startLab } from './lab.mjs';

const SCREEN = { width: 1440, height: 900, dpr: 2 };
const MOST = { cost: 8, late: 0.02 }; // ms for a frame, and the share of frames that may take longer than 20 ms
const only = process.argv.slice(2);

/** Serialized into the page: watches the frames for a second. A `key` is dragged to and fro meanwhile, a little in every frame. */
function watch(key) {
  const [stamps, clock] = [[], []];
  const dot = document.body.appendChild(document.createElement('i')); // while nothing changes Chrome takes its time with the next frame
  Object.assign(dot.style, { position: 'fixed', inset: '0 auto auto 0', width: '1px', height: '1px' });
  return new Promise((resolve) => {
    requestAnimationFrame(function step(stamp) {
      stamps.push(stamp);
      clock.push(performance.now());
      const ms = clock.at(-1) - clock[0];
      dot.style.background = stamps.length % 2 ? '#000' : '#fff';
      if (key) lab.world.rehearse(key, 0.5 - 0.5 * Math.cos(ms / 200));
      if (ms < 1150) return requestAnimationFrame(step);
      if (key) lab.world.rehearse(null);
      dot.remove();
      const from = clock.findIndex((time) => time - clock[0] > 150); // the first ones still prepare something
      const gaps = stamps.slice(from).map((time, index) => time - stamps[from + index - 1]);
      return resolve({ cost: (clock.at(-1) - clock[from]) / (clock.length - 1 - from), late: gaps.filter((gap) => gap > 20).length / gaps.length });
    });
  });
}

const lab = await startLab();
const problems = [];
let browser = null;
try {
  const scenes = Object.entries(await readAll(lab.origin)).filter(([data]) => ['demo', 'live'].includes(data)).flatMap(([data, snapshot]) => WORLDS
    .map((world, index) => ({ ...world, data, url: `${lab.origin}/?w=${index + 1}&data=${data}`, key: heaviest(toModel(snapshot)) }))
    .filter(({ id }) => !only.length || only.includes(id)));

  for (const what of ['cost', 'late']) {
    browser = await openChrome({ vsync: what === 'late' });
    for (const { name, data, url, key } of scenes) {
      const page = await browser.open(url, SCREEN);
      await page.ready(40_000);
      const seen = [];
      for (const held of [null, key]) {
        const look = async () => (await page.evaluate(`(${watch})(${JSON.stringify(held)})`))[what];
        const first = await look();
        const least = first > MOST[what] ? Math.min(first, await look()) : first; // something else may have kept the machine busy
        seen.push(`${held ? 'dragged' : 'at rest'} ${what === 'cost' ? `${least.toFixed(2)} ms` : `${(least * 100).toFixed(1)}%`}`);
        if (least > MOST[what]) problems.push(`${name} ${data} ${seen.at(-1)}`);
      }
      if (page.log.length) problems.push(`${name} ${data}: ${page.log.join(' | ')}`);
      console.log(`${name.padEnd(3)} ${data.padEnd(4)} ${what === 'cost' ? 'a frame costs' : 'over 20 ms'}: ${seen.join(', ')}`);
      await page.close();
    }
    await browser.close();
  }
} finally {
  await Promise.all([browser?.close(), lab.stop()]);
}
console.log(problems.length
  ? `\ntoo slow: ${problems.join('; ')}`
  : `\nno frame costs more than ${MOST.cost} ms on average, and at most ${MOST.late * 100}% are late`);
process.exitCode = problems.length ? 1 : 0;
