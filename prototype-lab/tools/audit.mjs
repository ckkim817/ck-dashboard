// npm run audit: are the five worlds free of the ten habits, and is what they show true? The dashboard of this repository is
// measured by the same ruler and has to fail all ten, otherwise the ruler is broken. Writes src/content/audit.json, which the
// panel of the lab shows. `npm run audit -- sun` looks at one world and writes nothing.

import { writeFileSync } from 'node:fs';

import { createDashboardServer, shutdown } from '../../harness/dashboard/server.mjs';
import { isPast, toModel } from '../src/model/state.mjs';
import { WORLDS } from '../src/worlds/index.mjs';
import { judge, look, lookAt, overlap } from './bans.mjs';
import { openChrome } from './browser.mjs';
import { judgeEdges } from './edges.mjs';
import { answering, canStopTime, describe, heaviest, take } from './hand.mjs';
import { LIVE, pause, pooled, readAll, startLab } from './lab.mjs';
import { changed, cut, decode } from './pixels.mjs';

const FACES = {
  sentence: ['Hahmlet'], press: ['Gasoek One', 'Do Hyeon'], dial: ['Orbit'], paddy: ['Gowun Dodum'], sun: ['Black Han Sans', 'Gothic A1'],
};
/** Apart from the title: what says in a world that something waits. In 문장 it is the clause, in 물꼬 the gate, which goes up by 40 px. */
const WAITS = { sentence: { mark: '[data-of]', reach: 0 }, paddy: { mark: '.gate', reach: 40 } };
const only = process.argv.slice(2); // the ids of the worlds to look at, for work on one of them
const SEEN = 24; // steps of 255 that an eye notices

