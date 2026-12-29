// The contact solver that 눌림 and 물꼬 share. Every issue that is still open gets a box in the unit square: what blocks lies on
// top of what waits for it, and the two touch. The lead comes first and gets the width. What presses nothing stands together,
// so that the empty ground below it stays one piece.
//
// `plan` reads the graph once. `place` is cheap and may then be tried with many proportions.

import { isPast, ringsOf } from '../model/state.mjs';

const DEEPEST = 3; // below this all levels look the same
const LONGEST = 70; // letters. An even longer title takes more lines instead of more ground

const union = (sets) => new Set(sets.flatMap((set) => [...set]));
const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);
const lengthOf = ({ title }) => Math.min(LONGEST, title.length);

/** An issue, or the issues of one cycle as a single lump: `{ key, length, issue, ring, lead, live, share }`. */
function blocksOf(model) {
  const open = model.issues.filter((issue) => !isPast(issue));
  const awaited = new Set(open.flatMap((issue) => issue.blockers));
  // Something undecided has no weight, unless somebody waits for it.
  const alone = open.filter((issue) => issue.state !== 'cycle' && (issue.state !== 'tentative' || awaited.has(issue.key)));
  return [
    ...alone.map((issue) => ({
      key: issue.key, length: lengthOf(issue), issue, ring: null, lead: issue.lead, live: issue.state === 'live', share: issue.ac.share,
    })),
    ...ringsOf(model).map(([first, ...rest]) => {
      const ring = [first, ...rest.reverse()]; // each is followed by the one that waits for it
      return { key: `ring:${first.key}`, length: sum(ring.map(lengthOf)) + rest.length, issue: null, ring, lead: false, live: false, share: 0 };
    }),
  ];
}

function permutations(list) {
  if (list.length < 2) return [list];
  return list.flatMap((item, index) => permutations(list.toSpliced(index, 1)).map((rest) => [item, ...rest]));
}

/**
 * Who presses whom, who stands on top, and in which order. `wide(block)` is how much width a block asks for. `deepRight` puts
 * the families with the longest chains on the right.
 */
