// Walls. One stands wherever somebody waits: its foot spans everybody behind it as seen from the sun, and it is as high as it
// has to be for its shade to reach them, plus what is left to do. Every confirmed criterion is a gap that lets the sun through.

import { covers, RUN, shareIn, SLOPE, touch } from './shade.mjs';

export const THICK = 11; // px
const GAP = 15;
const MOST = 9; // gaps in one wall
const FLUSH = 0.8; // px: what is left of a wall that has sunk into the ground

/** The pieces of a wall at rest, `from` and `to` as shares of its length. */
function piecesOf({ checked, total }, long, high, unit) {
  const open = total > MOST ? Math.round((MOST * checked) / total) : checked;
  const gap = Math.min((GAP * unit) / long, 0.4 / Math.max(1, open));
  const part = (1 - gap * open) / (open + 1);
  return Array.from({ length: open + 1 }, (_, index) => ({ from: index * (part + gap), to: index * (part + gap) + part, high, sunk: 0 }));
}

export const standing = (from, to, high) => ({ from, to, high, sunk: 0 });
export const sunken = (from, to) => ({ from, to, high: FLUSH, sunk: 1 });

export const longOf = (wall) => (wall.isUpright ? wall.h : wall.w);

/** A wall that belongs to an issue, broken where its criteria are confirmed. */
export function wallOf(issue, name, strip, unit) {
  return { ...strip, id: `${issue.key}/${name}`, of: issue.key, pieces: piecesOf(issue.ac, longOf(strip), strip.high, unit) };
}

/** `wall` after it was pushed along its own length by `share` of it. */
export function slid(wall, share) {
  const way = wall.way * share * longOf(wall);
  return { ...wall, x: wall.x + (wall.isUpright ? 0 : way), y: wall.y + (wall.isUpright ? way : 0) };
}

/**
 * Puts up the walls of a yard. `plots` have a title on the ground: `{ issue, key, band, x, y, w, h }`, band 0 is over and band 1
 * is now. Nobody who can work may lose the sun, and no wall may stand on a title.
 */
export function buildWalls(plots, rings, roof, { width, height, unit }) {
  const walls = rings.flatMap((ring, index) => court(plots.filter((plot) => ring.includes(plot.key)), `court${index}`, unit));
  const isSunny = (plot) => plot.band === 0 || plot.band === 1;

  function costOf(strip, { x, y, w, h }) {
    let cost = longOf(strip) + strip.high * 1.6 + 0.35 * Math.hypot(strip.x + strip.w / 2 - (x + w), strip.y + strip.h / 2 - (y + h / 2));
    for (const plot of plots) {
      if (touch(strip, plot, 9 * unit)) cost += 6000;
      if (isSunny(plot)) cost += (plot.band ? 5000 : 5200) * shareIn(strip, plot);
    }
    for (const wall of walls) if (touch(strip, wall, 20 * unit)) cost += 2500;
    if (touch(strip, roof)) cost += 300;
    return strip.y < 0 || strip.y + strip.h > height ? cost + 260 : cost;
  }

  /** The cheapest strip that takes the sun from all of `behind`. */
  function cover(plot, behind, extra) {
    const corners = behind.flatMap(({ x, y, w, h }) => [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]);
    const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
    const [thick, room] = [THICK * unit, 14 * unit];
    let best = null;
    const offer = (strip) => {
      const cost = costOf(strip, plot);
      if (!best || cost < best.cost) best = { strip, cost };
    };
    for (let away = 16 * unit; away < 460 * unit; away += 12 * unit) {
      const x = Math.min(...xs) - away - thick;
      const tops = corners.map(([left, top]) => top - (left - x) * SLOPE);
      offer({
        isUpright: true, x, y: Math.min(...tops) - room, w: thick, h: Math.max(...tops) - Math.min(...tops) + 2 * room,
        high: (Math.max(...xs) + 20 * unit - x) / RUN + extra,
      });
      const y = Math.min(...ys) - away - thick;
      const lefts = corners.map(([left, top]) => left - (top - y) / SLOPE);
      offer({
        isUpright: false, x: Math.min(...lefts) - room, y, w: Math.max(...lefts) - Math.min(...lefts) + 2 * room, h: thick,
        high: (Math.max(...ys) + room - y) / (RUN * SLOPE) + extra,
      });
    }
    return best;
  }

  /** It opens towards the side where it takes less sun away from others. */
  function wayOf(strip) {
    const toll = (way) => [0.25, 0.5, 0.75, 1].reduce((sum, share) => {
      const moved = slid({ ...strip, way }, share);
      return plots.reduce((all, plot) => all + (isSunny(plot) ? shareIn(moved, plot) : 0), sum);
    }, 0);
    return toll(1) <= toll(-1) ? 1 : -1;
  }

  for (const plot of [...plots].sort((a, b) => a.issue.depth - b.issue.depth)) {
    const { issue } = plot;
    const behind = plots.filter((other) => other.issue.blockers.includes(issue.key) && other.issue.state !== 'cycle');
    if (!behind.length) continue;
    const extra = (12 + 44 * (1 - issue.ac.share) * issue.weight) * unit;
    const one = cover(plot, behind, extra);
    const each = behind.map((other) => cover(plot, [other], extra));
    const chosen = each.reduce((sum, { cost }) => sum + cost, 0) < one.cost ? each : [one];
    chosen.forEach(({ strip }, index) => {
      const hides = chosen.length > 1 ? [behind[index].key] : behind.map((other) => other.key);
      walls.push({ ...wallOf(issue, index, { ...strip, way: wayOf(strip) }, unit), behind: hides });
    });
  }
  return walls;
}

/** A cycle: a court with four walls and no door. */
function court(plots, name, unit) {
  const [thick, room] = [THICK * unit, 40 * unit];
  const left = Math.min(...plots.map((plot) => plot.x)) - room;
  const top = Math.min(...plots.map((plot) => plot.y)) - room;
  const right = Math.max(...plots.map((plot) => plot.x + plot.w)) + room;
  const bottom = Math.max(...plots.map((plot) => plot.y + plot.h)) + room;
  const [w, h] = [right - left + thick, bottom - top + thick];
  const high = ((right - left) / RUN) * 1.02;
  const sides = {
    left: { isUpright: true, x: left, y: top, w: thick, h },
    bottom: { isUpright: false, x: left, y: bottom, w, h: thick },
    right: { isUpright: true, x: right, y: top, w: thick, h },
    top: { isUpright: false, x: left, y: top, w, h: thick },
  };
  const behind = plots.map((plot) => plot.key);
  return Object.entries(sides).map(([side, strip]) => ({
    ...strip, high, id: `${name}/${side}`, of: behind[0], behind, isCourt: true, way: 1, pieces: [standing(0, 1, high)],
  }));
}

/** What every wall does to the titles of a yard: `share` of each lies in its shade, and perhaps the `middle` as well. */
export const shadesOf = ({ walls, names }) => walls.map((wall) => ({
  from: wall.of, isCourt: Boolean(wall.isCourt), behind: wall.behind,
  shaded: names.map((name) => ({ to: name.key, share: shareIn(wall, name), middle: covers(wall, name.x + name.w / 2, name.y + name.h / 2) }))
    .filter(({ share, middle }) => share || middle),
}));
