// Where lanes, columns and cards are, in px. Pure arithmetic over the grid of the engine: nothing on
// the page is measured.

export const METRICS = Object.freeze({
  cardW: 204, cardH: 144, colGap: 60, rowGap: 28, lanePadY: 22, labelW: 112, headerH: 34,
  padLeft: 36, padRight: 56, tentativeGap: 24, emptyLaneH: 56,
});
const { cardW, cardH, colGap, rowGap, lanePadY, labelW, headerH, padLeft, padRight, tentativeGap, emptyLaneH } = METRICS;

/**
 * Tentative issues sit at the right edge of a wide board, and a little apart from the last column of
 * a narrow one. When there is nothing else, they start on the left like any other column.
 */
function columnPositions({ columns, tentativeCol }, viewportWidth) {
  const colX = Array.from({ length: columns }, (_, col) => labelW + padLeft + col * (cardW + colGap));
  if (tentativeCol) {
    colX[tentativeCol] = Math.max(colX[tentativeCol] + tentativeGap, viewportWidth - padRight - cardW);
  }
  return colX;
}

export function layoutBoard(snapshot, { viewportWidth = 0 } = {}) {
  const colX = columnPositions(snapshot.dag, viewportWidth);
  let y = headerH;
  const lanes = snapshot.lanes.map(({ name, index, rows, issues }) => {
    const empty = issues.length === 0;
    const height = empty ? emptyLaneH : 2 * lanePadY + rows * cardH + (rows - 1) * rowGap;
    const lane = { name, index, rows, y, height, empty };
    y += height;
    return lane;
  });
  const cards = new Map(snapshot.issues.map(({ identifier, laneIndex, col, row }) => [identifier, {
    x: colX[col], y: lanes[laneIndex].y + lanePadY + row * (cardH + rowGap), w: cardW, h: cardH, col, row,
  }]));
  const right = colX.length ? colX.at(-1) + cardW + padRight : 0;
  return { width: Math.max(viewportWidth, right), height: y, colX, lanes, cards };
}
