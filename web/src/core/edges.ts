// Dependency arrows that never cross a card. A line runs straight wherever there are cards and bends only in the gutters, the empty strips between two columns.
//
//   card | gutter | cards or a free band | gutter | card
//         curve     straight               curve
import { METRICS, type Band, type Box, type Edge, type Layout } from './layout.ts';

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

type Channel = { readonly y: number; readonly half: number };
/** The strip between two columns, from `left` to `right`. */
type Gutter = { readonly left: number; readonly right: number };
type Passage = { readonly level: 'from' | 'to' } | { readonly level: 'channel'; readonly channel: Channel };
/** The gutters behind the first card and before the second one, and what is between them. A line to the next column has one gutter, and a line within a column has none. */
type Way = { readonly first: Gutter; readonly last: Gutter; readonly passage: Passage | null };
/** `dir`: 1 to the right, -1 to the left. */
type Route = { readonly edge: Edge; readonly from: Box | null; readonly to: Box; readonly dir: -1 | 1; readonly way: Way | null };
type Part = 'first' | 'last';
export type Line = {
  readonly id: string;
  readonly edge: Edge;
  readonly d: string;
  readonly head: string | null;
  readonly dot: readonly [number, number] | null;
};

const round = (number: number): number => Math.round(number * 10) / 10;
const middleOf = (card: Box): number => card.y + card.h / 2;
const clamp = (number: number, limit: number): number => Math.max(-limit, Math.min(limit, number));
const byId = (a: Route, b: Route): number => (a.edge.id < b.edge.id ? -1 : 1);
function groupInto<K, T>(groups: Map<K, T[]>, key: K, item: T): void {
  const group = groups.get(key);
  if (group === undefined) groups.set(key, [item]);
  else group.push(item);
}

