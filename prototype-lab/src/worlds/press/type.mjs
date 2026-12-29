// The type of 눌림. Every line is placed by its ink and not by its line box, so that two lines can really touch. All type is
// measured and drawn at one size and then scaled.

export const WOOD = 'Gasoek One'; // the blocks of the wall
export const PRINT = 'Do Hyeon'; // all small print: at that size the counters of the fat face close up
export const SIZE = 200;
export const LOW = 0.7; // no letter gets flatter than this against its own width
export const HIGH = 1.5; // or taller
export const GETA = '〓'; // what printers set for a sort they do not have: something here is not known

const GETA_BAR = { space: 46, width: 176, height: 0.36 };
const STANDARD = '회원 등급 모델';

const context = document.createElement('canvas').getContext('2d');
const inks = new Map();

function measure(text, face) {
  context.font = `${SIZE}px "${face}"`;
  return context.measureText(text);
}

/** The ink of a line at SIZE: left and right of its start, above and below the baseline, and the baseline in the line box. */
export function inkOf(text, face = WOOD) {
  const id = `${face}/${text}`;
  if (inks.has(id)) return inks.get(id);
  let ink;
  if (text.endsWith(` ${GETA}`)) {
    const word = inkOf(text.slice(0, -2), face);
    const geta = word.right + GETA_BAR.space;
    ink = { ...word, geta, right: geta + GETA_BAR.width };
  } else {
    const m = measure(text, face);
    ink = {
      left: -m.actualBoundingBoxLeft,
      right: m.actualBoundingBoxRight,
      above: m.actualBoundingBoxAscent,
      below: m.actualBoundingBoxDescent,
      baseline: m.fontBoundingBoxAscent - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent - SIZE) / 2,
    };
  }
  inks.set(id, ink);
  return ink;
}

export const spanOf = (text, face) => inkOf(text, face).right - inkOf(text, face).left;
export const riseOf = (text, face) => inkOf(text, face).above + inkOf(text, face).below;
export const advanceOf = (text, face) => (text ? measure(text, face).width : 0);
/** A full Hangul line, to give all lines of small print one height whatever letters they have. */
export const standard = (face) => inkOf(STANDARD, face);

const clear = () => ({ turn: 0, hollow: 0, fade: 1 });

/**
 * One line as runs: one for every piece in `pieces` (`{ id, text, at, color }`, `at` counts letters from the start of the
 * line). `x` and `y` are the left top of the ink. A run is what is drawn: `{ id, text, face, x, y, sx, sy, color, ... }`.
 */
export function setLine({ text, pieces, x, y, sx, sy, face = WOOD, ...rest }) {
  const ink = inkOf(text, face);
  const top = y - (ink.baseline - ink.above) * sy;
  const runs = pieces.map(({ id, text: piece, at, color }) => ({
    ...clear(), ...rest, id, text: piece, face, x: x + (advanceOf(text.slice(0, at), face) - ink.left) * sx, y: top, sx, sy, color,
  }));
  if (!ink.geta) return runs;
  const tall = standard(face);
  const high = tall.above + tall.below;
  for (const part of [0, 1]) {
    runs.push({
      ...clear(), ...rest,
      id: `${rest.key}:geta${part}`,
      bar: { width: GETA_BAR.width, height: GETA_BAR.height * high },
      x: x + (ink.geta - ink.left) * sx,
      y: y + (ink.above - tall.above + part * (1 - GETA_BAR.height) * high) * sy,
      sx, sy, color: pieces.at(-1).color,
    });
  }
  return runs;
}

/** The four corners of the ink of a run, on the screen. */
export function quadOf({ text, face, bar, x, y, sx, sy, turn }) {
  const ink = bar ? { left: 0, right: bar.width, top: 0, bottom: bar.height } : null;
  const own = ink ?? inkOf(text, face);
  const [left, right] = [own.left * sx, own.right * sx];
  const [top, bottom] = ink ? [ink.top * sy, ink.bottom * sy] : [(own.baseline - own.above) * sy, (own.baseline + own.below) * sy];
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  return [[left, top], [right, top], [right, bottom], [left, bottom]]
    .flatMap(([u, v]) => [x + u * cos - v * sin, y + u * sin + v * cos]);
}
