// Where the shade falls. The sun stands low in the upper left and never moves, so this is plain geometry.

export const AZIMUTH = (27 * Math.PI) / 180;
export const ALTITUDE = (20 * Math.PI) / 180;
export const SLOPE = Math.tan(AZIMUTH); // px that a shadow goes down for each px to the right
export const RUN = Math.cos(AZIMUTH) / Math.tan(ALTITUDE); // px that it goes to the right for each px of height

/**
 * Whether a wall takes the sun from a point: whoever stands there and looks back towards the sun sees the wall.
 * A wall is `{ isUpright, x, y, w, h, high }`, a strip on the plan that is `high` px high.
 */
export function covers({ isUpright, x, y, w, h, high }, left, top) {
  if (isUpright) {
    const far = left - x;
    const back = top - far * SLOPE;
    return far > 0 && far < high * RUN && back > y && back < y + h;
  }
  const far = top - y;
  const back = left - far / SLOPE;
  return far > 0 && far < high * RUN * SLOPE && back > x && back < x + w;
}

/** How much of a rectangle lies in the shade of a wall, from 0 to 1. */
export function shareIn(wall, { x, y, w, h }) {
  let count = 0;
  for (let i = 0; i <= 4; i += 1) {
    for (let j = 0; j <= 2; j += 1) if (covers(wall, x + (w * i) / 4, y + (h * j) / 2)) count += 1;
  }
  return count / 15;
}

/** The outline of a wall and its shade, as the points of an SVG polygon. */
export function shadeOf({ x, y, w, h, high }) {
  const [dx, dy] = [high * RUN, high * RUN * SLOPE];
  return [[x, y], [x + w, y], [x + w + dx, y + dy], [x + w + dx, y + h + dy], [x + dx, y + h + dy], [x, y + h]]
    .map((point) => point.map((value) => value.toFixed(1)).join()).join(' ');
}

export const touch = (a, b, room = 0) => a.x < b.x + b.w + room && b.x < a.x + a.w + room && a.y < b.y + b.h + room && b.y < a.y + a.h + room;
