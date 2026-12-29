// World 2, 눌림. A wall of wood type on red. What must be finished first lies on what waits for it and presses it down. Pushing
// a block down shows what would rise if it were finished.

import '@fontsource/do-hyeon';
import '@fontsource/gasoek-one';

import { cubicBezier } from 'motion';

import { freedBy, isPast } from '../../model/state.mjs';
import { mix } from '../color.mjs';
import { clamp, createClock, createPainter, createPull, lerp, onDrag, settleIn } from '../motion.mjs';
import { openPage } from './page.mjs';
import { INK } from './set.mjs';
import { GETA, PRINT, SIZE, WOOD, quadOf } from './type.mjs';
import { contactsOf, depthOf, draw as drawWall, layOut } from './wall.mjs';
import './press.css';

export const colors = { ground: INK.ground, ink: INK.live };
export const faces = [`${SIZE}px "${WOOD}"`, `${SIZE}px "${PRINT}"`];
export const words = `회원 등급 모델${GETA}`;

const BREATH = 4000; // ms
const OPEN = { duration: 0.62, ease: cubicBezier(0.7, 0, 0.2, 1) };
const TRACE = { duration: 0.35, ease: cubicBezier(0.2, 0.8, 0.2, 1) };
const TURN = { duration: 0.42, ease: cubicBezier(0.7, 0, 0.2, 1) };
const RELEASE = 0.92; // a block that has clicked stays down until the hand is back here

/** What a run is called from one picture to the next. Another text is another run. */
const idOf = ({ id, text = '' }) => `${id} ${text}`;

export function mount(root, { model, reduced, emit, meant, open = null, from = 0 }) {
  const wallElement = document.createElement('div');
  wallElement.className = 'wall';
  root.append(wallElement);

  const over = new AbortController();
  const elements = new Map();
  const clock = createClock();
  let size = [innerWidth, innerHeight];
  let wall = layOut(model, ...size);
  let opened = open ? { key: open, ...openPage(model, open, from, ...size) } : null;
  let traced = null;
  let breath = 0;

  // ---- from one picture to the next. Everything that is no hand and no breath is a change between two pictures
  let shown = [];
  let before = null;
  let ease = (t) => t;
  const painter = createPainter(paint);
  const change = createPull(painter.ask, 1);
  function turnTo(motion) {
    before = new Map(shown.map((run) => [idOf(run), run]));
    ease = motion.ease;
    change.hold(0);
    if (reduced) {
      change.hold(1);
      return Promise.resolve();
    }
    return change.go(1, { duration: motion.duration, ease: 'linear' });
  }

  // ---- the hand
  let hand = null; // { key, freed, clicked, after }
  const pull = createPull((amount) => {
    if (!hand) return;
    if (amount >= 1 && !hand.clicked) click(true);
    if (amount < RELEASE && hand.clicked) click(false);
    painter.ask();
  });
  const pop = createPull(painter.ask);
  function click(down) {
    hand.clicked = down;
    if (reduced) pop.hold(down ? 1 : 0);
    else pop.go(down ? 1 : 0, { ...settleIn(0.2), delay: down ? 0.034 : 0 }); // two frames of nothing: the catch
  }
  function take(key) {
    if (hand?.key === key) return;
    if (hand) turnTo(TRACE); // the other one is still on its way back
    const issue = model.get(key);
    hand = { key, clicked: false, freed: issue.state === 'cycle' ? [] : freedBy(model, key), jams: issue.state === 'cycle' };
  }
  const letGo = async () => {
    if (reduced) pull.hold(0);
    else await pull.go(0, settleIn(0.5));
    if (pull.value === 0) hand = null;
    painter.ask();
  };
  const press = (amount) => pull.hold(hand.jams ? Math.min(0.34, amount) : clamp(amount));

  onDrag(root, (event) => {
    const key = meant(event);
    const block = key && !opened && wall.blockOf(key);
    if (!block || isPast(model.get(key))) return null;
    const begin = hand?.key === key ? pull.value : 0;
    const depth = depthOf(block, wall.unit);
    return {
      move(_, dy) {
        take(key);
        emit('rehearse', key);
        press(begin + dy / depth);
      },
      end: () => letGo().then(() => { if (!hand) emit('rehearse', null); }),
    };
  }, { signal: over.signal });

  // ---- drawing
  const rest = (alive) => drawWall(wall, {
    trace: traced, breath: alive ? breath : 0, press: hand && { ...hand, amount: pull.value, pop: pop.value },
  });
  const picture = (alive = true) => {
    if (!opened) return rest(alive);
    if (!traced) return opened.runs;
    return opened.runs.map((run) => ({ ...run, fade: run.key === traced ? 1 : 0.4 }));
  };

  function paint() {
    const goal = picture();
    shown = change.value < 1 ? between(before, goal, change.value, ease, size[1]) : goal;
    const seen = new Set();
    for (const run of shown) {
      const id = idOf(run);
      seen.add(id);
      if (!elements.has(id)) elements.set(id, createRun(wallElement, run));
      elements.get(id)(run, wall.unit);
    }
    for (const [id, update] of elements) {
      if (seen.has(id)) continue;
      update(null);
      elements.delete(id);
    }
  }
  paint();

  return {
    trace(key) {
      if (key === traced) return Promise.resolve();
      traced = key;
      return turnTo(TRACE);
    },
    rehearse(key, amount) {
      if (key === null) return letGo();
      take(key);
      press(amount);
      return Promise.resolve();
    },
    inspect(key, first = 0) {
      const turning = key && opened?.key === key;
      opened = key ? { key, ...openPage(model, key, first, ...size) } : null;
      traced = null;
      return turnTo(turning ? TURN : OPEN);
    },
    page: () => opened?.page ?? null,
    async update(next, start = 0) {
      const finished = next.issues.find((issue) => issue.state === 'done' && model.get(issue.key) && !isPast(model.get(issue.key)));
      if (finished && !opened && !reduced && wall.blockOf(finished.key)) {
        take(finished.key);
        await pull.go(1, { duration: 0.46, ease: [0.5, 0, 0.75, 1] });
        await new Promise((resolve) => { setTimeout(resolve, 90); });
      }
      model = next;
      wall = layOut(model, ...size);
      traced = null;
      if (opened) opened = model.get(opened.key) ? { key: opened.key, ...openPage(model, opened.key, start, ...size) } : null;
      const turned = turnTo(TURN);
      hand = null;
      pull.hold(0);
      pop.hold(0);
      await turned;
    },
    tick(ms) {
      breath = Math.sin((clock(ms) / BREATH) * 2 * Math.PI);
      painter.ask();
    },
    resize(width, height) {
      size = [width, height];
      wall = layOut(model, width, height);
      if (opened) opened = { key: opened.key, ...openPage(model, opened.key, opened.page.from, width, height) };
      change.hold(1);
      painter.ask();
      return Promise.resolve();
    },
    describe() {
      const now = hand?.clicked && !hand.jams ? model.after(hand.key) : model;
      const runs = picture(false);
      return now.issues.map(({ key, state, unknown }) => {
        const own = runs.filter((run) => run.key === key);
        const block = !opened && !isPast(model.get(key)) && wall.blockOf(key);
        return {
          key, state, unknown,
          shown: own.length ? 'title' : 'folded',
          px: Math.max(0, ...own.filter((run) => !run.bar).map((run) => run.sy * SIZE)),
          quads: linesOf(own),
          ...(block ? { handle: handleOf(own, block) } : {}),
        };
      });
    },
    edges: () => contactsOf(wall),
    destroy() {
      over.abort();
      painter.stop();
      for (const value of [change, pull, pop]) value.destroy();
      wallElement.remove();
    },
  };

  /** The middle of the first word, and how far down it has to go. */
  function handleOf(runs, block) {
    const [x0, y0, x1, , , y1] = quadOf(runs[0]);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, dx: 0, dy: depthOf(block, wall.unit) + 1 };
  }
}

