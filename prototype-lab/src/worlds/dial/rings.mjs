// Which title sits where on the dial. From the outside in: the past, the issue being worked on, the other ones being worked on,
// what can start, what waits by depth, and what is undecided. Issues that wait for each other share the only closed circle.

import { ringsOf } from '../../model/state.mjs';
import { broken, lineOf, OPEN, reachOf, SLIP } from './type.mjs';

const MARGIN = 44; // px between a letter and the edge of the screen
const LEAN = (52 * Math.PI) / 180; // no letter leans further than this
const GAP = 1.05; // em between two titles of a ring
const HOLES = 26; // px that the past keeps free on both sides of the hand
const PAD = 0.5; // em between a title and the line of its ring
const GIVE = 0.8; // how much smaller all titles get, step by step, while they are too long for the dial

/** How far half a seam pushes the ink of a ring out, in em. */
const partOf = (kind) => (kind === 'past' ? 0.02 : OPEN / 2);

export function groupsOf(model) {
  const of = (...states) => model.issues.filter((issue) => states.includes(issue.state));
  const live = of('live');
  const trapped = of('blocked').filter((issue) => [...issue.upstream].some((key) => model.get(key).state === 'cycle'));
  const waiting = of('blocked').filter((issue) => !trapped.includes(issue));
  const levels = [...new Set(waiting.map((issue) => issue.level))].sort((a, b) => a - b);
  const byShare = (a, b) => b.ac.share - a.ac.share || b.downstream.size - a.downstream.size;
  return {
    trapped,
    loops: ringsOf(model).map(([first, ...rest]) => [first, ...rest.reverse()]), // clockwise, each waits for the one before it
    rings: [
      { kind: 'past', issues: of('done', 'canceled').sort((a, b) => b.no - a.no), max: 21, min: 17, lines: 1, rings: 2, clear: 30 },
      { kind: 'lead', issues: live.filter((issue) => issue.lead), max: 236, min: 84, lines: 3, clear: 34 },
      { kind: 'live', issues: live.filter((issue) => !issue.lead).sort(byShare), max: 84, min: 34, lines: 2, clear: 26 },
      { kind: 'can', issues: of('active', 'ready'), max: !live.length ? 170 : live.length > 1 ? 68 : 84, min: 32, lines: 2, clear: 24 },
      ...levels.map((level, index) => ({
        kind: 'wait', issues: waiting.filter((issue) => issue.level === level), max: [58, 47, 40][Math.min(index, 2)], min: 26, lines: 2, clear: 22,
      })),
      { kind: 'maybe', issues: of('tentative'), max: 38, min: 26, lines: 2, clear: 22 },
    ].filter((group) => group.issues.length),
  };
}

