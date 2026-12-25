// Setting a title into a box, the way wood type is set: the letters of one block all have the same proportion, and a short line
// gets larger letters instead of wider ones.

import { breaks, evenly } from '../../model/fit.mjs';
import { isPast } from '../../model/state.mjs';
import { GETA, HIGH, LOW, inkOf, riseOf, setLine, spanOf, standard } from './type.mjs';

export const INK = { ground: '#e2361f', live: '#fff0e2', ready: '#ffcabd', dark: '#4a0610' };
export const SMALLEST = 20; // height of a finished name, and of the smallest line a hand can press a block to
const LINES = 9;
const KEPT = 6; // of all ways to break a title into so many lines, only the most even ones can win
const MANY = 16; // words. A longer title has too many ways to look at, but one that is even enough for every number of lines

/** Height against width that the letters of an issue want. Work that is left makes them tall, weight on top makes them flat. */
function wishOf(issue, level) {
  if (isPast(issue)) return 0.72;
  if (issue.state === 'blocked' || issue.state === 'cycle') return [0.92, 0.84, 0.76][Math.min(3, Math.max(1, level)) - 1];
  return 1.35 - 0.6 * issue.ac.share;
}

/** Light is what can be worked on now, dark is what cannot. */
export function inkFor(issue) {
  if (issue.state === 'live') return INK.live;
  return ['active', 'ready', 'tentative'].includes(issue.state) ? INK.ready : INK.dark;
}

const known = new WeakMap();
function waysOf(issue) {
  if (known.has(issue)) return known.get(issue);
  const words = issue.title.split(' ');
  if (issue.unknown) words.push(`${words.pop()} ${GETA}`);
  const ways = [];
  for (let count = 1; count <= Math.min(LINES, words.length); count += 1) {
    const all = (words.length > MANY ? [evenly(words, count, spanOf).lines] : [...breaks(words, count)]).map((texts) => {
      const spans = texts.map((text) => spanOf(text));
      let first = 0;
      return {
        lines: texts.map((text, index) => {
          const line = { text, first, span: spans[index], rise: riseOf(text) };
          first += text.split(' ').length;
          return line;
        }),
        slope: texts.reduce((total, text, index) => total + riseOf(text) / spans[index], 0),
        narrow: Math.min(...spans),
        wide: Math.max(...spans),
        stubs: count > 1 ? texts.filter((text) => text.length < 2).length : 0,
      };
    });
    ways.push(...all.sort((a, b) => a.wide / a.narrow + a.stubs - b.wide / b.narrow - b.stubs).slice(0, KEPT));
  }
  known.set(issue, ways);
  return ways;
}

/**
 * Sets a title into `width` x `height`. `held`: it has to touch something above and below, so it fills the height. `cap`:
 * largest mean type size, `peak`: largest single line, `grow`: how much size is worth. Returns `{ lines, w, h, s, gap, ... }`.
 */
export function compose(issue, level, width, height, unit, { held = false, cap = Infinity, peak = Infinity, grow = 0.9 } = {}) {
  const wish = wishOf(issue, level);
  let best = null;
  for (const way of waysOf(issue)) {
    const count = way.lines.length;
    const gap = Math.max(5 * unit, Math.min(11 * unit, (0.075 * height) / count));
    const fill = (height - gap * (count - 1)) / (width * way.slope);
    if (fill <= 0) continue;
    const asked = held || fill < wish * 1.2 ? fill : wish;
    const s = Math.max(LOW, Math.min(HIGH, asked));
    const largest = (width / way.narrow) * Math.sqrt(s);
    const mean = (largest * way.narrow * count) / way.lines.reduce((total, line) => total + line.span, 0);
    const spread = way.wide / way.narrow;
    const smallest = ((width / way.wide) * s * 180) / unit;
    const off = Math.abs(Math.log(asked / s));
    const over = (value) => Math.max(0, Math.log(value));
    const cost = 1.6 * Math.abs(Math.log(s / wish)) + 5 * off + 0.5 * Math.log(spread) + 2 * over(spread / 2.2) + 0.6 * way.stubs
      + 3 * over(mean / cap) + 2 * over(largest / peak) + 4 * over(44 / smallest) - grow * Math.log(mean / (100 * unit));
    if (!best || cost < best.cost) best = { cost, way, s, off, gap, mean, least: (largest * way.narrow) / way.wide };
  }
  const { way, s, gap } = best;
  const air = gap * (way.lines.length - 1);
  const full = s * width * way.slope;
  const shrink = full + air > height * 1.002 ? (height - air) / full : 1; // too flat a box: the lines end earlier
  const lines = way.lines.map((line) => {
    const sx = (width / line.span) * shrink;
    return { text: line.text, first: line.first, sx, sy: sx * s, h: sx * s * line.rise };
  });
  return { ...best, lines, w: width * shrink, h: lines.reduce((total, line) => total + line.h, air) };
}

