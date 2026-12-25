// The wall of 눌림 at rest. What must be finished first lies on what waits for it and presses it down.
//
// `layOut` places everything once. `draw` answers what the wall looks like while somebody presses, points or breathes; that is
// plain arithmetic on the placed blocks and can run in every frame.

import { wrap } from '../../model/fit.mjs';
import { around, isPast } from '../../model/state.mjs';
import { place, plan } from '../../solve/stack.mjs';
import { ROW, latestFirst, strips } from './print.mjs';
import { INK, SMALLEST, blockRuns, compose, stretch, tallest } from './set.mjs';
import { PRINT, WOOD, spanOf, standard } from './type.mjs';

const MARGIN = 40;
const GAP = 26; // between strangers
const TOUCH = 5; // between two that press each other
const LIFT = 0.06; // how much a block swells when it is pointed at, or when one of several loads leaves it
const AWAY = 10; // how far strangers step back
const POP = 8; // how far the freed ones jump up
const STAND = 0.3; // how much taller a finished name gets
const FAINT = 0.24;
const LEAST = 24; // height of a name that nobody has decided on
const RESERVES = [0, 0.14, 0.26]; // shares of the wall that are kept free for those names, when they would get smaller than that
const NEARBY = 0.74;

export function layOut(model, width, height) {
  const unit = Math.min(width / 1600, height / 1000);
  const margin = MARGIN * unit;
  const room = { x: margin, width: width - 2 * margin, floor: height - margin };

  const past = model.issues.filter(isPast).sort(latestFirst);
  const rows = new Map();
  /** The finished names, the latest first. One that is folded away comes to the front while it is pointed at. */
  const pastRows = (first = null) => {
    if (!rows.has(first)) {
      const issues = first ? [first, ...past.filter((issue) => issue !== first)] : past;
      rows.set(first, strips(issues, { x: margin, y: margin, width: room.width, height: SMALLEST * unit, unit }));
    }
    return rows.get(first);
  };
  room.top = past.length ? margin + pastRows().height + 28 * unit : margin;

  let [drawn, blocks, loose] = [];
  for (const reserve of RESERVES) {
    const solved = solve(model, { ...room, floor: room.floor - reserve * (room.floor - room.top) }, unit);
    drawn = solved.drawn;
    blocks = drawn.blocks.map((block) => {
      const box = solved.boxes.get(block);
      const level = drawn.levelOf(block);
      if (block.ring) return { ...block, ...box, level, h: box.height, spots: ringSpots(block.ring, box, unit) };
      const set = solved.sets.get(block);
      const sits = drawn.pressed(block).length > 0; // it reaches down to what it presses, everything else hangs from its top
      return { ...block, level, set, x: box.x, y: box.y + (sits ? box.height - set.h : 0), h: set.h };
    });
    loose = looseBlocks(model, blocks, room, unit);
    if (loose.every(({ set }) => set.lines[0].h > 0.95 * LEAST * unit)) break;
  }
  const own = new Map(blocks.map((block) => [block.key, block]));
  const find = (block) => own.get(block.key);
  return {
    unit, room, model, pastRows, loose,
    blocks: blocks.toSorted((a, b) => a.level - b.level),
    blockOf: (key) => find(drawn.blockOf.get(key) ?? { key }) ?? loose.find((block) => block.key === key) ?? null,
    pressing: new Map(drawn.blocks.map((block) => [find(block), drawn.pressing(block).map(find)])),
    pressed: new Map(drawn.blocks.map((block) => [find(block), drawn.pressed(block).map(find)])),
  };
}

/** How far the hand has to go until the smallest line of a block is as low as a finished name. */
export function depthOf(block, unit) {
  if (block.ring) return 60 * unit;
  const smallest = Math.min(...block.set.lines.map((line) => line.h));
  return Math.max(12 * unit, (block.h * (1 - (SMALLEST * unit) / smallest)) / 2);
}

/**
 * Who presses whom, measured on the wall: `gap` is the ground between two blocks, `shared` the width in which they meet. Inside
 * a cycle everybody has the feet of the next one in the back.
 */
export function contactsOf(wall) {
  const meet = (one, other) => ({
    gap: Math.max(other.y - one.y - one.h, one.y - other.y - other.h, other.x - one.x - one.w, one.x - other.x - other.w),
    shared: Math.min(one.x + one.w, other.x + other.w) - Math.max(one.x, other.x),
  });
  const boxOf = ({ x, y, h, set, width }) => ({ x, y, h, w: set?.w ?? width });
  const issuesOf = (block) => block.ring ?? [block.issue];
  const between = [...wall.pressing].flatMap(([block, over]) => over.flatMap((other) => issuesOf(block).flatMap((issue) => (
    issuesOf(other).filter(({ key }) => issue.blockers.includes(key))
      .map(({ key }) => ({ from: key, to: issue.key, ...meet(boxOf(other), boxOf(block)) }))))));
  const inside = wall.blocks.filter((block) => block.ring).flatMap(({ spots }) => spots.map((spot, index) => (
    { from: spots.at(index - 1).issue.key, to: spot.issue.key, isRing: true, ...meet(spots.at(index - 1), spot) })));
  return [...between, ...inside];
}

