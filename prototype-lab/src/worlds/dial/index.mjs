// World 3, 합. A huge dial on ultramarine. Every title is cut along a seam: the two pieces are out of line while something is
// waited for, and the seam is a zip that is closed as far as the criteria are met. Pulling a zip shut lets the others fall into
// line, and turning the empty dial brings up the past.

import '@fontsource/orbit';

import { gsap } from 'gsap';
import { Draggable } from 'gsap/Draggable';
import { InertiaPlugin } from 'gsap/InertiaPlugin';
import { cubicBezier } from 'motion';

import { around, freedBy, isPast } from '../../model/state.mjs';
import { mix } from '../color.mjs';
import { clamp, createClock, createPainter, createPull, lerp, settleIn } from '../motion.mjs';
import { between, closedOf } from './letters.mjs';
import { openPage } from './page.mjs';
import { createPicture, settled } from './picture.mjs';
import { layOut } from './rings.mjs';
import { createStage, idOf } from './stage.mjs';
import { CUT, FACE, INK } from './type.mjs';
import './dial.css';

gsap.registerPlugin(Draggable, InertiaPlugin);

export const colors = { ground: INK.ground, ink: INK.ink };
export const faces = [`100px "${FACE}"`];
/** The rings turn under the hand, so a title that has answered stays meant until the hand has really gone on. */
export const stick = 90; // px

const OPEN = { duration: 0.56, ease: cubicBezier(0.7, 0, 0.2, 1) };
const TURN = { duration: 0.44, ease: cubicBezier(0.7, 0, 0.2, 1) };
const TRACE = { duration: 0.64, ease: cubicBezier(0.2, 0.75, 0.15, 1) };
const TAKE = { duration: 0.18, ease: cubicBezier(0.2, 0.8, 0.2, 1) }; // the dial comes back to the hand
const DIM = 0.35;
const BEAT = { ms: 125, steps: 7, size: 0.0011 }; // the hand moves on in steps, eight times a second, and falls back
const RELEASE = 0.92; // a zip that has clicked stays shut until the hand is back here
const LOCK = (2 * Math.PI) / 180; // so far a circle turns before it jams
const DEGREES = 180 / Math.PI;

