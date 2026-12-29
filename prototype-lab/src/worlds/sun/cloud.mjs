// What hides the sun here cannot be named, so no wall stands for it: a cloud, then. It is puffy on top and flat below, and one
// bank lies over every line of the name.

import { rng } from '../../model/rng.mjs';

/** `lines` are boxes on the ground: `{ x, y, w, h }`. */
export function cloudOver(key, lines, unit) {
  const random = rng(`${key}cloud`);
  const path = new Path2D();
  const puff = (x, y, across, down) => {
    path.moveTo(x + across, y);
    path.ellipse(x, y, across, down, 0, 0, 2 * Math.PI);
  };
  for (const { x, y, w, h } of lines) {
    const bank = (count, height, small, more) => {
      for (let index = 0; index < count; index += 1) {
        const at = (index + 0.35 + 0.3 * random()) / count;
        const radius = h * (small + more * Math.sin(Math.PI * at) * (0.55 + 0.45 * random())) + 14 * unit;
        puff(x + w * at, y + h * height, radius * 1.12, radius);
      }
    };
    puff(x + w / 2, y + h * 0.54, w / 2 + 30 * unit, h * 0.5 + 12 * unit);
    bank(Math.max(2, Math.round(w / (0.86 * h))), 0.27, 0.27, 0.26);
    bank(Math.max(2, Math.round(w / (1.2 * h))), 0.74, 0.25, 0.12);
  }
  return path;
}
