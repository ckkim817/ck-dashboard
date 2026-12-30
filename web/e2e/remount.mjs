// Is everything that somebody would miss in `State`? The page is taken away and drawn again from the same state, and the two pictures have to be the same to the byte.
//   slot-lock --pool browser -- node web/e2e/remount.mjs [--verbose]
import { build, openPage, serve, tell, test } from './open.mjs';

const AT = '2026-01-20T08:00:00.000Z';
/** The copy can draw everything anew. */
const REMOUNT = [
  ['src/main.tsx', 'const root = createRoot(element, {', 'let root = createRoot(element, {'],
  [
    'src/main.tsx',
    "apply(first, 'person');\n",
    `apply(first, 'person');
Object.assign(globalThis, {
  ckRemount: () => {
    root.unmount();
    root = createRoot(element, { onCaughtError: (error) => reportError(error) });
    apply([state, []], 'person');
  },
});
`,
  ],
];
/** What must not be done: a part that is open or shut, kept outside of the state. */
const FORGETS = [
  ['src/ui/App.tsx', "import type { ReactElement } from 'react';", "import { useState, type ReactElement } from 'react';"],
  ['src/ui/App.tsx', '  const isSample = board', '  const [isOpen, setOpen] = useState(false);\n  const isSample = board'],
  [
    'src/ui/App.tsx',
    '      <Button label="새 로드맵"',
    '      <Button label={isOpen ? "접기" : "펼치기"} onPress={() => setOpen(!isOpen)} />\n      <Button label="새 로드맵"',
  ],
];
const button = (page, name) => page.getByRole('button', { name, exact: true });
/** Not by its role: behind an open form the board is hidden from a screen reader. */
const BOARD = 'section[aria-label="보드"]';
const card = (page, key) => page.locator(`${BOARD} button`, { hasText: key });
const STATES = {
  'an open card with a text that is not saved': async ({ page }) => {
    await card(page, 'DEMO-7').click();
    await page.getByLabel('요약').fill('아직 저장하지 않은 글');
  },
  'a form with a text': async ({ page }) => {
    await button(page, '새 이슈').click();
    await page.getByLabel('제목').fill('입력하는 중인 제목');
  },
  'a board that the clock has read again': async ({ page, site }) => {
    site.demo.issues.find(({ identifier }) => identifier === 'DEMO-8').title = '그사이 바뀐 제목';
    await page.clock.runFor(130_000);
    await card(page, 'DEMO-8').filter({ hasText: '그사이 바뀐 제목' }).waitFor();
  },
  'a question that nobody has answered': async ({ page }) => {
    await page.route('**/api/issues', (route) => route.abort('connectionreset'));
    await button(page, '새 이슈').click();
    await page.getByLabel('제목').fill('답을 받지 못한 이슈');
    await button(page, '이슈 만들기').click();
    await page.getByRole('region', { name: '확인할 것' }).getByText('지금 다시 읽어 보니 없습니다.').waitFor();
  },
};

// Without the flag the browser paints again only what has changed, and the round corners differ by one shade then.
await test(
  async ({ browser, check }) => {
    const [healthy, forgetful] = await Promise.all([build(REMOUNT), build([...REMOUNT, ...FORGETS])]);
    /** Brings the page into a state and gives the pictures before and after. */
    const twice = async (publicDir, go) => {
      const site = await serve(publicDir, { now: () => new Date(AT) });
      const own = await openPage(browser);
      const { page } = own;
      await page.clock.install({ time: AT });
      await page.goto(`${site.url}/?parent=DEMO-1`);
      await card(page, 'DEMO-7').waitFor();
      await go({ ...own, site });
      await page.mouse.move(1, 1);
      // Who has the focus is no part of the state: a new page has none.
      const shot = async () => {
        await own.rest();
        await page.evaluate(() => document.activeElement.blur());
        return page.screenshot({ animations: 'disabled', caret: 'hide' });
      };
      const before = await shot();
      const old = await page.locator(BOARD).elementHandle();
      await page.evaluate(() => globalThis.ckRemount());
      await card(page, 'DEMO-7').waitFor();
      const after = await shot();
      const isNew = await old.evaluate((element) => !element.isConnected);
      const { ready, faults, list } = await tell(page);
      await own.close();
      await site.stop();
      return { isNew, isSame: before.equals(after), said: [ready, faults, ...list].join(' ') };
    };
    const results = await Promise.all(Object.values(STATES).map((go) => twice(healthy, go)));
    for (const [i, name] of Object.keys(STATES).entries()) {
      const { isNew, isSame, said } = results[i];
      check(
        isNew && isSame && said === 'showing 0',
        name,
        `${isNew ? 'drawn anew' : 'NOT drawn anew'}, ${isSame ? 'the same picture' : 'another picture'}, ${said}`,
      );
    }
    const { isNew, isSame } = await twice(forgetful, async ({ page }) => button(page, '펼치기').click());
    check(isNew && !isSame, 'a part that is open only in useState() is shut after it', isSame ? 'the same picture' : 'another picture');
  },
  { args: ['--disable-partial-raster'] },
);
