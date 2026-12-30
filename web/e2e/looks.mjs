// Writes down how four screens look, so that two versions of the page can be compared file by file: the picture, what a screen reader hears, every role and `aria-*`, and what a press on each control reaches.
//   slot-lock --pool browser -- node web/e2e/looks.mjs <folder>   writes them
//   slot-lock --pool browser -- node web/e2e/looks.mjs            checks itself: twice the same bytes, and only the changes of a copy with another name for one button
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build, folder, openPage, serve, tell, test } from './open.mjs';

const AT = new Date('2026-01-20T08:00:00.000Z');
const card = (page) => page.getByRole('region', { name: '보드' }).getByRole('button', { name: 'DEMO-7' });
const SCREENS = {
  board: ['?parent=DEMO-1', async () => {}],
  card: ['?parent=DEMO-1&issue=DEMO-7', (page) => page.getByRole('complementary', { name: '카드' }).waitFor()],
  form: [
    '?parent=DEMO-1',
    async (page) => {
      await page.getByRole('button', { name: '새 이슈', exact: true }).click();
      await page.getByRole('dialog', { name: '새 이슈' }).waitFor();
    },
  ],
  sample: ['?demo=1', async () => {}],
};
/** Runs in the page. An element is named by its place and never by its text, so a new name for a button changes only what somebody reads. */
const describe = () => {
  const placeOf = (element) => {
    if (element === null) return 'nothing';
    const names = [];
    for (let one = element; one !== null && one !== document.documentElement; one = one.parentElement)
      names.unshift(`${one.localName}:${[...(one.parentElement?.children ?? [])].indexOf(one) + 1}`);
    return names.join(' > ');
  };
  const all = [...document.querySelectorAll('body *')];
  const roles = all.flatMap((element) => {
    const said = [...element.attributes].filter(({ name }) => name === 'role' || name.startsWith('aria-'));
    return said.length === 0 ? [] : [`${placeOf(element)}  ${said.map(({ name, value }) => `${name}=${JSON.stringify(value)}`).join(' ')}`];
  });
  const presses = all
    .filter((element) => element.matches('a, button, input, select, textarea, [role=button], [tabindex="0"]'))
    .map((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      return `${placeOf(element)}  reaches ${hit !== null && (hit === element || element.contains(hit)) ? 'itself' : placeOf(hit)}`;
    });
  return { roles: `${roles.join('\n')}\n`, presses: `${presses.join('\n')}\n` };
};
/** Writes the files of all screens into a folder. */
async function write(browser, publicDir, out) {
  mkdirSync(out, { recursive: true });
  const site = await serve(publicDir, { now: () => AT });
  const wrong = await Promise.all(
    Object.entries(SCREENS).map(async ([name, [address, go]]) => {
      const { page, rest, close } = await openPage(browser);
      await page.clock.setFixedTime(AT);
      await page.goto(`${site.url}/${address}`);
      await (address.includes('demo') ? page.locator('section button').first() : card(page)).waitFor();
      await go(page);
      await page.evaluate(() => document.fonts.ready);
      await rest();
      const { roles, presses } = await page.evaluate(describe);
      const files = {
        png: await page.screenshot({ animations: 'disabled', caret: 'hide' }),
        'aria.txt': `${await page.locator('body').ariaSnapshot()}\n`,
        'roles.txt': roles,
        'presses.txt': presses,
      };
      for (const [ending, data] of Object.entries(files)) writeFileSync(path.join(out, `${name}.${ending}`), data);
      const { ready, faults } = await tell(page);
      await close();
      return ready === 'showing' && faults === '0' ? [] : [`${name}: ${ready} ${faults}`];
    }),
  );
  await site.stop();
  return wrong.flat();
}
/** [file, how many lines differ, or null for a picture] */
const differences = (one, other) =>
  readdirSync(one)
    .toSorted()
    .filter((name) => !readFileSync(path.join(one, name)).equals(readFileSync(path.join(other, name))))
    .map((name) => {
      const [a, b] = [one, other].map((at) => readFileSync(path.join(at, name), 'utf8').split('\n'));
      return name.endsWith('.png') ? name : `${name} ${a.filter((line, i) => line !== b[i]).length + Math.abs(a.length - b.length)}`;
    });

const [target] = process.argv.slice(2).filter((one) => !one.startsWith('--'));
await test(
  async ({ browser, check }) => {
    const page = await build();
    if (target !== undefined) {
      const wrong = await write(browser, page, path.resolve(target));
      check(wrong.length === 0, `the ${Object.keys(SCREENS).length} screens are drawn`, wrong.join(', '));
      return [`${readdirSync(target).length} files in ${target}`];
    }
    const renamed = await build([['src/ui/inspector/card-panel.tsx', 'label="저장"', 'label="보관"']]);
    const [first, second, other] = [folder(), folder(), folder()];
    const wrong = [await write(browser, page, first), await write(browser, page, second), await write(browser, renamed, other)].flat();
    check(wrong.length === 0, 'every screen is drawn', wrong.join(', '));
    const again = differences(first, second);
    check(again.length === 0 && readdirSync(first).length === 16, 'twice the same bytes', again.join(', ') || '16 files');
    const changed = differences(first, other);
    check(
      changed.join() === 'card.aria.txt 1,card.png',
      'another name for one button changes its line and its picture',
      changed.join(', '),
    );
  },
  { args: ['--disable-partial-raster'] },
);
