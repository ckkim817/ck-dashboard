// npm run drive: uses the lab the way a person does, with a mouse and a keyboard, and compares what is on the screen before and
// after. Every line begins with the acceptance criterion it proves. `npm run drive -- sun` drives one world.

import { agenda, plain } from '../src/model/agenda.mjs';
import { around, isPast, toModel } from '../src/model/state.mjs';
import { MARKS } from '../src/shell/notes.mjs';
import { WORLDS } from '../src/worlds/index.mjs';
import { openChrome, STEADY } from './browser.mjs';
import { describe, handleOf, take } from './hand.mjs';
import { LIVE, pause, pooled, read, startLab } from './lab.mjs';
import { changed, coarse, cut, decode, oklab, palette } from './pixels.mjs';
import { written } from './written.mjs';

const ROUNDS = 20;
const only = process.argv.slice(2);

const problems = [];
const say = (ok, name, text) => {
  if (!ok) problems.push(`${name}: ${text}`);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(16)} ${text}`);
};

// The lab knows a parent, so that D leads to Live. What Live answers comes from here: the demo, and later the demo one step on.
const lab = await startLab({ env: { ROADMAP_PARENT: 'DEMO-1' } });
const browser = await openChrome();
const [demo, rich] = await Promise.all(['/api/demo', '/lab/specimen/rich'].map((route) => read(lab.origin, route)));
const model = toModel(demo);
const BROKEN = { ok: false, error: { code: 'linear_unavailable' } }; // what Live answers without a snapshot
const seenRequests = [];
let opened = 0;

// ---- pages

/** Opens the lab. `live` holds the snapshot that Live answers with, or null when it fails, and may be changed while the page is open. */
async function open(query, { live = null, ...options } = {}) {
  opened += 1;
  const page = await browser.open(`${lab.origin}/?${query}`, { ...options, before: async (fresh) => {
    await fresh.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.violations = [];
      addEventListener('securitypolicyviolation', (event) => { violations.push(event.violatedDirective + ' ' + event.blockedURI); });
      navigator.clipboard.writeText = async (text) => { window.copied = text; }; // the clipboard of whoever runs this stays as it is
    ` });
    if (live) await answerFor(fresh, live);
  } });
  await page.ready(40_000);
  return page;
}

/** Live as the dashboard would answer it: with an ETag, and 304 while nothing has changed. `live.wait` holds the answer back. */
async function answerFor(page, live) {
  page.on('Fetch.requestPaused', async ({ requestId, request }) => {
    await live.wait;
    live.given = live.version;
    const etag = `"${live.version}"`;
    const isKnown = request.headers['If-None-Match'] === etag;
    page.send('Fetch.fulfillRequest', {
      requestId, responseCode: isKnown ? 304 : 200,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'ETag', value: etag }],
      ...(isKnown ? {} : { body: Buffer.from(JSON.stringify(live.snapshot ? { ok: true, result: live.snapshot } : BROKEN)).toString('base64') }),
    }).catch(() => {}); // the page may be gone
  });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/snapshot*' }, ...(live.instead ? [{ urlPattern: live.instead }] : [])] });
}

/** Nothing went wrong on a page: no console error, nothing against the policy. */
async function close(page, name) {
  const violations = await page.evaluate('violations');
  seenRequests.push(...page.requests);
  if (page.log.length || violations.length) say(false, name, `console: ${[...page.log, ...violations].join(' | ').slice(0, 400)}`);
  await page.close();
}

const shot = async (page) => decode(await page.picture());
const isSame = (one, other) => changed(coarse(one), coarse(other), 16) === 0; // to the eye: the GPU does not repeat every edge
const percent = (share) => `${(share * 100).toFixed(2)}%`;
const addressOf = (page) => page.evaluate('location.search');
const openedOn = async (page) => new URLSearchParams(await addressOf(page)).get('inspect');
/** The one line that the switcher has to say. */
const saidOn = (page) => page.evaluate("document.querySelector('#lab').shadowRoot.querySelector('.say').textContent");
/** The key of the issue that has the focus. */
const focusOf = async (page, about = model) => {
  const text = await page.evaluate("document.querySelector('#lab').shadowRoot.activeElement?.textContent ?? ''");
  return about.issues.find((issue) => text.startsWith(`${issue.title}.`))?.key ?? null;
};

/** After a key or a click: waits until the screen has begun to move, or has decided not to, and is at rest again. */
async function settled(page) {
  await page.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await page.ready(20_000);
}
async function press(page, code, options) {
  await page.press(code, options);
  await settled(page);
}

/** The middle of the first line of a title, which may be the space between two words, or of its first letter where every letter is a quad. */
async function middleOf(page, key) {
  const { quads: [quad] } = (await describe(page)).find((issue) => issue.key === key);
  return [(quad[0] + quad[4]) / 2, (quad[1] + quad[5]) / 2];
}

async function clickOn(page, key, times) {
  await page.click(...await middleOf(page, key), times);
  await settled(page);
}

/** Points at a title. Two moves, because the first may only have left another one. */
async function pointAt(page, key) {
  const [x, y] = await middleOf(page, key);
  await page.move(x - 2, y);
  await page.move(x, y);
  await pause(200);
  await settled(page);
  return [x, y];
}

