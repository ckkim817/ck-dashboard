// A hand for the tools: it drags along what `describe()` calls a handle, and it can stop time. While time stands still no frame
// is drawn, so what a single frame changes can be seen.

import { easedBy, freedBy, isPast } from '../src/model/state.mjs';
import { pause } from './lab.mjs';

/** Serialized into the page, before anything else runs there. */
function gate() {
  const [ask, forget] = [window.requestAnimationFrame.bind(window), window.cancelAnimationFrame.bind(window)];
  let held = null; // whoever waits for the next frame
  let last = 0;
  window.requestAnimationFrame = (callback) => {
    if (!held) return ask(callback);
    last -= 1;
    held.set(last, callback);
    return last;
  };
  window.cancelAnimationFrame = (id) => (id < 0 ? held?.delete(id) : forget(id));
  const twoFrames = () => new Promise((resolve) => { ask(() => ask(resolve)); });
  window.time = {
    stop() {
      held ??= new Map();
      return twoFrames();
    },
    step() {
      ask((now) => {
        const due = held.values();
        held = new Map();
        for (const callback of due) callback(now);
      });
      return twoFrames();
    },
    goOn() {
      const due = held;
      held = null;
      for (const callback of due.values()) ask(callback);
    },
  };
}

/** For `browser.open(url, { before })`. */
export const canStopTime = (page) => page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${gate})()` });

export const describe = (page) => page.evaluate('lab.describe()');
export const handleOf = async (page, key) => (await describe(page)).find((issue) => issue.key === key)?.handle ?? null;

/** Who answers when `key` is dragged. */
export const answering = (model, key) => [...freedBy(model, key), ...easedBy(model, key)];

/** The issue to drag: the one that frees the most, or else the one that most others wait for. */
export const heaviest = (model) => model.issues.filter((issue) => !isPast(issue) && issue.state !== 'cycle').map((issue) => issue.key)
  .toSorted((a, b) => freedBy(model, b).length - freedBy(model, a).length || answering(model, b).length - answering(model, a).length)[0];

/** Presses on a handle and answers with the hand: `to(share)` goes on along the way, `letGo()` ends it. */
export async function take(page, { x, y, dx, dy }) {
  let at = 0;
  await page.move(x, y);
  await page.mouse('mousePressed', x, y);
  return {
    async to(share, { steps = 8, ms = 12 } = {}) {
      const from = at;
      for (let step = 1; step <= steps; step += 1) {
        at = from + ((share - from) * step) / steps;
        await page.mouse('mouseMoved', x + dx * at, y + dy * at);
        if (ms) await pause(ms);
      }
    },
    letGo: () => page.mouse('mouseReleased', x + dx * at, y + dy * at),
  };
}
