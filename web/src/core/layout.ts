// Where lanes, columns and cards are, in px. Pure arithmetic over the grid of the engine: nothing on the page is measured.
import type { IssueKey } from './ids.ts';

type Lane = { readonly name: string; readonly index: number; readonly rows: number; readonly issues: readonly IssueKey[] };
type Spot = { readonly identifier: IssueKey; readonly laneIndex: number; readonly col: number; readonly row: number };
export type Edge = {
  readonly id: string;
  readonly from: IssueKey;
  readonly to: IssueKey;
  readonly kind: 'hard' | 'soft';
  readonly directed: boolean;
};
/** What the engine says about places. A snapshot has all of it. */
export type Grid = {
  readonly dag: { readonly columns: number; readonly tentativeCol: number | null };
  readonly lanes: readonly Lane[];
  readonly issues: readonly Spot[];
  readonly edges: readonly Edge[];
};
export type Box = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly col: number;
  readonly row: number;
};
export type Band = {
  readonly name: string;
  readonly index: number;
  readonly rows: number;
  readonly y: number;
  readonly height: number;
  readonly empty: boolean;
};
export type Layout = {
  readonly width: number;
  readonly height: number;
  readonly colX: readonly number[];
  readonly lanes: readonly Band[];
  readonly cards: ReadonlyMap<IssueKey, Box>;
};

export const METRICS = {
  cardW: 204,
  cardH: 144,
  colGap: 60,
  rowGap: 28,
  lanePadY: 22,
  labelW: 112,
  headerH: 34,
  padLeft: 36,
  padRight: 56,
  tentativeGap: 24,
  emptyLaneH: 56,
} as const;
const { cardW, cardH, colGap, rowGap, lanePadY, labelW, headerH, padLeft, padRight, tentativeGap, emptyLaneH } = METRICS;

/** Tentative issues sit at the right edge of a wide board, and a little apart from the last column of a narrow one. When there is nothing else, they start on the left like any other column. */
function columnPositions({ columns, tentativeCol }: Grid['dag'], viewportWidth: number): readonly number[] {
  return Array.from({ length: columns }, (_, col) => {
    const x = labelW + padLeft + col * (cardW + colGap);
    return col === tentativeCol && col > 0 ? Math.max(x + tentativeGap, viewportWidth - padRight - cardW) : x;
  });
}

export function layoutBoard({ dag, lanes, issues }: Omit<Grid, 'edges'>, viewportWidth: number): Layout {
  const colX = columnPositions(dag, viewportWidth);
  const bands: Band[] = [];
  let y = headerH;
  for (const { name, index, rows, issues: held } of lanes) {
    const empty = held.length === 0;
    const height = empty ? emptyLaneH : 2 * lanePadY + rows * cardH + (rows - 1) * rowGap;
    bands.push({ name, index, rows, y, height, empty });
    y += height;
  }
  const cards = new Map<IssueKey, Box>();
  for (const { identifier, laneIndex, col, row } of issues) {
    const [x, band] = [colX[col], bands[laneIndex]];
    if (x === undefined || band === undefined) continue;
    cards.set(identifier, { x, y: band.y + lanePadY + row * (cardH + rowGap), w: cardW, h: cardH, col, row });
  }
  const last = colX.at(-1);
  return { width: Math.max(viewportWidth, last === undefined ? 0 : last + cardW + padRight), height: y, colX, lanes: bands, cards };
}
