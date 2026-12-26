// World 1, 문장. The roadmap is one Korean paragraph, and its syntax is the dependency: "A가 끝나면 B가 열린다". Pulling a title to
// the right moves its tense on, and the paragraph says what would follow.

import '@fontsource-variable/hahmlet';

import { gsap } from 'gsap';
import { Draggable } from 'gsap/Draggable';
import { Flip } from 'gsap/Flip';
import { InertiaPlugin } from 'gsap/InertiaPlugin';
import { SplitText } from 'gsap/SplitText';

import { around, freedBy, isPast, upcoming } from '../../model/state.mjs';
import { clamp, createClock, lerp } from '../motion.mjs';
import { softly } from './grammar.mjs';
import { FACE, INK, LOOKS, measure, spaced } from './look.mjs';
import { createSheet } from './sheet.mjs';
import { createWord } from './word.mjs';
import './sentence.css';

gsap.registerPlugin(Draggable, Flip, InertiaPlugin, SplitText);

export const colors = { ground: INK.ground, ink: INK.ink };
export const faces = [`330 60px "${FACE}"`];
/** Every syllable the sentences are made of. */
export const words = '가것고곱과그금기까끝나남났네넷는다더덟데됐두둘든람래렇렸로른를리린마만면모무문물번부사살서섯세셋수순쉰스시아않았야없엇었에여열였영예와운은을이인일있작잡장적전정제지직째참터필하한할했홉흔히';

const PULL = 220; // px of the hand from now to finished
const JAM = 0.3; // so far a cycle gives way
const DIM = 0.25; // what is left of a word nobody asked for
const DRIFT = { em: 0.12, rim: 0.22, ms: 6000 }; // `rim`: no closer to the end of a title than its first stroke, or there would be no ink
const REFLOW = { duration: 0.42, ease: 'power3.inOut' };
const RETURN = 0.52;

