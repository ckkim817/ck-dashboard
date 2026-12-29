// The yard at rest, seen from above like a site plan. On the sand lies what can be worked on, on the sea what has to wait, one
// column for each step of waiting. Where they meet is the front.

import { wrap } from '../../model/fit.mjs';
import { rng } from '../../model/rng.mjs';
import { isPast, ringsOf } from '../../model/state.mjs';
import { cloudOver } from './cloud.mjs';
import { placeFor } from './people.mjs';
import { shareIn, SLOPE, touch } from './shade.mjs';
import { emOf, INK, setIn, TALL, wordsOf } from './type.mjs';
import { buildWalls } from './walls.mjs';

const [LOOSE, PAST, NOW, CYCLE] = [-1, 0, 1, 2]; // bands. Whatever waits longer comes after the cycle
const COLUMN = [0, 1.5, 1.06, 0.82, 0.8]; // widths of the bands, as shares
const MOST = { lead: 210, quiet: 128, live: 82, active: 82, ready: 82, cycle: 62, blocked: 46, tentative: 46 }; // px before they are stretched
const WIDEST = [0.56, 0.5, 0.44, 0.38, 0]; // of the screen, for the lead. It may reach over the front
const NAMED = 3; // so many finished issues keep their name when there are many
const APART = 0.36; // line heights between two rows of finished names
const FOOT = 0.17; // of the screen, the most that they may take
const FIGURE = 104; // px
const HAIR = 1.8;