async function tabTo(page, key, about = model) {
  for (let step = 0; step <= about.issues.length; step += 1) {
    await page.press('Tab');
    if (await focusOf(page, about) === key) return settled(page);
  }
  throw new Error(`Tab never reaches ${key}`);
}

/** How far the titles of two descriptions are apart, in px, and which states differ. */
function compare(one, other) {
  let apart = 0;
  const states = [];
  for (const issue of one) {
    const now = other.find((candidate) => candidate.key === issue.key);
    if (now?.state !== issue.state || now.shown !== issue.shown || now.quads.length !== issue.quads.length) {
      states.push(`${issue.key} ${issue.state} to ${now?.state}`);
    }
    else issue.quads.flat().forEach((value, index) => { apart = Math.max(apart, Math.abs(value - now.quads.flat()[index])); });
  }
  return { apart, states };
}

// ---- C5, C8, D5, D6: what a world answers to the mouse and to the keyboard, without motion

async function answers({ name, no }) {
  const page = await open(`w=${no}&data=demo`, { reduced: true });
  const rest = await shot(page);
  const plainly = await describe(page);

  await pointAt(page, 'DEMO-5');
  const pointed = await shot(page);
  const { hard } = around(model, 'DEMO-5');
  const lit = await describe(page);
  const kept = [];
  const gone = [];
  for (const { key, quads } of plainly) {
    if (!quads.length) continue;
    const now = lit.find((issue) => issue.key === key).quads;
    (hard.has(key) ? kept : gone).push([key, now.length ? strengthOf(pointed, now) / strengthOf(rest, quads) : 0]);
  }
  const [weakest, strongest] = [Math.min(...kept.map(([, share]) => share)), Math.max(...gone.map(([, share]) => share))];
  const list = (all) => all.map(([key, share]) => `${key.slice(5)} ${share.toFixed(2)}`).join(', ');
  say(weakest > 0.6 && strongest < 0.6, `C5 ${name}`, `DEMO-5 pointed at: related stay (${list(kept)}), others recede (${list(gone)})`);

  await page.move(4, 4);
  await pause(300);
  await settled(page);
  say(isSame(rest, await shot(page)), `C5 ${name}`, 'the hand is gone, and so is the answer');

  await tabTo(page, 'DEMO-5');
  const focused = await shot(page);
  say(isSame(pointed, focused), `D6 ${name}`, `Tab shows the same as the hand, ${percent(changed(pointed, focused, STEADY))} differs`);

  // Enter opens, Esc goes back to the same picture with the same focus, another Esc lets the focus go.
  await press(page, 'Enter');
  const isOpen = (await addressOf(page)).includes('inspect=DEMO-5');
  await press(page, 'Escape');
  say(isOpen && await focusOf(page) === 'DEMO-5' && isSame(focused, await shot(page)), `C8 ${name}`,
    'Enter opens DEMO-5, Esc brings back the picture and the focus');

  await page.key('keyDown', 'Space', { key: ' ' });
  await pause(250);
  const held = await describe(page);
  await page.key('keyUp', 'Space', { key: ' ' });
  await pause(100);
  await settled(page);
  const isReady = ['DEMO-7', 'DEMO-9'].every((key) => held.find((issue) => issue.key === key).state === 'ready');
  say(isReady && isSame(focused, await shot(page)), `D5 ${name}`, 'Space finishes DEMO-5 without motion, and letting go takes it back');
  await press(page, 'Escape');
  await settled(page);
  say(isSame(rest, await shot(page)), `D6 ${name}`, 'Esc ends the walk');

  await close(page, name);

  // Every issue can be reached and is shown then, can be finished for a try unless it is over, and can be opened.
  const walk = await open(`w=${no}&data=demo`, { reduced: true });
  const [order, unseen, untried, unopened] = [[], [], [], []];
  for (let step = 0; step < model.order.length; step += 1) {
    await walk.press('Tab');
    await settled(walk);
    const key = await focusOf(walk);
    order.push(key);
    if (isSame(rest, await shot(walk))) unseen.push(key);
    await walk.key('keyDown', 'Space', { key: ' ' });
    await pause(120);
    const tried = (await describe(walk)).find((issue) => issue.key === key)?.state;
    await walk.key('keyUp', 'Space', { key: ' ' });
    await settled(walk);
    if (tried !== (model.get(key)?.state === 'canceled' ? 'canceled' : 'done')) untried.push(`${key} is ${tried}`);
    await press(walk, 'Enter');
    if (!(await addressOf(walk)).includes(`inspect=${key}`)) unopened.push(key);
    await press(walk, 'Escape');
  }
  say(order.join() === model.order.join() && !unseen.length, `D6 ${name}`,
    `Tab walks ${order.length} issues in the order of the dependencies, and all are to be seen ${unseen.join(', ')}`);
  say(!untried.length && !unopened.length, `D6 ${name}`,
    `Space finishes every one of them for a try, and Enter opens it ${[...untried, ...unopened].join(', ')}`);
  await close(walk, name);

  // A soft partner is there only when somebody asks.
  const without = structuredClone(demo);
  for (const issue of without.issues) issue.deps.soft = [];
  const [soft, hardOnly] = await Promise.all([demo, without]
    .map((snapshot) => open(`w=${no}&data=live`, { reduced: true, live: { snapshot, version: 1 } })));
  const [restSoft, restHard] = await Promise.all([soft, hardOnly].map(shot));
  await Promise.all([soft, hardOnly].map((other) => pointAt(other, 'DEMO-9')));
  const [askedSoft, askedHard] = await Promise.all([soft, hardOnly].map(shot));
  const more = changed(askedSoft, askedHard, STEADY);
  say(isSame(restSoft, restHard) && more > 0.0003, `C5 ${name}`,
    `DEMO-8, the soft partner of DEMO-9, changes ${percent(more)} of the picture when asked, and nothing at rest`);
  await Promise.all([soft, hardOnly].map((other) => close(other, name)));
}