/** The words of a straight line as one quad. Whatever is turned keeps its own. */
function linesOf(runs) {
  const lines = new Map();
  for (const run of runs) {
    const quad = quadOf(run);
    const line = run.turn ? run.id : `${run.y.toFixed(1)}/${run.sy.toFixed(4)}`;
    const other = lines.get(line);
    if (!other) lines.set(line, quad);
    else {
      const xs = [other[0], other[2], quad[0], quad[2]];
      const ys = [other[1], other[5], quad[1], quad[5]];
      const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      lines.set(line, [left, top, right, top, right, bottom, left, bottom]);
    }
  }
  return [...lines.values()];
}

/**
 * The picture between two pictures. Words that are in both travel. A block that leaves is pressed flat against the nearer edge
 * of the wall and comes back from there. Lines of small print fold up and unfold where they stand, one after the other.
 */
function between(before, goal, t, ease, height) {
  const all = ease(t);
  const flat = (run) => ({ ...run, sy: 0, y: run.y < height / 2 ? 0 : height });
  const parts = [...new Set(goal.filter((run) => run.part && !before.has(idOf(run))).map((run) => run.part))];
  const unfold = ({ part }) => {
    const wait = 0.2 + (0.35 * parts.indexOf(part)) / Math.max(1, parts.length);
    return ease(clamp((t - wait) / (1 - wait)));
  };
  const runs = goal.map((run) => {
    if (before.has(idOf(run))) return blend(before.get(idOf(run)), run, all);
    return run.part ? { ...run, sy: run.sy * unfold(run) } : blend(flat(run), run, all);
  });
  const kept = new Set(goal.map(idOf));
  for (const [id, run] of before) {
    if (!kept.has(id)) runs.push(run.part ? { ...run, sy: run.sy * (1 - ease(clamp(t / 0.55))) } : blend(run, flat(run), all));
  }
  return runs;
}

function blend(a, b, t) {
  return {
    ...b,
    x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), sx: lerp(a.sx, b.sx, t), sy: lerp(a.sy, b.sy, t),
    turn: lerp(a.turn, b.turn, t), hollow: lerp(a.hollow, b.hollow, t), fade: lerp(a.fade, b.fade, t), color: mix(a.color, b.color, t),
  };
}

/** The element of a run, as the function that brings it up to date, or removes it with null. */
function createRun(parent, { text, bar, face, key, part }) {
  const element = document.createElement(bar ? 'i' : 'span');
  if (key) element.dataset.key = key;
  if (part) element.dataset.text = part;
  if (bar) Object.assign(element.style, { width: `${bar.width}px`, height: `${bar.height}px` });
  else {
    element.textContent = text;
    element.style.fontFamily = `"${face}"`;
  }
  parent.append(element);
  const last = {};
  const set = (name, value) => {
    if (last[name] === value) return;
    last[name] = value;
    element.style[name] = value;
  };
  return (run, unit) => {
    if (!run) {
      element.remove();
      return;
    }
    const { x, y, sx, sy, turn, hollow, fade, color } = run;
    set('transform', `translate(${x}px,${y}px)${turn ? ` rotate(${turn}deg)` : ''} scale(${sx},${sy})`);
    set('opacity', fade === 1 ? '' : fade.toFixed(3));
    const line = hollow && sy > 0.001;
    set('webkitTextStroke', line ? `${Math.max(4.4, 4.4 * unit) / Math.max(sx, sy)}px ${color}` : '');
    set(bar ? 'backgroundColor' : 'color', line ? mix(color, INK.ground, hollow) : color);
  };
}
