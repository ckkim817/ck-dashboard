// Do the four probes find every fault of probe-pages.mjs, and nothing on the pages that are fine? Each page also names what axe-core says about it, so a new version of axe-core that sees more or less is noticed here.
//   slot-lock --pool browser -- node web/e2e/probe-cases.mjs [--verbose]
import { axe, each, test } from './open.mjs';
import { BAD, GOOD, html } from './probe-pages.mjs';
import { contrast, keyboard, overflow, targets } from './probes.mjs';

const jobs = [
  ...Object.entries(GOOD).map(([name, [body, css, expected = '']]) => ({ name: `fine: ${name}`, body, css, kind: '', expected })),
  ...Object.entries(BAD).map(([name, [body, css, kind, expected]]) => ({ name: `fault ${name}`, body, css, kind, expected })),
];
await test(
  async ({ browser, check }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    let silent = 0;
    await each(jobs, 4, async ({ name, body, css, kind, expected }) => {
      const [page, lab] = await Promise.all([context.newPage(), context.newPage()]);
      const found = [];
      page.on('pageerror', ({ message }) => found.push({ kind: 'its own script', text: message }));
      await page.setContent(html(body, css));
      const { violations, incomplete } = await axe(page);
      const said = [...violations.map(({ id }) => id), ...incomplete.map(({ id }) => `${id}?`)].join(' ');
      // The walk of the keyboard closes popups, so it comes last.
      found.push(...(await targets(page)), ...(await contrast(page, lab)), ...(await overflow(page)), ...(await keyboard(page, lab)));
      await Promise.all([page.close(), lab.close()]);
      if (kind !== '' && said === '') silent += 1;
      const kinds = [...new Set(found.map((one) => one.kind))].join();
      check(
        kinds === kind && said === expected,
        name,
        `the probes: ${found.map((one) => `${one.kind}: ${one.text}`).join(' ; ') || 'nothing'} | axe: ${said || 'nothing'}`,
      );
    });
    const [thin, lab] = await Promise.all([browser.newPage({ deviceScaleFactor: 1 }), context.newPage()]);
    await thin.setContent(html('<p>글</p>'));
    const refused = await contrast(thin, lab).then(
      () => 'accepted',
      ({ message }) => message,
    );
    check(/deviceScaleFactor 2/.test(refused), 'a context with one pixel for each CSS pixel is refused', refused);
    return [`${Object.keys(BAD).length} faults (axe-core says nothing about ${silent}), ${Object.keys(GOOD).length} pages that are fine`];
  },
  { args: ['--disable-frame-rate-limit'] },
);