export function mount(root, { model, reduced, emit, open = null, from = 0, meant }) {
  const stage = createStage(root);
  const pin = Object.assign(document.createElement('i'), { className: 'pin' }); // the centre that the hand turns around
  root.append(pin);

  const clock = createClock();
  let dial;
  let picture;
  let opened = null; // { key, items, page }
  let beat = 0;
  const bezel = { turn: 0 }; // how far the hand has turned the past

  function lay(width, height) {
    dial = layOut(model, width, height);
    picture = createPicture(dial, model);
    stage.resize(width, height);
    gsap.killTweensOf(bezel);
    bezel.turn = 0;
  }
  const show = (key, first) => { opened = key ? { key, ...openPage(model, key, first, dial) } : null; };
  lay(innerWidth, innerHeight);
  show(open, from);

  // ---- what is asked about: how far every ring has turned for it, and how strong every title is
  const NOTHING = { turns: new Map(), fades: new Map(), rest: [1, 1] };
  let traced = null;
  let isTurnedBack = false; // the hand has taken the dial back from what it was turned to
  let [was, will, easeOfLook] = [NOTHING, NOTHING, TRACE.ease];
  const painter = createPainter(paint);
  const look = createPull(painter.ask, 1);
  const lookNow = () => {
    const t = easeOfLook(look.value);
    if (t >= 1) return will;
    const [turns, fades] = [new Map(), new Map()];
    for (const place of new Set([...was.turns.keys(), ...will.turns.keys()])) {
      turns.set(place, lerp(was.turns.get(place) ?? 0, will.turns.get(place) ?? 0, t));
    }
    for (const key of new Set([...was.fades.keys(), ...will.fades.keys()])) {
      const [a, b] = [was.fades.get(key) ?? was.rest, will.fades.get(key) ?? will.rest];
      fades.set(key, [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
    }
    return { turns, fades, rest: [lerp(was.rest[0], will.rest[0], t), lerp(was.rest[1], will.rest[1], t)] };
  };
  function lookAt(next, { duration, ease }) {
    was = lookNow();
    will = next;
    easeOfLook = ease;
    look.hold(0);
    if (!reduced) return look.go(1, { duration, ease: 'linear' });
    look.hold(1);
    return Promise.resolve();
  }
  /** The title and everything before and behind it come to twelve o'clock, one above the other, and nothing that is related leaves. */
  function lookFor(key) {
    if (!key) return NOTHING;
    const { hard, soft } = around(model, key);
    const fades = new Map([...[...hard].map((other) => [other, [1, 1]]), ...[...soft].map((other) => [other, [1, DIM]])]);
    const turns = new Map();
    const spanOf = (lines) => [Math.min(...lines.map((line) => line.at - line.half)), Math.max(...lines.map((line) => line.at + line.half))];
    for (const ring of opened ? [] : dial.rings) {
      const lines = ring.leader === ring ? ring.lines.filter((line) => hard.has(line.key)) : [];
      if (!lines.length) continue;
      const [from, to] = spanOf(lines);
      const [first, last] = spanOf(ring.lines.filter((line) => hard.has(line.key) || soft.has(line.key)));
      turns.set(ring, clamp(-(from + to) / 2, -ring.limit - first, ring.limit - last));
    }
    return { turns, fades, rest: [DIM, DIM] };
  }

  // ---- the hand
  let hand = null; // { key, freed, clicked, reach }: the zip that is being pulled
  let locked = null; // { circle }: a circle that somebody tries to turn
  const pull = createPull((amount) => {
    if (hand && amount >= 1 && !hand.clicked) click(true);
    if (hand?.clicked && amount < RELEASE) click(false);
    painter.ask();
  });
  const pop = createPull(painter.ask);
  const sway = createPull(painter.ask); // the other rings feel it when the past is turned
  function click(shut) {
    hand.clicked = shut;
    if (reduced) pop.hold(shut ? 1 : 0);
    else pop.go(shut ? 1 : 0, { ...settleIn(0.2), delay: shut ? 0.034 : 0 }); // two frames of nothing: the catch
  }
  const titleOf = (key) => dial.titles.find((title) => title.key === key);
  function take(key) {
    if (hand?.key === key || locked?.key === key) return;
    const title = titleOf(key);
    pull.hold(0);
    pop.hold(0);
    locked = title.circle && { key, circle: title.circle };
    hand = title.circle ? null : { key, clicked: false, freed: freedBy(model, key) };
    if (!will.turns.size) return;
    isTurnedBack = true;
    lookAt({ ...will, turns: new Map() }, TAKE);
  }
  async function letGo() {
    if (reduced) pull.hold(0);
    else await pull.go(0, settleIn(0.5));
    if (pull.value === 0) hand = locked = null;
    painter.ask();
  }

  /** The place where the zip can be taken: the line of a title nearest to the hand, or the one that is closed the least. */
  function seamOf(title, point = null) {
    const lines = title.lines.filter((line) => closedOf(line, 0) < 1);
    const near = (line) => Math.abs(Math.hypot(point[0] - line.centre[0], point[1] - line.centre[1]) - line.r);
    const line = point ? lines.toSorted((a, b) => near(a) - near(b))[0] : lines[0];
    const seam = line ?? title.lines.at(-1);
    return { line: seam, angle: 2 * seam.half * Math.max(0.2, 1 - closedOf(seam, 0)) };
  }

  let grip = null; // what the hand has got: { key, angle, begin } of a zip, or the past, perhaps caught while it was turning: { isCaught }
  const [turning] = Draggable.create(pin, {
    type: 'rotation', trigger: stage.element, cursor: 'default', activeCursor: 'default', minimumMovement: 3, allowContextMenu: true,
    onPressInit() {
      const event = this.pointerEvent;
      const key = meant(event);
      const issue = key && model.get(key);
      const title = issue && !isPast(issue) && titleOf(key);
      const { centre } = title ? title.lines[0] : dial;
      Object.assign(pin.style, { left: `${centre[0]}px`, top: `${centre[1]}px` });
      grip = title
        ? { key, angle: seamOf(title, [event.clientX, event.clientY]).angle, begin: (hand ?? locked)?.key === key ? pull.value : 0 }
        : { isCaught: gsap.isTweening(bezel) };
      if (!title) gsap.killTweensOf(bezel);
      gsap.set(pin, { rotation: title ? 0 : bezel.turn * DEGREES });
    },
    onDragStart() {
      grip.isCaught = false;
      if (grip.key) {
        take(grip.key);
        emit('rehearse', grip.key);
      }
    },
    onDrag() {
      const angle = this.rotation / DEGREES;
      if (!grip.key) turnBezel(angle);
      else if (locked) pull.hold(clamp(angle / LOCK / 3)); // it gives way a little less with every degree
      else pull.hold(clamp(grip.begin + angle / grip.angle));
      painter.now();
    },
    onRelease() {
      if (grip.isCaught) runOut(0); // and let go again without a drag
    },
    onDragEnd() {
      if (grip.key) letGo().then(() => { if (!hand && !locked) emit('rehearse', null); });
      else runOut(InertiaPlugin.getVelocity(pin, 'rotation') / DEGREES);
    },
  });
  InertiaPlugin.track(pin, 'rotation');
  /** Let go, the past runs on with the speed of the hand and stops where it began, or where another name can be read. */
  function runOut(velocity) {
    const stops = [0, ...dial.titles.filter(({ lines: [line], ring }) => ring?.kind === 'past' && line.at > ring.limit)
      .map(({ lines: [line] }) => -line.at)];
    if (reduced) {
      bezel.turn = gsap.utils.snap(stops, bezel.turn);
      sway.hold(0);
      painter.ask();
      return;
    }
    sway.go(0, settleIn(0.6));
    emit('turn', new Promise((resolve) => {
      gsap.to(bezel, {
        inertia: { duration: { min: 0.3, max: 1.6, overshoot: 0 }, turn: { velocity, end: stops } },
        onUpdate: painter.ask, onComplete: resolve, onInterrupt: resolve,
      });
    }));
  }
  /** Beyond the first and the last name there is nothing, so the dial gives way less and less. */
  function turnBezel(angle) {
    const last = Math.min(0, ...dial.titles.filter(({ ring }) => ring?.kind === 'past')
      .map(({ lines: [line], ring }) => (line.at > ring.limit ? -line.at : 0)));
    const beyond = angle > 0 ? angle : Math.min(0, angle - last);
    bezel.turn = angle - beyond * 0.7;
    sway.hold(clamp(beyond * 0.04 + (angle - beyond) * 0.02, -0.03, 0.03));
    painter.ask();
  }

  // ---- drawing
  const turnsNow = ({ turns }) => (place) => {
    const turn = turns.get(place) ?? 0;
    if (!place) return 0;
    if (place === locked?.circle) return turn + LOCK * Math.sin((pull.value * Math.PI) / 2);
    if (place.kind === 'past') return turn + bezel.turn;
    return place.kind ? turn + sway.value : turn;
  };
  function itemsNow(alive = true) {
    const now = lookNow();
    const fadeOf = (key) => now.fades.get(key) ?? now.rest;
    if (!opened) {
      return picture.items({ turnOf: turnsNow(now), fadeOf, beat: alive ? beat : 0, hand: hand && { ...hand, amount: pull.value, pop: pop.value } });
    }
    if (now === NOTHING) return opened.items;
    return opened.items.map((item) => (item.key ? { ...item, fade: fadeOf(item.key)[0], inner: fadeOf(item.key)[1] } : item));
  }

  // ---- from one picture to the next
  let shown = [];
  let before = null; // { items, heart }: the picture that is being left, and the point where the screen opens
  let motion = OPEN;
  const change = createPull(painter.ask, 1);
  function turnTo(next, heart = null) {
    before = { items: new Map(shown.map((item) => [idOf(item), item])), heart };
    motion = next;
    [was, will] = [NOTHING, NOTHING];
    look.hold(1);
    change.hold(0);
    if (!reduced) return change.go(1, { duration: next.duration, ease: 'linear' });
    change.hold(1);
    return Promise.resolve();
  }
  function paint() {
    const goal = itemsNow();
    shown = change.value < 1 ? blend(before, goal, change.value, motion, dial.height) : goal;
    stage.moving = change.value < 1 || look.value < 1 || (turning.isDragging && !grip.key) || gsap.isTweening(bezel);
    stage.draw(shown, dial.unit);
  }
  paint();
  turning.enabled(!opened);

  const middleOf = (key) => {
    const title = titleOf(key);
    if (!title) return null;
    const { centre, r, at } = title.lines[0];
    return [centre[0] + Math.sin(at) * r, centre[1] - Math.cos(at) * r];
  };

  return {
    trace(key) {
      if (key === traced && !isTurnedBack) return Promise.resolve();
      traced = key;
      isTurnedBack = false;
      return lookAt(lookFor(key), TRACE);
    },
    rehearse(key, amount) {
      if (key === null) return letGo();
      take(key);
      pull.hold(clamp(amount));
      return Promise.resolve();
    },
    inspect(key, first = 0) {
      const paging = key && opened?.key === key;
      const heart = paging ? null : middleOf(key ?? opened.key);
      traced = null;
      show(key, first);
      turning.enabled(!key);
      return turnTo(paging ? TURN : OPEN, heart);
    },
    page: () => opened?.page ?? null,
    async update(next, start = 0) {
      const finished = next.issues.find((issue) => issue.state === 'done' && model.get(issue.key) && !isPast(model.get(issue.key)));
      if (finished && !opened && !reduced && !titleOf(finished.key).circle) {
        take(finished.key);
        await pull.go(1, { duration: 0.46, ease: [0.5, 0, 0.75, 1] });
        await new Promise((resolve) => { setTimeout(resolve, 90); });
      }
      model = next;
      traced = null;
      lay(dial.width, dial.height);
      if (opened) show(model.get(opened.key) ? opened.key : null, start);
      const turned = turnTo(TURN);
      hand = locked = null;
      pull.hold(0);
      pop.hold(0);
      await turned;
    },
    tick(ms) {
      const step = Math.floor(clock(ms) / BEAT.ms) % BEAT.steps;
      const next = (step - (BEAT.steps - 1) / 2) * BEAT.size;
      if (next === beat) return;
      beat = next;
      painter.ask();
    },
    resize(width, height) {
      lay(width, height);
      if (opened) show(opened.key, opened.page.from);
      [was, will] = [NOTHING, traced ? lookFor(traced) : NOTHING];
      look.hold(1);
      change.hold(1);
      painter.ask();
      return Promise.resolve();
    },
    describe() {
      const now = hand?.clicked ? model.after(hand.key) : model;
      const items = new Map((opened ? opened.items : picture.items({
        turnOf: (place) => (place?.kind === 'past' ? bezel.turn : 0) + (will.turns.get(place) ?? 0),
        fadeOf: () => [1, 1], beat: 0, hand: hand && { ...hand, amount: pull.value, pop: pop.value },
      })).map((item) => [item.id, settled(item)]));
      return now.issues.map(({ key, state, unknown }) => {
        const item = items.get(key);
        const title = !opened && item && !isPast(model.get(key)) && titleOf(key);
        return {
          key, state, unknown,
          shown: item ? 'title' : 'folded',
          px: item?.size ?? 0,
          quads: item ? quadsOf(item, dial.reach, title ? title.lines : opened ? [] : titleOf(key).lines) : [],
          ...(title ? { handle: handleOf(title) } : {}),
        };
      });
    },
    edges: () => picture.slips(),
    destroy() {
      painter.stop();
      turning.vars.onDragEnd = null; // in the middle of a drag it would be called now
      turning.kill();
      InertiaPlugin.untrack(pin);
      gsap.killTweensOf([pin, bezel]);
      for (const value of [look, pull, pop, sway, change]) value.destroy();
      stage.destroy();
      pin.remove();
    },
  };

  /** From the open end of the zip along the ring to the end of the title. */
  function handleOf(title) {
    const { line, angle } = seamOf(title);
    const at = line.at + line.half - angle + 8 / line.r;
    const point = (to) => [line.centre[0] + Math.sin(to) * line.r, line.centre[1] - Math.cos(to) * line.r];
    const [[x, y], [endX, endY]] = [point(at), point(at + (title.circle ? LOCK * 3 : angle) + 2 / line.r)];
    return { x, y, dx: endX - x, dy: endY - y };
  }
}

/** One quad for every letter, because the line is bent. */
function quadsOf({ letters }, { out, in: inside }) {
  return letters.map(([ux, uy, ua, lx, ly, la, size]) => {
    const half = 0.4 * size;
    const corner = (x, y, angle, dx, dy) => [x + dx * Math.cos(angle) - dy * Math.sin(angle), y + dx * Math.sin(angle) + dy * Math.cos(angle)];
    const [top, bottom] = [-(CUT + out) * size, (inside - CUT) * size];
    return [
      ...corner(ux, uy, ua, -half, top), ...corner(ux, uy, ua, half, top),
      ...corner(lx, ly, la, half, bottom), ...corner(lx, ly, la, -half, bottom),
    ];
  });
}

/**
 * The picture between two pictures. A title that is in both travels letter by letter. The others are pushed away from the point
 * where the screen opens, and come back from there. Small print appears from the middle, one line after the other.
 */
function blend({ items: before, heart }, goal, t, { duration, ease }, height) {
  const all = ease(t);
  const away = (item, amount) => {
    if (!heart || !item.letters) return null;
    const [x, y] = middleOfLetters(settled({ ...item, push: null }).letters);
    const [dx, dy] = [(x - heart[0]) * 0.6, y - heart[1] || -1];
    const length = Math.hypot(dx, dy) || 1;
    return [(dx / length) * height * 0.7 * amount, (dy / length) * height * 0.7 * amount];
  };
  const faded = (item, amount) => ({ ...item, fade: (item.fade ?? 1) * amount, ...(item.inner === undefined ? {} : { inner: item.inner * amount }) });
  const after = (late) => ease(clamp((t - late / duration) / Math.max(0.2, 1 - late / duration)));
  const items = goal.map((item) => {
    const old = before.get(idOf(item));
    if (old && item.kind === 'text') {
      const isSame = old.letters === item.letters && old.centre === item.centre;
      const [start, end] = isSame ? [old, item] : [settled(old), settled(item)];
      return {
        ...end, letters: between(start.letters, end.letters, all), turn: lerp(start.turn ?? 0, end.turn ?? 0, all),
        color: mix(old.color, item.color, all),
        fade: lerp(old.fade ?? 1, item.fade ?? 1, all), inner: lerp(old.inner ?? old.fade ?? 1, item.inner ?? item.fade ?? 1, all), push: null,
      };
    }
    if (old) return item;
    if (item.key && heart) return { ...faded(item, all), push: away(item, 1 - all) };
    return faded(item, item.late === undefined ? all : after(item.late * 1.6));
  });
  const kept = new Set(goal.map(idOf));
  for (const [id, item] of before) {
    if (kept.has(id)) continue;
    if (item.key && heart) items.push({ ...faded(item, 1 - all), push: away(item, all) });
    else if (t < 0.5) items.push(faded(item, 1 - ease(t * 2)));
  }
  return items;
}

function middleOfLetters(letters) {
  const sum = letters.reduce(([x, y], [ux, uy]) => [x + ux, y + uy], [0, 0]);
  return [sum[0] / letters.length, sum[1] / letters.length];
}