const problems = [];
const say = (ok, name, text) => {
  if (!ok) problems.push(`${name}: ${text}`);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(26)} ${text}`);
};

const lab = await startLab();
const dashboard = createDashboardServer({ env: { ...process.env, ROADMAP_PARENT: '' } });
await new Promise((resolve) => { dashboard.listen(0, '127.0.0.1', resolve); });
const browser = await openChrome();
try {
  await audit();
} finally {
  await Promise.all([browser.close(), lab.stop(), shutdown(dashboard)]);
}
console.log(problems.length ? `\n${problems.length} problems` : '\nall ten bans kept, every dependency true');
process.exitCode = problems.length ? 1 : 0;

async function audit() {
  const snapshots = await readAll(lab.origin);
  if (!LIVE) console.log('Live is not looked at: set ROADMAP_PARENT=<key>');
  const modelOf = (data, done = []) => toModel(snapshots[data], { kind: data, done });

  // ---- what is looked at. The ten bans on the resting screen, nine of them on an opened issue, and the truth everywhere
  const worlds = WORLDS.filter(({ id }) => !only.length || only.includes(id));
  const scenes = WORLDS.flatMap((world, index) => {
    const scene = (name, query, model, rest) => ({ world, name, url: `${lab.origin}/?w=${index + 1}&${query}`, model, ...rest });
    const lead = LIVE && modelOf('live').lead?.key;
    return [
      scene('demo', 'data=demo', modelOf('demo'), { bans: true, open: 'DEMO-5' }),
      scene('demo DEMO-5', 'data=demo&inspect=DEMO-5', modelOf('demo'), { bans: true, isOpen: true }),
      scene('demo done', 'data=demo&done=DEMO-5', modelOf('demo', ['DEMO-5'])),
      ...['cycle', 'rich', 'busy'].map((name) => scene(name, `data=${name}`, modelOf(name))),
      ...(LIVE ? [scene('live', 'data=live', modelOf('live'), { bans: true, open: lead ?? undefined })] : []),
      ...(lead ? [scene('live lead', `data=live&inspect=${lead}`, modelOf('live'), { bans: true, isOpen: true })] : []),
    ];
  });

  const control = await lookAtControl(snapshots.demo);
  for (const { no, pass, seen } of control) say(!pass, 'dashboard', `ban ${no} ${pass ? 'is not found' : 'found'}: ${seen}`);

  const pictures = new Map();
  const verdicts = new Map(WORLDS.map(({ id }) => [id, []]));
  await pooled(6, scenes.filter(({ world }) => worlds.includes(world)), async (scene) => {
    const { world: { id, name }, isOpen } = scene;
    const title = `${name} ${scene.name}`;
    // Colours, letters and places are judged at rest and without motion.
    const page = await browser.open(scene.url, { reduced: true, before: watchLetters });
    await page.ready(40_000);
    const issues = await describe(page);
    if (!isOpen) {
      const { count, problems: wrong } = judgeEdges(id, scene.model, await page.evaluate('lab.world.edges()'));
      say(!wrong.length, title, `${count} waits, ${wrong.length ? wrong.join('; ') : 'all of them true'}`);
      const missing = await whoIsMissing(page, scene.model, issues);
      say(!missing.length, title, missing.length
        ? missing.join('; ')
        : `${issues.length} issues, every open one whole on the screen, states as in the model`);
      const size = rankOf(scene.model, issues);
      const least = { demo: 120, live: 72 }[scene.name] ?? 0;
      say(size.largest >= least && size.ratio >= size.wanted, title,
        `largest title ${Math.round(size.largest)} px, ${size.ratio.toFixed(2)} times the next (wanted ${size.wanted})`);
    }
    const { used, late, strangers } = await lettersOf(page, FACES[id]);
    say(!strangers.length && !late, title,
      `drawn with ${used.join(' and ')}, ${late} slices came late${strangers.length ? `, also ${strangers.join(', ')}` : ''}`);
    say(!page.log.length, title, page.log.length ? page.log.join(' | ').slice(0, 300) : 'console clean');

    if (scene.bans) {
      const waits = scene.model.issues.flatMap((issue) => issue.before.map((from) => [from, issue.key]));
      const places = Object.fromEntries(issues.filter((issue) => issue.quads.length).map((issue) => [issue.key, boundsOf(issue.quads)]));
      const dom = await page.evaluate(`(${look})(${JSON.stringify({ inside: '#world', named: '[data-key]', waits, places })})`);
      const picture = decode(await page.picture());
      if (scene.name === 'demo') pictures.set(id, picture);
      await page.close();
      const motion = isOpen ? null : await motionOf(scene);
      const found = judge(dom, lookAt(picture), motion);
      verdicts.get(id).push(...found.map((verdict) => ({ ...verdict, scene: scene.name })));
      const broken = found.filter(({ pass }) => !pass);
      say(!broken.length, title,
        `${found.length - broken.length} of ${found.length} bans kept${broken.map(({ no, seen }) => `, broken ${no}: ${seen}`).join('')}`);
      if (motion) say(motion.idle > 0 && motion.answered === motion.freed, title, found[9].seen);
      const tells = Object.entries(dom.tells).filter(([, number]) => number);
      say(!tells.length, title, tells.length
        ? `looks generated: ${tells.map((tell) => tell.join(' ')).join(', ')}`
        : 'no eyebrows, numbers, arrows, italics, monospace or side rules');
    } else await page.close();
  });

  for (const [index, one] of worlds.entries()) {
    for (const other of worlds.slice(index + 1)) {
      const share = overlap(pictures.get(one.id), pictures.get(other.id));
      say(share <= 0.15, `${one.name} and ${other.name}`, `${(share * 100).toFixed(1)}% of the colours in common`);
    }
  }

  // The panel shows what was seen on Demo, and whether every screen passed. Nothing of a real roadmap gets into the file.
  if (only.length) return;
  const summary = (list) => Array.from({ length: 10 }, (_, index) => {
    const own = list.filter(({ no }) => no === index + 1);
    return { no: index + 1, pass: own.every(({ pass }) => pass), seen: own.find((verdict) => !verdict.scene || verdict.scene === 'demo').seen };
  });
  const result = {
    at: new Date().toLocaleDateString('sv'), control: summary(control),
    worlds: Object.fromEntries(WORLDS.map(({ id }) => [id, summary(verdicts.get(id))])),
  };
  writeFileSync(new URL('../src/content/audit.json', import.meta.url), `${JSON.stringify(result, null, 1)}\n`);
}

/** The dashboard: a screen that keeps still, does not answer a drag, and opens an issue with a short fade. */
async function lookAtControl(snapshot) {
  const page = await browser.open(`http://127.0.0.1:${dashboard.address().port}/?demo=1`, { before: canStopTime });
  await page.until("document.querySelectorAll('button[data-key]').length > 5");
  await pause(500);
  const waits = snapshot.edges.filter((edge) => edge.kind === 'hard').map(({ from, to }) => [from, to]);
  const dom = await page.evaluate(`(${look})(${JSON.stringify({ inside: 'body', named: 'button[data-key]', waits })})`);
  const picture = decode(await page.picture());
  const idle = await idleOf(page);
  const [[{ x, y, width, height }], ...freed] = await page.evaluate(`${JSON.stringify(['DEMO-5', 'DEMO-7', 'DEMO-9'])}.map((key) => {
    const { x, y, width, height } = document.querySelector('button[data-key="' + key + '"]').getBoundingClientRect();
    return [{ x, y, width, height }];
  })`);
  const answered = await answersTo(page, { x: x + width / 2, y: y + height / 2, dx: 220, dy: 0 }, freed);
  const opening = await page.evaluate(`(async () => {
    document.querySelector('button[data-key="DEMO-4"]').click(); // the drag has already pressed the other one
    await new Promise(requestAnimationFrame);
    return Math.max(0, ...document.getAnimations().map((animation) => animation.effect.getComputedTiming().endTime).filter(Number.isFinite));
  })()`);
  await page.close();
  return judge(dom, lookAt(picture), { idle, freed: freed.length, answered, opening });
}

