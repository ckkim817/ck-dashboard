// World 4, 물꼬. Terraced paddies seen from the sky. Water reaches a lower paddy only when the upper one is full, and every
// criterion is one step of a paddy. Lifting a gate lets the water run on.

import '@fontsource/gowun-dodum';

import { cubicBezier } from 'motion';

import { around, freedBy, isPast } from '../../model/state.mjs';
import { mix } from '../color.mjs';
import { clamp, createClock, createPainter, createPull, lerp, onDrag } from '../motion.mjs';
import { after, cameraTo, moved, part, STILL } from './camera.mjs';
import { openScene, words as said } from './open.mjs';
import { restScene, sluicesOf } from './rest.mjs';
import { createStage } from './stage.mjs';
import { createTerrain } from './terrain.mjs';
import { emOf, FACE, INK, reachOf } from './type.mjs';
import { createFlood, createFlow } from './water.mjs';
import './paddy.css';

export const colors = { ground: INK.soil[3], ink: INK.ink };
export const faces = [`100px "${FACE}"`];
export const words = said;

const LIFT = 40; // px from shut to open
const JAM = 0.3; // so far the gates of a cycle give way
const DIM = 0.35;
const TIDE = { px: 6, ms: 3200 };
const CLOSER = { scale: 1.6, turn: (5 * Math.PI) / 180 };
const OPEN = { duration: 0.7, ease: cubicBezier(0.6, 0, 0.2, 1) };
const TURN = { duration: 0.44, ease: cubicBezier(0.7, 0, 0.2, 1) };
const TRACE = { duration: 0.26, ease: cubicBezier(0.2, 0.8, 0.2, 1) };
const DRAIN = 0.7; // s

