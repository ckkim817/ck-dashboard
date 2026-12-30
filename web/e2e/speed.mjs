// How long a change takes on a board with 250 cards, and what a page does that nobody touches. Both have to be next to nothing: the page stays open all day beside the agents.
//   slot-lock --pool browser -- node web/e2e/speed.mjs [--verbose]
import { execFileSync } from 'node:child_process';
import { bigDemo } from '../../harness/test-support/ui-fixtures.mjs';
import { children } from '../scripts/shell.mjs';
import { build, openPage, serve, tell, test } from './open.mjs';

const CARDS = 'section[aria-label="보드"] button';
const ROUNDS = 21;
const MOST = { update: 4, cpu: 3 }; // ms for the median, and percent of one core
/** Seconds of the processor that these processes have used. `ps` writes minutes:seconds, with hundredths on macOS. */
const spentBy = (pids) =>
  execFileSync('/bin/ps', ['-o', 'time=', '-p', pids.join()], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((text) =>
      text
        .trim()
        .split(':')
        .reduce((sum, part) => sum * 60 + Number(part), 0),
    )
    .reduce((sum, one) => sum + one, 0);
/** Runs in the page before everything else: the bars of `console.timeStamp`, the frames that were asked for, and every change of the DOM. */
const watch = () => {
  globalThis.ckBars = [];
  const mark = console.timeStamp;
  console.timeStamp = (label, ...rest) => {
    mark.call(console, label, ...rest);
    if (rest.length > 1) globalThis.ckBars.push([label, rest[1] - rest[0]]);
  };
  globalThis.ckFrames = 0;
  const ask = globalThis.requestAnimationFrame.bind(globalThis);
  globalThis.requestAnimationFrame = (run) => {
    globalThis.ckFrames += 1;
    return ask(run);
  };
  globalThis.ckChanges = 0;
  new MutationObserver((list) => (globalThis.ckChanges += list.length)).observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
};
/** What moves by itself. `getAnimations()` does not know the elements of SVG that move a picture. */
const idle = () => ({
  frames: globalThis.ckFrames,
  changes: globalThis.ckChanges,
  animations:
    document.getAnimations().filter(({ playState }) => playState === 'running').length +
    document.querySelectorAll('animate, animateMotion, animateTransform, set').length,
});

await test(async ({ browser, check }) => {
  const demo = bigDemo();
  const site = await serve(await build(), { demo });
  const { page, seen, close } = await openPage(browser, { before: watch });
  await page.goto(`${site.url}/?parent=DEMO-1`);
  await page.waitForFunction((cards) => document.querySelectorAll(cards).length === 250, CARDS);

  // ---- one title changes ----
  await page.evaluate((cards) => {
    globalThis.ckCards = [...document.querySelectorAll(cards)];
    globalThis.ckCards[3].focus();
  }, CARDS);
  const changed = demo.issues.find(({ identifier }) => identifier === 'DEMO-9');
  const times = [];
  for (let i = 0; i < ROUNDS; i += 1) {
    changed.title = `바뀐 제목 ${i}`;
    await page.evaluate(() => {
      globalThis.ckBars = [];
      // Not `click()` of the test: that would move the focus.
      [...document.querySelectorAll('header button')].find(({ textContent }) => textContent === '새로고침').click();
    });
    await page.locator(CARDS, { hasText: `바뀐 제목 ${i}` }).waitFor();
    const bars = await page.evaluate(() => globalThis.ckBars);
    const sum = (label) => bars.filter(([name]) => name === label).at(-1)[1];
    times.push(sum('update') + sum('render'));
  }
  const median = times.toSorted((a, b) => a - b)[Math.floor(ROUNDS / 2)];
  check(
    median <= MOST.update,
    `one title of 250 changes in ${MOST.update} ms or less`,
    `median ${median.toFixed(2)} ms, from ${Math.min(...times).toFixed(2)} to ${Math.max(...times).toFixed(2)} ms`,
  );
  const kept = await page.evaluate((cards) => {
    const now = [...document.querySelectorAll(cards)];
    return {
      nodes: now.filter((card, i) => card === globalThis.ckCards[i]).length,
      focus: document.activeElement === globalThis.ckCards[3],
    };
  }, CARDS);
  check(kept.nodes === 250 && kept.focus, 'every card is the same element as before, and the focus has not moved', JSON.stringify(kept));

  // ---- nobody touches it for eight seconds ----
  const pids = children()
    .filter(({ args }) => args.includes('chrome-headless-shell'))
    .map(({ id }) => id);
  await page.waitForTimeout(1000); // what the last change has set off is over
  await page.evaluate(() => {
    globalThis.ckFrames = 0;
    globalThis.ckChanges = 0;
  });
  /** Percent of one core. */
  const usedIn = async (ms) => {
    const [began, before] = [performance.now(), spentBy(pids)];
    await page.waitForTimeout(ms);
    return ((spentBy(pids) - before) / (performance.now() - began)) * 100_000;
  };
  await page.waitForTimeout(4000);
  const cpu = await usedIn(4000);
  const still = await page.evaluate(idle);
  check(still.frames + still.changes + still.animations === 0, 'nothing moves in eight seconds', JSON.stringify(still));
  check(
    pids.length >= 3 && cpu <= MOST.cpu,
    `the browser uses ${MOST.cpu}% of a core or less`,
    `${cpu.toFixed(2)}% in 4 s, ${pids.length} processes`,
  );
  const { ready, faults, list } = await tell(page);
  check(
    ready === 'showing' && faults === '0' && seen.said.length === 0,
    'the page is well',
    [ready, faults, ...list, ...seen.said].join(' ; '),
  );

  // ---- would it be noticed? ----
  await page.evaluate(() => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.append(document.createElementNS('http://www.w3.org/2000/svg', 'animate'));
    document.querySelector('main').append(svg);
    const turn = () => requestAnimationFrame(turn);
    turn();
    svg.animate({ opacity: [0, 1] }, { duration: 1000, iterations: Infinity });
  });
  const work = await usedIn(1500);
  const busy = await page.evaluate(idle);
  check(
    busy.frames > 5 && busy.changes > 0 && busy.animations === 2 && work > cpu,
    'a page that moves is noticed',
    `${JSON.stringify(busy)}, ${work.toFixed(2)}%`,
  );
  await close();
  await site.stop();
  return [`update ${median.toFixed(2)} ms, idle ${cpu.toFixed(2)}% of a core`];
});
