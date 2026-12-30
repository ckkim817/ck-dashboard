// Can somebody use the page with a keyboard, with low sight, or with a screen reader? axe-core and the four probes ask the real page with an open card, scrolled to three places, and the board of e2e/libraries/d3-zoom.tsx with three positions of its camera, light and dark.
//   slot-lock --pool browser -- node web/e2e/access.mjs [--verbose]
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { axe, build, openPage, serve, test } from './open.mjs';
import { contrast, keyboard, overflow, targets } from './probes.mjs';

const WEB = path.join(import.meta.dirname, '..');
const SIZE = { viewport: { width: 1100, height: 620 }, deviceScaleFactor: 2 };
/** Where the board of the page is scrolled to. The answer says whether it got there. */
const SCROLLS = [0, 0.5, 1].map((share) => async (page) => {
  const board = page.getByRole('region', { name: '보드' });
  return board.evaluate((element, share) => {
    const [wide, high] = [element.scrollWidth - element.clientWidth, element.scrollHeight - element.clientHeight];
    element.scrollTo({ left: wide * share, top: high * share, behavior: 'instant' });
    return `${Math.round(element.scrollLeft)},${Math.round(element.scrollTop)}`;
  }, share);
});
/** How far the wheel turns over the board, and how far a hand moves it then. */
const CAMERAS = [
  [0, 0],
  [-250, -200],
  [350, 120],
].map(([turn, move]) => async (page) => {
  const { x, y, width, height } = await page.getByRole('region', { name: '보드' }).boundingBox();
  const [left, top] = [x + width / 2, y + height - 20];
  await page.mouse.move(left, top);
  if (turn !== 0) await page.mouse.wheel(0, turn);
  if (move !== 0) {
    await page.mouse.down();
    await page.mouse.move(left + move, top + move / 2, { steps: 3 });
    await page.mouse.up();
  }
  await page.mouse.move(1, 1);
  return page.locator('section > div').evaluate((element) => element.style.transform);
});
/** The texts whose contrast axe-core could not work out, with the lines that the pixels have measured in the same place. */
const measuredIn = async (page, incomplete, results) => {
  const boxes = await page.evaluate(
    (targets) =>
      targets.map((target) => {
        const { left, top, right, bottom } = document.querySelector(target).getBoundingClientRect();
        return [left - 1, top - 1, right + 1, bottom + 1];
      }),
    incomplete,
  );
  return incomplete.filter((_, i) => {
    const [left, top, right, bottom] = boxes[i];
    return results.some(({ box, worst }) => worst !== null && box[0] >= left && box[1] >= top && box[2] <= right && box[3] <= bottom);
  });
};

await test(
  async ({ browser, check }) => {
    execFileSync(process.execPath, [path.join(WEB, 'scripts/build.mjs'), '--libraries'], { stdio: ['ignore', 'pipe', 'inherit'] });
    const [real, libraries] = await Promise.all([serve(await build()), serve(path.join(WEB, '.cache/libraries'))]);
    const PAGES = [
      ['the page', `${real.url}/?parent=DEMO-1&issue=DEMO-7`, 'aside[aria-label="카드"]', SCROLLS],
      ['the board of d3-zoom', `${libraries.url}/d3-zoom.html`, 'section button', CAMERAS],
    ];
    const looks = PAGES.flatMap((one) => ['light', 'dark'].map((colorScheme) => [...one, colorScheme]));
    await Promise.all(
      looks.map(async ([name, url, sign, places, colorScheme]) => {
        const { page, context, close } = await openPage(browser, { ...SIZE, colorScheme });
        const lab = await context.newPage();
        await page.goto(url);
        await page.locator(sign).first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        const seen = new Set();
        const open = new Set(); // texts that axe-core leaves open
        const known = new Set(); // those that the pixels have answered at some place
        for (const go of places) {
          const at = await go(page);
          seen.add(at);
          const { violations, incomplete } = await axe(page);
          const found = await targets(page);
          const pixels = await contrast(page, lab);
          const texts = incomplete
            .filter(({ id }) => id === 'color-contrast')
            .flatMap(({ nodes }) => nodes.map(({ target }) => target.join(' ')));
          for (const text of texts) open.add(text);
          for (const text of await measuredIn(page, texts, pixels.results)) known.add(text);
          found.push(...pixels, ...(await overflow(page)), ...(await keyboard(page, lab)));
          const said = violations.map(({ id, nodes }) => `axe ${id}: ${nodes[0].target.join(' ')}`);
          const others = incomplete
            .filter(({ id }) => id !== 'color-contrast')
            .map(({ id, nodes }) => `axe ${id}?: ${nodes[0].target.join(' ')}`);
          const all = [...said, ...others, ...found.map(({ kind, text }) => `${kind}: ${text}`)];
          check(all.length === 0, `${name}, ${colorScheme}, at ${at}`, all.join(' ; ') || `${pixels.measured} lines measured`);
        }
        check(seen.size === places.length, `${name}, ${colorScheme}: ${places.length} different places`, [...seen].join(' | '));
        // Three places do not show every corner of the board.
        for (const text of open.difference(known)) {
          await page.locator(text).scrollIntoViewIfNeeded();
          for (const one of await measuredIn(page, [...open], (await contrast(page, lab)).results)) known.add(one);
        }
        const left = [...open.difference(known)];
        check(left.length === 0, `${name}, ${colorScheme}: ${open.size} texts that axe-core leaves open are measured`, left.join(' ; '));
        await close();
      }),
    );
    for (const [rule, count, words] of [
      ['button-name', 1, ''],
      ['target-size', 2, '닫기'],
    ]) {
      const { page, close } = await openPage(browser, SIZE);
      await page.goto(PAGES[0][1]);
      await page.locator('aside').waitFor();
      await page.evaluate(
        ([count, words]) => {
          for (let i = 0; i < count; i += 1) {
            const button = document.createElement('button');
            button.style.cssText = 'width:14px;height:14px;padding:0;overflow:hidden';
            if (words !== '') button.setAttribute('aria-label', words);
            document.querySelector('header').append(button);
          }
        },
        [count, words],
      );
      await page.evaluate(() => {
        const [last, before] = [...document.querySelectorAll('header button')].reverse();
        if (before.offsetWidth === 14) before.style.marginRight = last.style.marginLeft = '-12px'; // the gap of the header is 12 px
      });
      const said = (await axe(page)).violations.map(({ id }) => id);
      check(said.includes(rule), `axe-core finds ${rule}`, said.join());
      await close();
    }
    await Promise.all([real.stop(), libraries.stop()]);
  },
  { args: ['--disable-frame-rate-limit'] },
);