export function mount(root, { model, reduced, emit, meant, open = null, from = 0 }) {
  const box = Object.assign(document.createElement('div'), { className: 'paddy' });
  root.append(box);
  const stage = createStage(box);
  const over = new AbortController();
  const clock = createClock();
  let [high, close, rest] = [null, null, null]; // the land from above and from close by, and everything that lies on it
  let opened = null; // { key, scene }
  let traced = null;
  let tide = 0;

  function lay(width, height) {
    high = createTerrain(width, height);
    close = createTerrain(width, height, { close: true });
    stage.resize(width, height);
    rest = restScene(model, high);
  }
  const show = (key, first) => { opened = key ? { key, scene: openScene(model, key, first, close) } : null; };
  lay(innerWidth, innerHeight);
  show(open, from);
  const sceneNow = () => opened?.scene ?? rest;
  const namesNow = () => (opened ? opened.scene.names : [...rest.names, ...rest.floats]);

  // ---- the camera, and names that travel from one scene to the next
  const painter = createPainter(paint);
  const change = createPull(painter.ask, 1);
  let motion = OPEN;
  let camera = STILL;
  let shown = null; // { scene, camera, water, sun, names }: what is seen, the names as they stand on the screen
  let before = null; // the same, of what is being left
  function turnTo(next, move = STILL) {
    before = shown;
    [camera, motion] = [move, next];
    change.hold(0);
    if (!reduced) return change.go(1, { duration: next.duration, ease: 'linear' }).then(() => { if (change.value === 1) before = null; });
    change.hold(1);
    before = null;
    return Promise.resolve();
  }
  /** Goes down to a paddy, up again, or along to another one. The name of `key` leads the way. */
  function cameraFor(key, wasOpen) {
    const [old, next] = [shown.names.get(key), namesNow().find((name) => name.id === key)];
    const isDeeper = Boolean(opened) && !wasOpen;
    const zoom = Boolean(opened) === wasOpen ? {} : isDeeper ? CLOSER : { scale: 1 / CLOSER.scale, turn: -CLOSER.turn };
    const middle = [high.width / 2, high.height / 2];
    return cameraTo(old && next ? old.letters[0] : middle, old && next ? next.letters[0] : middle, zoom);
  }

  /** Calls up the name of something finished that found no place on the lake. Answers whether anything has moved. */
  function float(key) {
    const isFolded = key && isPast(model.get(key)) && !rest.float(null).some((name) => name.id === key);
    const floats = rest.float(isFolded ? key : null);
    const idsOf = (names) => names.map((name) => name.id).join();
    if (idsOf(floats) === idsOf(rest.floats)) return false;
    rest.floats = floats;
    return true;
  }

  // ---- what is asked about
  const NOTHING = { fades: new Map(), rest: 1, glows: new Map() };
  let [was, will] = [NOTHING, NOTHING];
  const look = createPull(painter.ask, 1);
  const fadeOf = (key) => lerp(was.fades.get(key) ?? was.rest, will.fades.get(key) ?? will.rest, TRACE.ease(look.value));
  function glowOf(key) {
    const t = TRACE.ease(look.value);
    const [a, b] = [was.glows.get(key), will.glows.get(key)];
    if (b) return { bund: lerp(a?.bund ?? 0, b.bund, t), stream: b.stream ? t : 0, soft: b.soft };
    return a && { ...a, bund: a.bund * (1 - t), stream: 0 };
  }
  function lookFor(key) {
    if (!key) return NOTHING;
    const { hard, soft } = around(model, key);
    const { upstream, downstream } = model.get(key);
    const glows = new Map([
      ...[...downstream].map((other) => [other, { bund: 1 }]),
      ...[...soft].map((other) => [other, { bund: 1, soft: true }]),
      ...[key, ...upstream].filter((other) => !isPast(model.get(other))).map((other) => [other, { bund: 0, stream: true }]),
    ]);
    return { fades: new Map([...hard].map((other) => [other, 1])), rest: DIM, glows };
  }
  function lookAt(next) {
    was = will;
    will = next;
    look.hold(0);
    if (!reduced) return look.go(1, { duration: TRACE.duration, ease: 'linear' });
    look.hold(1);
    return Promise.resolve();
  }

  // ---- the hand
  let hand = null; // { key, freed, flood, isStuck, hurry }
  const lift = createPull((amount) => {
    if (hand && !hand.isStuck) {
      if (reduced) flow.hold(hand.flood.seconds * amount);
      else flow.chase(hand.flood.seconds * amount, hand.hurry);
    }
    painter.ask();
  });
  const flow = createFlow(painter.ask);
  function take(key) {
    if (hand?.key === key) return;
    const isStuck = model.get(key).state === 'cycle';
    const freed = isStuck ? [] : freedBy(model, key);
    lift.hold(0);
    flow.hold(0);
    hand = { key, isStuck, freed, flood: isStuck ? null : createFlood(rest, key, freed), hurry: 1 };
  }
  const raise = (amount) => lift.hold(hand.isStuck ? Math.min(JAM, amount * 0.5) : clamp(amount));
  async function letGo() {
    const mine = hand;
    if (!mine) return;
    if (reduced) {
      lift.hold(0);
      flow.hold(0);
    } else {
      // The gate falls, and the water needs a little longer to drain away.
      const drained = flow.drain(DRAIN);
      hand = { ...mine, isStuck: true, isDraining: true };
      await Promise.all([lift.go(0, { duration: 0.18, ease: [0.5, 0, 1, 1] }), drained]);
    }
    if (lift.value === 0 && flow.value === 0) hand = null;
    painter.ask();
  }
  onDrag(box, (event) => {
    const key = meant(event);
    if (!key || opened || isPast(model.get(key))) return null;
    const begin = hand?.key === key ? lift.value : 0;
    const [x, y] = high.uphill;
    return {
      move(dx, dy) {
        if (hand?.key === key && hand.isDraining) hand = { ...hand, isDraining: false, isStuck: model.get(key).state === 'cycle' };
        take(key);
        emit('rehearse', key);
        raise(begin + (dx * x + dy * y) / (LIFT * high.unit));
      },
      end: () => letGo().then(() => { if (!hand) emit('rehearse', null); }),
    };
  }, { signal: over.signal });

  // ---- drawing
  /** Every name with its place: in the scene it belongs to, or on its way from one to the other. */
  function namesAt(scene, e, back) {
    const goal = namesNow().map((name) => ({ ...name, fade: name.fade * fadeOf(name.key ?? name.id), home: scene }));
    if (!before) return goal;
    const home = part(camera, -1);
    const kept = new Set(goal.map((name) => name.id));
    const isNew = before.scene !== scene;
    return [
      ...before.own.filter((name) => isNew && !kept.has(name.id)),
      ...goal.map((name) => {
        const old = before.names.get(name.id);
        if (!old || old.letters.length !== name.letters.length) return isNew ? name : { ...name, fade: name.fade * e };
        if (old.letters === name.letters && !isNew) return { ...name, fade: lerp(old.fade, name.fade, e) };
        const dip = isNew && camera === STILL && old.letters !== name.letters ? 1 - 0.7 * Math.sin(Math.PI * e) : 1; // paddies change places
        return {
          ...name, home: null, letters: travel(old, name, e, back, home), fade: dip * lerp(old.fade, name.fade, e),
          color: mix(old.color, name.color, e),
        };
      }),
    ];
  }
  function paint() {
    const scene = sceneNow();
    const e = before ? motion.ease(change.value) : 1;
    const [back, fore] = before ? [part(camera, e), part(camera, e - 1)] : [null, null];
    const isNew = before && before.scene !== scene;
    const come = isNew ? clamp((e - 0.12) / 0.5) : 1;
    stage.moving = Boolean(isNew);
    stage.keep([scene, ...(isNew ? [before.scene] : [])]);

    const ground = stage.ground(scene);
    ground.place(fore, [come, come, isNew ? clamp((e - 0.35) / 0.65) : 1]);
    ground.shine(glowOf);
    const way = lift.value * LIFT * high.unit;
    ground.lift(hand?.key, way ? [high.uphill[0] * way, high.uphill[1] * way] : null, (to) => hand?.freed.includes(to));
    const left = isNew && (before.camera ? after(before.camera, back) : back);
    if (isNew) stage.ground(before.scene).place(left, [1, 1 - come, clamp(1 - e / 0.45)]);

    const sun = isNew ? before.sun.map((value, index) => lerp(value, scene.sun[index], e)) : scene.sun;
    const water = waterOf(scene);
    const layers = [{ camera: fore, fade: come, ...water }];
    if (isNew) layers.unshift({ camera: left, fade: 1 - come, ...before.water });
    stage.water(layers, { sun, drift: [(sun[0] - high.width * 0.245) * 0.6, (sun[1] - high.height * 0.3) * 0.6] });

    const names = namesAt(scene, e, back);
    stage.names(names);
    shown = {
      scene, sun, water, camera: fore, own: names.filter((name) => name.home === scene),
      names: new Map(names.map((name) => [name.id, name.home === scene && fore ? standing(name, fore) : name])),
    };
  }

  /** Still water, the front that somebody works on, and whatever the hand has let run. */
  function waterOf(scene) {
    const isRunning = scene === rest && hand?.flood && (flow.value > 0 || lift.value > 0);
    const shape = new Path2D(scene.water);
    for (const { key, left, u, v0, v1 } of scene.fronts) {
      if (!(isRunning && key === hand.key)) shape.addPath(new Path2D(scene.terrain.cell(left, u + tide * high.unit, v0, v1)));
    }
    if (isRunning) for (const d of hand.flood.shapes(flow.value)) shape.addPath(new Path2D(d));
    return { shape, soaked: isRunning ? hand.flood.soaked(flow.value) : [] };
  }
  paint();

  return {
    trace(key) {
      if (key === traced) return Promise.resolve();
      traced = key;
      const looking = lookAt(lookFor(key));
      return !opened && float(key) ? turnTo(TURN) : looking;
    },
    rehearse(key, amount) {
      if (key === null) return letGo();
      take(key);
      raise(amount);
      return Promise.resolve();
    },
    inspect(key, first = 0) {
      const wasOpen = Boolean(opened);
      const lead = key ?? opened.key;
      const isPaging = key && opened?.key === key;
      traced = null;
      [was, will] = [NOTHING, NOTHING];
      float(null);
      show(key, first);
      return isPaging ? turnTo(TURN) : turnTo(OPEN, cameraFor(lead, wasOpen));
    },
    page: () => opened?.scene.page ?? null,
    async update(next, start = 0) {
      const finished = next.issues.find((issue) => issue.state === 'done' && model.get(issue.key) && !isPast(model.get(issue.key)));
      const following = restScene(next, high);
      if (finished && !opened && !reduced && model.get(finished.key).state !== 'cycle') {
        take(finished.key);
        hand.hurry = Math.max(1, hand.flood.seconds / 0.4);
        await lift.go(1, { duration: 0.42, ease: [0.3, 0, 0.6, 1] });
        flow.hold(hand.flood.seconds);
        await new Promise((resolve) => { setTimeout(resolve, 40); });
      }
      [model, rest] = [next, following];
      traced = null;
      [was, will] = [NOTHING, NOTHING];
      if (opened) show(model.get(opened.key) ? opened.key : null, start);
      hand = null;
      const turned = turnTo(TURN);
      lift.hold(0);
      flow.hold(0);
      await turned;
    },
    tick(ms) {
      tide = TIDE.px * Math.sin((clock(ms) / TIDE.ms) * 2 * Math.PI);
      painter.ask();
    },
    resize(width, height) {
      lay(width, height);
      if (opened) show(opened.key, opened.scene.page.from);
      [was, will] = [NOTHING, lookFor(traced)];
      look.hold(1);
      before = null;
      change.hold(1);
      painter.ask();
      return Promise.resolve();
    },
    describe() {
      const now = hand && !hand.isStuck && lift.value >= 1 ? model.after(hand.key) : model;
      const names = new Map(namesNow().filter((name) => name.key).map((name) => [name.key, name]));
      return now.issues.map(({ key, state, unknown }) => {
        const name = names.get(key);
        return {
          key, state, unknown,
          shown: name ? 'title' : 'folded',
          px: name?.letters[0][3] ?? 0,
          quads: name ? quadsOf(name) : [],
          ...(name && !opened && !isPast(model.get(key)) ? { handle: handleOf(key, name) } : {}),
        };
      });
    },
    edges: () => sluicesOf(rest),
    destroy() {
      over.abort();
      painter.stop();
      for (const value of [change, look, lift, flow]) value.destroy();
      stage.destroy();
      box.remove();
    },
  };

  /** A gate that waits for this paddy, or else its own inlet, or its name. From there it goes uphill. */
  function handleOf(key, name) {
    const [x, y] = high.uphill;
    const field = rest.fields.get(key);
    const isSeen = ([left, top]) => left > 4 && top > 4 && left < high.width - 4 && top < high.height - 4;
    const gate = rest.gates.find((other) => other.of === key && isSeen(other.at));
    const inlet = field.inlet ? high.bundAt(field.inlet, field.v0 + 16 * high.unit) : null;
    const [left, top] = gate?.at ?? inlet ?? middleOf(name);
    const way = LIFT * high.unit + 1;
    return { x: left, y: top, dx: x * way, dy: y * way };
  }
}