/** How much a title stands out from the ground it is on. */
function strengthOf(picture, quads) {
  const distances = quads.map((quad) => {
    const [xs, ys] = [0, 1].map((axis) => quad.filter((_, index) => index % 2 === axis));
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    const part = cut(picture, { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y });
    const colours = palette(part).filter(({ share }) => share > 0.02).map(({ rgb }) => oklab(rgb));
    return Math.max(0, ...colours.map((colour) => Math.hypot(...colour.map((value, axis) => value - colours[0][axis]))));
  });
  return distances.reduce((sum, distance) => sum + distance, 0) / distances.length;
}

// ---- C6 and C8: a drag with the mouse, Space, and a double click, in full motion

async function drags({ name, no }) {
  const page = await open(`w=${no}&data=demo`);
  const start = await describe(page);
  const stateOf = async (key) => (await describe(page)).find((issue) => issue.key === key).state;
  const hand = await take(page, await handleOf(page, 'DEMO-5'));
  await hand.to(0.5);
  const half = [await stateOf('DEMO-7'), await stateOf('DEMO-9')];
  await hand.to(1);
  await pause(120);
  const full = [await stateOf('DEMO-7'), await stateOf('DEMO-9')];
  await hand.letGo();
  await pause(1000);
  const { apart, states } = compare(start, await describe(page));
  say(half.every((state) => state === 'blocked') && full.every((state) => state === 'ready'), `C6 ${name}`,
    `DEMO-5 dragged: DEMO-7 and DEMO-9 are ${half.join(', ')} half way and ${full.join(', ')} at the end`);
  say(!states.length && apart <= 1, `C6 ${name}`, `a second after letting go everything is within ${apart.toFixed(2)} px ${states.join(', ')}`);

  // The empty ground, which some worlds turn or pull as well: caught by a click on its way back, and at once a title is pulled.
  const ground = await take(page, { x: 6, y: 6, dx: 300, dy: 60 });
  await ground.to(1);
  await ground.letGo();
  await pause(60);
  await page.click(6, 6);
  await pause(60);
  const next = await take(page, await handleOf(page, 'DEMO-5'));
  await next.to(0.5);
  await next.letGo();
  await pause(1000);
  await page.ready();
  const again = compare(start, await describe(page));
  say(!again.states.length && again.apart <= 1, `C6 ${name}`,
    `the ground dragged, clicked and left for DEMO-5: a second later everything is within ${again.apart.toFixed(2)} px ${again.states.join(', ')}`);

  // The same with Space, which needs 400 ms from now to finished. The page itself looks at the clock.
  await page.ready();
  await tabTo(page, 'DEMO-5');
  const isFree = "['DEMO-7', 'DEMO-9'].every((key) => lab.describe().find((issue) => issue.key === key).state === 'ready')";
  await page.evaluate(`window.held = new Promise((resolve) => addEventListener('keydown', (event) => {
    const look = () => { if (${isFree}) resolve(performance.now() - event.timeStamp); else requestAnimationFrame(look); };
    look();
  }, { once: true })); 0`);
  await page.key('keyDown', 'Space', { key: ' ' });
  const took = await page.evaluate('Promise.race([window.held, new Promise((resolve) => setTimeout(resolve, 3000, Infinity))])');
  await page.key('keyUp', 'Space', { key: ' ' });
  await pause(1000);
  await press(page, 'Escape');
  await page.ready();
  const back = compare(start, await describe(page));
  say(took > 200 && took < 800 && !back.states.length && back.apart <= 1, `C6 ${name}`,
    `Space held: both can start after ${took.toFixed(0)} ms, and let go they are back within ${back.apart.toFixed(2)} px ${back.states.join(', ')}`);

  await clickOn(page, 'DEMO-5', 2);
  say(await openedOn(page) === 'DEMO-5', `C8 ${name}`, 'a double click opens DEMO-5 and leaves it open');
  await close(page, name);
}

// ---- C7, and what must not depend on how a screen was reached: a reload, another size

