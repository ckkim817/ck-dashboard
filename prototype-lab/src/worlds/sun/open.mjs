// One issue from close by. Left to right, the way the light goes: who it waits for and their walls, its name, its own wall with one
// piece for every criterion, and who waits for it at the end of the shade. What is open lies in the shade of its piece. What is
// confirmed lies in the sun, because its piece has sunk into the ground.

import { agenda, page, plain } from '../../model/agenda.mjs';
import { largest, wrap } from '../../model/fit.mjs';
import { isNow, isPast } from '../../model/state.mjs';
import { cloudOver } from './cloud.mjs';
import { AZIMUTH, RUN, SLOPE } from './shade.mjs';
import { emOf, INK, PRINT, setIn, TALL } from './type.mjs';
import { standing, sunken, THICK, wallOf } from './walls.mjs';
import { fallenOver, linesOf, nameOf } from './yard.mjs';

export const words = '아직 적힌 조건이 없다';
const TOP = 64; // px
const GATE = 262; // where the walls of the blockers stand
const NOTE = 28; // px of the line that says which page this is
const LEAD = TALL * 1.14; // line height of the criteria, in em
const AIR = 0.62; // em between two criteria
const HEAD = 0.32; // em above the first
const SEAM = 2; // px at the end of every piece
const [COS, SIN] = [Math.cos(AZIMUTH), Math.sin(AZIMUTH)];

const printOf = (text) => emOf(text, PRINT);