const middleOf = ({ letters }) => {
  const [x, y, , size] = letters[Math.floor(letters.length / 2)];
  return [x, y - 0.35 * size];
};

/** A name as it stands on the screen while the camera moves. */
const standing = (name, camera) => ({
  ...name, letters: name.letters.map(([x, y, angle, size]) => [...moved(camera, [x, y]), angle + camera.turn, size * camera.scale]),
});

/**
 * Letters that ride on the land while the camera moves, and drift to their new place on it. Lines that become one go aside
 * before they go up, and the other way round, so that they do not run through each other.
 */
function travel(from, to, e, back, home) {
  const [early, late] = [1 - (1 - e) ** 2.4, e ** 2.4];
  const [across, along] = from.rows > to.rows ? [early, late] : from.rows < to.rows ? [late, early] : [e, e];
  return to.letters.map(([x, y, angle, size], index) => {
    const [x0, y0, angle0, size0] = from.letters[index];
    const [x1, y1] = moved(home, [x, y]);
    return [...moved(back, [lerp(x0, x1, across), lerp(y0, y1, along)]), lerp(angle0, angle, e), size0 * (size / size0) ** e];
  });
}

/** One quad for every letter, because the line is bent. */
function quadsOf({ chars, letters }) {
  const { above, below } = reachOf(chars.join(''));
  return letters.map(([x, y, angle, size], index) => {
    const half = (Math.min(0.92, emOf(chars[index])) * size) / 2;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    return [[-half, -above * size], [half, -above * size], [half, below * size], [-half, below * size]]
      .flatMap(([dx, dy]) => [x + dx * cos - dy * sin, y + dx * sin + dy * cos]);
  });
}