export function restYard(model, { width, height, unit }) {
  const size = { width, height, unit };
  const waiting = (issue) => model.issues.filter((other) => other.blockers.includes(issue.key));
  const plots = model.issues.map((issue) => ({ issue, key: issue.key, band: bandOf(issue, waiting(issue), model) }));
  const plotOf = (key) => plots.find((plot) => plot.key === key);
  const inBand = (band) => plots.filter((plot) => plot.band === band);
  const last = Math.max(NOW, ...plots.map((plot) => plot.band));
  const [left, right] = columnsOf(last, width);

  // ---- what is over lies along the foot of the sand
  const old = inBand(PAST).sort((a, b) => b.issue.no - a.issue.no);
  const isMany = old.length > 4;
  const rowEnd = last > NOW ? left[2] - 90 * unit : 0.7 * width;
  let small = (isMany ? 22 : 30) * unit;
  let past = pastRows(old, null);
  while (tallOf(past) > FOOT * height || past.rows.flat().some(({ w }) => w > rowEnd - left[PAST] + 1)) {
    small *= 0.92;
    past = pastRows(old, null);
  }
  const foot = tallOf(past);
  standPast(past);

  /** The finished ones row by row: names first, then those that are only a mark. `called` has a name whatever happens. */
  function pastRows(all, called) {
    const names = new Set(all.filter((plot) => plot.issue.state === 'canceled' || !isMany || plot.key === called).map((plot) => plot.key));
    const rest = all.filter((plot) => !names.has(plot.key));
    const canName = Math.max(0, NAMED - (called && plotOf(called).issue.state === 'done' ? 1 : 0));
    const lay = (count) => {
      const named = new Set([...names, ...rest.slice(0, count).map((plot) => plot.key)]);
      const rows = [[]];
      let x = left[PAST];
      for (const plot of [...all.filter(({ key }) => named.has(key)), ...all.filter(({ key }) => !named.has(key))]) {
        const isBare = !named.has(plot.key);
        const lines = isBare ? [] : wrap(plot.issue.title, (rowEnd - left[PAST]) / small, emOf);
        const w = Math.max(0, ...lines.map((line) => emOf(line) * small));
        if (x + w > rowEnd && rows.at(-1).length) {
          rows.push([]);
          x = left[PAST];
        }
        rows.at(-1).push({ plot, isBare, x, w, lines });
        x += w + (isBare ? 15 : 44) * unit;
      }
      return { rows: all.length ? rows : [], count };
    };
    let laid = lay(canName);
    while (called && tallOf(laid) > foot + 1 && laid.count > 0) laid = lay(laid.count - 1);
    return laid;
  }
  function linesIn(row) {
    return Math.max(1, ...row.map(({ lines }) => lines.length));
  }
  function tallOf({ rows }) {
    return rows.reduce((sum, row) => sum + linesIn(row) + APART, 0) * small * TALL;
  }
  function standPast(laid) {
    const share = Math.min(1, foot / tallOf(laid)); // whoever is called up may be longer than the names that make room
    const line = share * small * TALL;
    let y = height - 44 * unit - foot;
    for (const row of laid.rows) {
      for (const { plot, isBare, x, w, lines } of row) {
        Object.assign(plot, { isBare, x, y: y + APART * line, w: share * w, h: Math.max(1, lines.length) * line, size: share * small, lines });
      }
      y += (linesIn(row) + APART) * line;
    }
  }

  // ---- how large a title is. The lead owns the screen
  const now = inBand(NOW);
  const isQuiet = !model.lead && now.length < 3;
  const weigh = ({ issue }) => (issue.lead ? 2.6 : 1);
  function sizeAll(widest) {
    for (const plot of plots.filter(({ band }) => band >= NOW)) {
      const { issue, band } = plot;
      const mates = inBand(band).reduce((sum, mate) => sum + weigh(mate), 0);
      const most = issue.lead ? MOST.lead : isQuiet && band === NOW ? MOST.quiet : MOST[issue.state];
      const own = right[band] - left[band];
      Object.assign(plot, setIn(issue.title, {
        width: issue.lead && last > NOW ? Math.max(own, widest * width) : own,
        height: height * (band > NOW ? 0.72 : isMany ? 0.62 : 0.66) * (weigh(plot) / mates),
        max: most * unit * (issue.lead ? 1 : 0.94 + 0.06 * issue.weight),
      }));
    }
  }

  // ---- every column is stacked so that the shade of its blockers can reach it
  const rings = ringsOf(model).map((ring) => ring.map((issue) => issue.key));
  function stack(column, band) {
    if (!column.length) return;
    const wants = new Map(column.map((plot, index) => {
      const { issue, key } = plot;
      const above = issue.blockers.map(plotOf).filter((other) => other.band > PAST && other.band < band);
      const reach = above.map((other) => other.y + other.h / 2 + SLOPE * (left[band] - left[other.band]));
      const isBlocking = waiting(issue).length > 0;
      const ring = rings.findIndex((keys) => keys.includes(key));
      const want = ring >= 0 ? -2000 + 100 * ring + index
        : reach.length ? mean(reach) : issue.lead ? -900 : issue.state === 'live' ? -400 : (isBlocking ? 200 : 900) + index;
      return [key, { want, isShaded: reach.length > 0 }];
    }));
    const place = ({ key }) => Math.round(wants.get(key).want / (8 * unit)); // almost the same: then the order of the roadmap counts
    column.sort((a, b) => place(a) - place(b));
    const isNow = band === NOW;
    const used = column.reduce((sum, plot) => sum + plot.h, 0);
    const room = 0.9 * height - used - (isNow ? foot + 24 * unit : 0);
    const gap = Math.max(18 * unit, Math.min((isNow ? 84 : 110) * unit, room / Math.max(1, column.length - 0.4)));
    const total = used + gap * (column.length - 1);
    const real = column.map((plot) => wants.get(plot.key)).filter((want) => want.isShaded).map(({ want }) => Math.min(want, 0.9 * height));
    const middle = real.length ? mean(real) : 0;
    let y = isNow ? 0.062 * height : Math.max(0.07 * height, Math.min(0.94 * height - total, middle - total / 2 + 40 * unit));
    for (const plot of column) {
      const free = isNow ? 0 : Math.max(0, right[band] - left[band] - plot.w) * 0.7;
      Object.assign(plot, { x: left[band] + rng(`${plot.key}x`)() * free, y });
      y += plot.h + gap;
    }
  }

  // ---- the walls, and the ground
  const placed = plots.filter((plot) => plot.band >= PAST && !plot.isBare);
  /** `faults` counts who can work, but lies under another title or in the shade. */
  function build(widest) {
    sizeAll(widest);
    for (let band = NOW; band <= last; band += 1) stack(inBand(band), band);
    const corner = roofAt(placed, size);
    const all = buildWalls(placed, rings, corner, size);
    const faults = now.reduce((sum, plot) => sum + placed.filter((other) => other.band > NOW && touch(plot, other)).length
      + all.reduce((shade, wall) => shade + shareIn(wall, plot), 0), 0);
    return { widest, roof: corner, walls: all, faults };
  }
  let built = build(WIDEST[0]);
  if (built.faults) { // a very long lead has to stay on the sand
    const { widest } = WIDEST.map(build).reduce((best, next) => (next.faults < best.faults ? next : best));
    built = build(widest);
  }
  const { roof, walls } = built;
  const later = plots.filter((plot) => plot.band > NOW);
  const front = later.length ? Math.min(...later.map((plot) => plot.x)) - 44 * unit : 0.74 * width;

  // ---- whatever is undecided lies where nobody else does, in smaller letters when there is little room
  const loose = [];
  for (const plot of inBand(LOOSE)) {
    let best = null;
    for (let share = 1; share > 0.3 && !best?.isFree; share *= 0.85) {
      const set = setIn(plot.issue.title, { width: 380 * unit, height: 240 * unit * share, max: 44 * unit * share });
      const spot = sunnySpot(set);
      const isFree = ![...placed, ...loose].some((other) => touch(spot, other)) && !walls.some((wall) => shareIn(wall, spot));
      if (!best || isFree || spot.cost < best.spot.cost) best = { set, spot, isFree };
    }
    loose.push(Object.assign(plot, best.set, { x: best.spot.x, y: best.spot.y }));
  }
  /** On the sea, where the sun reaches and nothing else is near. */
  function sunnySpot({ w, h }) {
    let best = null;
    for (let i = 0; i <= 30; i += 1) {
      for (let j = 0; j <= 30; j += 1) {
        const [x, y] = [front + 40 * unit + ((width - front - 100 * unit - w) * i) / 30, 50 * unit + ((height - 100 * unit - h) * j) / 30];
        const spot = { x, y, w, h };
        let cost = 0.5 * (height - spot.y) + 0.25 * (width - spot.x);
        for (const wall of walls) cost += 4000 * shareIn(wall, spot) + (touch(spot, wall, 26 * unit) ? 3000 : 0);
        for (const other of [...placed, ...loose]) if (touch(spot, other, 40 * unit)) cost += 5000;
        if (touch(spot, roof, 40 * unit)) cost += 3000;
        if (!best || cost < best.cost) best = { ...spot, cost };
      }
    }
    return best;
  }

  const titles = [...placed, ...loose];
  const taken = [];
  const people = placed.filter(({ issue }) => issue.state === 'live' || issue.state === 'active').map((plot) => {
    const kind = plot.issue.state === 'live' ? 'person' : 'chair';
    const spot = placeFor(plot, kind, FIGURE * unit, { titles, walls, roof, front, taken, ...size });
    return { id: `${plot.key}/${kind}`, key: plot.key, kind, size: FIGURE * unit, ...spot };
  });

  const clouded = titles.filter((plot) => plot.issue.unknown);
  const yard = {
    front, roof, walls, people, prints: [], page: null,
    haze: clouded.length ? { banks: clouded.map((plot) => cloudOver(plot.key, linesOf(plot), unit)), full: 1 } : null,
  };
  const still = titles.filter((plot) => plot.band !== PAST).map((plot) => nameOf(plot, unit));
  const pastOf = () => {
    const [named, bare] = [old.filter((plot) => !plot.isBare), old.filter((plot) => plot.isBare)];
    return {
      names: [...still, ...named.map((plot) => nameOf(plot, unit))],
      bars: bare.map(({ key, x, y, h }) => ({ id: key, key, x, y: y + 0.12 * h, w: 6 * unit, h: 0.8 * h, fade: 1 })),
      fallen: named.filter(({ issue }) => issue.state === 'canceled').map((plot) => fallenOver(plot, 1, unit)),
    };
  };
  return {
    ...yard, ...pastOf(),
    /** The same yard with the name of a finished issue that was only a mark. Another one gives up its name for it. */
    calling(key) {
      standPast(pastRows(old, key));
      const next = { ...yard, ...pastOf() };
      standPast(past);
      return next;
    },
  };
}

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

