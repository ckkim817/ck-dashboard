// npm run geometry: where the ink of every title really is, read from pixels. Everything that is written is shown alone on its
// world and compared with the world without any words. Nothing may leave the screen or lie on something else, and everything
// has to be large and strong enough to read. `npm run geometry -- sun` looks at one world.

import { isPast, toModel } from '../src/model/state.mjs';
import { WORLDS } from '../src/worlds/index.mjs';
import { openChrome, STEADY } from './browser.mjs';
import { describe } from './hand.mjs';
import { LIVE, pooled, readAll, startLab } from './lab.mjs';
import { contrast, cut, decode } from './pixels.mjs';
import { showOnly, written } from './written.mjs';

const SIZES = [[1600, 1000], [1280, 800], [1920, 1080], [834, 1112]];
const EDGE = 8; // px between a letter and the edge of the screen
const LEAST = { px: 16, contrast: 3, squeeze: [0.7, 1.5] }; // on the screen all worlds were drawn for, which is the first of the sizes
const THIN = 0.1; // on a smaller one the outline of an undecided title is too thin to reach its full colour
const NOISE = { screen: 60, pair: 2 }; // pixels that the GPU draws differently every time
const TOUCH = 20; // pixels that a word may share with the title it is attached to
const only = process.argv.slice(2);

/** Everything about one screen: `{ facts, problems }`. */
async function measure(page, { model, width, height, isOpen, isPress }) {
  const parts = Object.entries(await written(page)).map(([name, part]) => ({ name, ...part }));
  const picture = async (name, clip) => {
    await showOnly(page, name);
    return decode(await page.picture({ moving: true, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) }));
  };
  const [empty, full] = [await picture(''), await picture(null)];
  const owner = new Int16Array(width * height).fill(-1);
  const shared = new Map();
  for (const [index, part] of parts.entries()) {
    const [left, top, right, bottom] = part.box;
    const air = 12 + 0.2 * part.px; // letters may be larger than their boxes
    const x = Math.max(0, Math.floor(left - air));
    const y = Math.max(0, Math.floor(top - air));
    const clip = { x, y, width: Math.min(width, Math.ceil(right + air)) - x, height: Math.min(height, Math.ceil(bottom + air)) - y };
    Object.assign(part, { count: 0, edge: Infinity, contrast: Infinity });
    if (clip.width <= 0 || clip.height <= 0) continue;
    const [alone, ground] = [await picture(part.name, clip), cut(empty, clip)];
    part.contrast = weakest(alone, ground, part.px);
    eachInk(alone, ground, (u, v) => {
      const [px, py] = [x + u, y + v];
      const at = py * width + px;
      part.count += 1;
      part.edge = Math.min(part.edge, px, py, width - 1 - px, height - 1 - py);
      if (owner[at] >= 0 && part.kind !== 'copies' && parts[owner[at]].kind !== 'copies') {
        const pair = `${parts[owner[at]].name} and ${part.name}`;
        shared.set(pair, (shared.get(pair) ?? 0) + 1);
      }
      owner[at] = index;
    });
  }
  let stray = 0;
  eachInk(full, empty, (x, y) => { if (owner[y * width + x] < 0) stray += 1; });

  const overOrFolded = (name) => !isOpen && model.get(name) && isPast(model.get(name)); // may leave the screen, or wait behind it
  const inked = parts.filter((part) => part.count > 20);
  const seen = inked.filter((part) => part.kind !== 'copies');
  const judged = seen.filter((part) => !overOrFolded(part.name));
  const wanted = isOpen
    ? parts.filter((part) => part.kind !== 'copies')
    : model.issues.filter((issue) => !isPast(issue)).map((issue) => ({ name: issue.key }));
  const issues = await describe(page);
  const switcher = await page.evaluate(`[...document.querySelector('#lab').shadowRoot.querySelectorAll('.bar button')]
    .filter((button) => button.offsetWidth).map((button) => {
      const { left, top, right, bottom } = button.getBoundingClientRect();
      const { paddingTop, paddingLeft } = getComputedStyle(button);
      return [left + parseFloat(paddingLeft), top + parseFloat(paddingTop), right - parseFloat(paddingLeft), bottom - parseFloat(paddingTop)];
    })`);
  const under = new Set();
  for (const [left, top, right, bottom] of switcher.map((box) => box.map(Math.round))) {
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const part = parts[owner[y * width + x]];
        if (part) under.add(part.name);
      }
    }
  }
  const isDrawnFor = width === SIZES[0][0];
  const problems = [
    ...wanted.filter(({ name }) => !seen.some((part) => part.name === name)).map(({ name }) => `${name} cannot be seen`),
    ...judged.filter((part) => part.edge < EDGE).map((part) => `${part.name} is ${part.edge} px from the edge`),
    ...[...shared].filter(([pair, count]) => count > (/other words/.test(pair) ? TOUCH : NOISE.pair))
      .map(([pair, count]) => `${pair} share ${count} px`),
    ...[...under].map((name) => `${name} lies under the switcher`),
    ...(stray > NOISE.screen ? [`${stray} px belong to nobody`] : []),
    ...seen.filter((part) => part.contrast < LEAST.contrast - (isDrawnFor ? 0 : THIN))
      .map((part) => `${part.name} has a contrast of ${part.contrast.toFixed(2)}`),
    ...seen.filter((part) => part.kind === 'title').flatMap((part) => brokenWords(part, model.get(part.name))),
    ...issues.filter(({ key, state, quads }) => quads.length && state !== 'canceled'
      && !coversInk(quads, owner, parts.findIndex((part) => part.name === key), width)).map(({ key }) => `${key} is not where describe() says`),
    ...(isDrawnFor ? seen.filter((part) => part.px < LEAST.px).map((part) => `${part.name} is ${part.px.toFixed(1)} px`) : []),
    ...(isPress ? seen.filter(({ squeeze: [flat, tall] }) => flat < LEAST.squeeze[0] - 0.005 || tall > LEAST.squeeze[1] + 0.005)
      .map(({ name, squeeze }) => `${name} is pressed to ${squeeze.map((value) => value.toFixed(2)).join(' to ')}`) : []),
  ];
  const isLarger = await page.evaluate(`document.scrollingElement.scrollWidth > innerWidth
    || document.scrollingElement.scrollHeight > innerHeight`);
  if (isLarger) problems.push('the page scrolls');
  if (page.log.length) problems.push(page.log.slice(0, 2).join(' | '));
  const least = (what, list = seen) => Math.min(...list.map((part) => part[what]));
  const [flat, tall] = [Math.min(...seen.map(({ squeeze }) => squeeze[0])), Math.max(...seen.map(({ squeeze }) => squeeze[1]))];
  return {
    problems,
    facts: `${seen.length} parts, ${least('edge', judged)} px from the edge, contrast from ${least('contrast').toFixed(2)}, `
      + `letters from ${least('px').toFixed(0)} px${isPress ? `, pressed ${flat.toFixed(2)} to ${tall.toFixed(2)}` : ''}`,
  };
}

