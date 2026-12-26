// Which paddy lies where, seen from the sky. What blocks lies uphill and shares a bund with what waits for it. Many proportions
// are tried out: the lead has to be the largest name, and everybody has to be readable and on the screen.

import { isPast } from '../../model/state.mjs';
import { place, plan } from '../../solve/stack.mjs';
import { cutsOf, emOf, seatOf, tall } from './type.mjs';

const STEPS = 9; // no paddy shows more
const MARGIN = 44; // px between a name and the edge of the screen
const HEIGHTS = [[0.38, 0.2, 0.16, 0.11], [0.46, 0.22, 0.16, 0.12], [0.34, 0.24, 0.18, 0.14], [0.52, 0.28, 0.2, 0.14]];
const LEAST = [19, 14, 10, 7]; // px. The smallest name, and what it may shrink to while one finds no place
const LOST = 60; // what it costs when a name finds no place
const SMALL = 24; // px. Below this a name costs extra
const LEAD = 1.35; // so much larger than any undecided name is the lead at least
const WISHES = [58, 52, 46, 41, 36, 32, 28, 22, 16, 12]; // px. Sizes for the undecided, whose outlines need larger letters
const GAPLESS = { gap: 0, touch: 0, least: 0.2, heir: 1.4, hold: 0.05 };

const clamp01 = (value) => Math.min(1, value);

/** `{ shore, deep, fields, spots, past }`. A field is a paddy, a spot is a name on open ground. */
export function layOut(model, terrain) {
  const { unit, depth, span, far } = terrain;
  const awaited = new Set(model.issues.flatMap((issue) => issue.blockers));
  const past = model.issues.filter(isPast).sort((a, b) => a.no - b.no);
  const maybe = model.issues.filter((issue) => issue.state === 'tentative' && !awaited.has(issue.key));
  const drawn = plan(model, { wide: (block) => block.length ** 0.62, deepRight: true });
  const deep = Math.max(0, ...drawn.blocks.map(drawn.levelOf));
  const shore = depth * (past.length > 3 ? 0.3 : deep > 2 ? 0.24 : 0.27); // here the lake ends and the land begins
  const start = span(shore + 150 * unit, 54 * unit)[0];
  const capOf = capsOf(model, unit);

  function tryOut({ end, least, ...proportions }) {
    const { boxes, contacts, wanted } = place(drawn, { ...GAPLESS, ...proportions });
    const last = depth * end;
    const stop = Math.min(span(shore + 120 * unit, 40 * unit)[1], span(last - 60 * unit, 40 * unit)[1] + 60 * unit);
    const at = (box, name) => (name[0] === 'x' ? start + (stop - start) * box[name] : shore + (last - shore) * box[name]);
    let score = -40 * (wanted - contacts);
    const fields = drawn.blocks.map((block) => {
      const box = boxes.get(block);
      const [isFirst, isLast] = [box.x0 < 0.002, box.x1 > 0.998];
      const field = {
        block, key: block.key, issue: block.issue, ring: block.ring, level: drawn.levelOf(block),
        above: drawn.pressing(block).map((other) => other.key), below: drawn.pressed(block).map((other) => other.key),
        u0: at(box, 'x0'), u1: at(box, 'x1'), v0: at(box, 'y0'), v1: at(box, 'y1'), isFirst, isLast,
      };
      Object.assign(field, { left: isFirst ? far[0] : field.u0, right: isLast ? far[1] : field.u1 });
      score += field.ring ? roomOf(field) : furnish(field, least);
      return field;
    });
    const sizes = (isLead) => fields.filter((field) => field.seat && Boolean(field.block.lead) === isLead).map((field) => field.seat.size);
    const [[lead], next] = [sizes(true), Math.max(0, ...sizes(false))];
    if (lead && lead < next * 1.5) score -= 26 * (1.5 - lead / next);
    return { score, fields };
  }

  const roomOf = ({ u0, u1, v0, v1 }) => 6 * clamp01((v1 - v0) / (420 * unit)) + 6 * clamp01((u1 - u0) / (640 * unit));

  /** The upper part of a paddy is for its name, the lower part has one step for each criterion. */
  function furnish(field, least) {
    const { issue, u0, u1, v0, v1, isFirst, level } = field;
    const cap = capOf(issue);
    const count = Math.min(STEPS, issue.ac.total || 1);
    const stepOf = (part) => Math.min(58 * unit, Math.max(6 * unit, ((v1 - v0) * part) / count));
    Object.assign(field, { count, step: stepOf(0.4), seat: null });
    for (const part of level ? [0.36, 0.24] : [0.46, 0.34, 0.24]) { // thinner steps when the name needs the room
      const step = stepOf(part);
      const name = v1 - v0 - step * count;
      if (name < 40 * unit || field.seat?.size >= cap * 0.96) continue;
      const room = {
        u0: (isFirst ? start : u0) + 20 * unit, u1: u1 - 22 * unit, v0: v0 + (level ? 26 : 34) * unit, v1: v0 + name - 14 * unit,
      };
      const seat = seatOf(terrain, issue.title, room, cap, { min: least * unit, margin: MARGIN * unit });
      if (seat && !(seat.size <= field.seat?.size * 1.12)) Object.assign(field, { seat, step });
    }
    field.name = v1 - v0 - field.step * count;
    return field.seat ? worthOf(field.seat.size, field.block.lead ? 12 : 2) : -LOST;
  }
  const worthOf = (size, weight) => weight * Math.log(size / (20 * unit)) - (size < SMALL * unit ? 5 : 0);

  function search(least) {
    const tried = [];
    for (const heights of deep ? HEIGHTS : [[1]]) {
      for (const leadShare of [0.26, 0.34, 0.42, 0.5]) {
        for (const end of deep ? [0.8, 0.87, 0.94].filter((value) => maybe.length < 2 || value < 0.9) : [0.7, 0.78]) {
          for (const work of [0.2, 0.45]) {
            for (const power of deep ? [0.75, 0.4] : [0.75]) tried.push(tryOut({ heights, leadShare, end, work, power, least }));
          }
        }
      }
    }
    tried.sort((a, b) => b.score - a.score);

    // The undecided need open ground as well, and count like every other name.
    let best = null;
    for (const one of tried.slice(0, 60)) {
      if (best && one.score + maybe.length * worthOf(WISHES[0] * unit, 2) <= best.score) break; // it cannot win any more
      const lead = one.fields.find((field) => field.block.lead)?.seat?.size ?? Infinity;
      const spots = spotsFor(maybe, one.fields, terrain, { shore, least, most: lead / LEAD });
      const score = one.score + spots.reduce((sum, { seat }) => sum + worthOf(seat.size, 2), 0) - LOST * (maybe.length - spots.length);
      if (!best || score > best.score) best = { ...one, spots, score };
    }
    return best;
  }
  const isWhole = ({ fields, spots }) => spots.length === maybe.length && fields.every((field) => field.ring || field.seat);
  let best = null;
  for (const least of LEAST) if (!best || !isWhole(best)) best = search(least);
  return { ...best, shore, deep, past };
}