/**
 * The runs of the wall. `press`: `{ key, amount, clicked, pop, freed }`, the block under the hand, from 0 to 1, whether it has
 * clicked, and how far the freed ones have jumped. `trace`: the key that is pointed at. `breath`: from -1 to 1, the height of
 * whatever is being worked on.
 */
export function draw(wall, { press = null, trace = null, breath = 0 } = {}) {
  const { unit, model, pressing, pressed } = wall;
  const touch = TOUCH * unit;
  const hand = press && wall.blockOf(press.key);
  const seen = trace && wall.blockOf(trace);
  const near = trace ? around(model, trace) : null;
  const isNear = (block) => (block.ring ?? [block.issue]).some((issue) => near.hard.has(issue.key));
  const eased = hand && !hand.ring && !press.jams ? pressed.get(hand)?.filter((block) => block.set && pressing.get(block).length > 1) ?? [] : [];
  const tintOf = (key) => {
    if (!press?.clicked) return null;
    if (key === press.key) return INK.dark;
    return press.freed.includes(key) ? INK.ready : null;
  };
  const fadeOf = (key) => {
    if (!near || key === trace || tintOf(key)) return 1;
    return near.hard.has(key) || near.soft.has(key) ? NEARBY : FAINT;
  };

  // Edges move down with positive numbers. A block follows the lowest edge of what presses it, so nothing ever overlaps.
  const edges = new Map();
  for (const block of wall.blocks) {
    const over = pressing.get(block);
    const closing = (other) => (near && isNear(block) && isNear(other) ? touch : 0);
    let top = over.length ? Math.max(...over.map((other) => edges.get(other).bottom - closing(other))) : 0;
    let bottom = 0;
    if (seen && pressed.get(block)?.includes(seen)) bottom -= LIFT * seen.h;
    if (block === seen && !over.length && !block.ring) bottom += LIFT * block.h;
    if (block !== hand) for (const under of eased) if (pressing.get(under).includes(block)) bottom -= LIFT * under.h * press.amount;
    if (block.live && !press) bottom += 0.012 * block.h * breath;
    if (block === hand && !block.ring) {
      const deep = press.amount * depthOf(block, unit);
      top += deep - POP * unit * press.pop;
      bottom -= deep + POP * unit * press.pop;
    }
    if (block.set) bottom -= Math.max(0, block.h - top + bottom - tallest(block.set));
    else bottom = top;
    edges.set(block, { top, bottom });
  }

  const runs = [];
  const shift = (block) => {
    if (!seen || isNear(block)) return 0;
    return Math.sign(block.x - seen.x || 1) * AWAY * unit;
  };
  for (const block of wall.blocks) {
    const { top, bottom } = edges.get(block);
    const x = block.x + shift(block);
    if (block.ring) {
      const jam = block === hand ? 6 * unit * Math.sin(Math.min(1, press.amount * 3) * (Math.PI / 2)) : 0;
      runs.push(...ringRuns(block, block.x, block.y + jam, x - block.x, top, { fadeOf, near }));
      continue;
    }
    const { key, issue, set } = block;
    runs.push(...blockRuns(issue, stretch(set, block.h - top + bottom), x, block.y + top, {
      tint: tintOf(key), fade: fadeOf(key), ...(near?.soft.has(key) ? { hollow: 1 } : {}),
    }));
  }
  for (const block of wall.loose) {
    const deep = block === hand ? press.amount * depthOf(block, unit) : 0;
    const tint = tintOf(block.key);
    runs.push(...blockRuns(block.issue, stretch(block.set, block.h - 2 * deep), block.x, block.y + deep, {
      tint, fade: fadeOf(block.key), ...(tint ? { hollow: 0 } : {}),
    }));
  }
  const folded = wall.pastRows().left.find((issue) => issue.key === trace) ?? null;
  const small = standard(PRINT);
  runs.push(...wall.pastRows(folded).runs.map((run) => {
    const known = { ...run, fade: fadeOf(run.key) };
    if (!near?.hard.has(run.key) || run.turn) return known;
    const more = STAND * run.sy; // a finished name stands up when it is pointed at, or when it made this one possible
    return { ...known, sy: run.sy + more, y: run.y - (small.baseline - small.above) * more };
  }));
  return runs;
}