function guttersOf(colX: readonly number[]): readonly Gutter[] {
  const gutters: Gutter[] = [];
  let before: number | null = null;
  for (const x of colX) {
    if (before !== null) gutters.push({ left: before + cardW, right: x });
    before = x;
  }
  return gutters;
}
/** The bands that no card of any column can be in: between rows, between lanes, top and bottom. */
function channelsOf(lanes: readonly Band[]): readonly Channel[] {
  const channels: Channel[] = [];
  const add = (top: number, bottom: number): void => {
    channels.push({ y: (top + bottom) / 2, half: (bottom - top) / 2 - CLEARANCE });
  };
  const paddingOf = (lane: Band): number => (lane.empty ? emptyLaneH / 2 : lanePadY);
  lanes.forEach((lane, index) => {
    const above = index === 0 ? undefined : lanes[index - 1];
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
function pickPassage(from: Box, to: Box, between: readonly Box[], channels: readonly Channel[]): Passage {
  const isFree = (y: number): boolean => between.every((card) => y < card.y - CLEARANCE || y > card.y + card.h + CLEARANCE);
  if (isFree(middleOf(to))) return { level: 'to' };
  if (isFree(middleOf(from))) return { level: 'from' };
  const detour = ({ y }: Channel): number => Math.abs(middleOf(from) - y) + Math.abs(middleOf(to) - y);
  return { level: 'channel', channel: channels.reduce((best, channel) => (detour(channel) < detour(best) ? channel : best)) };
}
/** One route per edge that can be drawn. */
function planRoutes({ cards, lanes, colX }: Layout, edges: readonly Edge[]): readonly Route[] {
  const [channels, gutters] = [channelsOf(lanes), guttersOf(colX)];
  const all = [...cards.values()];
  const wayOf = (from: Box, to: Box): Way | null => {
    const [left, right] = [Math.min(from.col, to.col), Math.max(from.col, to.col)];
    const crossed = gutters.slice(left, right);
    const [first, last] = from.col < to.col ? [crossed[0], crossed.at(-1)] : [crossed.at(-1), crossed[0]];
    if (first === undefined || last === undefined) return null;
    const between = all.filter(({ col }) => col > left && col < right);
    return { first, last, passage: first === last ? null : pickPassage(from, to, between, channels) };
  };
  return edges.flatMap((edge): readonly Route[] => {
    const [from, to] = [cards.get(edge.from) ?? null, cards.get(edge.to)];
    if (to === undefined || (from === null && edge.kind !== 'hard')) return [];
    return [{ edge, from, to, dir: from !== null && from.col > to.col ? -1 : 1, way: from && wayOf(from, to) }];
  });
}
/** The height at which a line passes the columns between its cards, when that is not the height of one of them. */
const channelOf = ({ way }: Route): Channel | null => (way?.passage?.level === 'channel' ? way.passage.channel : null);

/** Spreads the lines at each side of a card, in the order of the heights they come from or go to. `starts` lacks the lines that come from outside. */
function portsOf(routes: readonly Route[]) {
  type Port = { readonly route: Route; readonly heights: Map<Route, number>; readonly card: Box; readonly aim: number };
  const starts = new Map<Route, number>();
  const ends = new Map<Route, number>(routes.map((route) => [route, 0]));
  const sides = new Map<string, Port[]>();
  for (const route of routes) {
    const { edge, from, to, dir, way } = route;
    const via = channelOf(route)?.y;
    if (from !== null)
      groupInto(sides, `${edge.from} ${way !== null && dir < 0 ? 'left' : 'right'}`, {
        route,
        heights: starts,
        card: from,
        aim: via ?? middleOf(to),
      });
    const aim = from === null ? -Infinity : (via ?? middleOf(from));
    groupInto(sides, `${edge.to} ${from === null || (way !== null && dir > 0) ? 'left' : 'right'}`, {
      route,
      heights: ends,
      card: to,
      aim,
    });
  }
  for (const ports of sides.values()) {
    ports.sort((a, b) => a.aim - b.aim || byId(a.route, b.route));
    const step = Math.min(PORT_STEP, (cardH - 2 * PORT_INSET) / Math.max(1, ports.length - 1));
    ports.forEach(({ route, heights, card }, index) => heights.set(route, middleOf(card) + (index - (ports.length - 1) / 2) * step));
  }
  return { starts, ends };
}
/** Gives lines that share a part of a channel different heights within it. */
function tracksOf(routes: readonly Route[]): ReadonlyMap<Route, number> {
  type Run = { readonly route: Route; readonly left: number; readonly right: number };
  const channels = new Map<Channel, Run[]>();
  for (const route of routes) {
    const { from, to } = route;
    const channel = channelOf(route);
    if (from === null || channel === null) continue;
    groupInto(channels, channel, { route, left: Math.min(from.col, to.col), right: Math.max(from.col, to.col) });
  }
  const heights = new Map<Route, number>();
  for (const [channel, runs] of channels) {
    // From left to right, a new track opens only where all others are taken.
    runs.sort((a, b) => a.left - b.left || byId(a.route, b.route));
    const tracks: number[] = []; // the column where the last line of each track ends
    for (const { route, left, right } of runs) {
      const free = tracks.findIndex((end) => end <= left);
      const track = free === -1 ? tracks.length : free;
      tracks[track] = right;
      // 0, then alternating below and above the middle of the channel
      const offset = Math.ceil(track / 2) * TRACK_STEP * (track % 2 ? 1 : -1);
      heights.set(route, channel.y + clamp(offset, channel.half));
    }
  }
  return heights;
}
type Planned = Route & { readonly y1: number; readonly y2: number; readonly y: number };
/** The curves of a route, each in its gutter. */
function curvesOf({ way, y1, y2, y }: Planned) {
  if (way === null) return [];
  if (way.passage === null) return [{ part: 'first', gutter: way.first, y1, y2 }] as const;
  return [
    { part: 'first', gutter: way.first, y1, y2: y },
    { part: 'last', gutter: way.last, y1: y, y2 },
  ] as const;
}
/** Moves the middles of steep curves in one gutter apart. Rising curves come first, from the highest start down, then falling ones from the lowest start up: in that order they cross the least. */
function shiftsOf(routes: readonly Planned[]): ReadonlyMap<string, number> {
  type Curve = { readonly route: Planned; readonly part: Part; readonly left: number; readonly falls: boolean };
  const gutters = new Map<Gutter, Curve[]>();
  for (const route of routes)
    for (const { part, gutter, y1, y2 } of curvesOf(route)) {
      if (Math.abs(y2 - y1) < STEEP) continue;
      const [left, right] = route.dir > 0 ? [y1, y2] : [y2, y1];
      groupInto(gutters, gutter, { route, part, left, falls: right > left });
    }
  const shifts = new Map<string, number>();
  for (const [gutter, curves] of gutters) {
    curves.sort((a, b) => Number(a.falls) - Number(b.falls) || (a.falls ? b.left - a.left : a.left - b.left) || byId(a.route, b.route));
    const step = Math.min(MIDDLE_STEP / (gutter.right - gutter.left), (2 * MIDDLE_RANGE) / Math.max(1, curves.length - 1));
    curves.forEach(({ route, part }, index) => {
      shifts.set(`${part} ${route.edge.id}`, (index - (curves.length - 1) / 2) * step * route.dir);
    });
  }
  return shifts;
}

function headPath(x: number, y: number, dir: 1 | -1): string {
  const back = round(x - dir * HEAD);
  return `M${back} ${round(y - 4)}L${round(x)} ${round(y)}L${back} ${round(y + 4)}Z`;
}
/** Both control points have the same x, so the curve leaves and arrives level and stays in between. */
function curveTo(x1: number, y1: number, x2: number, y2: number, shift: number): string {
  if (Math.abs(y1 - y2) < 0.5) return `H${round(x2)}`;
  const middle = round(x1 + (x2 - x1) * (0.5 + shift));
  return `C${middle} ${round(y1)} ${middle} ${round(y2)} ${round(x2)} ${round(y2)}`;
}
function draw({ edge, from, to, dir, way, y1, y2, y }: Planned, shifts: ReadonlyMap<string, number>): Line {
  const { id } = edge;
  if (from === null) {
    const tip = to.x - TIP_GAP;
    const dot = [to.x - STUB, round(y2)] as const;
    return { id, edge, d: `M${dot[0]} ${dot[1]}H${tip - HEAD}`, head: headPath(tip, y2, 1), dot };
  }
  const isRight = way !== null && dir > 0; // then it arrives on the left side of its card, and otherwise on the right side
  const gap = edge.directed ? TIP_GAP : 0;
  const tip = isRight ? to.x - gap : to.x + to.w + gap;
  const x1 = way !== null && dir < 0 ? from.x : from.x + from.w;
  const x2 = edge.directed ? tip + (isRight ? -HEAD : HEAD) : tip;
  const head = edge.directed ? headPath(tip, y2, isRight ? 1 : -1) : null;
  const start = `M${x1} ${round(y1)}`;
  const shiftOf = (part: Part): number => shifts.get(`${part} ${id}`) ?? 0;
  if (way === null) {
    const swing = x1 + LOOP;
    return { id, edge, d: `${start}C${swing} ${round(y1)} ${swing} ${round(y2)} ${x2} ${round(y2)}`, head, dot: null };
  }
  if (way.passage === null) return { id, edge, d: start + curveTo(x1, y1, x2, y2, shiftOf('first')), head, dot: null };
  const [enter, leave] = isRight ? [way.first.right, way.last.left] : [way.first.left, way.last.right];
  const d = `${start}${curveTo(x1, y1, enter, y, shiftOf('first'))}H${leave}${curveTo(leave, y, x2, y2, shiftOf('last'))}`;
  return { id, edge, d, head, dot: null };
}
/** Paths for the edges of a board, in the same order. Edges to issues outside the view are left out, except hard prerequisites, which become a short line that starts at `dot`. */
export function routeEdges(layout: Layout, edges: readonly Edge[]): readonly Line[] {
  const routes = planRoutes(layout, edges);
  const [{ starts, ends }, tracks] = [portsOf(routes), tracksOf(routes)];
  const planned = [...ends].map(([route, y2]): Planned => {
    const y1 = starts.get(route) ?? y2;
    return { ...route, y1, y2, y: tracks.get(route) ?? (route.way?.passage?.level === 'from' ? y1 : y2) };
  });
  const shifts = shiftsOf(planned);
  return planned.map((route) => draw(route, shifts));
}