export function plan(model, { wide = (block) => Math.sqrt(block.length / 6), deepRight = false } = {}) {
  const blocks = blocksOf(model);
  const blockOf = new Map(blocks.flatMap((block) => (block.ring ?? [block.issue]).map((issue) => [issue.key, block])));

  // Everything above and below. A contact that follows from two others is left out: it is already seen.
  const above = new Map(blocks.map((block) => {
    const keys = (block.ring ?? [block.issue]).flatMap((issue) => issue.blockers);
    return [block, [...new Set(keys.map((key) => blockOf.get(key)))].filter((other) => other && other !== block)];
  }));
  const under = new Map();
  const everythingUnder = (block) => {
    if (!under.has(block)) {
      const direct = blocks.filter((other) => above.get(other).includes(block));
      under.set(block, union([direct, ...direct.map(everythingUnder)]));
    }
    return under.get(block);
  };
  const pressing = new Map(blocks.map((block) => {
    const all = above.get(block);
    return [block, all.filter((other) => !all.some((third) => third !== other && everythingUnder(other).has(third)))];
  }));
  const pressed = new Map(blocks.map((block) => [block, blocks.filter((other) => pressing.get(other).includes(block))]));
  const levels = new Map();
  const levelOf = (block) => {
    if (!levels.has(block)) levels.set(block, Math.max(0, ...pressing.get(block).map((other) => 1 + levelOf(other))));
    return levels.get(block);
  };
  blocks.forEach(levelOf);

  // How much width a block needs, with everything that hangs below it.
  const need = (block, seen = new Set()) => {
    if (seen.has(block)) return 0;
    seen.add(block);
    const below = pressed.get(block).map((other) => need(other, seen) / pressing.get(other).length);
    return Math.max((block.live ? 1.75 : 1) * wide(block), sum(below) * 1.2);
  };

  // All that one block presses begins at the same height.
  const parent = new Map(blocks.map((block) => [block, block]));
  const root = (block) => (parent.get(block) === block ? block : root(parent.get(block)));
  for (const block of blocks) {
    const [first, ...others] = pressed.get(block);
    for (const other of others) {
      if (!everythingUnder(first).has(other) && !everythingUnder(other).has(first)) parent.set(root(other), root(first));
    }
  }
  const rows = [...new Set(blocks.map(root))].map((top) => blocks.filter((block) => root(block) === top));

  // Families: the blocks on top that have something below them in common.
  const top = blocks.filter((block) => !levels.get(block));
  const lead = top.find((block) => block.lead) ?? null;
  const wish = new Map(top.map((block) => [block, need(block)]));
  const families = [];
  for (const block of top) {
    const family = { top: [block], all: new Set([block, ...everythingUnder(block)]) };
    for (const other of families.filter((candidate) => [...family.all].some((member) => candidate.all.has(member)))) {
      family.top.push(...other.top);
      family.all = union([family.all, other.all]);
      families.splice(families.indexOf(other), 1);
    }
    families.push(family);
  }
  const mass = (family) => sum(family.top.map((block) => wish.get(block)));
  const isFree = (family) => family.top.length === 1 && !pressed.get(family.top[0]).length;
  const hasLead = (family) => family.top.includes(lead);
  // When the lead itself presses nothing, the others that press nothing stand next to it.
  const airy = Boolean(lead) && isFree(families.find(hasLead));
  families.sort((a, b) => hasLead(b) - hasLead(a)
    || (airy ? isFree(b) - isFree(a) : isFree(a) - isFree(b))
    || (airy ? mass(a) - mass(b) : mass(b) - mass(a)));
  if (deepRight) {
    const depth = (family) => Math.max(...[...family.all].map(levelOf));
    families.sort((a, b) => depth(a) - depth(b) || hasLead(b) - hasLead(a) || mass(b) - mass(a));
  }

  const drawn = {
    blocks, blockOf, lead, top, wish, rows, families,
    levelOf: (block) => levels.get(block), pressing: (block) => pressing.get(block), pressed: (block) => pressed.get(block),
  };
  // Inside a family, the order that keeps every contact wins.
  for (const family of families) {
    family.top.sort((a, b) => (b === lead) - (a === lead) || wish.get(b) - wish.get(a));
    if (family.top.length < 2 || family.top.length > 6) continue;
    let best = null;
    for (const order of permutations(family.top)) {
      family.top = order;
      const score = place(drawn).contacts * 10 + (order[0] === lead);
      if (!best || score > best.score) best = { score, order };
    }
    family.top = best.order;
  }
  return drawn;
}

/**
 * Boxes `{ x0, x1, y0, y1 }` for a plan. All numbers are shares of the wall.
 *
 * gap, touch: space between strangers, and between two that touch. heights: of the levels 0 to 3. work: how much confirmed
 * criteria take from the height. step: widths side by side differ at least by this. leadShare: width of the lead.
 * power, heir: how a shared edge is divided, by the length of the titles and by what waits below them. least: narrowest part
 * of a shared edge. hold: what is enough of it for a block that has room elsewhere. fill: height of the deepest pile.
 */