/** `visit(x, y, at)` for every pixel in which a picture is not its ground. */
function eachInk({ width, data }, { data: ground }, visit) {
  for (let at = 0; at < data.length; at += 3) {
    if (Math.abs(data[at] - ground[at]) <= STEADY && Math.abs(data[at + 1] - ground[at + 1]) <= STEADY
      && Math.abs(data[at + 2] - ground[at + 2]) <= STEADY) continue;
    visit((at / 3) % width, Math.floor(at / 3 / width), at);
  }
}

/** The contrast of a text where it is hardest to read. Every letter counts for itself, by the pixels that its strokes fill. */
function weakest(picture, ground, px) {
  const cells = new Map();
  const side = Math.max(16, px);
  eachInk(picture, ground, (x, y, at) => {
    const cell = `${Math.floor(x / side)}/${Math.floor(y / side)}`;
    if (!cells.has(cell)) cells.set(cell, []);
    const colour = ({ data }) => [data[at], data[at + 1], data[at + 2]];
    cells.get(cell).push(contrast(colour(picture), colour(ground)));
  });
  const filled = [...cells.values()].filter((all) => all.length > 0.06 * side ** 2);
  return Math.min(...(filled.length ? filled : cells.values()).map((all) => all.sort((a, b) => a - b)[Math.floor(0.95 * all.length)]));
}