export function mount(root, { model, reduced, emit, meant, open = null, from = 0 }) {
  const ground = document.createElement('div');
  ground.className = 'words';
  root.append(ground);
  const sheet = createSheet(root);
  const over = new AbortController();
  const clock = createClock();

  const said = new Map(); // the words on the screen, by id
  let unit = 1;
  let opened = open;
  let first = from;
  let unfolded = false;
  let traced = null;
  let held = null; // { key, freed, jams, amount }: the issue whose tense the hand moves
  let steps = []; // issues that the hand has finished
  let now = model; // the roadmap the paragraph speaks about
  let page; // the sheet that is shown
  let asked = null; // what `traced` lights up: { hard, soft, words }

  // ---- sheets
  let cache = new Map();
  const cached = (id, make) => {
    if (!cache.has(id)) cache.set(id, make());
    return cache.get(id);
  };
  const restOf = (roadmap, unfold = null) => cached(`${roadmap.done.join()}/${unfold ?? ''}`, () => sheet.rest(roadmap, { unfold }));
  const pageOf = (key, start = 0) => cached(`${key} from ${start}`, () => sheet.page(model, key, start));
  /** Sets what the hand may ask for next while it is still on its way: the paragraph without `key`, and the page of `key`. */
  let waiting = 0;
  function prepare(key) {
    clearTimeout(waiting);
    waiting = setTimeout(() => {
      if (!isPast(now.get(key))) restOf(now.after(key));
      waiting = setTimeout(() => pageOf(key));
    }, 60);
  }

  function resize(width, height) {
    unit = Math.min(width / 1600, height / 1000);
    sheet.resize(width, height);
    cache = new Map();
  }

  // ---- what a word should look like
  const isAsked = (record) => asked.hard.has(record.key ?? record.of ?? record.after) || record.fold?.some((issue) => asked.hard.has(issue.key))
    || record.sentence?.edges.some((edge) => edge.every((key) => asked.hard.has(key)));

  function paintOf(record) {
    const look = LOOKS[record.look];
    let { weight } = record;
    let [left, right] = [look.color, look.color];
    let border = 0;
    if (record.look === 'live') {
      left = INK.hot;
      border = now.get(record.key).ac.share;
    }
    const dim = asked && !record.id.startsWith('aside') && !isAsked(record);
    let fade = dim ? DIM : 1;
    if (asked && !dim && !record.after) weight = heavier(record);
    if (held?.key === record.key && record.key) {
      if (record.look === 'live') border = lerp(border, 1, held.amount);
      else left = right = gsap.utils.interpolate(look.color, INK.done, held.amount);
      weight = lerp(weight, LOOKS.done.weight, held.amount);
    } else if (held?.freed.includes(record.key)) {
      left = right = gsap.utils.interpolate(INK.thin, INK.ink, held.amount);
      weight = lerp(weight, LOOKS.ink.weight, held.amount);
    } else if (isWaitedFor(record)) fade *= lerp(1, DIM, held.amount);
    return { weight, spacing: spaced(record, weight), left, right, border, fade };
  }
  /** The issue in the hand, where another sentence says that it has to be finished first. It leaves that sentence with the hand. */
  const isWaitedFor = (record) => Boolean(held) && !held.jams && record.of === held.key;
  const heavier = ({ key, of, weight, look }) => {
    if ((key ?? of) === traced) return Math.max(weight + 240, 620);
    return look === 'grammar' ? 440 : weight + 150;
  };

  // ---- from one screen to the next
  let arrived = null;
  /** Resolves when the change is over, or when the next one takes its place. */
  function lasting(seconds) {
    arrived?.();
    return new Promise((resolve) => {
      arrived = resolve;
      gsap.delayedCall(seconds, resolve);
    });
  }

  function paint(word, delay, duration) {
    gsap.killTweensOf(word.paint);
    const goal = paintOf(word.record);
    if (!duration) {
      Object.assign(word.paint, goal);
      word.draw();
      return;
    }
    gsap.to(word.paint, { ...goal, delay, duration, ease: 'power2.out', onUpdate: () => word.draw() });
  }

  /**
   * Shows `page` and, when somebody asks, the sentence behind it. Words that stay on the page travel, the others leave and
   * come. `move`: a Flip, or null when no word changes its place.
   */
  function turn({ move = null, repaint = 0.26, leave = 0.2, enter = 0, each = 0.012, late = () => 0 }) {
    const records = asked ? [...page.words, ...asked.words] : page.words;
    const wanted = new Set(records.map((record) => record.id));
    const fast = reduced || !(repaint + leave + enter);
    const elements = [...said.values()].map((word) => word.element);
    const before = move && !fast && Flip.getState(elements.filter((element) => element.isConnected), { simple: true });
    Flip.killFlipsOf(elements, false);
    if (move && elements.length) gsap.set(elements, { clearProps: 'transform' });

    for (const [id, word] of said) {
      if (wanted.has(id)) continue;
      gsap.killTweensOf(word.paint);
      const gone = () => {
        word.element.remove();
        said.delete(id);
      };
      if (fast) gone();
      else gsap.to(word.paint, { fade: 0, duration: leave, ease: 'power1.out', onUpdate: () => word.draw(), onComplete: gone });
    }
    const fresh = [];
    records.forEach((record, index) => {
      const isNew = !said.has(record.id);
      if (isNew) said.set(record.id, createWord(ground));
      const word = said.get(record.id);
      word.place(record, unit);
      if (isNew) {
        Object.assign(word.paint, paintOf(record), { fade: 0 });
        word.draw();
        fresh.push(word);
      }
      paint(word, isNew ? enter + (fresh.length - 1) * Math.min(each, 0.7 / wanted.size) : late(record, index), fast ? 0 : repaint);
    });
    if (before) Flip.from(before, { targets: elements, ...move, scale: true, simple: true, prune: true });
    if (fast) return lasting(0);
    return lasting(Math.max(move?.duration ?? 0, leave, enter + Math.min(0.7, fresh.length * each) + repaint));
  }

  const unfoldOf = () => (unfolded ? 'all' : page && traced && now.get(traced)?.state === 'done' ? traced : null);
  const pageNow = () => (opened ? pageOf(opened, first) : restOf(now, unfoldOf()));

  // ---- the hand
  let goingBack = null; // what has been let go, on its way
  function drop() {
    goingBack?.kill();
    goingBack = held = null;
  }
  function hold(key) {
    goingBack?.kill();
    if (held?.key === key) return;
    const issue = now.get(key);
    held = { key, amount: 0, jams: issue.state === 'cycle', freed: issue.state === 'cycle' ? [] : freedBy(now, key) };
  }
  /** Up to the last pixel the text stays in its place, and weight and colour follow the hand. */
  function lean(amount) {
    held.amount = held.jams ? Math.min(JAM, amount) : clamp(amount);
    for (const word of said.values()) {
      const { record } = word;
      if (record.key === held.key || held.freed.includes(record.key) || isWaitedFor(record)) paint(word, 0, 0);
    }
  }
  /** Then the paragraph is set again, as it would read once the issue is finished. */
  function step(keys, seconds = REFLOW.duration) {
    steps = keys;
    drop();
    now = keys.reduce((roadmap, key) => roadmap.after(key), model);
    if (asked && !now.get(traced)) ask(null);
    page = pageNow();
    if (asked) ask(traced);
    if (upcoming(now).length) prepare(upcoming(now)[0]);
    return turn({ move: { ...REFLOW, duration: seconds }, repaint: seconds, enter: seconds * 0.45 });
  }

  const proxy = document.createElement('div');
  let grabbed = null; // the title in the hand, or null for the ground
  const pulled = () => {
    const x = Math.max(0, gsap.getProperty(proxy, 'x'));
    const walk = grabbed ? [grabbed] : upcoming(model);
    const wanted = Math.min(walk.length, Math.floor((x + (x < steps.length * PULL ? 18 : 0)) / PULL)); // 18: it does not flicker at the edge
    const jams = grabbed && model.get(grabbed).state === 'cycle';
    if (!jams && wanted !== steps.length) step(walk.slice(0, wanted));
    const next = walk[steps.length];
    if (!next) return;
    hold(next);
    lean(x / PULL - steps.length);
  };
  const isBack = () => {
    drop();
    emit('rehearse', null);
  };
  const [draggable] = Draggable.create(proxy, {
    type: 'x', trigger: ground, minimumMovement: 3, zIndexBoost: false, cursor: 'default', activeCursor: 'default', allowContextMenu: true,
    onPress(event) {
      if (gsap.getProperty(proxy, 'x')) return; // caught on its way back
      const issue = model.get(meant(event));
      grabbed = issue && !isPast(issue) ? issue.key : null;
    },
    onDragStart() {
      emit('rehearse', grabbed ?? upcoming(model)[0] ?? null);
    },
    onDrag: pulled,
    onDragEnd() {
      if (steps.length) { // the text has been set anew, so it goes back as text
        gsap.set(proxy, { x: 0 });
        step([], RETURN).then(() => { if (!draggable.isDragging) isBack(); });
        return;
      }
      const duration = reduced ? 0.001 : RETURN;
      gsap.to(proxy, {
        inertia: { duration: { min: duration, max: duration, overshoot: 0 }, x: { velocity: InertiaPlugin.getVelocity(proxy, 'x'), end: 0 } },
        onUpdate: pulled, onComplete: isBack,
      });
    },
  });
  InertiaPlugin.track(proxy, 'x');

  // The number of finished issues opens into their names, and closes again.
  ground.addEventListener('click', (event) => {
    if (event.detail > 1 || !event.target.closest('[data-fold]') || opened) return;
    unfolded = !unfolded;
    page = pageNow();
    emit('turn', turn({ move: REFLOW, repaint: REFLOW.duration, enter: 0.2 }));
  }, { signal: over.signal });

  // ---- questions
  function ask(key) {
    traced = key;
    asked = null;
    if (!key) return;
    const soft = softly(now.get(key), now);
    asked = { ...around(now, key), words: soft ? sheet.aside(soft, page) : [] };
  }

  // ---- idle: the end of the ink breathes. Where nothing is confirmed yet it does so on the first stroke
  function breathe(ms) {
    const time = clock(ms);
    const sway = (DRIFT.em / 2) * Math.sin((time / DRIFT.ms) * 2 * Math.PI);
    for (const word of said.values()) {
      const { key, span, size, w } = word.record;
      const { left, right, border } = word.paint;
      if (!span || left === right) continue;
      const em = (size * (span[1] - span[0])) / w; // as a share of the whole title
      const inward = clamp(border, DRIFT.rim * em, 1 - DRIFT.rim * em) - border;
      const free = held?.key === key ? 1 - held.amount : 1; // the hand takes the ink along, up to the very end
      word.drift = free * (inward * clamp(time / 1000) + sway * em);
      word.draw();
    }
  }

  resize(innerWidth, innerHeight);
  page = pageNow();
  turn({ repaint: 0, leave: 0 });
  if (model.lead) prepare(model.lead.key);
  draggable.enabled(!opened);

  return {
    trace(key) {
      if (key === traced) return Promise.resolve();
      const was = page;
      ask(null);
      traced = key;
      page = pageNow();
      ask(key);
      if (key && !opened) prepare(key);
      const lit = [];
      const late = (record) => {
        if (!asked || !isAsked(record)) return 0;
        lit.push(record);
        return Math.min(0.035, 0.5 / page.words.length) * lit.length;
      };
      return turn({ move: page === was ? null : REFLOW, late, enter: 0.12 }).then(() => {});
    },
    rehearse(key, amount) {
      if (key === null) {
        if (steps.length) return step([], RETURN);
        if (!held) return Promise.resolve();
        return new Promise((resolve) => { // when the hand catches it on its way, the hand will also let it go
          goingBack = gsap.to(held, {
            amount: 0, duration: reduced ? 0 : RETURN, ease: 'power3.out', onUpdate: () => lean(held.amount),
            onComplete() {
              held = null;
              resolve();
            },
          });
        });
      }
      if (steps.includes(key)) return Promise.resolve();
      hold(key);
      lean(amount);
      return amount >= 1 && !held.jams ? step([key]) : Promise.resolve();
    },
    inspect(key, next = 0) {
      const turning = key && key === opened;
      opened = key;
      first = next;
      ask(null);
      page = pageNow();
      draggable.enabled(!key);
      if (turning) return turn({ move: REFLOW, repaint: 0.2, enter: 0.12 });
      return turn({ move: { duration: 0.6, ease: 'power3.inOut' }, repaint: 0.38, leave: 0.38, enter: 0.24 });
    },
    page: () => page.page,
    async update(next, start = 0) {
      const finished = next.issues.find((issue) => issue.state === 'done' && model.get(issue.key) && !isPast(model.get(issue.key)));
      if (finished && !opened && !reduced) {
        hold(finished.key);
        const way = { amount: 0 };
        await gsap.to(way, { amount: 1, duration: 0.46, ease: 'power2.in', onUpdate: () => { if (held) lean(way.amount); } });
      }
      model = now = next;
      cache = new Map();
      clearTimeout(waiting); // what was to be prepared may be gone
      drop();
      steps = [];
      if (opened && !model.get(opened)) opened = null;
      first = start;
      ask(null);
      page = pageNow();
      return turn({ move: { ...REFLOW, duration: 0.44 }, repaint: 0.44, enter: 0.2 });
    },
    tick: breathe,
    resize(width, height) {
      resize(width, height);
      const key = traced;
      ask(null);
      page = pageNow();
      ask(key);
      return turn({ repaint: 0, leave: 0, move: REFLOW });
    },
    describe() {
      return now.issues.map(({ key, state, unknown }) => {
        const title = page.words.filter((record) => record.key === key);
        return {
          key, state, unknown,
          shown: title.length ? 'title' : 'folded',
          px: title[0]?.size ?? 0,
          quads: linesOf(title),
          ...(title.length && !opened && !isPast(model.get(key)) ? { handle: { ...middleOf(title[0]), dx: PULL + 1, dy: 0 } } : {}),
        };
      });
    },
    /** Which waiting is said: one entry for every clause. */
    edges: () => page.sentences.flatMap(({ edges }) => edges.map(([one, other]) => ({ from: one, to: other }))),
    destroy() {
      over.abort();
      clearTimeout(waiting);
      drop();
      arrived?.();
      draggable.vars.onDragEnd = null; // in the middle of a drag it would be called now
      draggable.kill();
      InertiaPlugin.untrack(proxy);
      gsap.killTweensOf([proxy, ...[...said.values()].map((word) => word.paint)]);
      Flip.killFlipsOf([...said.values()].map((word) => word.element), false);
      sheet.destroy();
      ground.remove();
    },
  };
}

/** Where the ink of a word is. */
function inkOf({ text, weight, x, y, w, h, size }) {
  const { above, below, ascent } = measure(text, weight);
  const baseline = y + h * ascent;
  return { left: x, right: x + w, top: baseline - above * size, bottom: baseline + below * size };
}

function middleOf(record) {
  const { left, right, top, bottom } = inkOf(record);
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

/** One quad for every line of a title. */
function linesOf(title) {
  const lines = [...Map.groupBy(title, (record) => Math.round(record.y)).values()];
  return lines.map((line) => {
    const inks = line.map(inkOf);
    const [left, right] = [Math.min(...inks.map((ink) => ink.left)), Math.max(...inks.map((ink) => ink.right))];
    const [top, bottom] = [Math.min(...inks.map((ink) => ink.top)), Math.max(...inks.map((ink) => ink.bottom))];
    return [left, top, right, top, right, bottom, left, bottom];
  });
}
