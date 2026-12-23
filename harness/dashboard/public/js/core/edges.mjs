// Dependency arrows that never cross a card. A line runs straight wherever there are cards and bends
// only in the gutters, the empty strips between two columns.
//
//   card | gutter | cards or a free band | gutter | card
//         curve     straight               curve

import { METRICS } from './layout.mjs';

const { cardW, cardH, rowGap, lanePadY, emptyLaneH } = METRICS;

const CLEARANCE = 8; // a straight line keeps this much space above and below a card
const PORT_STEP = 16; // between two lines at the side of a card
const PORT_INSET = 30; // from the corner of a card to the first line
const TRACK_STEP = 6; // between two lines in the same channel
const MIDDLE_STEP = 7; // between the middles of two curves in the same gutter
const MIDDLE_RANGE = 0.24; // a middle stays within 26% and 74% of its gutter
const STEEP = 24; // flatter curves look the same wherever they bend
const HEAD = 7; // arrowhead
const TIP_GAP = 5; // between an arrowhead and the card, so that the glow does not swallow it
const LOOP = 40; // how far a line between two cards of one column swings out
const STUB = 20; // the short line of a prerequisite outside the view

const round = (number) => Math.round(number * 10) / 10;
const middleOf = (card) => card.y + card.h / 2;
const clamp = (number, limit) => Math.max(-limit, Math.min(limit, number));
const groupInto = (groups, key, item) => {
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(item);
};

// ---------------------------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------------------------

/** The bands that no card of any column can be in: between rows, between lanes, top and bottom. */
function channelsOf(lanes) {
  const channels = [];
  const add = (top, bottom) => channels.push({ y: (top + bottom) / 2, half: (bottom - top) / 2 - CLEARANCE });
  const paddingOf = (lane) => (lane.empty ? emptyLaneH / 2 : lanePadY);
  lanes.forEach((lane, index) => {
    const above = lanes[index - 1];
    add(above ? lane.y - paddingOf(above) : lane.y, lane.y + paddingOf(lane));
    for (let row = 1; row < lane.rows && !lane.empty; row += 1) {
      const bottom = lane.y + lanePadY + row * (cardH + rowGap);
      add(bottom - rowGap, bottom);
    }
    if (index === lanes.length - 1) add(lane.y + lane.height - paddingOf(lane), lane.y + lane.height);
  });
  return channels;
}

/** How a line passes the columns between its cards: at the height of one of them, or in a channel. */
function pickPassage(from, to, between, channels) {
  const isFree = (y) => between.every((card) => y < card.y - CLEARANCE || y > card.y + card.h + CLEARANCE);
  if (isFree(middleOf(to))) return { level: 'to' };
  if (isFree(middleOf(from))) return { level: 'from' };
  const detour = ({ y }) => Math.abs(middleOf(from) - y) + Math.abs(middleOf(to) - y);
  return { level: 'channel', channel: channels.reduce((best, channel) => (detour(channel) < detour(best) ? channel : best)) };
}

/** One route per edge that can be drawn. `dir` is 1 to the right, -1 to the left, 0 within a column. */
function planRoutes({ cards, lanes }, edges) {
  const channels = channelsOf(lanes);
  const columns = Map.groupBy(cards.values(), (card) => card.col);
  return edges.flatMap((edge) => {
    const from = cards.get(edge.from);
    const to = cards.get(edge.to);
    if (!to || (!from && edge.kind !== 'hard')) return [];
    const route = { id: edge.id, edge, from, to, passage: null, y1: 0, y2: 0, shifts: { first: 0, last: 0 } };
    if (!from) return [{ ...route, dir: 1 }];
    const [left, right] = [from.col, to.col].sort((a, b) => a - b);
    if (right - left > 1) {
      const between = [...columns].flatMap(([col, column]) => (col > left && col < right ? column : []));
      route.passage = pickPassage(from, to, between, channels);
    }
    return [{ ...route, dir: Math.sign(to.col - from.col) }];
  });
}

/** Spreads the lines at each side of a card, in the order of the heights they come from or go to. */
function assignPorts(routes) {
  const sides = new Map();
  for (const route of routes) {
    const { from, to, dir, passage } = route;
    const via = passage?.channel?.y;
    const add = (key, side, end, card, aim) => groupInto(sides, `${key} ${side}`, { route, end, card, aim });
    if (from) add(route.edge.from, dir < 0 ? 'left' : 'right', 'y1', from, via ?? middleOf(to));
    add(route.edge.to, dir > 0 ? 'left' : 'right', 'y2', to, from ? via ?? middleOf(from) : -Infinity);
  }
  for (const ports of sides.values()) {
    ports.sort((a, b) => a.aim - b.aim || (a.route.id < b.route.id ? -1 : 1));
    const step = Math.min(PORT_STEP, (cardH - 2 * PORT_INSET) / Math.max(1, ports.length - 1));
    ports.forEach(({ route, end, card }, index) => {
      route[end] = middleOf(card) + (index - (ports.length - 1) / 2) * step;
    });
  }
}