async function rests({ name, no }) {
  const still = await open(`w=${no}&data=cycle`);
  const before = await shot(still);
  await pause(3000);
  const moved = changed(before, await shot(still), 0);
  say(moved === 0, `C7 ${name}`, `cycle, where nobody works: ${percent(moved)} of the pixels after 3 s`);
  await close(still, name);

  for (const query of [`w=${no}&data=demo`, `w=${no}&data=demo&inspect=DEMO-5`]) {
    const what = query.includes('inspect') ? 'open' : 'at rest';
    const [page, small] = await Promise.all([open(query, { reduced: true }), open(query, { reduced: true, width: 1280, height: 800 })]);
    const first = await shot(page);
    await page.send('Page.reload');
    await pause(100);
    await page.ready(40_000);
    say(isSame(first, await shot(page)), `A5 ${name}`, `${what}: the same picture after a reload`);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await pause(250);
    await settled(page);
    const [resized, fresh] = [await shot(page), await shot(small)];
    say(isSame(resized, fresh), `D3 ${name}`,
      `${what}: a window that was resized shows what a new one shows, ${percent(changed(resized, fresh, STEADY))} differs`);
    await Promise.all([page, small].map((other) => close(other, name)));
  }
}

// ---- C8: a title opens wherever it is pressed, and everything the issue says can be read

async function presses({ name, no }) {
  for (const data of ['demo', 'cycle']) {
    const page = await open(`w=${no}&data=${data}`, { reduced: true });
    const titles = (await describe(page)).filter((issue) => issue.quads.length);
    const wrong = [];
    for (const { key } of titles) {
      await clickOn(page, key);
      const now = await openedOn(page);
      if (now !== key) wrong.push(`${key} opens ${now}`);
      if (now) await press(page, 'Escape');
    }
    say(!wrong.length, `C8 ${name}`,
      `${data}: ${titles.length - wrong.length} of ${titles.length} titles open when pressed in the middle ${wrong.join(', ')}`);
    await close(page, name);
  }
}

/** The widest place between two words of the small print where there is nothing, or null where a line is one element. */
const GAP = `(() => {
  const boxes = [...document.querySelectorAll('#world [data-text], #world [data-text] *')]
    .filter((one) => !one.childElementCount && one.textContent.trim())
    .map((word) => word.getBoundingClientRect());
  const gaps = boxes.slice(1).map((box, index) => {
    const before = boxes[index];
    return { x: (before.right + box.left) / 2, y: (box.top + box.bottom) / 2, wide: box.left - before.right, down: box.top - before.top };
  });
  return gaps.filter(({ wide, down }) => wide > 0 && wide < 40 && Math.abs(down) < 8)
    .filter(({ x, y }) => !document.elementFromPoint(x, y)?.closest('[data-text]'))
    .toSorted((a, b) => b.wide - a.wide)[0] ?? null;
})()`;

async function reads({ name, no }) {
  const page = await open(`w=${no}&data=demo`, { reduced: true });
  await clickOn(page, 'DEMO-5');
  const issue = model.get('DEMO-5');
  const texts = await written(page);
  const wanted = { summary: plain(issue.summary), ...Object.fromEntries(agenda(issue).map((item) => [`ac/${item.no}`, item.text])) };
  const wrong = Object.entries(wanted).filter(([part, text]) => !says(texts[part], text)).map(([part]) => `${part} reads ${texts[part]?.text}`);
  const least = Math.min(...Object.keys(wanted).map((part) => texts[part]?.px ?? 0));
  say(!wrong.length && least >= 20, `C8 ${name}`,
    `DEMO-5 clicked: the summary and ${issue.ac.total} criteria, from ${least.toFixed(0)} px ${wrong.join('; ')}`);
  const gap = await page.evaluate(GAP);
  if (gap) {
    await page.click(gap.x, gap.y);
    await settled(page);
    say(await openedOn(page) === 'DEMO-5', `C8 ${name}`, `a click between two words, ${gap.wide.toFixed(0)} px apart, leaves it open`);
  }
  await close(page, name);

  const long = [['rich DEMO-4', `data=rich&inspect=DEMO-4`, toModel(rich), 'DEMO-4']];
  if (LIVE) {
    const live = toModel(await read(lab.origin, `/api/snapshot?parent=${LIVE}`), { kind: 'live' });
    if (live.lead) long.push(['the lead of Live', `data=live&parent=${LIVE}&inspect=${live.lead.key}`, live, live.lead.key]);
  }
  for (const [what, query, about, key] of long) {
    const reader = await open(`w=${no}&${query}`, { reduced: true });
    const items = agenda(about.get(key));
    const seen = [];
    let pages = 0;
    let smallest = Infinity;
    const bad = [];
    for (let last = null; pages < 100; pages += 1) {
      const on = await written(reader);
      const at = await addressOf(reader);
      if (at === last) break;
      last = at;
      const here = Object.keys(on).filter((part) => part.startsWith('ac/')).map((part) => Number(part.slice(3)));
      for (const no_ of here) {
        smallest = Math.min(smallest, on[`ac/${no_}`].px);
        if (!says(on[`ac/${no_}`], items.find((item) => item.no === no_).text)) bad.push(no_);
      }
      const [from, to] = [seen.length + 1, seen.length + here.length];
      seen.push(...items.filter((item) => here.includes(item.no)).map((item) => item.no));
      const where = here.length > 1 ? `${from}부터 ${to}까지` : `${from}번째`;
      if (here.length < items.length && !says(on.note, where)) bad.push(`page ${pages + 1} says "${on.note?.text}" and not "${where}"`);
      await press(reader, 'ArrowRight');
    }
    const isAll = seen.join() === items.map((item) => item.no).join();
    const wrong = bad.length ? ` wrong: ${bad.slice(0, 4).join(', ')}` : '';
    say(isAll && !bad.length && smallest >= 16, `C8 ${name}`,
      `${what}: ${seen.length} of ${items.length} criteria on ${pages} pages, once each and what is open first, from ${smallest.toFixed(0)} px${wrong}`);
    await close(reader, name);
  }
}

