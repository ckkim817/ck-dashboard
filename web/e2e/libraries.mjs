// Each library that a screen may use, on a page of its own under the real CSP and Trusted Types of the server: what it opens has to open, and html[data-faults] stays 0.
//   slot-lock --pool browser -- node web/e2e/libraries.mjs [--verbose]
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { openPage, serve, tell, test } from './open.mjs';

const WEB = path.join(import.meta.dirname, '..');
execFileSync(process.execPath, [path.join(WEB, 'scripts/build.mjs'), '--libraries'], { stdio: ['ignore', 'pipe', 'inherit'] });

/** Presses a button of the page and waits for what it opens. Escape has to close it again. */
const opens = (label, role, name) => async (page) => {
  await page.getByRole('button', { name: label, exact: true }).click();
  const popup = page.getByRole(role, name === undefined ? {} : { name });
  await popup.waitFor();
  await page.keyboard.press('Escape');
  await popup.waitFor({ state: 'detached' });
};
/** [the page, what is done there, a function that does it] */
const STEPS = [
  ['base-ui', 'Dialog', opens('창', 'dialog', '창의 제목')],
  ['base-ui', 'AlertDialog', opens('확인', 'alertdialog', '확인의 제목')],
  ['base-ui', 'Popover', opens('설명', 'dialog', '설명의 제목')],
  ['base-ui', 'Menu', opens('메뉴', 'menu')],
  [
    'base-ui',
    'Tooltip',
    async (page) => {
      await page.getByRole('button', { name: '도움말' }).hover();
      await page.getByText('짧은 도움말').waitFor();
    },
  ],
  [
    'base-ui',
    'Select',
    async (page) => {
      await page.getByRole('combobox', { name: '단계' }).click();
      await page.getByRole('option', { name: '리뷰' }).click();
      await page.getByRole('combobox', { name: '단계' }).filter({ hasText: '리뷰' }).waitFor();
    },
  ],
  [
    'base-ui',
    'Combobox',
    async (page) => {
      await page.getByRole('combobox', { name: '찾기' }).pressSequentially('구');
      await page.getByRole('option', { name: '구현' }).click();
      await page.waitForFunction(() => document.querySelector('input[aria-label="찾기"]').value === '구현');
    },
  ],
  [
    'base-ui',
    'Tabs, Switch and ScrollArea',
    async (page) => {
      await page.getByRole('tab', { name: '둘' }).click();
      await page.getByText('둘째 화면').waitFor();
      await page.getByRole('switch', { name: '켜기' }).click();
      await page.locator('[role=switch][aria-checked=true]').waitFor();
      await page.locator('p', { hasText: '리뷰' }).scrollIntoViewIfNeeded();
    },
  ],
  [
    'base-ui',
    'Toast',
    async (page) => {
      await page.getByRole('button', { name: '알림' }).click();
      await page.getByText('저장했습니다.').first().waitFor();
    },
  ],
  [
    'd3-zoom',
    'the wheel and the pointer move the camera, and d3-transition brings it back',
    async (page) => {
      const layer = () => page.locator('section > div').evaluate((element) => element.style.transform);
      const { x, y } = await page.getByRole('region', { name: '보드' }).boundingBox();
      await page.mouse.move(x + 500, y + 500);
      await page.mouse.wheel(0, -200);
      const zoomed = await layer();
      await page.mouse.down();
      await page.mouse.move(x + 600, y + 400, { steps: 4 });
      await page.mouse.up();
      if (!/scale\(1\.\d/.test(zoomed) || (await layer()) === zoomed) throw new Error(`the camera stays at ${zoomed}`);
      await page.getByRole('button', { name: '처음 위치' }).click();
      await page.waitForFunction(() => document.querySelector('section > div').style.transform === 'translate(0px, 0px) scale(1)');
    },
  ],
  [
    'looks',
    'Tailwind, two icons and both fonts',
    async (page) => {
      const seen = await page.evaluate(async () => {
        await document.fonts.ready;
        return {
          fonts: ['Pretendard Variable', 'JetBrains Mono Variable'].filter((family) =>
            [...document.fonts].some((face) => face.family.replaceAll('"', '') === family && face.status === 'loaded'),
          ).length,
          icon: document.querySelector('svg.lucide-check')?.getBoundingClientRect().width,
          color: getComputedStyle(document.querySelector('p')).color !== getComputedStyle(document.querySelector('main')).color,
        };
      });
      if (seen.fonts !== 2 || seen.icon !== 20 || !seen.color) throw new Error(JSON.stringify(seen));
    },
  ],
];
await test(async ({ browser, check }) => {
  const site = await serve(path.join(WEB, '.cache/libraries'));
  for (const name of new Set(STEPS.map(([one]) => one))) {
    const { page, seen, close } = await openPage(browser);
    await page.goto(`${site.url}/${name}.html`);
    await page.locator('main').waitFor();
    for (const [, what, run] of STEPS.filter(([one]) => one === name)) {
      const cause = await run(page).then(
        () => '',
        (error) => error.message.split('\n')[0],
      );
      check(cause === '', `${name}: ${what}`, cause);
    }
    const { faults, list } = await tell(page);
    check(
      faults === '0' && seen.said.length === 0 && seen.outside.length === 0,
      `${name}: data-faults is 0`,
      [faults, ...list, ...seen.said].join(' ; '),
    );
    await close();
  }
  const { page, close } = await openPage(browser);
  await page.goto(`${site.url}/style.html`);
  await page.locator('main').waitFor();
  const { faults, list } = await tell(page);
  check(
    Number(faults) >= 1 && list.some((one) => one.startsWith('csp style-src')),
    'a page that adds a <style> is counted',
    `${faults} ${list.join(' ; ')}`,
  );
  await close();
  await site.stop();
});