/** The dial of a roadmap for one size of the screen. */
export function layOut(model, width, height) {
  const unit = Math.min(width / 1600, height / 1000);
  const { rings: wanted, trapped, loops } = groupsOf(model);
  const reach = reachOf(model.issues.map((issue) => issue.title).join(''));

  /** Half the angle in which a ring shows whole letters: the side margins count outside, the bottom margin inside. */
  function limitOf(cy, r, size, kind) {
    const outer = r + (reach.out + partOf(kind)) * size;
    const inner = r - (reach.in + partOf(kind)) * size;
    const slip = kind === 'wait' ? (SLIP * size) / 2 / r : 0;
    const side = Math.asin(Math.min(1, (width / 2 - MARGIN * unit) / outer));
    const bottom = Math.acos(Math.max(-1, Math.min(1, (cy - height + MARGIN * unit) / inner)));
    return Math.max(0, Math.min(LEAN, side, bottom) - slip);
  }

  /** Every ring for one centre, one size and one spacing, or null when something would not be whole on the screen. */
  function compose(groups, cy, zoom, air = 1) {
    const rings = [];
    const folded = [];
    let top = cy - 40 * unit; // the outer limit of the next ring
    for (const group of groups) {
      const { kind } = group;
      const most = Math.max(group.min, group.max * zoom) * unit;
      const [out, inside] = [reach.out + partOf(kind), reach.in + partOf(kind)];
      let left = [...group.issues];
      let used = 0;
      const roomAt = (size, limit) => {
        const r = limit - out * size;
        return { r, em: (2 * limitOf(cy, r, size, kind) * r) / size };
      };
      /** One title that is too long for its ring: more rings first, smaller letters second. */
      const squeeze = (issue) => {
        let best = null;
        const deepest = kind === 'past' && !used ? 4 : group.lines; // at least one finished name stays on the dial
        for (let count = 1; count <= deepest; count += 1) {
          const lines = broken(issue, count);
          if (!lines) break;
          const fits = (size) => {
            let limit = top;
            return lines.every((line) => {
              const { r, em } = roomAt(size, limit);
              limit = r - inside * size - 0.1 * size;
              return line.em <= em;
            });
          };
          let [low, high, fit] = [group.min * unit * 0.6, most, 0];
          for (let step = 0; step < 12; step += 1) {
            const size = (low + high) / 2;
            if (fits(size)) [fit, low] = [size, size];
            else high = size;
          }
          if (fit && (!best || fit > best.size * 1.12)) best = { size: fit, rows: lines.map((line) => [line]) };
        }
        return best && best.size >= group.min * unit * 0.999 ? best : null;
      };

      while (left.length) {
        if (used === group.rings) {
          folded.push(...left);
          break;
        }
        const row = [];
        let em = 0;
        const room = roomAt(most, top).em;
        for (const issue of left) {
          const line = lineOf(issue, issue.title);
          const more = em + (row.length ? GAP : 0) + line.em;
          if (more <= room) {
            row.push(line);
            em = more;
          } else if (row.length || kind !== 'past') break;
        }
        left = left.filter((issue) => !row.some((line) => line.issue === issue));
        let set = { size: most, rows: [row] };
        if (!row.length) {
          const issue = left.shift();
          set = squeeze(issue);
          if (!set && kind !== 'past') return null;
          if (!set) {
            folded.push(issue);
            continue;
          }
        }
        const { size, rows } = set;
        rows.forEach((lines, index) => {
          const r = top - out * size;
          rings.push({ kind, lines, size, r, limit: limitOf(cy, r, size, kind) });
          const isLast = index === rows.length - 1;
          top = r - inside * size - (isLast ? group.clear * (kind === 'past' ? 1 : air) * unit : 0.1 * size);
        });
        used += 1;
      }
    }
    return { rings, folded, bottom: cy - top };
  }

  /** The most curved dial on which everything is large. A flatter one has to earn its place with larger letters. */
  function solve() {
    let [groups, best] = [wanted, null];
    while (!best) {
      for (let centre = 1.24; centre <= 2.3; centre += 0.06) {
        for (let zoom = Math.max(1, Math.min(1.9, height / 1000 / unit)); zoom > 0.4; zoom -= 0.03) {
          const set = compose(groups, centre * height, zoom);
          if (!set || set.bottom > height * (loops.length ? 0.42 : 0.9)) continue;
          const score = zoom - 0.22 * (centre - 1.24);
          if (!best || score > best.score) best = { score, centre, zoom, groups };
          break;
        }
      }
      groups = groups.map((group) => (group.kind === 'past'
        ? group
        : { ...group, max: group.max * GIVE, min: group.min * GIVE, lines: group.lines + 1 }));
    }
    const cy = best.centre * height;
    const foot = height * (loops.length ? 0.36 : 0.76);
    for (let air = 1.9; air >= 1; air -= 0.05) {
      const set = compose(best.groups, cy, best.zoom, air);
      if (set && (set.bottom <= foot || air < 1.04)) return { cy, ...set };
    }
    return { cy, ...compose(best.groups, cy, best.zoom) };
  }

  const { cy, rings, folded, bottom } = solve();
  const centre = [width / 2, cy];
  settleAngles(rings, unit);
  if (folded.length) continuePast(rings.filter((ring) => ring.kind === 'past'), folded);
  for (const ring of rings) for (const line of ring.lines) Object.assign(line, { ring, centre, r: ring.r, size: ring.size, flip: false });
  const { circles, inside } = circleOf(loops, trapped, { width, height, unit, reach, top: bottom });
  // Two rings with one title between them turn as one.
  for (const ring of rings) ring.leader = rings.find((other) => other.lines.some((line) => line.key === ring.lines[0].key));
  const lines = [...rings.flatMap((ring) => ring.lines), ...circles.flatMap((circle) => circle.lines), ...inside];
  const titles = [...Map.groupBy(lines, (line) => line.key)].map(([key, own]) => ({
    key, issue: own[0].issue, lines: own.toSorted((a, b) => a.part - b.part), ring: own[0].ring?.leader ?? null,
    circle: circles.find((circle) => circle.lines.includes(own[0])) ?? null,
  }));
  return { unit, width, height, centre, reach, rings, circles, titles };
}