/** How much of the screen moves within three seconds although nobody does anything. */
async function idleOf(page) {
  const first = decode(await page.picture({ moving: true }));
  let most = 0;
  for (const ms of [300, 500, 900, 1300]) { // at uneven times, because whatever swings may be back where it was
    await pause(ms);
    most = Math.max(most, changed(first, decode(await page.picture({ moving: true })), SEEN));
  }
  return most;
}

/** Ban 10 on a resting world: what moves by itself, what follows the hand, and how long an issue takes to open. */
async function motionOf({ world, url, model, open }) {
  const page = await browser.open(url, { before: canStopTime });
  await page.ready(40_000);
  const idle = await idleOf(page);

  const held = heaviest(model);
  const issues = await describe(page);
  const { mark, reach } = WAITS[world.id] ?? {};
  const marks = mark ? await page.evaluate(`[...document.querySelectorAll('#world ${mark}[data-of="${held}"]')].map((mark) => {
    const { x, y, width, height } = mark.getBoundingClientRect();
    return { to: mark.dataset.to ?? null, box: { x, y: y - ${reach}, width, height: height + ${reach} } };
  })`) : [];
  const places = answering(model, held).map((key) => {
    const [left, top, right, bottom] = boundsOf(issues.find((issue) => issue.key === key).quads);
    return [{ x: left, y: top, width: right - left, height: bottom - top }, ...marks.filter(({ to }) => !to || to === key).map(({ box }) => box)];
  });
  const answered = await answersTo(page, issues.find((issue) => issue.key === held).handle, places);
  await page.ready(10_000);

  const { quads: [quad] } = issues.find((issue) => issue.key === open);
  await page.click((quad[0] + quad[4]) / 2, (quad[1] + quad[5]) / 2);
  const start = Date.now();
  await page.until('document.documentElement.dataset.ready !== "1"', 1000);
  await page.ready(10_000);
  const opening = Date.now() - start;
  await page.close();
  return { idle, freed: places.length, answered, opening };
}

