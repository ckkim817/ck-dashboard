// What moves, and how, in all five worlds. The hand is followed 1:1. What it lets go returns without overshoot, keeps the speed
// of the hand, and can be caught on the way.

import { animate, cancelFrame, frame, motionValue } from 'motion';

/** Critically damped, and visually at rest after `seconds`. */
export const settleIn = (seconds) => ({ type: 'spring', bounce: 0, visualDuration: seconds * 0.8 });

/** A number that can be held, sent somewhere and caught. `onChange(value)` runs whenever it moves. */
export function createPull(onChange, initial = 0) {
  const value = motionValue(initial);
  let running = null;
  let arrive = null;
  const stop = () => {
    running?.stop();
    arrive?.();
    running = arrive = null;
  };
  value.on('change', onChange);
  return {
    get value() { return value.get(); },
    hold(next) {
      stop();
      value.set(next);
    },
    /** Resolves on arrival, or when somebody else takes over. */
    go(target, transition) {
      stop();
      return new Promise((resolve) => {
        arrive = resolve;
        running = animate(value, target, { ...transition, onComplete: stop });
      });
    },
    destroy() {
      stop();
      value.destroy();
    },
  };
}

const asked = new Set(); // whoever waits for the next frame to draw

/** `draw` once a frame at most. `now` does not wait: for a frame that somebody else has begun, such as GSAP. */
export function createPainter(draw) {
  const stop = () => {
    asked.delete(now);
    cancelFrame(now);
  };
  function now() {
    stop();
    draw();
  }
  return {
    ask() {
      asked.add(now);
      frame.render(now);
    },
    now,
    stop,
  };
}

/** Everything that waits for a frame is drawn at once. */
export function drawNow() {
  for (const now of [...asked]) now();
}

/** Time that passes only while somebody ticks. After a pause it goes on where it stopped. */
export function createClock() {
  let last = null;
  let time = 0;
  return (ms) => {
    time += last === null ? 0 : Math.min(50, Math.max(0, ms - last));
    last = ms;
    return time;
  };
}

const START = 3; // px before a press is a drag

/**
 * Drags on `element`. `begin(event)` answers with `{ move(dx, dy), end(dx, dy) }`, or with nothing when there is nothing to
 * hold. `end` runs once, also when the pointer is taken away.
 */
export function onDrag(element, begin, { signal }) {
  element.addEventListener('pointerdown', (down) => {
    if (down.button !== 0 || !down.isPrimary) return;
    const held = begin(down);
    if (!held) return;
    const listening = new AbortController();
    const options = { signal: AbortSignal.any([signal, listening.signal]) };
    let way = [0, 0];
    let started = false;
    const finish = () => {
      listening.abort();
      if (started) held.end(...way);
    };
    signal.addEventListener('abort', finish, { once: true, signal: listening.signal });
    addEventListener('pointermove', (event) => {
      way = [event.clientX - down.clientX, event.clientY - down.clientY];
      if (!started && Math.hypot(...way) < START) return;
      started = true;
      held.move(...way);
    }, options);
    addEventListener('pointerup', finish, options);
    addEventListener('pointercancel', finish, options);
  }, { signal });
}

export const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
export const lerp = (from, to, t) => from + (to - from) * t;
