// The yard between two yards. What is in both travels. What goes away sinks, shrinks and fades, and what is new rises from the
// ground. A wall is always whole while it travels, and breaks into its pieces when it has arrived.

import { cubicBezier } from 'motion';

import { mix } from '../color.mjs';
import { clamp, lerp } from '../motion.mjs';

const glide = cubicBezier(0.6, 0, 0.2, 1);
const land = cubicBezier(0.2, 0.7, 0.2, 1);
const STEP = 0.03; // s from one piece of a wall to the next, from the middle outwards
const CLOSER = 1.6;
const LOW = 0.5; // px. Something without any height has no light on it

/**
 * When things happen, in seconds. `travel`: everything that stays. `leave` and `come`: what goes, and what is new. `merge`: walls
 * close their gaps. `split`: from here on they break again. `zoom`: how much closer the camera gets. `dip`: how much titles fade
 * while they change places, because then they may cross.
 */
export const MOVES = {
  open: { seconds: 1.12, travel: [0, 0.72], leave: [0, 0.4], come: [0.3, 0.72], merge: [0, 0.22], split: 0.52, zoom: CLOSER, dip: 0 },
  close: { seconds: 0.86, travel: [0.08, 0.8], leave: [0, 0.32], come: [0.4, 0.86], merge: [0, 0.2], split: 0.56, zoom: 1 / CLOSER, dip: 0 },
  turn: { seconds: 0.5, travel: [0, 0.44], leave: [0, 0.3], come: [0.16, 0.5], merge: [0, 0.18], split: 0.22, zoom: 1, dip: 0.7 },
  page: { seconds: 0.86, travel: [0, 0.4], leave: [0, 0.16], come: [0.16, 0.44], merge: [0, 0.18], split: 0.2, zoom: 1, dip: 0 },
};

/** `before` is a yard as it is seen, also one that is half way itself. `key` is the title that the camera follows. */
export function between(before, goal, seconds, move, key) {
  const during = ([from, to]) => clamp((seconds - from) / (to - from));
  const e = glide(during(move.travel));
  const [gone, come] = [glide(during(move.leave)), glide(during(move.come))];
  const merged = land(during(move.merge));
  const [out, into] = camera(before, goal, key, move.zoom, e);

  /** Pairs what is in both, by its id if nothing else is said. Every kind of thing says how it stays, goes and comes. */
  function join(kind, { stay, leave, arrive, isSame = (from, to) => from.id === to.id }) {
    const left = new Set(before[kind]);
    const coming = goal[kind].map((item) => {
      const old = [...left].find((other) => isSame(other, item));
      left.delete(old);
      return old ? stay(old, item) : arrive(item);
    });
    return [...[...left].map((item) => leave(item)), ...coming];
  }
  const moved = (from, to) => ({ x: lerp(from.x, to.x, e), y: lerp(from.y, to.y, e), w: lerp(from.w, to.w, e), h: lerp(from.h, to.h, e) });
  const seen = (item, eye) => ({ ...eye.point(item), w: item.w * eye.scale, h: item.h * eye.scale });
  const fade = {
    leave: (item) => ({ ...item, ...seen(item, out), fade: item.fade * (1 - gone) }),
    arrive: (item) => ({ ...item, ...seen(item, into), fade: item.fade * come }),
  };

  const names = join('names', {
    stay(from, to) {
      const isCrossing = Math.abs(from.y - to.y) > Math.max(from.h, to.h);
      return {
        ...to, ...moved(from, to), words: travel(from, to, e), size: from.size * (to.size / from.size) ** e, color: mix(from.color, to.color, e),
        outline: lerp(from.outline, to.outline, e), fade: lerp(from.fade, to.fade, e) * (isCrossing ? 1 - move.dip * Math.sin(Math.PI * e) : 1),
      };
    },
    leave: (item) => ({ ...fade.leave(item), size: item.size * out.scale, words: item.words.map((word) => ({ ...word, ...out.point(word) })) }),
    arrive: (item) => ({ ...fade.arrive(item), size: item.size * into.scale, words: item.words.map((word) => ({ ...word, ...into.point(word) })) }),
  });

  const walls = join('walls', {
    isSame: (from, to) => from.id === to.id || (from.of === to.of && from.isUpright === to.isUpright && !from.isCourt && !to.isCourt
      && from.behind.some((other) => to.behind.includes(other))),
    stay(from, to) {
      const high = lerp(highOf(from), highOf(to), e);
      const isAlike = from.pieces.length === to.pieces.length && from.pieces.every((piece, index) => piece.sunk === to.pieces[index].sunk);
      const pieces = isAlike ? alike(from.pieces, to.pieces, e)
        : merged < 1 ? joined(from.pieces, high, 1 - merged)
          : joined(to.pieces, high, (index) => land(clamp((seconds - move.split - STEP * rank(index, to.pieces.length)) / 0.24)));
      return { ...to, ...moved(from, to), pieces };
    },
    leave: (wall) => sink({ ...wall, ...seen(wall, out) }, gone),
    arrive: (wall) => rise({ ...wall, ...seen(wall, into) }, during(move.come)),
  });

  const own = goal.walls.find((wall) => wall.id.endsWith('/own')); // of the issue that is open
  const prints = join('prints', {
    stay: (from, to) => ({
      ...to, x: lerp(from.x, to.x, e), y: lerp(from.y, to.y, e), fade: lerp(from.fade, 1, e), reveal: Math.max(from.reveal, revealed(to)),
    }),
    leave: (item) => ({ ...item, fade: item.fade * (1 - glide(during([0, 0.16]))) }),
    arrive: (item) => (item.piece === null ? { ...item, fade: come } : { ...item, reveal: revealed(item) }),
  });
  /** A line of criteria comes out from under its piece of the wall as soon as that one stands alone. */
  function revealed({ piece }) {
    if (piece === null) return 1;
    return land(clamp((seconds - move.split - 0.04 - STEP * rank(piece, own.pieces.length)) / 0.32));
  }

  const people = join('people', {
    stay: (from, to) => ({ ...to, x: lerp(from.x, to.x, e), y: lerp(from.y, to.y, e), size: lerp(from.size, to.size, e) }),
    leave: (item) => ({ ...item, ...out.point(item), size: item.size * (1 - gone) }),
    arrive: (item) => ({ ...item, ...into.point(item), size: item.size * come }),
  });
  const stay = (from, to) => ({ ...to, ...moved(from, to), fade: lerp(from.fade, to.fade, e) });
  return {
    names, walls, prints, people, page: goal.page,
    bars: join('bars', { stay, ...fade }),
    fallen: join('fallen', { stay: (from, to) => ({ ...stay(from, to), turn: lerp(from.turn, to.turn, e) }), ...fade }),
    front: lerp(before.front, goal.front, e),
    roof: roofBetween(before.roof, goal.roof, e),
    haze: before.haze?.banks === goal.haze?.banks ? goal.haze
      : gone < 1 ? before.haze && { ...before.haze, full: before.haze.full * (1 - gone) } : goal.haze && { ...goal.haze, full: come },
  };
}

