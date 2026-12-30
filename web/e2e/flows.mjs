// What a person does with the page, from the click to the server and back: six flows, and the question before a page with an open write is left.
//   slot-lock --pool browser -- node web/e2e/flows.mjs [--verbose]
import { setTimeout as delay } from 'node:timers/promises';
import { callsOf } from '../../harness/test-support/demo.mjs';
import { build, isLocked, openPage, serve, tell, test } from './open.mjs';

const BOARD = '?parent=DEMO-1';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const card = (page, key) => page.getByRole('region', { name: '보드' }).getByRole('button', { name: key });
const status = (page, text) => page.getByRole('status').filter({ hasText: text }).waitFor();
const bodyOf = (demo, key) => demo.issues.find(({ identifier }) => identifier === key).description;
/** Something that waits until somebody lets it go. */
const gate = () => {
  const { promise, resolve } = Promise.withResolvers();
  return { isOpen: promise, open: resolve };
};
const expect = (isRight, text) => {
  if (!isRight) throw new Error(text);
};

/** Each has a server and a page of its own. `ready` is what html[data-ready] says at the end, and `noise` are the failures that the flow makes on purpose: the answers from 400 on, and the lines in the console. */
const FLOWS = {
  'a summary is saved, and is there after the page has been read again': {
    ready: 'showing',
    run: async ({ page, site }) => {
      await page.goto(`${site.url}/${BOARD}`);
      await card(page, 'DEMO-7').click();
      await page.getByLabel('요약').fill('연체료를 하루에 한 번 계산한다.');
      await button(page, '저장').click();
      await status(page, '요약을 저장했습니다: DEMO-7.');
      expect(bodyOf(site.demo, 'DEMO-7').includes('연체료를 하루에 한 번 계산한다.'), 'the server has not got the text');
      await page.reload();
      await page.getByLabel('요약').waitFor();
      const shown = await page.getByLabel('요약').inputValue();
      expect(shown === '연체료를 하루에 한 번 계산한다.', `the field says ${shown}`);
      expect(new URL(page.url()).searchParams.get('issue') === 'DEMO-7', `the address is ${page.url()}`);
    },
  },
  'the sample, and back to the real board': {
    ready: 'showing',
    run: async ({ page, site }) => {
      await page.goto(`${site.url}/${BOARD}`);
      await card(page, 'DEMO-7').waitFor();
      await button(page, '샘플').click();
      await button(page, '실제 로드맵').waitFor();
      expect(new URL(page.url()).search === '?demo=1', `the address of the sample is ${page.url()}`);
      await page.goBack();
      await button(page, '샘플').waitFor();
      await card(page, 'DEMO-7').waitFor();
      expect(new URL(page.url()).searchParams.get('parent') === 'DEMO-1', `the address is ${page.url()}`);
    },
  },
  'the board is read again by the clock while a Korean letter is composed': {
    ready: 'showing',
    run: async ({ page, context, site, requests }) => {
      await page.clock.install();
      await page.goto(`${site.url}/${BOARD}`);
      await card(page, 'DEMO-7').click();
      const field = page.getByLabel('요약');
      await field.fill('');
      await field.evaluate((input) => {
        globalThis.ends = 0;
        input.addEventListener('compositionend', () => (globalThis.ends += 1));
      });
      const keys = await context.newCDPSession(page);
      const compose = (text) => keys.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      await compose('ㅎ');
      await compose('하');
      site.demo.issues.find(({ identifier }) => identifier === 'DEMO-8').title = '그사이 바뀐 제목';
      const reads = requests().length;
      await page.clock.runFor(130_000);
      await card(page, 'DEMO-8').filter({ hasText: '그사이 바뀐 제목' }).waitFor();
      expect(requests().length > reads, 'the clock has read nothing');
      await compose('한');
      await keys.send('Input.insertText', { text: '한' });
      await compose('그');
      await compose('글');
      await keys.send('Input.insertText', { text: '글' });
      const [text, ends] = [await field.inputValue(), await page.evaluate(() => globalThis.ends)];
      expect(text === '한글' && ends === 2, `the field says ${JSON.stringify(text)} after ${ends} compositions`);
      expect(await field.evaluate((input) => input === document.activeElement), 'the field has lost the focus');
    },
  },
  'an issue is made from nothing but a title': {
    ready: 'showing',
    run: async ({ page, site }) => {
      await page.goto(`${site.url}/${BOARD}`);
      await button(page, '새 이슈').click();
      await page.getByLabel('제목').fill('예약 취소 알림');
      await page.keyboard.press('Enter');
      await status(page, '이슈를 만들었습니다: DEMO-91.');
      await card(page, 'DEMO-91').filter({ hasText: '예약 취소 알림' }).waitFor();
      const { title } = site.demo.issues.find(({ identifier }) => identifier === 'DEMO-91');
      expect(title === '예약 취소 알림' && site.demo.children['DEMO-1'].includes('DEMO-91'), 'the server has not got the issue');
    },
  },
  'a move to the sample while a summary is saved, and the answer is lost': {
    ready: 'showing',
    noise: [/^Failed to load resource: net::ERR_CONNECTION_RESET$/],
    run: async ({ page, site, requests }) => {
      const answer = gate();
      await page.route('**/api/issues/**', async (route) => {
        await route.fetch();
        await answer.isOpen;
        await route.abort('connectionreset');
      });
      await page.goto(`${site.url}/${BOARD}`);
      await card(page, 'DEMO-7').click();
      await page.getByLabel('요약').fill('응답이 오지 않은 글');
      await button(page, '저장').click();
      await button(page, '샘플').click();
      await button(page, '실제 로드맵').waitFor();
      answer.open();
      await status(page, '요약을 저장했습니다: DEMO-7.');
      expect(new URL(page.url()).search === '?demo=1', `the address is ${page.url()}`);
      expect(bodyOf(site.demo, 'DEMO-7').includes('응답이 오지 않은 글'), 'the server has not got the text');
      expect(requests('POST').length + requests('PATCH').length + requests('PUT').length === 1, 'the text was sent more than once');
    },
  },
  'the server ends while it makes an issue, and starts again': {
    ready: 'showing',
    noise: [
      /^503 POST \/api\/issues$/,
      /^Failed to load resource: the server responded with a status of 503 /,
      /^Failed to load resource: net::ERR_(CONNECTION_REFUSED|CONNECTION_RESET|EMPTY_RESPONSE)$/,
    ],
    overrides: ({ isOpen }) => ({
      saveIssue: async (query, original) => {
        await isOpen;
        return original(query);
      },
    }),
    run: async ({ page, site, requests, held, start }) => {
      await page.goto(`${site.url}/${BOARD}`);
      await button(page, '새 이슈').click();
      await page.getByLabel('제목').fill('서버가 꺼진 사이');
      await button(page, '이슈 만들기').click();
      await status(page, '만들기 요청을 보냈습니다.');
      while (callsOf(site.orca, 'saveIssue').length === 0) await delay(5);
      await site.stop();
      const question = page.getByRole('region', { name: '확인할 것' });
      await question.getByText('이슈를 만들었는지 알 수 없습니다: 서버가 꺼진 사이.').waitFor();
      await start();
      await button(page, '다시 확인').click();
      await question.getByText('지금 다시 읽어 보니 없습니다.').waitFor();
      expect(requests('POST').length === 1, `${requests('POST').length} requests to make it`);
      held.open();
      await button(page, '닫기').click();
      await question.waitFor({ state: 'detached' });
      await button(page, '취소').click();
      expect(requests('POST').length === 1, `${requests('POST').length} requests to make it at the end`);
    },
  },
  'the page is left before a summary is saved, and after': {
    ready: 'showing',
    overrides: ({ isOpen }) => ({
      saveIssue: async (query, original) => {
        await isOpen;
        return original(query);
      },
    }),
    run: async ({ page, site, seen, held }) => {
      await page.goto(`${site.url}/${BOARD}`);
      await card(page, 'DEMO-7').click();
      await page.getByLabel('요약').fill('떠나기 전에 쓴 글');
      await button(page, '저장').click();
      await status(page, '저장 요청을 보냈습니다.');
      await page.reload();
      expect(seen.asked === 1, `the page has asked ${seen.asked} times while the text was on its way`);
      held.open();
      await page.getByLabel('요약').fill('저장하고 떠나는 글');
      await button(page, '저장').click();
      await status(page, '요약을 저장했습니다: DEMO-7.');
      await page.reload();
      await page.getByLabel('요약').waitFor();
      expect(seen.asked === 1, `the page has asked ${seen.asked} times, also after the text was saved`);
    },
  },
};

