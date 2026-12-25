// Water that runs. Lifting a gate means that the paddy above it is finished: first its dry steps fill up, one a little later
// than the other, and then the water goes on into everybody who has waited for this paddy alone.

import { cancelFrame, frame } from 'motion';

import { clamp } from '../motion.mjs';
import { lerpU } from './rest.mjs';

const SPEED = 900; // px/s
const LATE = 0.09; // s from one step to the next
const SPREAD = 0.16; // s until the fan behind an inlet is there

/** What is wet `time` seconds after the gate of `key` has been lifted, and how long all of it takes. */
export function createFlood(scene, key, freed) {
  const { terrain, fields } = scene;
  const speed = SPEED * terrain.unit;
  const field = fields.get(key);
  const runs = (field?.steps ?? []).filter((step) => step.share < 1).map((step, index) => {
    const start = lerpU(field, step.share);
    return { ...step, start, late: index * LATE, seconds: (field.u1 - start) / speed };
  });
  const filled = Math.max(0, ...runs.map((run) => run.late + run.seconds));
  const openings = scene.gates.filter((gate) => gate.of === key && freed.includes(gate.to)).map((gate) => {
    const lower = fields.get(gate.to);
    const deep = lower.v1 - lower.v0;
    return { gate, area: new Path2D(lower.d), reach: 1.05 * Math.max(Math.hypot(gate.u - lower.u0, deep), Math.hypot(lower.u1 - gate.u, deep)) };
  });
  return {
    seconds: filled + Math.max(0, ...openings.map(({ reach }) => reach / speed)),
    /** Everything that is under water. */
    shapes(time) {
      const steps = runs.map(({ v0, v1, start, late, seconds }) => {
        const isFull = time >= late + seconds;
        return terrain.cell(field.left, isFull ? field.right : start + Math.max(0, time - late) * speed, v0, v1);
      });
      const grown = clamp((time - filled) / SPREAD);
      const half = 24 * terrain.unit;
      return [...steps, ...(grown ? openings.flatMap(({ gate }) => terrain.fan(gate.u, gate.v, half, 1.25 * grown)) : [])];
    },
    /** Ground that turns green around the open gates. */
    soaked: (time) => (time > filled ? openings.map(({ gate, area, reach }) => {
      const radius = (time - filled) * speed;
      return { area, at: gate.at, radius: radius < reach ? radius : Infinity };
    }) : []),
  };
}

/** A clock that runs after its goal, no faster than time itself unless somebody is in a hurry. */
export function createFlow(onChange) {
  let value = 0;
  let goal = 0;
  let [ahead, back] = [1, 1]; // how much faster than time it runs
  let arrive = null;
  const stop = () => {
    cancelFrame(step);
    arrive?.();
    arrive = null;
  };
  function step({ delta }) {
    const way = goal - value;
    const most = (delta / 1000) * (way < 0 ? back : ahead);
    value = Math.abs(way) <= most ? goal : value + Math.sign(way) * most;
    onChange();
    if (value === goal) stop();
  }
  return {
    get value() { return value; },
    hold(next) {
      stop();
      value = goal = next;
      onChange();
    },
    chase(next, hurry = 1) {
      goal = next;
      [ahead, back] = [hurry, 1.5];
      if (value !== goal) frame.update(step, true);
    },
    /** Runs back to nothing within `seconds`. */
    drain(seconds) {
      arrive?.();
      goal = 0;
      back = Math.max(1, value / seconds);
      if (value === goal) return Promise.resolve();
      frame.update(step, true);
      return new Promise((resolve) => { arrive = resolve; });
    },
    destroy: stop,
  };
}