/** Where the zip of a title is being closed right now: the line, and the angle on it. */
function closingOf(lines, share) {
  const spot = share * lines.length;
  const line = lines[Math.min(lines.length - 1, Math.floor(spot))];
  return { line, angle: line.at - line.half + 2 * line.half * (spot - line.part) };
}

/** A title looks for the angle of what it waits for. Finished names leave a gap for the hand. */
function settleAngles(rings, unit) {
  const angles = new Map();
  for (const ring of rings.toSorted((a, b) => (a.kind === 'past') - (b.kind === 'past'))) {
    const { lines, size, r, limit } = ring;
    const gap = (GAP * size) / r;
    lines.forEach((line, index) => {
      line.half = (line.em * size) / r / 2;
      const above = line.issue.blockers.filter((key) => angles.has(key)).map((key) => angles.get(key));
      line.want = above.length ? above.reduce((sum, angle) => sum + angle, 0) / above.length : (index - (lines.length - 1) / 2) * 0.4;
    });
    lines.sort((a, b) => a.want - b.want);
    const span = lines.reduce((sum, line) => sum + 2 * line.half, 0) + gap * (lines.length - 1);
    const free = Math.max(0, 2 * limit - span);
    const step = lines.length > 1 ? gap + Math.min(gap * 0.9, (0.6 * free) / (lines.length - 1)) : 0;
    const all = span + (step - gap) * (lines.length - 1);
    const middle = lines.reduce((sum, line) => sum + line.want, 0) / lines.length;
    let at = Math.max(-limit, Math.min(limit - all, middle - all / 2));
    for (const line of lines) {
      line.at = at + line.half;
      if (!angles.has(line.key)) angles.set(line.key, line.at);
      at += 2 * line.half + step;
    }
    if (ring.kind === 'past') stepAside(ring, rings, (HOLES * unit) / r);
  }
}

/** Moves the finished names left of the hand further left and the others right, as little as possible. */
function stepAside({ lines, limit }, rings, pad) {
  const lead = rings.filter((ring) => ring.kind === 'lead').flatMap((ring) => ring.lines);
  if (!lead.length) return;
  const { line, angle } = closingOf(lead, lead[0].issue.ac.share);
  if (line.part !== 0) return;
  let best = null;
  for (let count = 0; count <= lines.length; count += 1) {
    const [left, right] = [lines.slice(0, count), lines.slice(count)];
    const toLeft = left.length ? Math.min(0, angle - pad - left.at(-1).at - left.at(-1).half) : 0;
    const toRight = right.length ? Math.max(0, angle + pad - right[0].at + right[0].half) : 0;
    if (left.length && left[0].at - left[0].half + toLeft < -limit) continue;
    if (right.length && right.at(-1).at + right.at(-1).half + toRight > limit) continue;
    if (!best || toRight - toLeft < best.cost) best = { cost: toRight - toLeft, count, toLeft, toRight };
  }
  if (best) lines.forEach((line_, index) => { line_.at += index < best.count ? best.toLeft : best.toRight; });
}