/**
 * Tries widths and heights around the rule and keeps the wall on which the letters stay closest to what each of them wants:
 * every contact closed, much ink, and the lead clearly the largest.
 */
function solve(model, room, unit) {
  const tall = room.floor - room.top;
  const busy = model.issues.filter((issue) => issue.state === 'live').length > 1;
  const drawn = plan(model);
  const boxesAt = (options) => {
    const { boxes } = place(drawn, {
      gap: (GAP * unit) / room.width, touch: (TOUCH * unit) / tall, step: drawn.top.length > 4 ? 1.2 : 1.35, work: 0, hold: 0.05, ...options,
    });
    return new Map([...boxes].map(([block, { x0, x1, y0, y1 }]) => [block, {
      x: room.x + x0 * room.width, y: room.top + y0 * tall, width: (x1 - x0) * room.width, height: (y1 - y0) * tall,
    }]));
  };
  const weigh = (boxes) => {
    const lead = drawn.blocks.find((block) => block.lead);
    const isHeld = (block) => drawn.pressing(block).length > 0 && drawn.pressed(block).length > 0;
    const set = (block, options) => {
      const { width, height } = boxes.get(block);
      return compose(block.issue, drawn.levelOf(block), width, height, unit, { held: isHeld(block), ...options });
    };
    const first = lead ? set(lead, { grow: 1.8 }) : null;
    const limits = first ? { cap: first.mean * (busy ? 0.5 : 0.6), peak: 0.85 * first.least } : {};
    const sets = new Map(lead ? [[lead, first]] : []);
    for (const block of drawn.blocks) if (block !== lead && !block.ring) sets.set(block, set(block, limits));

    let cost = 0;
    let ink = 0;
    for (const [block, result] of sets) {
      cost += result.cost + (isHeld(block) && result.off > 0.002 ? 3 + 6 * result.off : 0);
      ink += result.w * result.h;
    }
    let touching = 0;
    for (const block of drawn.blocks) {
      for (const other of drawn.pressing(block)) {
        const [upper, lower] = [boxes.get(other), boxes.get(block)];
        const right = Math.min(upper.x + (sets.get(other)?.w ?? upper.width), lower.x + (sets.get(block)?.w ?? lower.width));
        const open = sets.has(other) && isHeld(other) && sets.get(other).off > 0.002;
        if (right - Math.max(upper.x, lower.x) > 10 * unit && !open) touching += 1;
      }
    }
    return { cost: cost - 4 * touching - (5 * ink) / (room.width * tall), sets };
  };

  let best = null;
  for (const leadShare of busy ? [0.46, 0.5, 0.54] : [0.36, 0.4, 0.44]) {
    for (const a of [0.45, 0.55, 0.65, 0.8]) {
      for (const b of [0.14, 0.2, 0.26]) {
        for (const c of [0.09, 0.14]) {
          for (const power of [0.35, 0.8]) {
            for (const fill of [1, 0.92, 0.84, 0.76]) {
              const boxes = boxesAt({ leadShare, power, fill, heights: [a, b, c, 0.75 * c] });
              const { cost, sets } = weigh(boxes);
              if (!best || cost < best.cost) best = { cost, boxes, sets };
            }
          }
        }
      }
    }
  }
  return { drawn, ...best };
}

/** Undecided issues are outlines. They weigh nothing and touch nothing, and stand on the floor of the largest empty ground. */
function looseBlocks(model, blocks, room, unit) {
  const issues = model.issues.filter((issue) => issue.state === 'tentative' && !blocks.some((block) => block.issue === issue));
  if (!issues.length) return [];
  const ground = largestGround(blocks, room, unit);
  const tall = standard(WOOD);
  const row = ROW * unit;
  const between = 24 * unit;
  let best = null;
  for (let size = 60 * unit; size > (best ? LEAST : 6) * unit; size *= 0.97) {
    const scale = size / (tall.above + tall.below);
    const texts = issues.map((issue) => wrap(issue.title, ground.width, (text) => spanOf(text) * scale));
    const lines = texts.flat();
    const height = lines.length * (size + row) - row + (issues.length - 1) * (between - row);
    if (height > ground.height || lines.some((text) => spanOf(text) * scale > ground.width)) continue;
    const cost = 0.16 * lines.length - Math.log(size);
    if (!best || cost < best.cost) best = { cost, size, scale, texts };
  }
  const { size, scale, texts } = best ?? {
    size: LEAST * unit, scale: (LEAST * unit) / (tall.above + tall.below), texts: issues.map((issue) => [issue.title]),
  };
  let floor = ground.y + ground.height;
  return issues.map((issue, index) => ({ issue, lines: texts[index] })).reverse().map(({ issue, lines }) => {
    const h = lines.length * (size + row) - row;
    const y = floor - h;
    let first = 0;
    floor = y - between;
    const set = {
      s: 1, w: Math.max(...lines.map((text) => spanOf(text) * scale)), h, gap: row,
      lines: lines.map((text) => {
        const line = { text, first, sx: scale, sy: scale, h: size };
        first += text.split(' ').length;
        return line;
      }),
    };
    return { key: issue.key, issue, ring: null, x: ground.x, y, h, set };
  });
}

