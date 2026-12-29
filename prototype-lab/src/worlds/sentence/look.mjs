// What a word of 문장 wears. Weight and the strength of the ink are the state.

export const INK = {
  ground: '#174f38', ink: '#ffd5dc', grammar: '#8db39c', hot: '#ff5a80', dry: '#d68c9c', thin: '#b9d6c3', done: '#6ba087',
};
export const FACE = 'Hahmlet Variable';

/** Colour and weight of a word, by the sentence that states it or by its tone in the note of an opened issue. */
export const LOOKS = {
  grammar: { color: INK.grammar, weight: 330 },
  done: { color: INK.done, weight: 420 },
  live: { color: INK.dry, weight: 360 },
  ink: { color: INK.ink, weight: 460 },
  blocked: { color: INK.thin, weight: 120 },
  canceled: { color: INK.done, weight: 120 },
  tentative: { color: INK.ground, weight: 330 }, // the letters are only their outline
  note: { color: INK.thin, weight: 300 },
  'note key': { color: INK.thin, weight: 560 },
  'note met': { color: INK.done, weight: 420 },
  'note met head': { color: INK.done, weight: 560 },
  'note open': { color: INK.ink, weight: 300 },
  'note open head': { color: INK.ink, weight: 560 },
};

const scales = new Map(); // one canvas for every weight, because setting its font is what takes time

/** Width of a word and reach of its ink above and below the baseline, in em and without letter spacing. */
export function measure(text, weight) {
  if (!scales.has(weight)) {
    const context = document.createElement('canvas').getContext('2d');
    context.font = `${weight} 100px "${FACE}"`;
    scales.set(weight, { context, known: new Map() });
  }
  const { context, known } = scales.get(weight);
  if (!known.has(text)) {
    const { width, actualBoundingBoxAscent, actualBoundingBoxDescent, fontBoundingBoxAscent, fontBoundingBoxDescent } = context.measureText(text);
    known.set(text, {
      width: width / 100, above: actualBoundingBoxAscent / 100, below: actualBoundingBoxDescent / 100,
      ascent: fontBoundingBoxAscent / (fontBoundingBoxAscent + fontBoundingBoxDescent),
    });
  }
  return known.get(text);
}

/** The letter spacing that keeps a word as wide as it was while it gets heavier, so that its line does not move. */
export const spaced = ({ text, weight, spacing }, heavier) => spacing - (measure(text, heavier).width - measure(text, weight).width) / text.length;