const page = await build();
await test(async ({ browser, check }) => {
  await Promise.all(
    Object.entries(FLOWS).map(async ([name, { run, ready, noise = [], overrides = () => ({}) }]) => {
      const held = gate();
      const options = { overrides: overrides(held) };
      let site = await serve(page, options);
      const own = await openPage(browser);
      const sent = [];
      own.page.on('request', (request) => {
        const { pathname } = new URL(request.url());
        if (pathname.startsWith('/api/')) sent.push(request.method());
      });
      const start = async () => {
        site = await serve(page, { ...options, demo: site.demo, port: site.port });
      };
      const cause = await run({
        ...own,
        site,
        held,
        start,
        requests: (method) => sent.filter((one) => method === undefined || one === method),
      }).then(
        () => '',
        (error) => error.message.split('\n').slice(0, 3).join(' '),
      );
      held.open();
      await own.page
        .locator(`html[data-ready=${ready}]`)
        .waitFor({ timeout: 3000 })
        .catch(() => {});
      const { faults, list, ...said } = await tell(own.page);
      const wrong = [...own.seen.refused, ...own.seen.said].filter((line) => !noise.some((one) => one.test(line)));
      check(cause === '', name, cause);
      check(said.ready === ready && faults === '0', `  data-ready and data-faults`, [said.ready, faults, ...list].join(' ; '));
      check(wrong.length === 0, '  no answer from 400 on and no line in the console but those that it makes', wrong.join(' ; '));
      check(own.seen.outside.length === 0, '  no request leaves 127.0.0.1', own.seen.outside.join(' ; '));
      check(await isLocked(own.page), '  the browser refuses HTML from a text');
      await own.close();
      await site.stop();
    }),
  );
});