function bandOf(issue, waiting, model) {
  if (isPast(issue)) return PAST;
  if (issue.state === 'cycle') return CYCLE;
  if (issue.state === 'tentative' && !waiting.length) return LOOSE;
  if (issue.state !== 'blocked' && !(issue.state === 'tentative' && issue.blockers.length)) return NOW;
  const isBehindCycle = issue.blockers.some((key) => model.get(key).state === 'cycle');
  return NOW + Math.min(3, Math.max(1, issue.behind + (isBehindCycle ? 1 : 0)));
}

/** Where every band begins, and where its titles end. */
function columnsOf(last, width) {
  const left = [0.036 * width];
  const right = [0.165 * width];
  let x = left[0];
  for (let band = NOW; band <= last; band += 1) {
    const all = COLUMN.slice(band, last + 1).reduce((sum, share) => sum + share, 0);
    const own = ((0.972 * width - x) * COLUMN[band]) / all;
    left[band] = x;
    right[band] = x + own * (band > NOW ? 0.78 : last > NOW ? 0.8 : 0.82);
    x += own;
  }
  return [left, right];
}

/** The one thing without a meaning: a roof in the corner with the fewest titles. */
function roofAt(plots, { width, height, unit }) {
  const [w, h] = [270 * unit, 190 * unit];
  const corners = [{ x: width - w, y: -40, w: w + 40, h: h + 40 }, { x: width - w, y: height - h, w: w + 40, h: h + 40 }];
  const crowd = corners.map((corner) => plots.filter((plot) => touch(corner, plot, 20)).length);
  return corners[crowd[1] < crowd[0] ? 1 : 0];
}

/** The lines of a title as boxes. */
export const linesOf = ({ lines, size, x, y }) => lines.map((line, row) => ({ x, y: y + row * size * TALL, w: emOf(line) * size, h: size * TALL }));

/** A title for the stage. When it is rewritten, it is another one. */
export function nameOf({ issue, size, lines, x, y, w, h }, unit) {
  return {
    id: `${issue.key} ${issue.title}`, key: issue.key, size, rows: lines.length, words: wordsOf({ size, lines }, x, y), x, y, w, h, fade: 1,
    color: isPast(issue) ? INK.past : INK.ink, outline: issue.state === 'tentative' ? HAIR * unit : 0,
  };
}

/** A wall that fell over lies flat across the name it belonged to. */
export function fallenOver({ key, x, y, w, h }, thick, unit) {
  const slope = -(thick > 1 ? (0.42 * h) / w : Math.min(0.07, (0.4 * h) / w));
  return { id: key, key, x, y: y + h / 2 - (slope * w) / 2, w, h: 6 * unit * thick, over: 14 * unit, turn: slope, fade: 1 };
}
