// The land of 물꼬, seen from the sky. `u` runs along a terrace and `v` downhill, both in px. The land leans, and it bends along
// the contour. From close by it leans less and is calmer.

import { curveCatmullRom, line } from 'd3-shape';

const STRAIGHT = 0.7; // so much of the lean do the bunds between neighbours give up. Otherwise the low terraces leave the screen

const curve = line().curve(curveCatmullRom.alpha(0.5));
const join = ([first, ...rest]) => `${curve(first)}${rest.map((points) => `L${curve(points).slice(1)}`).join('')}Z`;
const walk = (from, to, step, point) => {
  const count = Math.max(2, Math.ceil(Math.abs(to - from) / step));
  return Array.from({ length: count + 1 }, (_, index) => point(from + ((to - from) * index) / count));
};

export function createTerrain(width, height, { close = false } = {}) {
  const unit = Math.min(width / 1600, height / 1000);
  const zoom = close ? 1.6 : 1;
  const tilt = ((close ? 10 : 15) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  const [swell, ripple] = close ? [0.62 * zoom * unit, 0.45 * unit] : [unit, unit];
  const span = 1000 * unit * zoom;

  /** How far the contour leaves the straight line. Letters stand on the long waves only, so that they do not shake. */
  const calmly = (u, v) => {
    const [x, y] = [u / span, v / span];
    return swell * (58 * Math.sin(2.9 * x + 1.3 * y + 0.2) + 26 * Math.sin(5.7 * x - 2.1 * y + 2.1));
  };
  const roughly = (u, v) => {
    const [x, y] = [u / span, v / span];
    return calmly(u, v) + ripple * (10 * Math.sin(12.7 * x + 3.7 * y + 0.9) + 5 * Math.sin(27 * x - 6 * y));
  };
  const lean = (v) => STRAIGHT * Math.tan(tilt) * v;
  const on = (bend) => (u, v) => {
    const along = u - lean(v);
    const down = v + bend(along, v);
    return [along * cos + down * sin, -along * sin + down * cos];
  };
  const bundAt = on(roughly);
  const lineAt = on(calmly);

  /** A bund that goes downhill is never straight. */
  const side = (u, v) => u + unit * (9 * Math.sin((v * 0.021 + u * 0.013) / unit) + 4 * Math.sin((v * 0.057) / unit));
  const along = (from, to, v, at = bundAt) => walk(from, to, 26 * unit, (u) => at(u, v));
  const down = (u, from, to) => walk(from, to, 14 * unit, (v) => bundAt(side(u, v), v));

  return {
    width, height, unit, zoom, tilt, side, bundAt, lineAt,
    depth: width * sin + height * cos, // the lowest corner of the screen
    far: close ? [-1.6 * width, 2.6 * width] : [-0.6 * width, 1.8 * width], // the land goes on, because the camera moves over it
    uphill: [-sin, -cos],
    /** Where a terrace enters and leaves the screen, `margin` away from its edge. */
    span: (v, margin) => [
      Math.max((margin - v * sin) / cos, (v * cos - height + margin) / sin) + lean(v),
      Math.min((width - margin - v * sin) / cos, (v * cos - margin) / sin) + lean(v),
    ],
    sees(u, v, margin) {
      const [x, y] = lineAt(u, v);
      return x > margin && x < width - margin && y > margin && y < height - margin;
    },
    /** A line along the contour, a bund downhill, and the ground between two of each, as SVG paths. */
    along: (from, to, v, at) => curve(along(from, to, v, at)),
    down: (u, from, to) => curve(down(u, from, to)),
    cell: (u0, u1, v0, v1) => join([
      along(side(u0, v0), side(u1, v0), v0), down(u1, v0, v1), along(side(u1, v1), side(u0, v1), v1), down(u0, v1, v0),
    ]),
    /** Where water runs in: the gap in the bund, and the fan behind it, `deep` times as deep as half the gap. */
    fan(u, v, half, deep) {
      const points = Array.from({ length: 13 }, (_, index) => { // clockwise like all the others, so that shapes can be joined
        const t = 1 - index / 6;
        return bundAt(u + t * half * (1 + 0.25 * (1 - t * t)), v + deep * half * Math.sqrt(1 - t * t));
      });
      const thick = 5 * unit * zoom;
      return [`${curve(points)}Z`, join([along(u - half, u + half, v - thick), along(u + half, u - half, v + thick)])];
    },
    /** A closed line, and one piece of the ground between it and the same line `inner` times as far out. `point(turn, share)`. */
    loop: (point) => `${curve(Array.from({ length: 73 }, (_, index) => point((index / 72) * Math.PI * 2)))}Z`,
    sector: (point, from, to, inner) => join([walk(from, to, 0.09, (turn) => point(turn, 1)), walk(to, from, 0.09, (turn) => point(turn, inner))]),
  };
}