/** Gives lines that share a part of a channel different heights within it. */
function assignTracks(routes) {
  const channels = new Map();
  for (const route of routes) {
    const channel = route.passage?.channel;
    if (!channel) continue;
    const [left, right] = [route.from.col, route.to.col].sort((a, b) => a - b);
    groupInto(channels, channel, { route, left, right });
  }
  for (const [channel, lines] of channels) {
    // From left to right, a new track opens only where all others are taken.
    lines.sort((a, b) => a.left - b.left || (a.route.id < b.route.id ? -1 : 1));
    const tracks = []; // the column where the last line of each track ends
    for (const { route, left, right } of lines) {
      const free = tracks.findIndex((end) => end <= left);
      const track = free === -1 ? tracks.length : free;
      tracks[track] = right;
      // 0, then alternating below and above the middle of the channel
      const offset = Math.ceil(track / 2) * TRACK_STEP * (track % 2 ? 1 : -1);
      route.via = channel.y + clamp(offset, channel.half);
    }
  }
}

const passageY = ({ passage, y1, y2, via }) => ({ from: y1, to: y2, channel: via })[passage.level];

/** The curves of a route: `{ part, gutter, y1, y2 }`, where gutter `n` is right of column `n`. */
function curvesOf(route) {
  const { from, to, dir, passage, y1, y2 } = route;
  if (!from || dir === 0) return [];
  const gutterAfter = (col) => (dir > 0 ? col : col - 1);
  if (!passage) return [{ part: 'first', gutter: gutterAfter(from.col), y1, y2 }];
  const y = passageY(route);
  return [
    { part: 'first', gutter: gutterAfter(from.col), y1, y2: y },
    { part: 'last', gutter: gutterAfter(to.col - dir), y1: y, y2 },
  ];
}

/**
 * Moves the middles of steep curves in one gutter apart. Rising curves come first, from the highest
 * start down, then falling ones from the lowest start up: in that order they cross the least.
 */
function spreadCurves(routes, colX) {
  const gutters = new Map();
  for (const route of routes) {
    for (const { part, gutter, y1, y2 } of curvesOf(route)) {
      if (Math.abs(y2 - y1) < STEEP) continue;
      const [left, right] = route.dir > 0 ? [y1, y2] : [y2, y1];
      groupInto(gutters, gutter, { route, part, left, falls: right > left });
    }
  }
  for (const [gutter, curves] of gutters) {
    curves.sort((a, b) => a.falls - b.falls || (a.falls ? b.left - a.left : a.left - b.left) || (a.route.id < b.route.id ? -1 : 1));
    const width = colX[gutter + 1] - colX[gutter] - cardW;
    const step = Math.min(MIDDLE_STEP / width, (2 * MIDDLE_RANGE) / Math.max(1, curves.length - 1));
    curves.forEach(({ route, part }, index) => {
      route.shifts[part] = (index - (curves.length - 1) / 2) * step * route.dir;
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------

function headPath(x, y, dir) {
  const back = round(x - dir * HEAD);
  return `M${back} ${round(y - 4)}L${round(x)} ${round(y)}L${back} ${round(y + 4)}Z`;
}

/** Both control points have the same x, so the curve leaves and arrives level and stays in between. */
function curveTo(x1, y1, x2, y2, shift) {
  if (Math.abs(y1 - y2) < 0.5) return `H${round(x2)}`;
  const middle = round(x1 + (x2 - x1) * (0.5 + shift));
  return `C${middle} ${round(y1)} ${middle} ${round(y2)} ${round(x2)} ${round(y2)}`;
}

function draw(route, colX) {
  const { id, edge, from, to, dir, passage, y1, y2, shifts } = route;
  if (!from) {
    const tip = to.x - TIP_GAP;
    const start = [to.x - STUB, round(y2)];
    return { id, edge, d: `M${start[0]} ${start[1]}H${tip - HEAD}`, head: headPath(tip, y2, 1), dot: start };
  }

  const facesRight = dir > 0; // the side of `to` where the line arrives is on its left
  const tip = facesRight ? to.x - (edge.directed ? TIP_GAP : 0) : to.x + to.w + (edge.directed ? TIP_GAP : 0);
  const x1 = dir < 0 ? from.x : from.x + from.w;
  const x2 = edge.directed ? tip + (facesRight ? -HEAD : HEAD) : tip;
  const head = edge.directed ? headPath(tip, y2, facesRight ? 1 : -1) : null;
  const start = `M${x1} ${round(y1)}`;
  if (dir === 0) {
    const swing = x1 + LOOP;
    return { id, edge, d: `${start}C${swing} ${round(y1)} ${swing} ${round(y2)} ${x2} ${round(y2)}`, head, dot: null };
  }
  if (!passage) return { id, edge, d: start + curveTo(x1, y1, x2, y2, shifts.first), head, dot: null };

  const y = passageY(route);
  const [near, far] = facesRight ? [0, cardW] : [cardW, 0];
  const enter = colX[from.col + dir] + near;
  const leave = colX[to.col - dir] + far;
  const d = `${start}${curveTo(x1, y1, enter, y, shifts.first)}H${leave}${curveTo(leave, y, x2, y2, shifts.last)}`;
  return { id, edge, d, head, dot: null };
}

/**
 * Paths for the edges of a snapshot, in the same order. Edges to issues outside the view are left
 * out, except hard prerequisites, which become a short line that starts at `dot`.
 */
export function routeEdges(layout, edges) {
  const routes = planRoutes(layout, edges);
  assignPorts(routes);
  assignTracks(routes);
  spreadCurves(routes, layout.colX);
  return routes.map((route) => draw(route, layout.colX));
}
