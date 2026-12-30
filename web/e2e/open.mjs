// What the tests in a browser share: the page built from the source of now, the real server with an invented roadmap, and a page that keeps what went wrong in it.
// Every folder is new and goes with the process, however it ends, and every port is a free one.
import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import path from 'node:path';
import axeCore from 'axe-core';
import { createDashboardServer, shutdown } from '../../harness/dashboard/server.mjs';
import { createFakeOrca } from '../../harness/test-support/demo.mjs';
import { richDemo } from '../../harness/test-support/ui-fixtures.mjs';
import { children, launch } from '../scripts/shell.mjs';
import { sweep } from '../scripts/sweep.mjs';

const WEB = path.join(import.meta.dirname, '..');
const CACHE = path.join(WEB, '.cache');
const made = [];
process.on('exit', () => {
  for (const one of made) rmSync(one, { recursive: true, force: true });
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(128 + constants.signals[signal]));

/** A new folder below web/, so that a copy of the source finds the packages of web/node_modules. */
export function folder() {
  mkdirSync(CACHE, { recursive: true });
  if (made.length === 0) sweep(CACHE, /^e2e-(\d+)-/); // of a test that was killed
  const at = mkdtempSync(path.join(CACHE, `e2e-${process.pid}-`));
  made.push(at);
  return at;
}

/** Writes `to` for `from`. A text that does not stand there exactly once is an error: otherwise a test would pass with the healthy page. */
export function edit(file, from, to) {
  const text = readFileSync(file, 'utf8');
  const count = text.split(from).length - 1;
  if (count !== 1) throw new Error(`${path.basename(file)}: ${count} places instead of 1 for ${from.slice(0, 80)}`);
  writeFileSync(
    file,
    text.replace(from, () => to),
  );
}
/** Runs build.mjs in a copy of web/ and gives { code, text, page }, with the built page in the folder `page`. `changes`: [file, text, other text]. `more`: files that only the copy has, by name. */
export async function tryBuild(changes = [], more = {}) {
  const at = folder();
  const web = path.join(at, 'web');
  for (const name of ['src', 'scripts', 'licenses', 'index.html', 'favicon.svg'])
    cpSync(path.join(WEB, name), path.join(web, name), { recursive: true });
  mkdirSync(path.join(web, 'node_modules')); // empty, and no link: the packages are further up
  for (const [file, from, to] of changes) edit(path.join(web, file), from, to);
  for (const [file, text] of Object.entries(more)) writeFileSync(path.join(web, file), text);
  const page = path.join(at, 'page');
  return new Promise((done) => {
    execFile(process.execPath, [path.join(web, 'scripts/build.mjs'), '--out', page], (error, text) =>
      done({ code: error?.code ?? 0, text, page }),
    );
  });
}
/** The folder of the built page. */
export async function build(changes, more) {
  const { code, text, page } = await tryBuild(changes, more);
  if (code !== 0) throw new Error(text);
  return page;
}

/** The real server over a built page. `options` go to createDashboardServer, `overrides` to the invented Orca. */
export async function serve(publicDir, { demo = richDemo(), overrides = {}, port = 0, ...options } = {}) {
  const orca = createFakeOrca(demo, overrides);
  const server = createDashboardServer({ publicDir, orca, env: {}, log: () => {}, ...options });
  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', done);
  });
  const own = server.address().port;
  return { url: `http://127.0.0.1:${own}`, port: own, demo, orca, stop: (graceMs = 200) => shutdown(server, { graceMs }) };
}

/**
 * A page of its own, with what went wrong beside it: `outside` the requests that left 127.0.0.1, `refused` the answers from 400 on, `said` the errors and warnings of the console, `asked` the questions of beforeunload.
 * `rest()` waits until no request is open and nothing has moved for a moment.
 */