export function openYard(model, key, from, { width, height, unit }) {
  const issue = model.get(key);
  const isOver = isPast(issue);
  const above = issue.blockers.map(model.get);
  const below = model.issues.filter((other) => (isOver ? other.before : other.blockers).includes(key));
  const top = TOP * unit;
  const thick = THICK * unit;
  const gate = GATE * unit;
  const wallAt = (above.length ? 812 : 664) * unit;
  const left = (above.length ? GATE + 44 : 60) * unit;
  const room = wallAt - left - 48 * unit;
  const ink = isOver ? INK.past : INK.ink;

  // ---- the name, its key and its summary
  const place = (other, x, y, box) => ({ issue: other, key: other.key, x, y, ...setIn(other.title, box) });
  const title = place(issue, left, top - 6 * unit, { width: room, height: 450 * unit, max: 168 * unit });
  const intro = `${key} ${plain(issue.summary)}`.trim();
  const introIn = (size) => wrap(intro, room / size, printOf);
  const small = largest(12 * unit, 32 * unit, (size) => introIn(size).length * size * TALL <= 300 * unit);
  const introAt = title.y + title.h + 26 * unit;
  const prints = introIn(small).map((text, row) => ({
    id: `${key}/summary/${row} ${text}`, part: 'summary', text, x: left, y: introAt + row * small * TALL, size: small, turn: 0, color: ink,
    isLit: false, piece: null, fade: 1, reveal: 1,
  }));
  const bottom = introAt + prints.length * small * TALL + 16 * unit;

  // ---- who waits stands at the far end of the shade. What a finished issue let go stands there in the sun
  const farAt = 1272 * unit;
  const far = below.map((other) => place(other, farAt, 0, { width: 284 * unit, height: 210 * unit, max: 38 * unit }));
  const deep = far.reduce((sum, { h }) => sum + h + 26 * unit, 0);

  // ---- the criteria are painted along the light, and every line starts at the foot of the wall
  const items = agenda(issue);
  const foot = wallAt + thick + 15 * unit;
  /** `{ rows: [{ item, lines, high }], high }`: how much of the wall every criterion takes. */
  const lay = (size, list, reach) => {
    const rows = list.map((item) => {
      const lines = wrap(item.text, reach / size, printOf);
      return { item, lines, high: ((lines.length * LEAD + AIR) * size) / COS };
    });
    return { rows, high: rows.reduce((sum, row) => sum + row.high, 0) };
  };
  const plan = planFor();
  function planFor() {
    let best = null;
    for (const end of below.length ? [1250] : [1250, 1330, 1410, 1490, 1560]) {
      const reach = (end * unit - foot) / COS - 34 * unit;
      const space = height - 30 * unit - top - reach * SIN - 40 * unit;
      if (space < 200 * unit) continue;
      const shown = page(items, {
        from, max: 58 * unit, min: 28 * unit, tight: 25 * unit, floor: Math.max(16, 20 * unit), few: 3, room: space,
        height: (size, list) => lay(size, list, reach).high, foot: () => NOTE * unit * LEAD * 1.7,
      });
      const [more, larger] = best ? [shown.items.length - best.shown.items.length, shown.size - best.shown.size] : [1, 0];
      if (more > 0 || (more === 0 && larger > 0)) best = { shown, reach, space };
    }
    // Short criteria read better on one line each, even if that makes them smaller.
    const single = Math.min(58 * unit, best.reach / Math.max(...items.map((item) => printOf(item.text)), 0.01));
    if (items.length <= 9 && single >= 34 * unit && lay(single, items, best.reach + 1).high <= best.space) {
      best.shown = { size: single, from: 0, items, note: '' };
    }
    return best;
  }
  const { shown, reach, space } = plan;
  const { rows, high: used } = lay(shown.size, shown.items, reach);

  // ---- the wall. When criteria are left for other pages, the rest of it still stands, and its shade is there as well
  const high = (width - wallAt + 200 * unit) / RUN;
  const openAll = items.filter((item) => !item.checked).length;
  const elsewhere = isOver ? 0 : openAll - shown.items.filter((item) => !item.checked).length;
  const isRestAbove = elsewhere > 0 && items.slice(shown.from + shown.items.length).every((item) => item.checked);
  const restHigh = shown.note ? Math.max(NOTE * unit * LEAD * 2.1, Math.min(170 * unit, space - used)) : 0;
  const need = far.length ? deep + SLOPE * 284 * unit + 24 * unit : 0;
  const head = HEAD * shown.size;
  const spare = Math.max(0, Math.max(need, 300 * unit) - used - head - restHigh) / Math.max(1, rows.length);

  const parts = []; // { from, to, isStanding } in px
  let end = 0;
  const wallPart = (long, isStanding) => {
    parts.push({ from: end, to: end + long, isStanding });
    end += long;
  };
  /** One line of small print along the light. `at` is its place on the wall. */
  const line = (id, part, text, size, at, isLit) => {
    const inset = size * TALL * 0.9 * SIN;
    prints.push({
      id: `${key}/${id} ${text}`, part, text, size, turn: AZIMUTH, isLit, color: isLit ? INK.wall : ink, piece: parts.length - 1, fade: 1, reveal: 1,
      x: foot + inset, y: top + at + (foot + inset - wallAt) * SLOPE - inset * SLOPE,
    });
  };
  const restOfWall = () => {
    const isStanding = elsewhere > 0;
    const start = end;
    wallPart(restHigh, isStanding);
    line(`note/${shown.from}`, 'note', shown.note, NOTE * unit, start + (restHigh - (NOTE * unit * LEAD) / COS) / 2, isStanding);
  };
  if (shown.note && isRestAbove) restOfWall();
  rows.forEach(({ item, lines, high: own }, index) => {
    const isStanding = !item.checked && !isOver;
    const lead = index ? 0 : head;
    const long = own + spare + lead;
    const start = end + (long + lead - (lines.length * LEAD * shown.size) / COS) / 2;
    wallPart(long, isStanding);
    lines.forEach((text, row) => {
      line(`ac/${item.no}/${row}`, `ac/${item.no}`, text, shown.size, start + (row * LEAD * shown.size) / COS, isStanding);
    });
  });
  if (!items.length) {
    wallPart(300 * unit, !isOver);
    line('none', 'note', words, 34 * unit, 40 * unit, !isOver);
  }
  if (shown.note && !isRestAbove) restOfWall();
  const own = {
    id: `${key}/own`, of: key, behind: below.map((other) => other.key), isUpright: true, x: wallAt, y: top, w: thick, h: end, high, way: 1,
    pieces: parts.map((part) => {
      const ends = [(part.from + SEAM * unit) / end, (part.to - SEAM * unit) / end];
      return part.isStanding ? standing(...ends, high) : sunken(...ends);
    }),
  };

  // The names at the far end stand in the middle of the longest shade.
  const [darkFrom, darkTo] = longestShade(parts) ?? [0, end];
  let at = top + (darkFrom + darkTo) / 2 + SLOPE * (farAt + 142 * unit - wallAt) - (deep - 26 * unit) / 2;
  for (const plot of far) {
    plot.y = at;
    at += plot.h + 26 * unit;
  }

  // ---- the ground, and the walls of whoever it waits for
  const share = (bottom - top) / Math.max(1, above.length);
  const near = [];
  const gates = [];
  let next = top;
  above.forEach((other, index) => {
    const plot = place(other, 44 * unit, next, { width: gate - 72 * unit, height: share - 24 * unit, max: 34 * unit });
    const begin = index ? next - 10 * unit : top - SLOPE * (wallAt - gate) - 40 * unit;
    next += Math.max(plot.h + 30 * unit, share);
    const stop = index === above.length - 1 ? bottom : next - 14 * unit;
    near.push(plot);
    gates.push({
      ...wallOf(other, 'gate', { isUpright: true, x: gate, y: begin, w: thick, h: stop - begin, high: (wallAt - gate - thick) / RUN, way: 1 }, unit),
      behind: [key],
    });
  });
  const front = above.length ? (above.some(isNow) ? gate + thick / 2 : -400) : isNow(issue) ? wallAt + thick / 2 : isOver ? width + 400 : -400;

  const size = 118 * unit;
  const feet = Math.max(bottom + 60 * unit, 800 * unit);
  const kind = issue.state === 'live' ? 'person' : issue.state === 'active' ? 'chair' : null;
  const titles = [title, ...far, ...near];
  return {
    front, walls: [...gates, own], prints, bars: [],
    roof: { x: width - 270 * unit, y: -40, w: 270 * unit + 40, h: 190 * unit + 40 },
    names: titles.map((plot) => nameOf(plot, unit)),
    fallen: issue.state === 'canceled' ? [fallenOver(title, 2, unit)] : [],
    people: kind && feet < height - 130 * unit ? [{ id: `${key}/${kind}`, key, kind, size, x: left + 40 * unit, y: feet }] : [],
    haze: issue.unknown ? { banks: [cloudOver(key, linesOf(title), unit)], full: 1 } : null,
    page: { from: shown.from, shown: shown.items.length, total: items.length },
  };
}

/** Pieces that stand next to each other share one shade. */
function longestShade(parts) {
  let best = null;
  let start = null;
  for (const { from, to, isStanding } of parts) {
    if (!isStanding) start = null;
    else {
      start ??= from;
      if (!best || to - start >= best[1] - best[0]) best = [start, to];
    }
  }
  return best;
}