/** The largest empty rectangle that is left, counted from the floor up, so that something can stand in it. */
function largestGround(blocks, room, unit) {
  const cell = 10 * unit;
  const gap = GAP * unit;
  const taken = blocks.map((block) => [block.x, block.y, block.x + (block.set?.w ?? block.width), block.y + block.h]);
  const columns = Math.floor(room.width / cell);
  const run = new Array(columns).fill(0); // how many empty cells lie under each other, up to this row
  let best = { score: 0, x: room.x, y: room.floor, width: room.width, height: 0 };
  for (let row = 0; row < Math.floor((room.floor - room.top) / cell); row += 1) {
    const y = room.floor - (row + 1) * cell;
    for (let column = 0; column < columns; column += 1) {
      const x = room.x + column * cell;
      const free = !taken.some(([x0, y0, x1, y1]) => x + cell > x0 - gap && x < x1 + gap && y + cell > y0 - gap && y < y1 + gap);
      run[column] = free ? run[column] + 1 : 0;
      let height = run[column];
      for (let from = column; from >= 0 && run[from]; from -= 1) {
        height = Math.min(height, run[from]);
        const width = (column - from + 1) * cell;
        const score = Math.min(width, 760 * unit) * Math.min(height * cell, 420 * unit);
        if (score > best.score) best = { score, x: room.x + from * cell, y, width, height: height * cell };
      }
    }
  }
  const edge = taken.map(([x0]) => x0).find((x0) => Math.abs(x0 - best.x) <= 12 * unit); // in line with a block, when one is close
  return edge === undefined ? best : { ...best, x: edge, width: best.width + best.x - edge };
}

/** Issues that wait for each other lie on four sides, each with its feet against the next. */
function ringSpots(ring, { x, y, width, height }, unit) {
  const touch = TOUCH * unit;
  const share = 1 / ring.length;
  let best = null;
  for (const p of [0.5, 0.58, 0.66]) {
    for (const r of [0.3, 0.36, 0.42, 0.5]) {
      if (ring.length === 4 && r > 0.45) continue;
      const cells = { // left, top, width, height, quarter turns
        2: [[0, 0, 1, r, 0], [0, r, 1, 1 - r, 2]],
        3: [[0, 0, p, 1 - r, 0], [p, 0, 1 - p, 1 - r, 1], [0, 1 - r, 1, r, 2]],
        4: [[0, 0, p, r, 0], [p, 0, 1 - p, 1 - r, 1], [1 - p, 1 - r, p, r, 2], [0, r, 1 - p, 1 - r, 3]],
      }[ring.length] ?? ring.map((_, index) => [0, index * share, 1, share, index % 2 ? 2 : 0]);
      const spots = ring.map((issue, index) => {
        const [left, top, wide, tall, turn] = cells[index];
        const half = (edge) => (edge ? touch / 2 : 0);
        const w = wide * width - half(left + wide < 0.999) - half(left);
        const h = tall * height - half(top + tall < 0.999) - half(top);
        const set = turn % 2 ? compose(issue, 1, h, w, unit, { held: true }) : compose(issue, 1, w, h, unit, { held: true });
        return { issue, set, turn, x: x + left * width + half(left), y: y + top * height + half(top), w, h };
      });
      const cost = spots.reduce((total, spot) => total + spot.set.cost, 0);
      if (!best || cost < best.cost) best = { cost, spots };
    }
  }
  return best.spots;
}

function ringRuns(block, x, y, dx, dy, { fadeOf, near }) {
  return block.spots.flatMap(({ issue, set, turn, w, h, ...spot }) => {
    const [ox, oy] = [[0, 0], [w, 0], [w, h], [0, h]][turn];
    const [cos, sin] = [[1, 0], [0, 1], [-1, 0], [0, -1]][turn];
    const [left, top] = [spot.x - block.x + x + ox + dx, spot.y - block.y + y + oy + dy];
    return blockRuns(issue, set, 0, 0, { fade: fadeOf(issue.key), ...(near?.soft.has(issue.key) ? { hollow: 1 } : {}) })
      .map((run) => ({ ...run, turn: turn * 90, x: left + run.x * cos - run.y * sin, y: top + run.x * sin + run.y * cos }));
  });
}