export function place(drawn, {
  gap = 0.017, touch = 0.006, heights = [0.6, 0.25, 0.09, 0.06], step = 1, leadShare = 0, least = 0.13, power = 0.5, fill = 1,
  work = 0.58, heir = 0, hold = 0,
} = {}) {
  const { blocks, lead, rows, families, wish, levelOf, pressing, pressed } = drawn;
  const boxes = new Map(blocks.map((block) => [block, { x0: 0, x1: 0, y0: 0, y1: 0 }]));
  const box = (block) => boxes.get(block);

  // The top row: the wished widths, the lead first, each a clear step wider than the next.
  const order = families.flatMap((family) => family.top);
  const share = new Map(wish);
  const ranked = [...order].sort((a, b) => (b === lead) - (a === lead) || share.get(b) - share.get(a));
  for (let i = 1; i < ranked.length; i += 1) {
    share.set(ranked[i], Math.min(share.get(ranked[i]), share.get(ranked[i - 1]) / step));
  }
  if (lead && order.length > 1) {
    const others = sum(order.filter((block) => block !== lead).map((block) => share.get(block)));
    share.set(lead, Math.max(share.get(lead), (others * leadShare) / (1 - leadShare)));
  }
  const total = sum(order.map((block) => share.get(block)));
  const room = 1 - gap * (order.length - 1);
  let x = 0;
  for (const block of order) {
    box(block).x0 = x;
    box(block).x1 = x + (room * share.get(block)) / total;
    x = box(block).x1 + gap;
  }

  // Heights: work that is left makes a block tall, depth makes it low. Then everything is scaled to `fill`.
  const own = (block) => heights[Math.min(DEEPEST, levelOf(block))] * (levelOf(block) ? 1 : 1 - work * block.share);
  const rowOf = new Map(rows.flatMap((row) => row.map((block) => [block, row])));
  const begins = new Map();
  const topOf = (block) => {
    const row = rowOf.get(block);
    if (!begins.has(row)) {
      begins.set(row, 0);
      const over = row.flatMap(pressing);
      begins.set(row, over.length ? Math.max(...over.map((other) => topOf(other) + own(other))) + touch : 0);
    }
    return begins.get(row);
  };
  const piled = blocks.some(levelOf);
  const scale = piled ? fill / Math.max(...blocks.map((block) => topOf(block) + own(block))) : 1;
  for (const block of blocks) box(block).y0 = topOf(block) * scale;
  for (const block of blocks) {
    const below = pressed(block);
    if (below.length) box(block).y1 = Math.min(...below.map((other) => box(other).y0)) - touch;
    else box(block).y1 = levelOf(block) ? fill : box(block).y0 + own(block) * scale;
  }

  // Lower rows: as wide as what presses from above. Two under the same edge share it.
  const weight = (block) => Math.max(block.length ** power,
    heir * sum(pressed(block).map((other) => other.length ** power / pressing(other).length)));
  const middle = (block) => box(block).x0 + box(block).x1;
  for (const row of rows.filter(([first]) => levelOf(first)).sort(([a], [b]) => box(a).y0 - box(b).y0)) {
    for (const block of row) {
      const over = pressing(block).map(box);
      box(block).x0 = Math.min(...over.map((other) => other.x0));
      box(block).x1 = Math.max(...over.map((other) => other.x1));
    }
    const line = [...row].sort((a, b) => middle(a) - middle(b) || pressing(b).length - pressing(a).length);
    for (let i = 1; i < line.length; i += 1) {
      const a = box(line[i - 1]);
      const b = box(line[i]);
      if (a.x1 + gap <= b.x0) continue;
      const from = Math.max(a.x0, b.x0);
      const to = Math.min(a.x1, b.x1);
      const min = Math.min((to - from) * 0.42, least);
      const minA = hold && a.x0 < from - 0.001 ? Math.min(min, hold) : min;
      const minB = hold && b.x1 > to + 0.001 ? Math.min(min, hold) : min;
      const [left, right] = hold ? [a.x0, b.x1] : [from, to];
      const wished = left + ((right - left) * weight(line[i - 1])) / (weight(line[i - 1]) + weight(line[i]));
      const cut = Math.max(from + minA, Math.min(to - minB, wished));
      a.x1 = cut - gap / 2;
      b.x0 = cut + gap / 2;
    }
  }

  const contacts = sum(blocks.map((block) => pressing(block).filter((other) => {
    const [upper, lower] = [box(other), box(block)];
    return Math.abs(upper.y1 - lower.y0) <= touch * 1.5 && upper.x0 < lower.x1 && lower.x0 < upper.x1;
  }).length));
  return { boxes, order, contacts, wanted: sum(blocks.map((block) => pressing(block).length)) };
}