/** A world may put a key in front of a text and a full stop behind it, but no letter may be missing. */
const says = (part, text) => (part?.text ?? '').replace(/\s+/g, '').includes(text.replace(/\s+/g, ''));

// ---- C10: the roadmap goes on while somebody looks at it

async function follows({ name, no }) {
  const later = structuredClone(demo);
  const finished = later.issues.find((issue) => issue.identifier === 'DEMO-5');
  Object.assign(finished, { status: 'done', inFlight: false, isReady: false, isBlocked: false });
  for (const issue of later.issues) {
    issue.unmetHardDeps = issue.unmetHardDeps.filter((key) => key !== 'DEMO-5');
    if (issue.status === 'todo' && !issue.unmetHardDeps.length) Object.assign(issue, { isReady: true, isBlocked: false });
  }
  later.stats.progress.done += 1;
  // Somebody has also rewritten a title, a summary and two criteria, and has met the last one.
  later.issues.find((issue) => issue.identifier === 'DEMO-9').title += ' 다시';
  finished.summary = `처음부터 ${finished.summary}`;
  for (const item of finished.ac.items.slice(1)) Object.assign(item, { text: `먼저 ${item.text}`, checked: true });
  finished.ac.checked = finished.ac.total;

  const live = { snapshot: demo, version: 1 };
  const page = await open(`w=${no}&data=live&poll=2`, { live });
  await page.evaluate('window.isTheSamePage = true');
  const start = await describe(page);
  const before = await shot(page).catch(async () => decode(await page.picture({ moving: true }))); // somebody is at work, so it moves
  Object.assign(live, { snapshot: later, version: 2 });
  await page.until("document.documentElement.dataset.ready !== '1'", 5000);
  const way = [];
  do way.push(decode(await page.picture({ moving: true })));
  while (way.length < 8 && await page.evaluate("document.documentElement.dataset.ready !== '1'"));
  await page.ready(20_000);
  const after = decode(await page.picture({ moving: true }));
  const goal = await describe(page);
  const states = Object.fromEntries(goal.map((issue) => [issue.key, issue.state]));
  const off = way.map((one) => [before, after].map((other) => changed(one, other, STEADY)))
    .toSorted((one, other) => Math.min(...other) - Math.min(...one))[0]; // of the picture that is farthest from both ends
  const isNew = off.every((share) => share > 0.002);
  say(states['DEMO-7'] === 'ready' && states['DEMO-9'] === 'ready' && states['DEMO-5'] === 'done' && isNew
    && await page.evaluate('window.isTheSamePage === true'), `C10 ${name}`,
    `DEMO-5 is done in the data: DEMO-7 ${states['DEMO-7']}, DEMO-9 ${states['DEMO-9']}, the way there differs from both ends (${off.map(percent).join(', ')})`);

  // Back and forth once more while the issue is open. Nothing may be stuck afterwards.
  await clickOn(page, 'DEMO-5');
  const isRewritten = [];
  for (const [version, snapshot] of [[3, demo], [4, later]]) {
    Object.assign(live, { snapshot, version });
    await page.until(`lab.model.get('DEMO-5').state === '${snapshot === later ? 'done' : 'active'}'`, 6000);
    await settled(page);
    isRewritten.push((await written(page)).summary?.text.includes('처음부터'));
  }
  await press(page, 'Escape');
  await page.move(4, 4);
  await settled(page);
  const back = compare(goal, await describe(page));
  say(isRewritten.join() === 'false,true' && !back.states.length && back.apart <= 1, `C10 ${name}`,
    `open and in motion: the new summary goes and comes (${isRewritten}), and Esc leads back within ${back.apart.toFixed(2)} px ${back.states.join(', ')}`);

  // Finished and taken up again before the world has shown the first of the two. And then finished while a button is down.
  const says = async (version, snapshot, wait) => {
    Object.assign(live, { snapshot, version });
    while (live.given !== version) { // a tab that is seen again asks at once, unless it is asking already
      await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
      await pause(20);
    }
    await pause(wait);
    return page.evaluate("lab.model.get('DEMO-5').state");
  };
  for (const [version, snapshot, wait] of [[5, demo, 1500], [6, later, 150], [7, demo, 1500]]) await says(version, snapshot, wait);
  await settled(page);
  const last = compare(start, await describe(page));
  await page.mouse('mousePressed', 4, 4);
  const underHand = await says(8, later, 800);
  await page.mouse('mouseReleased', 4, 4);
  const isLetGo = await page.until("lab.model.get('DEMO-5').state === 'done'", 2000);
  await settled(page);
  say(!last.states.length && last.apart <= 1 && underHand === 'active' && isLetGo, `C10 ${name}`,
    `two changes at once: the last one counts (${[`${last.apart.toFixed(2)} px`, ...last.states].join(', ')}), under the hand it waits (${underHand}, then done)`);
  await close(page, name);

  // The end of the way is what somebody sees who comes later, at rest and in an opened issue.
  for (const inspect of ['', '&inspect=DEMO-5']) {
    const now = { snapshot: demo, version: 1 };
    const [watching, fresh] = await Promise.all([
      open(`w=${no}&data=live&poll=1${inspect}`, { reduced: true, live: now }),
      open(`w=${no}&data=live${inspect}`, { reduced: true, live: { snapshot: later, version: 2 } }),
    ]);
    const old = await shot(watching);
    Object.assign(now, { snapshot: later, version: 2 });
    await watching.until("lab.model.get('DEMO-5').state === 'done'", 5000);
    await settled(watching);
    const [seen, wanted] = [await shot(watching), await shot(fresh)];
    say(isSame(seen, wanted) && !isSame(old, seen), `C10 ${name}`,
      `${inspect ? 'open' : 'at rest'}: whoever watched sees what a newcomer sees, ${percent(changed(seen, wanted, STEADY))} differs`);
    await Promise.all([watching, fresh].map((other) => close(other, name)));
  }
}

