// Whoever is at work stands in the yard, and where nobody is, there is an empty chair. Here is where they stand and how they walk.

import { ALTITUDE, AZIMUTH, shareIn, touch } from './shade.mjs';

const WAY = AZIMUTH + 1.25; // people walk across the light, so that their shadow has legs
const LOOP = { half: 26, radius: 8, speed: 14, stride: 2.6 }; // px, px, px a second, radians a second
const POSE = 1.25; // the moment of the stride that a still picture shows

/** Where somebody is after `seconds`, seen from their own place: along a narrow loop and back, always walking forward. */
export function poseAt(seconds, unit) {
  const { half, radius } = LOOP;
  const bend = Math.PI * radius;
  let way = (seconds * LOOP.speed) % (4 * half + 2 * bend);
  let [along, across, turn] = [0, 0, 0];
  if (way <= half) along = way;
  else if ((way -= half) <= bend) {
    [along, across, turn] = [half + radius * Math.sin(way / radius), radius * (1 - Math.cos(way / radius)), way / radius];
  } else if ((way -= bend) <= 2 * half) [along, across, turn] = [half - way, 2 * radius, Math.PI];
  else if ((way -= 2 * half) <= bend) {
    [along, across, turn] = [-half - radius * Math.sin(way / radius), radius * (1 + Math.cos(way / radius)), Math.PI + way / radius];
  } else along = way - bend - half;
  const [cos, sin] = [Math.cos(WAY) * unit, Math.sin(WAY) * unit];
  return { dx: along * cos - across * sin, dy: along * sin + across * cos, turn: WAY + turn, phase: POSE + seconds * LOOP.stride };
}

export const STILL = { person: { dx: 0, dy: 0, turn: WAY, phase: POSE }, chair: { dx: 0, dy: 0, turn: AZIMUTH + 0.5, phase: 0 } };

const HIGH = { person: 1, chair: 0.54 }; // of the size

/**
 * A place beside the end of a title, in the sun, with room for the long shadow. `taken` collects the shadows of all who already
 * have one.
 */
export function placeFor(plot, kind, size, { titles, walls, roof, front, taken, width, height, unit }) {
  const long = (HIGH[kind] * size) / Math.tan(ALTITUDE);
  const wide = 0.2 * size;
  const { x: left, y: top, w, h } = plot;
  /** Boxes from the feet to the end of the shadow. The first two are the body. */
  const boxesAt = (x, y, radiusOf) => Array.from({ length: 10 }, (_, index) => {
    const share = (index - 1) / 8;
    const radius = radiusOf(index);
    return { x: x + Math.cos(AZIMUTH) * long * share - radius, y: y + Math.sin(AZIMUTH) * long * share - radius, w: 2 * radius, h: 2 * radius };
  });
  function costAt(x, y) {
    const off = Math.hypot(Math.max(left - x, 0, x - left - w), Math.max(top - y, 0, y - top - h));
    let cost = 3.2 * Math.max(0, off - 40 * unit) + 0.12 * Math.hypot(x - left - w, y - top - 0.7 * h);
    if (x < front && x + Math.cos(AZIMUTH) * long > front) cost -= 50; // a shadow over the front ties the two grounds together
    boxesAt(x, y, (index) => (index < 3 ? 1.1 : 0.7) * wide).forEach((box, index) => {
      const isBody = index < 2;
      for (const title of titles) if (touch(box, title, (isBody ? 12 : 4) * unit)) cost += isBody ? 3000 : 700;
      for (const wall of walls) {
        if (touch(box, wall, (isBody ? 14 : 2) * unit)) cost += isBody ? 2000 : 30;
        cost += (isBody ? 1500 : 16) * shareIn(wall, box);
      }
      for (const other of taken) if (touch(box, other)) cost += 600;
      if (touch(box, roof)) cost += 250;
      if (box.x < 0 || box.x + box.w > width || box.y + box.h > height) cost += 500;
    });
    return cost;
  }
  let best = null;
  for (let x = Math.max(44 * unit, left - 60 * unit); x < Math.min(width - 40 * unit, left + w + 260 * unit); x += 14 * unit) {
    for (let y = Math.max(44 * unit, top - 70 * unit); y < Math.min(height - 40 * unit, top + h + 170 * unit); y += 14 * unit) {
      const cost = costAt(x, y);
      if (!best || cost < best.cost) best = { x, y, cost };
    }
  }
  taken.push(...boxesAt(best.x, best.y, () => wide));
  return { x: best.x, y: best.y };
}