/** `[left, top, right, bottom]` of all the lines or letters of a title. */
function boundsOf(quads) {
  const [xs, ys] = [0, 1].map((axis) => quads.flat().filter((_, index) => index % 2 === axis));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Drags to the middle of the way and goes one step further while time stands still. In how many `places` did that one frame change something? */
async function answersTo(page, handle, places) {
  const hand = await take(page, handle);
  await hand.to(0.4);
  await page.evaluate('time.stop()');
  await page.evaluate('time.step()');
  const before = decode(await page.picture());
  await hand.to(0.5, { steps: 1, ms: 0 });
  await page.evaluate('time.step()');
  const after = decode(await page.picture());
  await page.evaluate('time.goOn()');
  await hand.letGo();
  return places.filter((boxes) => boxes.some((box) => changed(cut(before, box), cut(after, box), 8) > 0.0005)).length;
}

// ---- is everything there?

/** Every issue once, in the state of the model. What is not over has its whole title on the screen, letter for letter. */
async function whoIsMissing(page, model, issues) {
  const written = await page.evaluate(`Object.fromEntries(${JSON.stringify(model.issues.map((issue) => issue.key))}.map((key) => {
    const own = [...document.querySelectorAll('#world [data-key="' + key + '"]')].filter((element) => !element.closest('[aria-hidden="true"]'));
    const textOf = (node) => (node.nodeType === Node.TEXT_NODE
      ? node.data
      : node.ariaHidden === 'true' ? '' : [...node.childNodes].map(textOf).join(''));
    return [key, own.map(textOf).join('').replace(/\\s+/g, '')];
  }))`);
  const wrong = [];
  const keysOf = (list) => list.map((issue) => issue.key).sort().join();
  if (keysOf(issues) !== keysOf(model.issues)) wrong.push('not the issues of the snapshot');
  for (const { key, state, unknown, shown, quads } of issues) {
    const issue = model.get(key);
    if (state !== issue?.state || unknown !== issue.unknown) wrong.push(`${key} is shown as ${state}`);
    if (shown !== 'title' && !isPast(issue)) wrong.push(`${key} is folded`);
    if (shown !== 'title') continue;
    if (written[key] !== issue.title.replace(/\s+/g, '')) wrong.push(`${key} reads ${written[key]}`);
    if (!isPast(issue) && quads.flat().some((value, index) => value < 0 || value > (index % 2 ? 1000 : 1600))) wrong.push(`${key} leaves the screen`);
  }
  return wrong;
}

/** How much larger the lead is than any other title. Without a lead there is nothing to compare. */
function rankOf(model, issues) {
  const largest = Math.max(...issues.map((issue) => issue.px));
  if (!model.lead) return { largest, ratio: Infinity, wanted: 1 };
  const own = issues.find((issue) => issue.key === model.lead.key).px;
  const next = Math.max(...issues.filter((issue) => issue.key !== model.lead.key).map((issue) => issue.px));
  return { largest, ratio: own / next, wanted: model.issues.filter((issue) => issue.state === 'live').length > 1 ? 1.25 : 1.4 };
}

// ---- letters

/** Remembers which slices of a font were there when a world began to measure. */
function watchLetters(page) {
  return page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `{ const load = FontFaceSet.prototype.load; FontFaceSet.prototype.load = async function (...all) {
      const answer = await load.apply(this, all);
      window.thereAtFirst = new Set([...document.fonts].filter((font) => font.status === 'loaded'));
      return answer;
    }; }`,
  });
}

/** The fonts that Chrome has really drawn with, and the slices that arrived after the measuring had begun. */
async function lettersOf(page, wanted) {
  await page.evaluate('document.fonts.ready.then(() => 1)');
  const late = await page.evaluate(`[...document.fonts]
    .filter((font) => font.status === 'loaded' && !thereAtFirst.has(font) && !/IBM Plex/.test(font.family)).length`);
  await page.send('DOM.enable');
  await page.send('CSS.enable');
  const { root } = await page.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#world' });
  const find = (node) => (node.nodeId === nodeId ? node : (node.children ?? []).map(find).find(Boolean));
  const used = new Set();
  const visit = async (node) => {
    if ((node.children ?? []).some((child) => child.nodeType === 3 && child.nodeValue.trim())) {
      const { fonts } = await page.send('CSS.getPlatformFontsForNode', { nodeId: node.nodeId });
      for (const font of fonts) used.add(font.familyName);
    }
    await Promise.all((node.children ?? []).map(visit));
  };
  await visit(find(root));
  return { late, used: [...used], strangers: [...used].filter((name) => !wanted.some((face) => name.startsWith(face))) };
}