/** Two letters of a word have to stand next to each other, however the line is turned. */
function brokenWords({ name, letters }, issue) {
  if (issue.state === 'canceled') return []; // its letters may have come loose
  let at = 0;
  return issue.title.split(' ').filter((word) => {
    const own = letters.slice(at, at += word.length);
    return own.some((letter, index) => {
      if (!index) return false;
      const last = own[index - 1];
      const [dx, dy] = [letter.x - last.x, letter.y - last.y];
      return Math.abs(dy * Math.cos(last.turn) - dx * Math.sin(last.turn)) > 0.6 * letter.px;
    });
  }).map((word) => `${name} breaks "${word}"`);
}

/** Whether nearly all the ink of a title lies in the boxes that the world has named. */
function coversInk(quads, owner, index, width) {
  let [inside, all] = [0, 0];
  const boxes = quads.map((quad) => [0, 1].flatMap((axis) => {
    const own = quad.filter((_, place) => place % 2 === axis);
    return [Math.min(...own) - 6, Math.max(...own) + 6];
  }));
  owner.forEach((part, at) => {
    if (part !== index) return;
    const [x, y] = [at % width, Math.floor(at / width)];
    all += 1;
    if (boxes.some(([left, right, top, bottom]) => x >= left && x <= right && y >= top && y <= bottom)) inside += 1;
  });
  return inside >= 0.97 * all;
}

/** Clicks on the number of finished issues, which then opens into their names. */
async function unfold(page) {
  await page.click(...await page.evaluate(`(() => {
    const { left, right, top, bottom } = document.querySelector('[data-fold]').getBoundingClientRect();
    return [(left + right) / 2, (top + bottom) / 2];
  })()`));
  await page.ready();
}

const lab = await startLab();
const browser = await openChrome();
let failed = 0;
let count = 0;
try {
  const snapshots = await readAll(lab.origin);
  const modelOf = (data, done = []) => toModel(snapshots[data], { kind: data, done });
  const lead = LIVE && modelOf('live').lead?.key;
  const scenes = WORLDS.flatMap((world, index) => {
    const scene = (data, [width, height] = SIZES[0], { inspect = null, done = null, unfold = false } = {}) => ({
      name: `${world.name} ${data}${inspect ? (inspect === lead ? ' lead' : ` ${inspect}`) : ''}${done ? ' done' : ''}${unfold ? ' unfolded' : ''}`,
      isOpen: Boolean(inspect), isPress: world.id === 'press', unfold,
      width, height, model: modelOf(data, done ? [done] : []), id: world.id,
      url: `${lab.origin}/?w=${index + 1}&data=${data}${inspect ? `&inspect=${inspect}` : ''}${done ? `&done=${done}` : ''}`,
    });
    return [
      ...SIZES.flatMap((size) => ['demo', 'busy', ...(LIVE ? ['live'] : [])].map((data) => scene(data, size))),
      scene('rich'), scene('cycle'), scene('demo', SIZES[0], { done: 'DEMO-5' }),
      ...(world.id === 'sentence' ? [scene('busy', SIZES[0], { unfold: true })] : []), // the finished ones, called by name
      ...[['demo', 'DEMO-5'], ['demo', 'DEMO-2'], ['rich', 'DEMO-4'], ['rich', 'DEMO-9'], ['rich', 'DEMO-13'], ...(lead ? [['live', lead]] : [])]
        .map(([data, inspect]) => scene(data, SIZES[0], { inspect })),
    ];
  }).filter(({ id }) => !only.length || only.includes(id));
  count = scenes.length;

  const look = async (scene) => {
    const page = await browser.open(scene.url, { reduced: true, width: scene.width, height: scene.height });
    await page.ready(40_000);
    if (scene.unfold) await unfold(page);
    const result = await measure(page, scene);
    await page.close();
    return result;
  };
  await pooled(6, scenes, async (scene) => {
    let { facts, problems } = await look(scene);
    if (problems.length) ({ facts, problems } = await look(scene)); // a frame that came too early does not count
    if (problems.length) failed += 1;
    const what = `${scene.name} ${scene.width}x${scene.height}`.padEnd(28);
    console.log([`${problems.length ? 'FAIL' : 'ok  '} ${what} ${facts}`, ...problems].join('\n       '));
  });
} finally {
  await Promise.all([browser.close(), lab.stop()]);
}
console.log(failed ? `\n${failed} of ${count} screens` : `\n${count} screens: everything whole, apart from each other and strong enough to read`);
process.exitCode = failed ? 1 : 0;
