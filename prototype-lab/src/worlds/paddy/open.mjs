// One paddy from close by. Whoever is waited for lies above it, its criteria are its steps, and whoever waits lies below.

import { agenda, page, plain } from '../../model/agenda.mjs';
import { wrap } from '../../model/fit.mjs';
import { isNow, isPast } from '../../model/state.mjs';
import { FRONT, soilOf } from './rest.mjs';
import { createSketch, lookOf } from './sketch.mjs';
import { cutsOf, emOf, INK, LEADING, lettersOn, nameOf, rowsOf, seatOf, tall } from './type.mjs';

const MARGIN = 54; // px between a letter and the edge of the screen
const ROW = 1.24; // line height of the small print
const PAD = 0.54; // em between two criteria
const SMALL = 30;
const STRIP = 24; // px of water for the confirmed criteria of other pages
const HAIR = 1.5;

export function openScene(model, key, from, terrain) {
  const { unit, width, depth, far, along, down, cell, span, sees, lineAt } = terrain;
  const issue = model.get(key);
  const [isOver, isRaw] = [isPast(issue), issue.state === 'tentative'];
  const groundOf = (other) => (isNow(other) ? INK.wet
    : other.state === 'tentative' ? INK.soil[3] : other.state === 'cycle' ? INK.soil[2] : soilOf(Math.max(1, other.behind)));
  const ground = groundOf(issue);
  const before = issue.before.map(model.get);
  const above = before.filter((other) => !isPast(other));
  const below = issue.dependents.map(model.get);

  // ---- where a line of letters may begin and end at the height `v`
  const known = new Map();
  function edgesAt(v, size) {
    const id = `${Math.round(v / (5 * unit))}/${Math.round(size / (6 * unit))}`;
    if (!known.has(id)) {
      const isFree = (u) => sees(u, v - 0.84 * size, MARGIN * unit) && sees(u, v + 0.24 * size, MARGIN * unit);
      let [start, end] = span(v, 0);
      start -= 160 * unit;
      end += 160 * unit;
      while (start < end && !isFree(start)) start += 5 * unit;
      while (end > start && !isFree(end)) end -= 5 * unit;
      known.set(id, [start, end]);
    }
    return known.get(id);
  }
  /** How many lines a text at `v` needs, and how wide they may be in em. The lines decide the height at which the land is asked. */
  function roomFor(text, v, size) {
    let [rows, max] = [1, 0];
    for (let again = 0; again < 3; again += 1) {
      const [start, end] = edgesAt(v + (rows * ROW + PAD * 0.5 - 0.3) * size, size);
      max = (end - start) / size;
      const next = rowsOf(text, max);
      const isSame = next === rows;
      rows = next;
      if (isSame && again) break;
    }
    return { rows, max, height: (rows * ROW + PAD) * size };
  }
  /** Where each of these texts ends when they are set one below the other. */
  function endsOf(v, size, texts) {
    let at = v;
    return texts.map((text) => { at += roomFor(text, at, size).height; return at; });
  }
  /** The same with the lines themselves: `{ v, height, rows }`. */
  function flow(v, size, texts) {
    let at = v;
    return texts.map((text) => {
      const { max, height } = roomFor(text, at, size);
      at += height;
      return { v: at - height, height, rows: wrap(text, max, emOf) };
    });
  }

  // ---- sizes: the title as large as the criteria allow
  const items = agenda(issue);
  const intro = `${key} ${plain(issue.summary)}`.trim();
  const shownMet = items.slice(from, from + 9).filter((item) => item.checked).length;
  const strip = !isOver && issue.ac.checked > shownMet ? STRIP * unit : 0;
  let floor = 760 * unit; // here the criteria have to end, and every one of them begins at the left margin
  while (lineAt(edgesAt(floor, 34 * unit)[0], floor)[0] < (MARGIN + 14) * unit) floor += 4 * unit;

  function tryOut({ widest, lines }, size) {
    const high = tall(lines.length) * size;
    if (high > 350 * unit) return null;
    let v = (above.length ? 290 : 170) * unit;
    const baselines = () => lines.map((_, index) => v + 36 * unit + (0.86 + index * LEADING) * size);
    const fits = () => baselines().every((line, index) => {
      const [start, end] = edgesAt(line, size);
      return start + emOf(lines[index]) * size <= end;
    });
    if (widest * size > 1.1 * width) return null;
    while (v < 470 * unit && !fits()) v += 10 * unit;
    if (v >= 470 * unit) return null;
    const begin = v + 42 * unit + high;
    const start = begin + roomFor(intro, begin, SMALL * unit).height + 2 * unit;
    const set = page(items, {
      from, max: 54 * unit, min: 28 * unit, floor: Math.max(16, 20 * unit), room: floor - start - strip,
      height: (px, list) => endsOf(start, px, list.map((item) => item.text)).at(-1) - start,
    });
    const missing = Math.min(9, items.length - from) - set.items.length;
    const score = Math.min(90, size / unit) + 0.45 * Math.max(0, size / unit - 90) + 1.6 * Math.min(44, set.size / unit)
      - 9 * missing - (0.1 * v) / unit - 14 * (lines.length - 1);
    return { score, v, size, lines, baselines: baselines(), begin, start, set };
  }
  let best = null;
  for (let least = 44 * unit; !best; least *= 0.7) { // smaller only when nothing else fits
    for (const cut of cutsOf(issue.title)) {
      for (let size = 190 * unit; size > least; size *= 0.95) {
        const next = tryOut(cut, size);
        if (next && !(next.score <= best?.score)) best = next;
      }
    }
  }
  const { v: top, size, lines, baselines, begin, start, set } = best;

  // ---- the land
  const sketch = createSketch(terrain, below.length || isOver ? soilOf((isNow(issue) || isOver ? 0 : issue.behind || 1) + 1) : ground);
  const { soil, wet, bund, ridge, inlet, gate, name, scene } = sketch;
  const lake = above.length ? top - 176 * unit : top; // here the lake ends
  const line = (v, px) => bund(along(...far, v), px);
  if (!isOver) {
    soil(cell(...far, top, depth + 600 * unit), ground, key);
    wet(cell(...far, -1200 * unit, lake));
  }
  scene.sun = [...lineAt((above.length ? 210 : 330) * unit, lake - 26 * unit), 118 * unit];

  const seatIn = (other, room, cap, min) => {
    let seat = null;
    for (let least = min * unit; !seat && least > 4 * unit; least *= 0.7) {
      seat = seatOf(terrain, other.title, room, cap, { min: least, margin: 40 * unit });
    }
    if (seat) name(nameOf(terrain, seat, lookOf(other, unit, groundOf(other))));
  };
  const shares = (issues, from_, to) => { // the ground, divided by the length of the names
    const weights = issues.map((other) => other.title.length ** 0.6);
    const all = weights.reduce((sum, weight) => sum + weight, 0);
    let u = from_;
    return issues.map((other, index) => {
      const end = u + ((to - from_) * weights[index]) / all;
      const share = { other, u0: u, u1: end, left: index ? u : far[0], right: index === issues.length - 1 ? far[1] : end };
      u = end;
      return share;
    });
  };

  const shut = [];
  if (above.length) {
    const [a, z] = [edgesAt(top - 60 * unit, 40 * unit)[0] - 10 * unit, edgesAt(top - 100 * unit, 40 * unit)[1] + 10 * unit];
    shares(above, a, z).forEach(({ other, u0, u1, left, right }, index) => {
      soil(cell(left, right, lake, top), groundOf(other), other.key);
      if (index) bund(down(u0, lake, top));
      seatIn(other, { u0: u0 + 14 * unit, u1: u1 - 14 * unit, v0: lake + 26 * unit, v1: top - 34 * unit }, 60 * unit, 18);
      shut.push(gate(u0 + (u1 - u0) * 0.8, top, { of: other.key, to: key }));
    });
    line(lake);
  }
  float(before.filter(isPast).sort((a, b) => b.no - a.no));

  const [first, last] = edgesAt(top + 20 * unit, 20 * unit);
  const holes = [...shut];
  if (!above.length && isNow(issue)) { // beside the title when there is room, and else a flat one above it
    const end = edgesAt(baselines[0], size)[0] + emOf(lines[0]) * size;
    const isFree = last - end > 104 * unit;
    holes.push(inlet(isFree ? Math.min(last - 46 * unit, end + 0.5 * (last - end)) : last - 120 * unit, top, { deep: isFree ? 1.25 : 0.66 }));
  }
  if (issue.unknown) {
    holes.push(gate(shut.length ? (shut[0][0] + shut[0][1]) / 2 - 110 * unit : (first + last) / 2, top, { to: key, hollow: ground }));
  }
  if (!isRaw && !isOver) ridge(...far, top, holes);

  // ---- the words
  const write = (rows, id, look) => name({
    color: INK.ink, fade: 1, outline: null, ...look, id, rows: rows.length, chars: rows.flatMap(({ text }) => [...text.replaceAll(' ', '')]),
    letters: rows.flatMap(({ text, v, px }) => lettersOn(terrain, text, edgesAt(v, px)[0], v, px)),
  });
  write(lines.map((text, index) => ({ text, v: baselines[index], px: size })), key, {
    key, outline: isRaw ? { ground, width: 2.1 * unit } : null, fade: isOver ? 0.82 : 1,
  });
  if (issue.state === 'canceled') {
    baselines.forEach((v, index) => {
      const [u] = edgesAt(v, size);
      bund(along(u - 24 * unit, u + emOf(lines[index]) * size + 24 * unit, v - 0.33 * size, lineAt));
    });
  }
  const [about] = flow(begin, SMALL * unit, [intro]);
  write(about.rows.map((text, index) => ({ text, v: about.v + (PAD * 0.5 + 0.76 + index * ROW) * SMALL * unit, px: SMALL * unit })), 'summary', {
    part: 'summary', fade: isOver ? 0.8 : 1,
  });

  // The confirmed criteria lie under water, above the ones that are still dry.
  const blocks = flow(start, set.size, set.items.map((item) => item.text));
  const end = blocks.length ? blocks.at(-1).v + blocks.at(-1).height : start;
  const stretch = Math.max(1, Math.min(below.length ? 1.12 : 1.45, (floor - start - strip) / Math.max(1, end - start)));
  const steps = set.items.map((item, index) => ({ item, ...blocks[index] })).sort((a, b) => b.item.checked - a.item.checked);
  let v = start;
  if (issue.ac.checked > set.items.filter((item) => item.checked).length && !isOver) {
    wet(cell(...far, v, v + STRIP * unit));
    line(v, HAIR);
    v += STRIP * unit;
  }
  for (const { item, height, rows } of steps) {
    const high = height * stretch;
    const [a, z] = edgesAt(v + high * 0.6, set.size);
    if (item.checked && !isOver) wet(cell(...far, v, v + high));
    else if (issue.state === 'live' && !scene.fronts.length) scene.fronts.push({ key, left: far[0], u: a + (z - a) * FRONT, v0: v, v1: v + high });
    line(v, HAIR);
    const middleOf = (index) => v + high / 2 + (0.36 + (index - (rows.length - 1) / 2) * ROW) * set.size;
    write(rows.map((text, index) => ({ text, v: middleOf(index), px: set.size })), `ac/${item.no}`, {
      part: `ac/${item.no}`, fade: isOver ? 0.8 : item.checked ? 0.74 : 1,
    });
    v += high;
  }
  if (!items.length || set.note) {
    line(v, HAIR);
    write([{ text: items.length ? set.note : NOTHING, v: v + 37 * unit, px: 28 * unit }], 'note', { part: 'note', fade: isOver ? 0.8 : 1 });
    v += 54 * unit;
    for (let index = 0; index < Math.min(9, set.more); index += 1, v += 8 * unit) line(v, HAIR);
  }

  // Whoever waits for it: behind a shut gate, or with water coming in once this one is finished.
  if (isOver) wet(cell(...far, -1200 * unit, below.length ? v : depth + 700 * unit));
  if (below.length) {
    const middle = Math.min(v + 80 * unit, (v + depth) / 2 - 10 * unit);
    const a = Math.max(edgesAt(v + 20 * unit, 20 * unit)[0], edgesAt(middle, 34 * unit)[0] - 60 * unit);
    const z = edgesAt(middle, 34 * unit)[1] + 14 * unit;
    const open = [];
    shares(below, a, z).forEach(({ other, u0, u1, left, right }, index) => {
      const area = cell(left, right, v, depth + 700 * unit);
      const waits = other.blockers.includes(key);
      if (isPast(other)) wet(area);
      else soil(area, groundOf(other), other.key);
      if (index) bund(down(u0, v, depth + 400 * unit));
      const room = { u0: u0 + 14 * unit, u1: u1 - 14 * unit, v0: v + (isOver ? 56 : 34) * unit, v1: depth + 40 * unit };
      seatIn(other, room, Math.min(84 * unit, size * 0.6), 17);
      const at = u0 + (u1 - u0) * 0.8;
      open.push(waits ? gate(at, v, { of: key, to: other.key }) : inlet(at, v));
    });
    ridge(...far, v, open);
  } else if (!isOver && !isRaw) line(v);

  return Object.assign(scene, { page: { from, shown: set.items.length, total: issue.ac.total } });

  /** What is over and was waited for floats on the lake above. */
  function float(others) {
    const px = 27 * unit;
    let at = lake - px;
    let [a, z] = edgesAt(at, px);
    let u = a;
    for (const other of others) {
      let long = emOf(other.title) * px;
      if (u + long > z) {
        at -= px * 1.6;
        [a, z] = edgesAt(at, px);
        u = a;
      }
      const own = Math.min(px, ((z - u - 1) / long) * px); // a very long one has to be smaller
      long *= own / px;
      name({
        ...lookOf(other, unit), chars: [...other.title.replaceAll(' ', '')], letters: lettersOn(terrain, other.title, u, at, own),
        grip: { d: along(u, u + long, at - 0.34 * px, lineAt), width: 1.3 * px },
      });
      u += long + 40 * unit;
    }
  }
}

const NOTHING = '아직 적힌 조건이 없다';
export const words = NOTHING;