export async function openPage(browser, { before = null, ...options } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    ...options,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  if (before !== null) await page.addInitScript(before);
  const seen = { outside: [], refused: [], said: [], asked: 0 };
  const open = new Set();
  let moves = 0;
  const end = (request) => {
    open.delete(request);
    moves += 1;
  };
  page.on('request', (request) => {
    open.add(request);
    moves += 1;
    const { protocol, hostname } = new URL(request.url());
    if (/^(http|ws)s?:$/.test(protocol) && hostname !== '127.0.0.1') seen.outside.push(request.url());
  });
  page.on('requestfinished', end);
  page.on('requestfailed', end);
  page.on('response', (response) => {
    end(response.request()); // the end of a body that nobody reads is never told
    if (response.status() < 400) return;
    const { pathname } = new URL(response.url());
    seen.refused.push(`${response.status()} ${response.request().method()} ${pathname}`);
  });
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) seen.said.push(message.text());
  });
  page.on('pageerror', ({ message }) => seen.said.push(message));
  page.on('dialog', async (dialog) => {
    if (dialog.type() === 'beforeunload') seen.asked += 1;
    await dialog.accept();
  });
  const rest = async (ms = 100) => {
    const until = performance.now() + 10_000;
    for (let before = -1; before !== moves || open.size > 0;) {
      before = moves;
      if (performance.now() > until) throw new Error(`no answer in 10 s from ${[...open].map((one) => one.url()).join(', ')}`);
      await page.waitForTimeout(ms);
    }
  };
  return { page, context, seen, rest, close: () => context.close() };
}
/** What the page says of itself: the screen that somebody can use, the number of faults, and their names. */
export const tell = (page) =>
  page.evaluate(() => ({
    ready: document.documentElement.dataset.ready ?? 'none',
    faults: document.documentElement.dataset.faults ?? 'none',
    list: (globalThis.ckFaults ?? []).map(({ kind, where }) => `${kind}${where && ` @ ${where}`}`),
  }));
/** Does the browser refuse HTML from a text, and a policy that would allow it? */
export const isLocked = (page) =>
  page.evaluate(() => {
    const isRefused = (run) => {
      try {
        run();
        return false;
      } catch (error) {
        return error instanceof TypeError;
      }
    };
    const html = isRefused(() => {
      document.createElement('div').innerHTML = '<b>x</b>';
    });
    return html && isRefused(() => trustedTypes.createPolicy('x', { createHTML: (text) => text }));
  });

/** What axe-core says about the page as it is now, with the rules of WCAG 2.2 AA: { violations, incomplete }. */
export async function axe(page) {
  await page.evaluate(axeCore.source);
  return page.evaluate(() =>
    globalThis.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }),
  );
}

/** Runs a test with a browser and prints its verdict as the last line. `check(isRight, name, seen)` prints only what is wrong, and with --verbose all. */
export async function test(body, { args = [] } = {}) {
  const isVerbose = process.argv.includes('--verbose');
  const began = performance.now();
  let all = 0;
  let wrong = 0;
  const check = (isRight, name, seen = '') => {
    all += 1;
    if (!isRight) wrong += 1;
    if (!isRight || isVerbose) console.log(`${isRight ? 'ok   ' : 'WRONG'} ${name}${seen === '' ? '' : `: ${seen}`}`);
  };
  const browser = await launch({ args });
  let words = [];
  try {
    words = (await body({ browser, check })) ?? [];
  } catch (error) {
    check(false, 'the test itself', error.stack);
  } finally {
    await browser.close();
  }
  check(
    children().length === 0,
    'nothing is left running',
    children()
      .map(({ args: line }) => line.slice(0, 80))
      .join(', '),
  );
  const seconds = ((performance.now() - began) / 1000).toFixed(1);
  console.log([`${wrong === 0 ? 'ok' : 'FAIL'} ${all} checks, ${wrong} wrong`, ...words, `${seconds} s`].join(', '));
  process.exit(wrong === 0 ? 0 : 1);
}
/** Runs `run` for every item, a few at a time. */
export async function each(items, atOnce, run) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      while (queue.length > 0) await run(queue.shift());
    }),
  );
}
