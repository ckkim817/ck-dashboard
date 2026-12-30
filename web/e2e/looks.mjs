// Writes down how four screens look, so that two versions of the page can be compared file by file: the picture, what a screen reader hears, every role and `aria-*`, and what a press on each control reaches.
//   slot-lock --pool browser -- node web/e2e/looks.mjs <folder>   writes them
//   slot-lock --pool browser -- node web/e2e/looks.mjs            checks itself: twice the same bytes, and only the changes of a copy with another name for one button
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { base as baseOf } from '../scripts/base.mjs';
import { exitOf } from '../scripts/busy.mjs';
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
async function write(browser, publicDir, out, from = serve) {
  mkdirSync(out, { recursive: true });
  const site = await from(publicDir, { now: () => AT });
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

const REPO = path.join(import.meta.dirname, '../..');
/** Has this branch or the work tree another harness/ than that commit? */
const isOtherHarness = (commit) => {
  const git = (...args) => spawnSync('git', ['-C', REPO, ...args], { encoding: 'utf8' }).stdout;
  return (
    git('diff', '--name-only', commit, '--', 'harness') !== '' || git('ls-files', '--others', '--exclude-standard', '--', 'harness') !== ''
  );
};
/** serve() of open.mjs, with the server and the engine of that folder. */
const serverOf = async (harness) => {
  const at = (file) => import(pathToFileURL(path.join(harness, file)).href);
  const [{ createDashboardServer, shutdown }, { createFakeOrca }, { richDemo }] = await Promise.all(
    ['dashboard/server.mjs', 'test-support/demo.mjs', 'test-support/ui-fixtures.mjs'].map(at),
  );
  return async (publicDir, options) => {
    const server = createDashboardServer({ publicDir, orca: createFakeOrca(richDemo(), {}), env: {}, log: () => {}, ...options });
    await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
    return { url: `http://127.0.0.1:${server.address().port}`, stop: () => shutdown(server, { graceMs: 200 }) };
  };
};
/** The lines of a text that only one side has. */
const linesOf = (one, other) => {
  const [a, b] = [one, other].map((text) => text.split('\n'));
  const rest = [...b];
  const gone = a.filter((line) => {
    const i = rest.indexOf(line);
    if (i < 0) return true;
    rest.splice(i, 1);
    return false;
  });
  // By turns, so that the first few say what has gone and what has come.
  return Array.from({ length: Math.max(gone.length, rest.length) }, (_, i) => [
    ...(i < gone.length ? [`- ${gone[i].trim()}`] : []),
    ...(i < rest.length ? [`+ ${rest[i].trim()}`] : []),
  ]).flat();
};
async function compare(browser, check, commit, old) {
  const page = await build();
  const [before, after] = [folder(), folder()];
  const from = old && isOtherHarness(commit) ? await serverOf(path.join(old, 'harness')) : serve;
  const wrong = (
    await Promise.all([write(browser, old ? path.join(old, 'page') : page, before, from), write(browser, page, after)])
  ).flat();
  check(wrong.length === 0, 'every screen is drawn', wrong.join(', '));
  if (!old) console.log(`same the commit ${commit.slice(0, 7)} has no web/, so this page was drawn twice`);
  const names = differences(before, after).map((one) => one.split(' ')[0]);
  const out = path.join(REPO, 'web/.cache/looks');
  rmSync(out, { recursive: true, force: true });
  for (const name of names) {
    for (const [side, from] of Object.entries({ base: before, head: after })) {
      mkdirSync(path.join(out, side), { recursive: true });
      cpSync(path.join(from, name), path.join(out, side, name));
    }
    const lines = name.endsWith('.png') ? [] : linesOf(...[before, after].map((at) => readFileSync(path.join(at, name), 'utf8')));
    console.log(
      `changed web/.cache/looks/{base,head}/${name}${lines.length ? `: ${lines.slice(0, 6).join(' | ')}${lines.length > 6 ? ` | ... and ${lines.length - 6} more` : ''}` : ''}`,
    );
  }
  if (!old) check(names.length === 0, 'twice the same bytes', names.join(', '));
  return [`${names.length} of ${readdirSync(after).length} files differ from ${commit.slice(0, 7)}`];
}
const BASE = process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : null;
const [target] = process.argv.slice(2).filter((one) => !one.startsWith('--') && one !== BASE);
let old = null;
try {
  if (BASE !== null) old = baseOf(BASE);
} catch (error) {
  // Too little time to build the base says nothing about this page.
  console.log(`${exitOf(error) === 1 ? 'WRONG' : 'NO RESULT'} ${error.message}`);
  process.exit(exitOf(error));
}
await test(
  async ({ browser, check }) => {
    if (BASE !== null) return compare(browser, check, BASE, old);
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
