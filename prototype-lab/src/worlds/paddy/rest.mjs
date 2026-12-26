// The whole land from high above: the lake with everything that is over, the terraces, and the open ground.

import { isNow } from '../../model/state.mjs';
import { clamp } from '../motion.mjs';
import { layOut } from './fields.mjs';
import { createSketch, lookOf } from './sketch.mjs';
import { cutsOf, emOf, INK, lettersOn, nameOf, tall } from './type.mjs';

export const FRONT = 0.42; // so far has the water come into the step that somebody works on
const DRY = 0.3; // radius of the dry middle of an island

export const soilOf = (level) => INK.soil[Math.min(3, level)];

/** A scene for the stage. `fields` tells where every paddy is, `edges` who shares which bund. */
export function restScene(model, terrain) {
  const { unit, width, height, far, side, along, down, cell, span, bundAt } = terrain;
  const land = layOut(model, terrain);
  const { shore, fields, spots, past, deep } = land;
  const ground = soilOf(deep + 1);
  const sketch = createSketch(terrain, ground);
  const { soil, wet, bund, ridge, inlet, gate, glow, name, scene } = sketch;
  const at = new Map(fields.map((field) => [field.key, field]));
  scene.sun = [width * 0.245, height * 0.3, 118 * unit];
  wet(cell(...far, -600 * unit, shore));

  /** The gate stands on the shared part of the bund, away from where the name begins. */
  const sluiceOf = (field, blocker) => {
    const other = at.get(blocker);
    const [from, to] = [Math.max(other.u0, field.u0), Math.min(other.u1, field.u1)];
    return from + (to - from) * 0.8;
  };

  /** One shut gate for each paddy above. Of a whole cycle it is the member that is really waited for. */
  const gatesOf = (field) => field.above.map((blocker) => {
    const { issue, ring } = at.get(blocker);
    const waiting = field.ring ?? [field.issue];
    const own = issue ?? ring.find(({ key }) => waiting.some((other) => other.blockers.includes(key)));
    return gate(sluiceOf(field, blocker), field.v0, { of: own.key, to: waiting[0].key });
  });

  for (const field of fields) {
    const { issue, left, right, u0, u1, v0, v1, isFirst, isLast, seat, level } = field;
    if (field.ring) {
      island(field);
      continue;
    }
    const { key, state, ac, unknown } = issue;
    const own = isNow(issue) ? INK.wet : soilOf(level);
    Object.assign(field, { color: own, d: cell(left, right, v0, v1) });
    soil(field.d, own, key);

    // One step for each criterion. The confirmed ones are under water, and where somebody works the water is coming in.
    const full = ac.total ? ac.share * field.count : 0;
    field.steps = Array.from({ length: field.count }, (_, index) => {
      const v = v0 + field.name + index * field.step;
      const isFront = state === 'live' && index === Math.floor(full);
      const share = isFront ? Math.max(clamp(full - index), FRONT) : clamp(full - index);
      bund(along(side(left, v), side(right, v), v), 1.5);
      return { v0: v, v1: v + field.step, share, isFront };
    });
    for (const step of field.steps) {
      if (step.isFront) scene.fronts.push({ key, left, u: lerpU(field, step.share), v0: step.v0, v1: step.v1 });
      else if (step.share) wet(cell(left, step.share < 1 ? lerpU(field, step.share) : right, step.v0, step.v1));
    }

    // What lets the water in: an open inlet, or one shut gate for each paddy above.
    const holes = gatesOf(field);
    if (!level && isNow(issue) && seat) {
      field.inlet = inletFor(field);
      if (field.inlet !== null) holes.push(inlet(field.inlet, v0));
    }
    if (unknown) holes.push(gate(unknownAt(field, holes), v0, { to: key, hollow: own }));
    ridge(side(left, v0), side(right, v0), v0, holes);
    if (!isFirst) bund(down(u0, v0, v1));
    if (!isLast) bund(down(u1, v0, v1));
    if (!field.below.length) ridge(side(left, v1), side(right, v1), v1);
    glow(key, field.d, along(Math.max(left, span(v0, 0)[0]), Math.min(right, span(v0, 0)[1]), v0 + 8 * unit));
    if (seat) name(nameOf(terrain, seat, lookOf(issue, unit, own)));
  }

  for (const { issue, seat } of spots) {
    const field = {
      key: issue.key, issue, above: [], below: [],
      u0: seat.u - 30 * unit, u1: seat.u + seat.width + 30 * unit, v0: seat.v - 16 * unit, v1: seat.v + seat.height + 22 * unit,
    };
    Object.assign(field, { left: field.u0, right: field.u1, d: null, steps: [{ v0: field.v0, v1: field.v1, share: 0 }] });
    at.set(issue.key, field);
    glow(issue.key, cell(field.u0, field.u1, field.v0, field.v1), null);
    name({
      ...nameOf(terrain, seat, lookOf(issue, unit, ground)),
      grip: { d: along(seat.u, seat.u + seat.width, seat.v + seat.height / 2, terrain.lineAt), width: seat.height + 12 * unit },
    });
  }
  Object.assign(scene, { fields: at, float: (first) => floating(past, first) });
  scene.floats = scene.float(null);
  return scene;

  /** The far end of the bund, away from the first line of the name, and on the screen. */
  function inletFor({ u0: from, u1: to, v0: v, seat: { u, widths } }) {
    let best = null;
    for (let part = 0.05; part <= 0.951; part += 0.03) {
      const place = from + (to - from) * part;
      const [x, y] = bundAt(place, v);
      const isSeen = x > 60 * unit && x < width - 60 * unit && y > 14 * unit && y < height;
      if (!isSeen || place - 34 * unit < from || place + 34 * unit > to) continue;
      const away = Math.max(u - place, place - u - widths[0], 0) + 0.02 * (place - from);
      if (!best || away > best.away) best = { place, away };
    }
    return best?.place ?? null;
  }

  /** One more gate, hollow, next to the shut one. Without any it takes the end of the bund where no water comes in. */
  function unknownAt({ u0: from, u1: to, v0: v, inlet: open, above }, holes) {
    const start = Math.max(from, span(v, 40 * unit)[0]);
    if (above.length) return (holes.at(-1)[0] + holes.at(-1)[1]) / 2 - 66 * unit;
    if (open === undefined || open === null) return (start + to) / 2;
    return open > (from + to) / 2 ? start + 60 * unit : to - 60 * unit;
  }

  /**
   * Names of the past float on the lake, the newest closest to the land. `first` comes before all the others, so that one that
   * found no place can be called up. A bund runs through whatever was canceled.
   */
  function floating(issues, first) {
    const size = (issues.length > 3 ? 22 : 30) * unit;
    const names = [];
    let v = shore - size * 1.2;
    let [start, end] = span(v, 60 * unit);
    let u = start + 8 * unit;
    const wanted = issues.find((issue) => issue.key === first);
    for (const issue of [...(wanted ? [wanted] : []), ...issues.filter((other) => other !== wanted).reverse()]) {
      let long = emOf(issue.title) * size;
      if (u + long > Math.min(end, start + 1180 * unit)) {
        v -= size * 1.84;
        [start, end] = span(v, 60 * unit);
        u = start + 8 * unit;
      }
      const own = Math.min(size, ((end - u - 1) / long) * size); // a very long one has to be smaller
      long *= own / size;
      if ((own < 0.7 * size && issue !== wanted) || !terrain.sees(u, v - size, 30 * unit)) continue;
      const middle = v - size * 0.34;
      names.push({
        ...lookOf(issue, unit), chars: [...issue.title.replaceAll(' ', '')], letters: lettersOn(terrain, issue.title, u, v, own),
        grip: { d: along(u, u + long, middle, terrain.lineAt), width: 1.3 * size },
        strike: issue.state === 'canceled' ? { d: along(u - 14 * unit, u + long + 14 * unit, middle, terrain.lineAt), width: 3.2 * unit } : null,
      });
      u += long + 40 * unit;
    }
    return names;
  }

  /** A cycle has no upper side. It is a round island whose paddies all wait for the next one, and its middle is dry. */
  function island(field) {
    const { ring, left, right, u0, u1, v0, v1, isFirst, isLast } = field;
    const from = Math.max(u0, span((v0 + v1) / 2, 0)[0]);
    const middle = [(from + u1) / 2, (v0 + v1) / 2];
    const tallness = (v1 - v0) / 2 - 16 * unit;
    const wideness = Math.min((u1 - from) / 2 - 24 * unit, tallness * 1.9);
    const rim = (turn, share) => {
      const wobble = 1 + 0.05 * Math.sin(3 * turn + 1) + 0.03 * Math.sin(5 * turn);
      return [middle[0] + Math.cos(turn) * wideness * share * wobble, middle[1] + Math.sin(turn) * tallness * share * wobble];
    };
    const at_ = (turn, share) => bundAt(...rim(turn, share));
    const loop = (share) => terrain.loop((turn) => at_(turn, share));
    soil(cell(left, right, v0, v1), INK.soil[1]);
    const first = -Math.PI / 2 - Math.PI / ring.length;
    const turnOf = (index) => first + (index * 2 * Math.PI) / ring.length;
    ring.forEach((issue, index) => {
      const own = terrain.sector(at_, turnOf(index), turnOf(index + 1), DRY);
      soil(own, INK.soil[2], issue.key);
      glow(issue.key, own, null);
    });
    soil(loop(DRY), INK.soil[3]);
    ridge(side(left, v0), side(right, v0), v0, gatesOf(field));
    if (!isFirst) bund(down(u0, v0, v1));
    if (!isLast) bund(down(u1, v0, v1));
    bund(loop(1));
    bund(loop(DRY));
    ring.forEach((issue, index) => {
      const [outer, inner] = [at_(turnOf(index), 1), at_(turnOf(index), DRY)];
      const point = (share) => [outer[0] + (inner[0] - outer[0]) * share, outer[1] + (inner[1] - outer[1]) * share];
      const half = (24 * unit) / Math.hypot(inner[0] - outer[0], inner[1] - outer[1]);
      bund(`M${outer}L${inner}`);
      scene.gates.push({
        of: ring.at(index - 1).key, to: issue.key, at: point(0.5), d: `M${point(0.5 - half)}L${point(0.5 + half)}`,
        width: 13 * unit, lid: 0, isStuck: true,
      });
      const seat = seatInSector(issue.title, { middle, wideness, tallness, from: turnOf(index), to: turnOf(index + 1) });
      if (seat) name(nameOf(terrain, seat, lookOf(issue, unit)));
      at.set(issue.key, { key: issue.key, issue, isStuck: true, above: [], below: [], u0, u1, v0, v1 });
    });
  }

  /** The largest place for a name in one piece of an island. */
  function seatInSector(title, { middle, wideness, tallness, from, to }) {
    const isInside = (u, v) => {
      const [x, y] = [(u - middle[0]) / wideness, (v - middle[1]) / tallness];
      const share = Math.hypot(x, y);
      let turn = Math.atan2(y, x);
      while (turn < from) turn += 2 * Math.PI;
      return turn < to && share > DRY + 0.1 && share < 0.92;
    };
    const placeFor = (w, h) => {
      for (let across = 0; across <= 26; across += 1) {
        for (let below = 0; below <= 22; below += 1) {
          const [u, v] = [middle[0] - wideness + (2 * wideness * across) / 26, middle[1] - tallness + (2 * tallness * below) / 22];
          const points = [0, 0.25, 0.5, 0.75, 1].flatMap((i) => [-0.06, 0.5, 1.06].map((j) => [u + w * i, v + h * j]));
          if (points.every(([x, y]) => isInside(x, y) && terrain.sees(x, y, 40 * unit))) return { u, v };
        }
      }
      return null;
    };
    let best = null;
    for (let least = 18 * unit; !best && least > 4 * unit; least *= 0.7) {
      for (const { widest, lines } of cutsOf(title)) {
        for (let size = 66 * unit; size > least && !(size <= best?.size * 1.01); size *= 0.94) {
          const spot = placeFor(widest * size, tall(lines.length) * size);
          if (spot) best = { ...spot, size, lines };
        }
      }
    }
    return best;
  }
}

/**
 * Every shut gate between two paddies, measured: `gap` is the ground between the upper and the lower one, `isShared` whether the
 * gate stands on the part of the bund that both have.
 */
export const sluicesOf = ({ gates, fields }) => gates.filter((gate) => gate.of).map(({ of, to, u, isStuck: isRing = false }) => {
  const [upper, lower] = [fields.get(of), fields.get(to)];
  const isOn = (field) => u >= field.u0 && u <= field.u1;
  return { from: of, to, isRing, gap: isRing ? 0 : lower.v0 - upper.v1, isShared: isRing || (isOn(upper) && isOn(lower)) };
});

/** Where the water stands in a step when `share` of it is wet. */
export const lerpU = ({ u0, u1 }, share) => u0 + (u1 - u0) * share;
