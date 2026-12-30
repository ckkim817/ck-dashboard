// Every width of a window with every number of columns, and every height of three lanes: no two cards come too close, and none leaves the board.
import { METRICS as M } from '../src/core/layout.ts';

/** `rows`: how many rows each lane has. A lane without any holds no issue. */
const board = (columns, isTentative, rows) => {
  const spots = rows.flatMap((count, laneIndex) =>
    Array.from({ length: count * columns }, (_, i) => ({ laneIndex, col: i % columns, row: Math.floor(i / columns) })),
  );
  const issues = spots.map((spot, i) => ({ identifier: `DEMO-${i + 1}`, ...spot }));
  return {
    dag: { columns, tentativeCol: isTentative ? columns - 1 : null },
    lanes: rows.map((count, index) => ({
      name: `L${index}`,
      index,
      rows: Math.max(count, 1),
      issues: issues.filter(({ laneIndex }) => laneIndex === index).map(({ identifier }) => identifier),
    })),
    issues,
  };
};
const UP_TO_4 = [0, 1, 2, 3, 4];
const HEIGHTS = UP_TO_4.flatMap((a) => UP_TO_4.flatMap((b) => UP_TO_4.map((c) => [a, b, c])));

/** `layoutBoard` of core/layout.ts or of a changed copy. Returns how often it ran, and the boards that are wrong. */
export function overlaps(layoutBoard) {
  let count = 0;
  const wrong = [];
  for (let columns = 1; columns <= 12; columns += 1)
    for (const isTentative of [false, true]) {
      const one = board(columns, isTentative, [1]);
      for (let width = 0; width <= 5120; width += 1) {
        const { colX, width: all } = layoutBoard(one, width);
        count += 1;
        const isTight = colX.some((x, i) => i > 0 && x - colX[i - 1] - M.cardW < M.colGap);
        if (isTight || colX.at(-1) + M.cardW + M.padRight > all) wrong.push(`${columns} columns, ${width} px`);
      }
    }
  for (const rows of HEIGHTS) {
    const { cards, height } = layoutBoard(board(1, false, rows), 1440);
    count += 1;
    const tops = [...cards.values()].map(({ y }) => y).sort((a, b) => a - b);
    const isTight = tops.some((y, i) => y < (i === 0 ? M.headerH : tops[i - 1] + M.cardH + M.rowGap));
    const isLost = cards.size !== rows.reduce((sum, some) => sum + some, 0) || (tops.at(-1) ?? 0) + M.cardH > height;
    if (isTight || isLost) wrong.push(`lanes of ${rows.join(', ')} rows`);
  }
  return { count, wrong };
}
