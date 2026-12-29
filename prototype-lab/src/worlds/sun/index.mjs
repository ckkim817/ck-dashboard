// World 5, 볕. Work is done where the sun reaches. A wall stands between something unfinished and whoever waits for it, and what
// waits lies in its shade. Pushing the wall aside like a sliding door lets the sun in.

import '@fontsource/black-han-sans';
import '@fontsource/gothic-a1/700.css';

import { cubicBezier } from 'motion';

import { around, easedBy, freedBy, isPast } from '../../model/state.mjs';
import { mix } from '../color.mjs';
import { clamp, createClock, createPainter, createPull, lerp, onDrag, settleIn } from '../motion.mjs';
import { between, MOVES, sink } from './between.mjs';
import { createLight } from './light.mjs';
import { openYard, words as said } from './open.mjs';
import { poseAt, STILL } from './people.mjs';
import { touch } from './shade.mjs';
import { createStage } from './stage.mjs';
import { emOf, INK, inkOf, NAME, PRINT, TALL } from './type.mjs';
import { longOf, shadesOf, slid } from './walls.mjs';
import { restYard } from './yard.mjs';
import './sun.css';

export const colors = { ground: INK.sea, ink: INK.ink };
export const faces = [NAME, PRINT];
export const words = said;

const ENOUGH = 0.7; // from here on a pushed wall counts as gone
const JAM = 10; // px that the walls of a cycle give way
const GRAB = 12; // px around a wall that take hold of it
const CLOSE = 0.48; // s
const DIM = 0.35;
const TRACE = { duration: 0.24, ease: cubicBezier(0.2, 0.8, 0.2, 1), step: 0.2 }; // step: later by so much, wall after wall
const GROWTH = [1.28, 1.22, 1.16, 1.1, 1.05]; // of a name that comes into the sun, as far as there is room
const REACH = 1.05; // of a name that goes on standing in the shade of another wall
const QUIET = 5; // frames without a change before the light gets fine again

