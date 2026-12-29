// Letters of 합. A seam runs through every letter, and above and below it are two pieces that can part and slip.

import { evenly } from '../../model/fit.mjs';

export const INK = { ground: '#1c2bc0', ink: '#fff3dc', past: '#8e9cff', hot: '#ff5b26', seam: '#4858dc', ghost: '#7280f2' };
export const FACE = 'Orbit';

// All in em.
export const CUT = 0.36; // the seam, above the baseline
export const OPEN = 0.15; // the widest seam
export const SLIP = 0.24; // the largest slip
const TRACK = -0.035;
const SPACE = 0.3;
const STROKE = 0.13; // a horizontal run of ink this long is a stroke

const pen = document.createElement('canvas').getContext('2d');
const face = `100px "${FACE}"`;
const advances = new Map();

function advance(char) {
  if (char === ' ') return SPACE;
  if (!advances.has(char)) {
    pen.font = face;
    advances.set(char, pen.measureText(char).width / 100 + TRACK);
  }
  return advances.get(char);
}

export const emOf = (text) => [...text].reduce((sum, char) => sum + advance(char), 0);

/** How far the ink of `text` reaches from the seam, outwards and inwards. */
export function reachOf(text) {
  pen.font = face;
  const { actualBoundingBoxAscent, actualBoundingBoxDescent } = pen.measureText(text);
  return { out: actualBoundingBoxAscent / 100 - CUT, in: actualBoundingBoxDescent / 100 + CUT };
}

/** One line of a title. `part` of `parts` tells which share of the title it is. */
export function lineOf(issue, text, { part = 0, parts = 1 } = {}) {
  let walked = 0;
  const letters = [];
  for (const char of text) {
    const width = advance(char);
    if (char !== ' ') letters.push({ char, middle: walked + width / 2 });
    walked += width;
  }
  return { issue, key: issue?.key ?? null, text, letters, em: walked, part, parts };
}

const parted = new Map();

/** The most even way to set a title on `count` rings, or null when it has too few words. */
export function broken(issue, count) {
  const id = `${count} ${issue.title}`;
  if (!parted.has(id)) parted.set(id, evenly(issue.title.split(' '), count, emOf));
  return parted.get(id)?.lines.map((text, part) => lineOf(issue, text, { part, parts: count })) ?? null;
}

const cuts = new Map();

/**
 * Where a letter is cut. A horizontal stroke that the seam only grazes would leave a hairline in one piece, so the letter
 * moves its own cut, by .1em at most, to the nearest height without such a stroke.
 */
export function cutOf(char) {
  if (cuts.has(char)) return cuts.get(char);
  const [side, size, base] = [280, 200, 220];
  const drawing = Object.assign(document.createElement('canvas'), { width: side, height: side }).getContext('2d', { willReadFrequently: true });
  drawing.font = `${size}px "${FACE}"`;
  drawing.textAlign = 'center';
  drawing.fillText(char, side / 2, base);
  const { data } = drawing.getImageData(0, 0, side, side);
  const longest = (height) => {
    const row = Math.round(base - height * size) * side;
    let [most, now] = [0, 0];
    for (let x = 0; x < side; x += 1) {
      now = data[(row + x) * 4 + 3] > 127 ? now + 1 : 0;
      most = Math.max(most, now);
    }
    return most / size;
  };
  const isClear = (height) => [-0.015, -0.0075, 0, 0.0075, 0.015].every((off) => longest(height + off) < STROKE);
  let cut = CUT;
  for (let off = 0; off <= 0.1; off += 0.005) {
    const height = [CUT + off, CUT - off].find(isClear);
    if (height) {
      cut = Number(height.toFixed(3));
      break;
    }
  }
  cuts.set(char, cut);
  return cut;
}
