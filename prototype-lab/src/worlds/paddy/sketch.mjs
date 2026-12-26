// What the stage has to draw, collected while a scene is laid out: soil, still water, bunds, gates and names.

import { INK } from './type.mjs';

const BUND = 4.5;
const GATE = { half: 24, thick: 13, hollow: 6.6, rim: 3.2 };

export function createSketch(terrain, base) {
  const { unit, zoom, along, fan, bundAt } = terrain;
  const thick = (px) => px * unit * zoom;
  const scene = { terrain, base, soils: [], water: new Path2D(), fronts: [], lines: [], gates: [], names: [], glows: new Map(), sun: null };

  const bund = (d, width = BUND) => scene.lines.push({ d, width: thick(width) });
  return {
    scene,
    bund,
    /** `of`: whose ground it is. */
    soil: (d, color, of = null) => scene.soils.push({ d, color, of }),
    wet: (d) => scene.water.addPath(new Path2D(d)),
    /** A bund along the contour that leaves out the openings. */
    ridge(from, to, v, holes = []) {
      let start = from;
      for (const [open, close] of holes.toSorted((a, b) => a[0] - b[0])) {
        if (open > start) bund(along(start, open, v));
        start = Math.max(start, close);
      }
      if (to > start) bund(along(start, to, v));
    },
    /** The bund is open here, and water has come as far as the foot of the paddy. Answers with the hole. */
    inlet(u, v, { half = thick(GATE.half), deep = 1.25 } = {}) {
      for (const d of fan(u, v, half, deep)) scene.water.addPath(new Path2D(d));
      return [u - half, u + half];
    },
    /**
     * A shut gate on the bund between two paddies. `of` is what it waits for, `to` who waits. A `hollow` one, in the colour of
     * the land, stands where nobody knows what is waited for.
     */
    gate(u, v, { of = null, to = null, hollow = null } = {}) {
      const half = thick(GATE.half);
      const rim = half - thick(GATE.rim);
      scene.gates.push({
        of, to, u, v, at: bundAt(u, v), d: along(u - half, u + half, v), width: thick(GATE.thick), lid: thick(BUND),
        ...(hollow ? { hollow, inner: along(u - rim, u + rim, v), core: thick(GATE.hollow) } : {}),
      });
      return [u - half, u + half];
    },
    name: (name) => scene.names.push(name),
    /** What lights up when somebody asks: the bunds around a paddy, and the inside of the bund that its water comes over. */
    glow: (key, outline, stream) => scene.glows.set(key, { outline, stream, width: thick(BUND) }),
  };
}

/** The look of a name on its `ground`: undecided is only an outline, the past floats. */
export const lookOf = ({ key, state }, unit, ground = null) => ({
  id: key, key, color: INK.ink, fade: state === 'done' || state === 'canceled' ? 0.8 : 1,
  outline: state === 'tentative' ? { ground, width: Math.max(1.6, 1.6 * unit) } : null,
});