/** The same block at another height. Taller, the letters grow. Flatter, all of it shrinks: down to LOW, and then the type itself. */
export function stretch(set, height) {
  const share = height / set.h;
  if (share >= 1) {
    const air = set.gap * (set.lines.length - 1);
    const more = (height - air) / (set.h - air);
    return { ...set, s: set.s * more, h: height, lines: set.lines.map((line) => ({ ...line, sy: line.sy * more, h: line.h * more })) };
  }
  const s = Math.max(LOW, set.s * share);
  const narrow = (share * set.s) / s;
  const lines = set.lines.map((line) => ({ ...line, sx: line.sx * narrow, sy: line.sy * share, h: line.h * share }));
  return { ...set, s, w: set.w * narrow, h: height, gap: set.gap * share, lines };
}

/** The height a block may have before its letters get taller than HIGH. */
export function tallest(set) {
  const air = set.gap * (set.lines.length - 1);
  return air + ((set.h - air) * HIGH) / set.s;
}

/** The words of one line. A title nobody works on begins in the light ink: its first line, else its first word or letter. */
function piecesOf(issue, line, index, count, tint) {
  const words = line.text.replace(` ${GETA}`, '').split(' ');
  const split = issue.state === 'active' && !tint;
  const colour = (word) => {
    if (!split) return tint ?? inkFor(issue);
    return (count > 1 ? index === 0 : word === 0) ? INK.live : INK.ready;
  };
  let at = 0;
  const pieces = words.map((text, word) => {
    at += text.length + 1;
    return { id: `${issue.key}:${line.first + word}`, text, at: at - text.length - 1, color: colour(word) };
  });
  if (!split || count > 1 || words.length > 1) return pieces;
  const [{ id, text }] = pieces;
  return [{ id, text: text[0], at: 0, color: INK.live }, { id: `${id}+`, text: text.slice(1), at: 1, color: INK.ready }];
}

/** The runs of a set title with its left top at `x`, `y`. `tint` paints all of it in one ink. */
export function blockRuns(issue, set, x, y, { tint = null, ...rest } = {}) {
  let top = y;
  return set.lines.flatMap((line, index) => {
    const pieces = piecesOf(issue, line, index, set.lines.length, tint);
    const runs = setLine({
      text: line.text, pieces, x, y: top, sx: line.sx, sy: line.sy, key: issue.key, hollow: issue.state === 'tentative' ? 1 : 0, ...rest,
    });
    top += line.h + set.gap;
    return runs;
  });
}

/** One line of small print whose Hangul is `height` tall, with the letters `s` times as tall as wide. */
export function printLine({ text, x, y, height, s = 1, face, pieces, ...rest }) {
  const tall = standard(face);
  const sy = height / (tall.above + tall.below);
  return setLine({ text, pieces, x, y: y + (tall.above - inkOf(text, face).above) * sy, sx: sy / s, sy, face, ...rest });
}