/** An issue leaves the roadmap while a world answers for it: at once, or when the world already prepares what may be asked next. */
async function loses({ name, no }) {
  const page = await open(`w=${no}&data=demo`, { reduced: true });
  const start = await describe(page);
  const without = structuredClone(demo);
  without.issues = without.issues.filter((issue) => issue.identifier !== 'DEMO-5');
  for (const issue of without.issues) issue.unmetHardDeps = issue.unmetHardDeps.filter((key) => key !== 'DEMO-5');
  const waits = [0, 15, 30, 45, 60, 75, 90];
  const gone = await page.evaluate(`(async () => {
    const { toModel } = await import('/src/model/state.mjs');
    const [all, without] = ${JSON.stringify([demo, without])}.map((snapshot) => toModel(snapshot));
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let gone = 0;
    for (const ms of ${JSON.stringify(waits)}) {
      lab.world.trace('DEMO-5');
      await wait(ms);
      await lab.world.update(without);
      if (!lab.describe().some((issue) => issue.key === 'DEMO-5')) gone += 1;
      await wait(120);
      await lab.world.update(all);
    }
    return gone;
  })()`);
  await settled(page);
  const back = compare(start, await describe(page));
  say(gone === waits.length && !back.states.length && back.apart <= 1, `C10 ${name}`,
    `DEMO-5 leaves the roadmap under the hand ${gone} of ${waits.length} times, and comes back within ${back.apart.toFixed(2)} px ${back.states.join(', ')}`);
  await close(page, name);
}

// ---- A5: every key

async function keys() {
  const live = { snapshot: demo, version: 1 };
  const page = await open('w=1&data=demo', { reduced: true, live });
  const wrong = [];
  const expect = async (code, part, options) => {
    await press(page, code, options);
    const at = await addressOf(page);
    if (!at.includes(part)) wrong.push(`${code} leads to ${at}`);
    return shot(page);
  };
  const pictures = [];
  for (const no of [2, 3, 4, 5, 1]) pictures.push(await expect(`Digit${no}`, `w=${no}&data=demo`));
  const isEach = pictures.every((one, index) => pictures.slice(index + 1).every((other) => changed(one, other, STEADY) > 0.5));
  await expect('BracketRight', 'w=2');
  await expect('BracketLeft', 'w=1');
  await expect('BracketLeft', 'w=5');
  await expect('BracketRight', 'w=1');
  await expect('KeyD', 'data=live');
  await expect('KeyD', 'data=demo');
  say(!wrong.length && isEach, 'A5', `1 to 5, [ and ], D: the address follows and five different screens appear ${wrong.join('; ')}`);

  const inLab = (expression) => page.evaluate(`((lab) => (${expression}))(document.querySelector('#lab').shadowRoot)`);
  const dialogs = "[...lab.querySelectorAll('dialog')].map((dialog) => dialog.className).join()";
  const steps = [];
  for (const [code, key] of [['KeyB', 'ㅠ'], ['KeyB', 'ㅠ'], ['KeyN', 'ㅜ'], ['KeyB', 'b'], ['KeyN', 'n'], ['KeyN', 'n']]) {
    await page.press(code, { key });
    await pause(50); // a dialog says a little later that it was closed
    steps.push(await inLab(dialogs));
  }
  say(steps.join('/') === 'bans//notes/bans/notes/', 'A5', `B and N, also while Hangul is typed: ${steps.map((step) => step || 'closed').join(', ')}`);

  await page.press('KeyH');
  const isHidden = await inLab("lab.querySelector('.bar').hidden");
  await page.press('KeyH');
  say(isHidden && !await inLab("lab.querySelector('.bar').hidden"), 'A5', 'H hides the switcher and brings it back');

  await page.press('KeyN');
  await inLab("lab.querySelector('dialog input').focus()");
  await page.press('Digit1', { key: '1', text: '1' });
  await page.press('KeyB', { key: 'ㅠ', text: 'ㅠ' });
  const typed = await inLab("lab.querySelector('dialog input').value");
  say(typed.endsWith('1ㅠ') && (await addressOf(page)).includes('w=1') && await inLab(dialogs) === 'notes', 'A5', `typed into a note: ${typed}`);
  await close(page, 'A5');
}