/** How the camera sees the yard it leaves and the one it comes to, while the title of `key` travels from one to the other. */
function camera(before, goal, key, zoom, e) {
  const [from, to] = [before, goal].map((yard) => yard.names.find((name) => name.key === key));
  const eye = (home, scale) => {
    if (!from || !to) return { scale: 1, point: ({ x, y }) => ({ x, y }) };
    const [x0, y0] = [lerp(from.x, to.x, e), lerp(from.y, to.y, e)];
    return { scale, point: ({ x, y }) => ({ x: x0 + (x - home.x) * scale, y: y0 + (y - home.y) * scale }) };
  };
  return [eye(from, zoom ** e), eye(to, zoom ** (e - 1))];
}

/**
 * The words of a title on their way. When its lines join, words go aside before they go up, and the other way round, so that they
 * do not run through each other.
 */
function travel(from, to, e) {
  const [early, late] = [1 - (1 - e) ** 2.4, e ** 2.4];
  const [across, along] = from.rows > to.rows ? [early, late] : from.rows < to.rows ? [late, early] : [e, e];
  return to.words.map((word, index) => ({ ...word, x: lerp(from.words[index].x, word.x, across), y: lerp(from.words[index].y, word.y, along) }));
}

const highOf = (wall) => Math.max(...wall.pieces.map((piece) => piece.high));

const alike = (from, to, e) => to.map((piece, index) => {
  const old = from[index];
  return { from: lerp(old.from, piece.from, e), to: lerp(old.to, piece.to, e), high: lerp(old.high, piece.high, e), sunk: piece.sunk };
});

/** The place of a piece in the row of those that break off, beginning in the middle. */
const rank = (index, count) => Math.round(Math.abs(index - (count - 1) / 2) * 2) / 2;

/** A wall of `high` whose pieces are `apart` from each other: at 0 it is whole, at 1 they are where they belong. */
function joined(pieces, high, apart) {
  const share = typeof apart === 'function' ? apart : () => apart;
  return pieces.map((piece, index) => {
    const start = index ? (pieces[index - 1].to + piece.from) / 2 : 0;
    const end = index < pieces.length - 1 ? (piece.to + pieces[index + 1].from) / 2 : 1;
    const own = share(index);
    return {
      from: lerp(start, piece.from, own), to: lerp(end, piece.to, own), high: lerp(high, piece.sunk ? piece.high : high, own),
      sunk: piece.sunk * own,
    };
  });
}

/** First a line on the ground, then a wall. */
const rise = (wall, t) => thinner({
  ...wall, pieces: wall.pieces.map((piece) => ({ ...piece, high: Math.max(LOW, piece.high * glide(t)) })),
}, clamp(t / 0.3));

/** Down into the ground, until only a line is left of it, and then nothing. */
export const sink = (wall, t) => thinner({
  ...wall, pieces: wall.pieces.map((piece) => ({ ...piece, high: Math.max(LOW, piece.high * (1 - t)), sunk: Math.max(piece.sunk, t) })),
}, 1 - clamp((t - 0.7) / 0.3));

const thinner = (wall, share) => (wall.isUpright
  ? { ...wall, x: wall.x + (wall.w * (1 - share)) / 2, w: wall.w * share }
  : { ...wall, y: wall.y + (wall.h * (1 - share)) / 2, h: wall.h * share });

/** The roof slides out at one corner and in at the other. */
function roofBetween(from, to, e) {
  if (Math.abs(from.y - to.y) < 1) return { ...to, x: lerp(from.x, to.x, e) };
  const way = (roof) => (roof.y < 0 ? -1 : 1) * roof.h;
  return e < 0.5 ? { ...from, y: from.y + way(from) * (e / 0.5) } : { ...to, y: to.y + way(to) * (1 - (e - 0.5) / 0.5) };
}