/** Older names go on along the rings of the past, out of sight. Turning the dial brings them up. */
function continuePast(rings, folded) {
  folded.forEach((issue, index) => {
    const ring = rings[index % rings.length];
    const line = lineOf(issue, issue.title);
    const last = ring.lines.at(-1);
    line.half = (line.em * ring.size) / ring.r / 2;
    line.at = Math.max(last.at + last.half, ring.limit + (GAP * ring.size) / ring.r) + (GAP * ring.size) / ring.r + line.half;
    ring.lines.push(line);
  });
}

/** The closed circles, and whoever waits for one of them, shut inside. */
function circleOf(loops, trapped, { width, height, unit, reach, top }) {
  if (!loops.length) return { circles: [], inside: [] };
  const space = 1.3; // em between two names, where the heavy arc runs
  const from = top + 26 * unit;
  const room = height - 40 * unit - from;
  const share = width / loops.length;
  const circles = loops.map((loop, index) => {
    const lines = loop.map((issue) => lineOf(issue, issue.title));
    const round = lines.reduce((sum, line) => sum + line.em + space, 0) / (2 * Math.PI);
    const size = Math.min(104 * unit, room / 2 / (round + reach.out + 0.05), (share * 0.46) / (round + reach.out));
    const r = round * size;
    const full = r + (reach.out + 0.05) * size;
    const centre = [share * (index + 0.5), from + full + Math.max(0, room - 2 * full) / 2];
    let at = (-lines[0].em * size) / r / 2;
    for (const line of lines) {
      const half = (line.em * size) / r / 2;
      const angle = at + half;
      // Letters past three and nine o'clock would stand on their heads, so they turn around.
      Object.assign(line, { at: angle, half, centre, r, size, flip: Math.cos(angle) < -0.001 });
      at += ((line.em + space) * size) / r;
    }
    return { lines, r, size, centre, pad: (0.4 * size) / r };
  });
  const free = new Set(trapped);
  const inside = circles.flatMap(({ lines, r, size, centre }) => {
    const caught = [...free].filter((issue) => issue.upstream.has(lines[0].key)).map((issue) => {
      free.delete(issue);
      return lineOf(issue, issue.title);
    });
    const flat = 60 * r; // the names inside stand on almost straight lines
    const small = Math.min(
      58 * unit, (1.3 * (r - reach.in * size)) / (1.5 * Math.max(1, caught.length)),
      ...caught.map((line) => (1.5 * (r - (reach.in + 0.2) * size)) / line.em),
    );
    return caught.map((line, index) => {
      const y = centre[1] + (index - (caught.length - 1) / 2) * 1.5 * small;
      return Object.assign(line, { at: 0, half: (line.em * small) / flat / 2, centre: [centre[0], y + flat], r: flat, size: small, flip: false });
    });
  });
  return { circles, inside };
}

/** The line of a ring is drawn only between its titles: `[from, to]` in angles, `turn` added to every title. */
export function arcsOf({ lines, size, r }, turn, unit) {
  const pad = (PAD * size) / r;
  const visible = lines.map((line) => [line.at + turn - line.half - pad, line.at + turn + line.half + pad])
    .filter(([from, to]) => to > -Math.PI / 2 && from < Math.PI / 2).sort((a, b) => a[0] - b[0]);
  const stops = [-Math.PI / 2, ...visible.flat(), Math.PI / 2];
  const arcs = [];
  for (let index = 0; index < stops.length; index += 2) {
    if ((stops[index + 1] - stops[index]) * r > 150 * unit) arcs.push([stops[index], stops[index + 1]]);
  }
  return arcs;
}

/** Of a title: how far it is out of line, in em. `shareOf(key)` is the confirmed share of a blocker, 'done' when it is finished. */
export function slipOf(issue, shareOf) {
  if (!issue.blockers.length) return issue.unknown ? SLIP : 0;
  const parts = issue.blockers.map((key) => {
    const share = shareOf(key);
    return share === 'done' ? 0 : 1 - 0.85 * share;
  });
  return (parts.reduce((sum, part) => sum + part, 0) / parts.length) * SLIP;
}