// ---- A6: the two panels

async function panels() {
  const page = await open('w=4&data=demo', { reduced: true });
  const inLab = (expression) => page.evaluate(`((lab) => (${expression}))(document.querySelector('#lab').shadowRoot)`);
  const closed = await inLab("document.querySelectorAll('dialog').length + lab.querySelectorAll('dialog').length");
  await page.press('KeyB');
  const bans = await inLab("[...lab.querySelectorAll('dialog li')].map((line) => line.querySelector('strong').textContent)");
  await page.press('Digit2');
  await settled(page);
  const others = await inLab("[...lab.querySelectorAll('dialog li')].map((line) => line.querySelector('strong').textContent)");
  const isOwn = bans.every((text, index) => text && text !== others[index]);
  say(closed === 0 && bans.length === 10 && others.length === 10 && isOwn, 'A6',
    `closed: ${closed} dialogs. B: ${bans.length} bans, and what this world does instead, such as "${bans[6]}"`);

  await page.press('KeyN');
  await inLab("lab.querySelector('dialog input').focus()");
  for (const letter of 'keep') await page.press(`Key${letter.toUpperCase()}`, { key: letter, text: letter });
  await inLab("lab.querySelectorAll('dialog .marks button')[2].click()");
  await page.send('Page.reload');
  await pause(100);
  await page.ready(40_000);
  await page.press('KeyN');
  const [note, mark] = [
    await inLab("lab.querySelector('dialog input').value"),
    await inLab("lab.querySelector('dialog .marks [aria-pressed=true]')?.textContent"),
  ];
  await inLab("lab.querySelector('dialog .actions button').click()");
  await pause(50);
  const text = await page.evaluate('window.copied');
  const heads = WORLDS.filter((world, index) => text.includes(`### ${index + 1}. ${world.name}\n`)).length;
  const marks = MARKS.map((one) => text.split(`* ${one}:`).length - 1);
  say(note.endsWith('keep') && mark === MARKS[2] && heads === 5 && marks.every((count) => count === 5), 'A6',
    `a note survives a reload (${note}, ${mark}), and the Markdown has ${heads} worlds with ${marks.join(', ')} marks`);
  await close(page, 'A6');
}

/** An address may ask for a page that is gone, and a roadmap may have nothing in it. */
async function voids() {
  const [late, bare] = await Promise.all([
    open('w=1&data=demo&inspect=DEMO-5&from=50', { reduced: true }),
    open('w=2&data=live', { reduced: true, live: { snapshot: { ...demo, issues: [] }, version: 1 } }),
  ]);
  const start = (await late.evaluate('lab.world.page()')).from;
  const said = await saidOn(bare);
  say(start === 0 && !(await addressOf(late)).includes('from') && said === 'DEMO-1에 딸린 이슈가 없다', 'A5',
    `a page that is gone leads to the first one, and a Live without issues says "${said}"`);
  await Promise.all([late, bare].map((page) => close(page, 'A5')));
}

/** Live takes its time and then fails: people go on meanwhile, and screen and address stay together. */
async function fails() {
  const live = { snapshot: null, version: 1 };
  const page = await open('w=4&data=demo', { reduced: true, live });
  const steps = [];
  const look = async () => {
    const isOpen = await page.evaluate('Boolean(lab.world.page())');
    steps.push(`${await addressOf(page)} ${isOpen ? 'open' : 'closed'}`);
  };
  await clickOn(page, 'DEMO-4');
  await press(page, 'KeyD');
  await look();
  const slow = Promise.withResolvers();
  live.wait = slow.promise;
  await page.press('KeyD');
  await page.press('Digit5');
  await page.until("document.querySelectorAll('.stage').length === 1 && document.querySelector('.stage .sun')");
  await look();
  slow.resolve();
  await settled(page);
  await look();
  await press(page, 'Escape');
  await look();
  const said = await saidOn(page);
  const wanted = ['w=4&data=demo&inspect=DEMO-4 open', 'w=5&data=live&inspect=DEMO-4 open', 'w=5&data=demo&inspect=DEMO-4 open', 'w=5&data=demo closed'];
  say(steps.every((step, index) => step === `?${wanted[index]}`) && said === '읽지 못했다: linear_unavailable', 'A5',
    `Live fails with "${said}", and 5 does not wait for it: ${steps.join(', ')}`);
  await close(page, 'A5');
}

/** One after the other, because both the keys and the panels write into the same notes. */
async function shell() {
  await keys();
  await panels();
  await voids();
  await fails();
}

// ---- A7: one issue, five worlds

