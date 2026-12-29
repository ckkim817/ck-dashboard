// Mixing colours in JavaScript, for what changes with the hand. CSS does the rest.

const known = new Map();

/** '#e2361f' as [226, 54, 31]. */
function channels(hex) {
  if (!known.has(hex)) known.set(hex, [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)));
  return known.get(hex);
}

/** From one hex colour to another, as CSS. The ends stay exactly what they are. */
export function mix(from, to, t) {
  if (t <= 0 || from === to) return from;
  if (t >= 1) return to;
  const [a, b] = [channels(from), channels(to)];
  return `#${a.map((channel, index) => Math.round(channel + (b[index] - channel) * t).toString(16).padStart(2, '0')).join('')}`;
}
