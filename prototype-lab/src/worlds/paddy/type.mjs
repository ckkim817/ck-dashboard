// Letters of 물꼬. They stand on the contour, and each one leans as the land leans under it.

import { evenly } from '../../model/fit.mjs';

export const INK = {
  wet: '#c9cb33',
  soil: ['#bdb92c', '#b39a35', '#ab8142', '#a2704a'], // the deeper something is blocked, the drier
  bund: '#6d6a14',
  ink: '#33203a',
  sky: [[0, '#8fb9dc'], [0.34, '#c6dde6'], [0.78, '#f7d9cd'], [1, '#f3b9a2']],
  sun: '#fff4d8',
};
export const FACE = 'Gowun Dodum';
export const LEADING = 1.14;
const TRACK = -0.025;

const pen = document.createElement('canvas').getContext('2d');
const widths = new Map();

/** The width of a text in em. */
export function emOf(text) {
  if (!widths.has(text)) {
    pen.font = `100px "${FACE}"`;
    pen.letterSpacing = `${100 * TRACK}px`;
    widths.set(text, pen.measureText(text).width / 100);
  }
  return widths.get(text);
}

const words = new Map();

/** How many lines a text needs when a line may be `max` em wide. Cheap, because sizes are tried out many times. */
export function rowsOf(text, max) {
  if (!words.has(text)) words.set(text, text.split(' ').map(emOf));
  const space = emOf(' ');
  let rows = 1;
  let line = -space;
  for (const word of words.get(text)) {
    if (line > 0 && line + space + word > max) {
      rows += 1;
      line = word;
    } else line += space + word;
  }
  return rows;
}

/** How far the ink of `text` reaches above and below the baseline, in em. */
export function reachOf(text) {
  pen.font = `100px "${FACE}"`;
  pen.letterSpacing = '0px';
  const { actualBoundingBoxAscent, actualBoundingBoxDescent } = pen.measureText(text);
  return { above: actualBoundingBoxAscent / 100, below: actualBoundingBoxDescent / 100 };
}

const cuts = new Map();

/**
 * A title in one line, in two and so on, each time as even as possible: `{ widest, lines }`. Five lines are the most, or twelve
 * for a very long one.
 */
export function cutsOf(title) {
  if (!cuts.has(title)) {
    const parts = title.split(' ');
    cuts.set(title, Array.from({ length: parts.length > 16 ? 12 : 5 }, (_, index) => evenly(parts, index + 1, emOf)).filter(Boolean));
  }
  return cuts.get(title);
}

/** Height of `count` lines in em, without the air above the first and below the last. */
export const tall = (count) => count * LEADING - 0.12;

/** The letters of one line that begins at `u`, its baseline at `v`: `[x, y, angle, size]`, the middle of the baseline. */
export function lettersOn({ lineAt }, text, u, v, size) {
  const letters = [];
  let at = u;
  let walked = 0;
  const slopeAt = (place) => {
    const [[x0, y0], [x1, y1]] = [lineAt(place - 1, v), lineAt(place + 1, v)];
    return { stretch: Math.hypot(x1 - x0, y1 - y0) / 2, angle: Math.atan2(y1 - y0, x1 - x0) };
  };
  [...text].forEach((char, index, all) => {
    const end = emOf(all.slice(0, index + 1).join(''));
    const step = ((end - walked) * size) / slopeAt(at).stretch;
    walked = end;
    if (char !== ' ') letters.push([...lineAt(at + step / 2, v), slopeAt(at + step / 2).angle, size]);
    at += step;
  });
  return letters;
}

/**
 * The largest place for a title inside `room`, wholly on the screen. One more line has to pay for itself, `worth` times.
 * Answers `{ u, v, size, width, height, lines, widths }`.
 */
export function seatOf(terrain, title, { u0, u1, v0, v1 }, cap, { min, margin, worth = 1.3 }) {
  let best = null;
  for (const { widest, lines } of cutsOf(title)) {
    const most = Math.min(cap, (u1 - u0) / (widest + 0.26), (v1 - v0) / tall(lines.length));
    if (best && most < best.size * worth) continue;
    for (let size = most; size >= min; size *= 0.955) {
      const [width, height] = [widest * size, tall(lines.length) * size];
      const spot = findSpot(terrain, { u0: u0 + 0.26 * size, u1: u1 - width, v0, v1: v1 - height }, width, height, margin);
      if (!spot) continue;
      if (!best || size > best.size * worth) best = { ...spot, size, width, height, lines, widths: lines.map((text) => emOf(text) * size) };
      break;
    }
  }
  return best;
}

/** The first of a few places from which a rectangle is seen completely. */
function findSpot({ sees }, { u0, u1, v0, v1 }, width, height, margin) {
  for (const low of [0.5, 0.3, 0.7, 0.08, 0.92]) {
    const v = v0 + (v1 - v0) * low;
    for (let index = 0; index <= 8; index += 1) {
      const u = u0 + ((u1 - u0) * index) / 8;
      const isSeen = [0, 0.5, 1].every((part) => sees(u + width * part, v, margin) && sees(u + width * part, v + height, margin));
      if (isSeen) return { u, v };
    }
  }
  return null;
}

/** A name for the stage: its letters, and what they look like. */
export function nameOf(terrain, seat, look) {
  return {
    ...look, chars: [...seat.lines.join('').replaceAll(' ', '')], rows: seat.lines.length,
    letters: seat.lines.flatMap((text, index) => lettersOn(terrain, text, seat.u, seat.v + (0.86 + index * LEADING) * seat.size, seat.size)),
  };
}