function capsOf(model, unit) {
  const [now, active] = model.lead ? [78, 72] : [104, 104];
  const caps = { ready: now, active, blocked: 54, cycle: 64, tentative: 54 };
  return ({ state, lead }) => (state === 'live' ? (lead ? 132 : 72) : caps[state]) * unit;
}

/**
 * The names that nobody waits for and nobody has decided on, where no bund has been raised yet. They all have the same size,
 * the largest in which most of them find a place: none of them is ahead of the others.
 */
function spotsFor(issues, fields, { unit, width, height, depth, span, lineAt, sees }, { shore, least, most }) {
  let taken = [];
  const isInField = (u, v) => fields.some(({ left, right, v0, v1 }) => (
    u > left - 26 * unit && u < right + 26 * unit && v > v0 && v < v1 + 28 * unit));
  const isAtName = (u, v) => taken.some(({ seat }) => (
    u > seat.u - 40 * unit && u < seat.u + seat.width + 40 * unit && v > seat.v - 26 * unit && v < seat.v + seat.height + 26 * unit));
  const isTaken = (u, v) => isInField(u, v) || isAtName(u, v);

  function openGround(title, size) {
    let best = null;
    for (const { widest, lines } of cutsOf(title)) {
      const [w, h] = [widest * size, tall(lines.length) * size];
      for (let v = shore + 60 * unit; v < depth - h; v += 20 * unit) {
        for (let u = span(v, 44 * unit)[0] - 40 * unit; u + w < span(v + h, 40 * unit)[1] + 60 * unit; u += 30 * unit) {
          if (isTaken(u + w / 2, v + h / 2) || !sees(u, v + h, 34 * unit) || !sees(u + w, v + h, 34 * unit)) continue;
          const points = [0, 0.25, 0.5, 0.75, 1].flatMap((i) => [0, 0.5, 1].map((j) => [u + w * i, v + h * j]));
          if (points.some(([x, y]) => isTaken(x, y) || !sees(x, y, 34 * unit))) continue;
          const [x, y] = lineAt(u + w / 2, v + h / 2);
          const score = -40 * (lines.length - 1) - (0.12 * Math.hypot(x - width * 0.8, y - height * 0.84)) / unit;
          if (!best || score > best.score) best = { score, u, v, width: w, height: h, size, lines, widths: lines.map((text) => emOf(text) * size) };
        }
      }
    }
    return best;
  }

  let best = [];
  for (const size of WISHES.filter((wish) => wish > 1.4 * least).map((wish) => wish * unit)) {
    if (size > most) continue;
    taken = [];
    for (const issue of issues) {
      const seat = openGround(issue.title, size);
      if (seat) taken.push({ issue, seat });
    }
    if (taken.length > best.length) best = taken;
    if (best.length === issues.length) break;
  }
  return best;
}
