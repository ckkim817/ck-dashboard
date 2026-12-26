// The type of 볕. Names are painted on the ground like road lettering: taller than wide, because it is read from far away.
// Sentences are the small print of a site plan, in a lighter face: at that size the counters of the fat one close up.

import { wrap } from '../../model/fit.mjs';

export const INK = {
  sand: '#ffd08c', sea: '#54c0c1', roof: '#ff7457', ink: '#0f2347', past: '#bd6434', wall: '#fff3dd', flush: '#ffe6bd',
};
export const NAME = '400 100px "Black Han Sans"';
export const PRINT = '700 100px "Gothic A1"';
export const TALL = 1.34; // every letter is stretched so much
const TRACK = -0.02; // em
const [ROWS, MORE, MANY] = [7, 12, 16]; // lines that a title may take, and those of a title with more than so many words

const pen = document.createElement('canvas').getContext('2d');
const measures = new Map();

function measure(text, face) {
  const id = `${face}/${text}`;
  if (!measures.has(id)) {
    pen.font = face;
    pen.letterSpacing = `${100 * TRACK}px`;
    measures.set(id, pen.measureText(text));
  }
  return measures.get(id);
}

/** The width of a text in em. */
export const emOf = (text, face = NAME) => (text ? measure(text, face).width / 100 : 0);

/** The ink of a line in em, from the left and the top of its line box. Not stretched yet. */
export function inkOf(text, face = NAME) {
  const m = measure(text, face);
  const baseline = 50 + (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
  return {
    left: -m.actualBoundingBoxLeft / 100,
    right: m.actualBoundingBoxRight / 100,
    top: (baseline - m.actualBoundingBoxAscent) / 100,
    bottom: (baseline + m.actualBoundingBoxDescent) / 100,
  };
}

const cuts = new Map();

/** A title in one line, in two lines and so on, each time as even as possible: `{ widest, lines }`. */
function cutsOf(title) {
  if (cuts.has(title)) return cuts.get(title);
  const found = [];
  const most = title.split(' ').length > MANY ? MORE : ROWS;
  for (let max = emOf(title); found.length < most;) {
    const lines = wrap(title, max, emOf);
    const widest = Math.max(...lines.map((line) => emOf(line)));
    if (found.at(-1)?.widest <= widest) break; // the longest word is as narrow as it gets
    found.push({ widest, lines });
    max = widest - 0.001;
  }
  cuts.set(title, found);
  return found;
}

/** The largest setting of a title inside `width` x `height`, with as few lines as that size allows: `{ size, lines, w, h }`. */
export function setIn(title, { width, height, max }) {
  let best = null;
  for (const { widest, lines } of cutsOf(title)) {
    const size = Math.min(max, width / widest, height / (lines.length * TALL));
    if (!best || size > best.size + 0.01) best = { size, lines, w: widest * size, h: lines.length * size * TALL };
  }
  return best;
}

/** The words of a setting that stands at (x, y), each with a place of its own, so that lines can break anew on the way. */
export function wordsOf({ size, lines }, x, y) {
  return lines.flatMap((line, row) => {
    let at = 0;
    return line.split(' ').map((text) => {
      const word = { text, row, x: x + emOf(line.slice(0, at)) * size, y: y + row * size * TALL };
      at += text.length + 1;
      return word;
    });
  });
}