export function mount(root, { model, reduced, emit, meant, open = null, from = 0 }) {
  const box = Object.assign(document.createElement('div'), { className: 'sun' });
  root.append(box);
  const stage = createStage(box);
  const light = createLight(stage.canvas);
  const over = new AbortController();
  const clock = createClock();
  const painter = createPainter(paint);
  let size = null; // { width, height, unit }
  let base = null; // the yard at rest
  let rest = null; // the same, perhaps with a finished issue that was called by its name
  let opened = null; // { key, yard }
  let time = 0; // s

  function lay(width, height) {
    size = { width, height, unit: Math.min(width / 1600, height / 1000) };
    stage.resize(width, height);
    light.resize(width, height, size.unit);
    base = rest = restYard(model, size);
  }
  const show = (key, first) => { opened = key ? { key, yard: openYard(model, key, first, size) } : null; };
  lay(innerWidth, innerHeight);
  show(open, from);
  const yardNow = () => opened?.yard ?? rest;

  // ---- from one yard to the next
  const change = createPull(painter.ask, 1);
  let before = null; // the yard that is being left, as it was seen
  let shown = null;
  let move = MOVES.turn;
  let guide = null; // the title that the camera follows
  function turnTo(next, key = null) {
    [before, move, guide] = [shown, next, key];
    change.hold(0);
    if (!reduced) return change.go(1, { duration: next.seconds, ease: 'linear' }).then(() => { if (change.value === 1) before = null; });
    change.hold(1);
    before = null;
    return Promise.resolve();
  }

  // ---- what is asked about
  const NOTHING = { fades: new Map(), rest: 1, walls: new Map(), shades: new Set(), rays: new Set() };
  let [was, will] = [NOTHING, NOTHING];
  const look = createPull(painter.ask, 1);
  const turned = () => TRACE.ease(look.value);
  const eyes = {
    fadeOf: (key) => lerp(was.fades.get(key) ?? was.rest, will.fades.get(key) ?? will.rest, turned()),
    /** Walls brighten one after the other, back towards the sun. */
    wall(id) {
      const level = will.walls.get(id);
      if (level === undefined) return was.walls.has(id) ? 1 - turned() : 0;
      return was.walls.has(id) ? 1 : TRACE.ease(clamp((look.value - level * TRACE.step) / (1 - Math.min(0.6, level * TRACE.step))));
    },
    shade: (id) => (will.shades.has(id) ? 1 : 0) * turned() + (was.shades.has(id) ? 1 : 0) * (1 - turned()),
    ray: (key) => (will.rays.has(key) ? turned() : 0) || (was.rays.has(key) ? 1 - turned() : 0),
  };
  function lookFor(key) {
    const { names, walls } = yardNow();
    if (!key || !names.some((name) => name.key === key)) return NOTHING;
    const { hard, soft } = around(model, key);
    const levels = new Map();
    let wave = [key];
    for (let level = 0; wave.length; level += 1) {
      const next = walls.filter((wall) => !levels.has(wall.id) && wall.behind.some((other) => wave.includes(other)));
      for (const wall of next) levels.set(wall.id, level);
      wave = next.map((wall) => wall.of);
    }
    return {
      fades: new Map([...hard].map((other) => [other, 1])), rest: DIM, walls: levels, rays: soft,
      shades: new Set(walls.filter((wall) => wall.of === key && !wall.isCourt).map((wall) => wall.id)),
    };
  }
  function lookAt(next) {
    [was, will] = [will, next];
    look.hold(0);
    if (!reduced) return look.go(1, { duration: TRACE.duration, ease: 'linear' });
    look.hold(1);
    return Promise.resolve();
  }

  // ---- the hand
  let hand = null; // { key, isStuck, hasWall, freed: Map(key, growth), eased, enough, isDone, isSinking }
  const pull = createPull((amount) => {
    if (hand && !hand.isStuck && amount >= hand.enough !== hand.isDone) {
      hand.isDone = amount >= hand.enough;
      if (reduced) grow.hold(hand.isDone ? 1 : 0);
      else grow.go(hand.isDone ? 1 : 0, settleIn(0.24));
    }
    painter.ask();
  });
  const grow = createPull(painter.ask);
  const isHeld = (wall, key) => wall.of === key || (wall.isCourt && wall.behind.includes(key));
  function take(key, enough = ENOUGH) {
    if (hand?.key === key) return;
    pull.hold(0);
    grow.hold(0);
    const isStuck = model.get(key).state === 'cycle';
    const own = rest.walls.filter((wall) => isHeld(wall, key));
    const growthOf = (keys) => new Map(keys.map((other) => [other, roomToGrow(other, key)]));
    hand = {
      key, enough, isStuck, hasWall: own.length > 0, isDone: false, isSinking: false,
      freed: growthOf(isStuck ? [] : freedBy(model, key)), eased: growthOf(isStuck ? [] : easedBy(model, key)),
    };
  }
  /** How much larger a title can get in the sun before it meets something else. */
  function roomToGrow(key, held) {
    const own = rest.names.find((name) => name.key === key);
    const { width, height, unit } = size;
    return GROWTH.find((factor) => {
      const larger = { x: own.x, y: own.y - (own.h * (factor - 1)) / 2, w: own.w * factor, h: own.h * factor };
      return larger.x + larger.w < width - 20 * unit && larger.y > 0 && larger.y + larger.h < height
        && !rest.names.some((name) => name !== own && touch(larger, name, 8 * unit))
        && !rest.walls.some((wall) => wall.of !== held && touch(larger, wall, 6 * unit));
    }) ?? 1;
  }
  async function letGo() {
    const mine = hand;
    if (!mine) return;
    if (reduced) pull.hold(0);
    else await pull.go(0, settleIn(CLOSE));
    if (hand !== mine || pull.value !== 0) return;
    hand = null;
    painter.ask();
  }
  /** The yard with whatever the hand does to it. */
  function inHand(yard) {
    if (!hand || opened) return yard;
    const amount = pull.value;
    const push = (wall) => {
      if (!isHeld(wall, hand.key)) return wall;
      if (hand.isSinking) return sink(wall, amount);
      return slid(wall, hand.isStuck ? (JAM * size.unit * (1 - Math.exp(-3 * amount))) / longOf(wall) : amount);
    };
    return {
      ...yard,
      walls: hand.hasWall ? yard.walls.map(push) : yard.walls,
      names: yard.names.map((name) => {
        if (hand.freed.has(name.key)) return grown(name, 1 + (hand.freed.get(name.key) - 1) * grow.value);
        if (hand.eased.has(name.key)) return grown(name, 1 + (Math.min(REACH, hand.eased.get(name.key)) - 1) * clamp(amount / hand.enough));
        return name.key === hand.key && !hand.hasWall && !hand.isStuck ? bleached(name, amount / hand.enough) : name;
      }),
    };
  }
  onDrag(box, (event) => {
    const key = meant(event);
    if (!key || opened || isPast(model.get(key))) return null;
    const { along, long, room } = wayOf(key, event.clientX, event.clientY);
    const begin = hand?.key === key ? pull.value : 0;
    return {
      move(dx, dy) {
        take(key, Math.min(ENOUGH, room / long));
        emit('rehearse', key);
        pull.hold(clamp(begin + (dx * along[0] + dy * along[1]) / long));
      },
      end: () => letGo().then(() => { if (!hand) emit('rehearse', null); }),
    };
  }, { signal: over.signal });

  /**
   * What happens to an issue under the hand at (x, y): which way it goes, how far until it is through, and how much room there is on
   * the screen. A wall slides. A title without one is wiped from left to right, and the paint fades behind the hand.
   */
  function wayOf(key, x, y) {
    const reach = GRAB * size.unit;
    const own = rest.walls.filter((wall) => isHeld(wall, key));
    const wall = own.find((other) => touch({ x, y, w: 0, h: 0 }, other, reach)) ?? own[0];
    if (!wall) {
      const name = rest.names.find((other) => other.key === key);
      return { along: [1, 0], long: name.w, room: name.w, wall: null };
    }
    const along = wall.isUpright ? [0, wall.way] : [wall.way, 0];
    const ahead = { x: wall.way > 0 ? size.width - x : x, y: wall.way > 0 ? size.height - y : y }[wall.isUpright ? 'y' : 'x'];
    return { along, long: longOf(wall), room: ahead - 6, wall };
  }

  // ---- drawing
  const poseOf = ({ kind, id }, yard) => {
    if (reduced || kind === 'chair') return STILL[kind];
    return poseAt(time + 3.7 * yard.people.findIndex((one) => one.id === id), size.unit);
  };
  let lit = null; // the parts of the yard that the light has seen last
  let quiet = QUIET; // frames since then
  let isLit = false;
  let onLit = [];
  /** The yard as a trace shows it: what has nothing to do with the question fades. */
  function looked(yard) {
    if (look.value === 1 && will === NOTHING) return yard;
    const fade = (item) => ({ ...item, fade: item.fade * eyes.fadeOf(item.key) });
    return { ...yard, names: yard.names.map(fade), bars: yard.bars.map(fade), fallen: yard.fallen.map(fade) };
  }
  function paint() {
    const goal = looked(yardNow());
    const still = before ? between(before, goal, change.value * move.seconds, move, guide) : goal;
    const yard = inHand(still);
    const people = yard.people.map((one) => ({ ...one, pose: poseOf(one, goal) }));
    stage.draw({ ...yard, people }, eyes, size.unit);
    shown = still;

    const isSame = lit && ['front', 'walls', 'haze'].every((part) => lit[part] === yard[part]) && lit.people === still.people;
    if (!isSame) {
      light.place({ ...yard, people });
      if (!lit) light.sketch(); // once at the beginning, or else the first motion waits for the shaders
      quiet = lit && !reduced ? 0 : QUIET;
      isLit = false;
      lit = { front: yard.front, walls: yard.walls, haze: yard.haze, people: still.people };
    } else light.step(people);
    const isWalking = !reduced && people.some(({ kind }) => kind === 'person');
    if (quiet < QUIET) {
      if (!isSame || isWalking) light.sketch();
      quiet += 1;
      painter.ask();
      return;
    }
    if (isLit && !isWalking) return;
    let isMore = light.refine(isWalking);
    while (isMore && reduced && !hand) isMore = light.refine(false);
    if (isMore) painter.ask();
    else if (!isLit) {
      isLit = true;
      for (const resolve of onLit) resolve();
      onLit = [];
    }
  }
  /** Resolves when the light has settled, or at once when nobody sees it any more. */
  const settled = () => new Promise((resolve) => {
    if (over.signal.aborted) {
      resolve();
      return;
    }
    if (isLit && lit?.walls === yardNow().walls) resolve();
    else onLit.push(resolve);
    painter.ask();
  });
  paint();

  return {
    ready: settled(),
    trace(key) {
      const isFolded = key && !opened && base.bars.some((bar) => bar.key === key);
      const next = isFolded ? base.calling(key) : base;
      const isCall = !opened && (isFolded || rest !== base);
      if (isCall) rest = next;
      const looking = lookAt(lookFor(key));
      return isCall ? turnTo(MOVES.turn) : looking;
    },
    rehearse(key, amount) {
      if (key === null) return letGo().then(settled);
      take(key);
      pull.hold(clamp(amount));
      return Promise.resolve();
    },
    async inspect(key, first = 0) {
      const wasOpen = opened?.key;
      lookAt(NOTHING);
      rest = base;
      show(key, first);
      if (key && wasOpen) await turnTo(MOVES.page, key);
      else await turnTo(key ? MOVES.open : MOVES.close, key ?? wasOpen);
      await settled();
    },
    page: () => opened?.yard.page ?? null,
    async update(next, start = 0) {
      const finished = next.issues.find((issue) => issue.state === 'done' && model.get(issue.key) && !isPast(model.get(issue.key)));
      const following = restYard(next, size);
      lookAt(NOTHING);
      if (finished && !opened && !reduced && model.get(finished.key).state !== 'cycle') {
        take(finished.key);
        hand.isSinking = true;
        await pull.go(1, { duration: 0.42, ease: [0.4, 0, 0.6, 1] });
        shown = inHand(shown); // from here on it is part of the yard
      }
      model = next;
      base = rest = following;
      if (opened) show(model.get(opened.key) ? opened.key : null, start);
      hand = null;
      const turning = turnTo(MOVES.turn);
      pull.hold(0);
      grow.hold(0);
      await turning;
      await settled();
    },
    tick(ms) {
      time = clock(ms) / 1000;
      painter.ask();
    },
    resize(width, height) {
      lay(width, height);
      if (opened) show(opened.key, opened.yard.page.from);
      before = null;
      change.hold(1);
      lit = null;
      painter.ask();
      return settled();
    },
    describe() {
      const now = hand && !hand.isStuck && hand.isDone ? model.after(hand.key) : model;
      const names = new Map(yardNow().names.map((name) => [name.key, name]));
      return now.issues.map(({ key, state, unknown }) => {
        const name = names.get(key);
        return {
          key, state, unknown,
          shown: name ? 'title' : 'folded',
          px: name ? name.size * TALL : 0,
          quads: name ? quadsOf(name) : [],
          ...(name && !opened && !isPast(model.get(key)) ? { handle: handleOf(key, name) } : {}),
        };
      });
    },
    edges: () => shadesOf(rest),
    destroy() {
      over.abort();
      painter.stop();
      for (const value of [change, look, pull, grow]) value.destroy();
      for (const resolve of onLit) resolve();
      light.destroy();
      box.remove();
    },
  };

  /** Where to take hold, and how far it goes. A wall is held near the end that leaves the longest way, a title at its beginning. */
  function handleOf(key, name) {
    const { width, height, unit } = size;
    const isFree = (x, y) => x > 4 && y > 4 && x < width - 4 && y < height - 4
      && !rest.names.some((other) => touch({ x, y, w: 0, h: 0 }, other, 2 * unit))
      && !rest.walls.some((wall) => wall.of !== key && touch({ x, y, w: 0, h: 0 }, wall, GRAB * unit));
    const handleAt = (x, y) => {
      const { along, long, room } = wayOf(key, x, y);
      const way = Math.min(long, room) + 1;
      return { x, y, dx: along[0] * way, dy: along[1] * way };
    };
    for (const wall of rest.walls.filter((other) => other.of === key && !other.isCourt)) {
      for (const share of [0.12, 0.2, 0.3, 0.4, 0.5, 0.6]) {
        const at = wall.way > 0 ? share : 1 - share;
        const [x, y] = wall.isUpright ? [wall.x + wall.w / 2, wall.y + at * wall.h] : [wall.x + at * wall.w, wall.y + wall.h / 2];
        if (isFree(x, y)) return handleAt(x, y);
      }
    }
    const [[left, top, , , , bottom]] = quadsOf(name);
    return handleAt(left + 6 * unit, (top + bottom) / 2);
  }
}

/** A title that got larger where it stands. */
function grown(name, factor) {
  if (factor === 1) return name;
  const middle = name.y + name.h / 2;
  return {
    ...name, size: name.size * factor,
    words: name.words.map((word) => ({ ...word, x: name.x + (word.x - name.x) * factor, y: middle + (word.y - middle) * factor })),
  };
}

/** A title whose paint has faded up to `share` of its width. */
function bleached(name, share) {
  const edge = name.x + clamp(share) * name.w;
  return {
    ...name, words: name.words.map((word) => (
      { ...word, color: mix(name.color, INK.past, clamp((edge - word.x) / (emOf(word.text) * name.size))) })),
  };
}

/** The ink of every line, as `[x1, y1, x2, y2, x3, y3, x4, y4]`. */
function quadsOf({ words: all, size }) {
  const rows = Map.groupBy(all, (word) => word.row);
  return [...rows.values()].map((row) => {
    const ink = inkOf(row.map((word) => word.text).join(' '));
    const [{ x, y }] = row;
    const [left, right, top, bottom] = [x + ink.left * size, x + ink.right * size, y + ink.top * size * TALL, y + ink.bottom * size * TALL];
    return [left, top, right, top, right, bottom, left, bottom];
  });
}