async function compares() {
  const page = await open('w=1&data=demo', { reduced: true });
  await clickOn(page, 'DEMO-5');
  await page.move(4, 4);
  const first = await shot(page);
  const seen = [];
  for (let step = 0; step < WORLDS.length; step += 1) {
    await press(page, 'BracketRight');
    const isOpen = Object.keys(await written(page)).includes('summary');
    seen.push(`${/w=(\d)/.exec(await addressOf(page))[1]}${isOpen && (await addressOf(page)).includes('inspect=DEMO-5') ? '' : ' closed'}`);
  }
  say(seen.join() === '2,3,4,5,1' && isSame(first, await shot(page)), 'A7', `] with DEMO-5 open: ${seen.join(', ')}, and the first picture is back`);
  await close(page, 'A7');
}

/** Nobody waits for a motion to end. Whoever goes on in the middle of something still finds a lab that answers. */
async function interrupts() {
  const page = await open('w=1&data=demo');
  const seen = [];
  const wrong = [];
  for (let turn = 0; turn < WORLDS.length; turn += 1) {
    // Space is let go too early, and while everything returns the hand already takes the title.
    await page.key('keyDown', 'Space', { key: ' ' });
    await pause(150);
    await page.key('keyUp', 'Space', { key: ' ' });
    const first = await take(page, await handleOf(page, 'DEMO-5'));
    await first.to(1.2);
    await first.letGo();
    // It takes it again on the way back, and the next world comes before it lets go.
    const second = await take(page, await handleOf(page, 'DEMO-5'));
    await second.to(0.5);
    await page.press('BracketRight');
    await second.letGo();
    await settled(page);
    // One more world while the issue opens, and there it is closed while it opens.
    await page.click(...await middleOf(page, 'DEMO-5'));
    await pause(100);
    await page.press('BracketRight');
    await pause(100);
    await page.press('Escape');
    await settled(page);
    const [x, y] = await middleOf(page, 'DEMO-5');
    // The answer may be over before we can ask for it, so the page takes note of it.
    await page.evaluate(`globalThis.hasAnswered = false;
      new MutationObserver(() => { hasAnswered = true; }).observe(document.documentElement, { attributeFilter: ['data-ready'] })`);
    await page.move(x - 2, y);
    await page.move(x, y);
    const world = WORLDS[Number(/w=(\d)/.exec(await addressOf(page))[1]) - 1].name;
    seen.push(world);
    if (!await page.until('hasAnswered', 1000)) wrong.push(`${world} no longer answers the hand`);
    if (await openedOn(page)) wrong.push(`${world} did not close`);
    await page.move(4, 4);
    await pause(300);
    await settled(page);
  }
  say(!wrong.length && new Set(seen).size === WORLDS.length, 'A7',
    `] in the middle of a drag, of opening and of closing: ${seen.join(', ')} still answer ${wrong.join(', ')}`);
  await close(page, 'A7');
}

// ---- D4: nothing is left behind

async function rounds() {
  const page = await open('w=1&data=demo');
  await page.send('Performance.enable');
  await page.send('HeapProfiler.enable');
  const count = async () => {
    for (let time = 0; time < 2; time += 1) await page.send('HeapProfiler.collectGarbage');
    const { metrics } = await page.send('Performance.getMetrics');
    return Object.fromEntries(metrics.filter(({ name }) => ['Nodes', 'JSEventListeners', 'JSHeapUsedSize'].includes(name))
      .map(({ name, value }) => [name, value]));
  };
  const round = async () => { for (let step = 0; step < WORLDS.length; step += 1) await press(page, 'BracketRight'); };
  await round();
  const first = await count();
  for (let turn = 1; turn < ROUNDS; turn += 1) await round();
  const last = await count();
  const share = (what) => last[what] / first[what];
  say(share('Nodes') <= 1.1 && share('JSEventListeners') <= 1.1 && !page.log.length, 'D4',
    `${ROUNDS} rounds through five worlds: nodes ${first.Nodes} to ${last.Nodes}, `
      + `listeners ${first.JSEventListeners} to ${last.JSEventListeners}, memory ${percent(share('JSHeapUsedSize'))} of the first round`);
  await close(page, 'D4');
}

try {
  const worlds = WORLDS.map((world, index) => ({ ...world, no: index + 1 })).filter(({ id }) => !only.length || only.includes(id));
  const tasks = [
    ...(only.length ? [] : [rounds, shell, compares, interrupts].map((check) => ['랩', check])), // the longest first
    ...[answers, drags, rests, presses, reads, follows, loses].flatMap((check) => worlds.map((world) => [world.name, check, world])),
  ];
  await pooled(6, tasks, ([name, check, world]) => check(world).catch((error) => say(false, name, `${check.name}: ${error.message}`)));
  const foreign = seenRequests.filter((request) => !request.startsWith(`GET ${lab.origin}/`) && !/^GET (data|blob):/.test(request));
  say(!foreign.length, 'A8',
    `${seenRequests.length} requests from ${opened} pages, ${foreign.length} of them foreign or not a GET ${[...new Set(foreign)].slice(0, 3).join(', ')}`);
} finally {
  await Promise.all([browser.close(), lab.stop()]);
}
console.log(problems.length ? `\n${problems.length} problems` : '\neverything answers as the criteria say');
process.exitCode = problems.length ? 1 : 0;
