// An opened issue takes the whole wall: what pressed it lies on top, what waits for it below, its criteria are the lines between.

import { agenda, page, plain } from '../../model/agenda.mjs';
import { wrap } from '../../model/fit.mjs';
import { latestFirst, spill, strips } from './print.mjs';
import { INK, blockRuns, compose, inkFor, printLine } from './set.mjs';
import { PRINT, spanOf, standard } from './type.mjs';

const LEADING = 1.34; // from line to line
const PARAGRAPH = 0.5; // and between two criteria
const MARGIN = 40;
const ALL = 9; // rows, enough for every neighbour

/** The runs of the page, and which criteria it shows: `{ runs, page: { from, shown, total } }`. */
export function openPage(model, key, from, width, height) {
  const unit = Math.min(width / 1600, height / 1000);
  const margin = MARGIN * unit;
  const across = width - 2 * margin;
  const floor = height - margin;
  const issue = model.get(key);
  const color = inkFor(issue);
  const runs = [];
  let y = margin;

  const print = (id, text, at, size, s, paint) => printLine({
    text, x: margin, y: at, height: size, s, face: PRINT, part: id.split(':')[0], pieces: [{ id, text, at: 0, color: paint }],
  });

  const before = issue.before.map(model.get).sort(latestFirst); // as on the wall, so that no name has to pass another
  if (before.length) {
    const names = strips(before, { x: margin, y, width: across, height: 30 * unit, unit, rows: ALL });
    runs.push(...names.runs);
    y += names.height + 10 * unit;
  }
  const after = issue.dependents.map(model.get);
  const below = after.length ? strips(after, { x: margin, y: 0, width: across, height: 40 * unit, unit, s: 0.8, rows: ALL }) : null;
  if (below) runs.push(...below.runs.map((run) => ({ ...run, y: run.y + floor - below.height })));

  const title = compose(issue, 1, across, 330 * unit, unit, { grow: 1.1 });
  if (issue.state === 'canceled') runs.push(...dropped(issue, title, margin, y, color));
  else runs.push(...blockRuns(issue, title, margin, y));
  y += title.h + 26 * unit;

  const tall = standard(PRINT);
  const linesOf = (text, size, s) => (
    wrap(text, Math.min(across, 1400 * unit), (part) => (spanOf(part, PRINT) * size) / (tall.above + tall.below) / s));
  const small = 32 * unit;
  linesOf(`${issue.key}. ${plain(issue.summary)}`, small, 1).forEach((text, index) => {
    runs.push(...print(`summary:${index}`, text, y, small, 1, color));
    y += small * 1.34;
  });
  y += 22 * unit;

  // A confirmed criterion lies flat and dark. An open one still stands.
  const lookOf = (item, size) => (item.checked ? [Math.min(34 * unit, size), 0.72] : [size, 1]);
  const heightOf = (size, items) => items.reduce((total, item) => {
    const [high, s] = lookOf(item, size);
    return total + linesOf(item.text, high, s).length * high * LEADING + PARAGRAPH * high;
  }, 0);
  const end = floor - (below ? below.height + 30 * unit : 0);
  const sheet = page(agenda(issue), {
    from, max: 78 * unit, min: Math.max(20, 36 * unit), tight: 30 * unit, few: 3, floor: Math.max(16, 20 * unit), room: end - y,
    height: heightOf, foot: () => small * 1.6,
  });
  for (const item of sheet.items) {
    const [size, s] = lookOf(item, sheet.size);
    linesOf(item.text, size, s).forEach((text, index) => {
      runs.push(...print(`ac/${item.no}:${index}`, text, y, size, s, item.checked ? INK.dark : color));
      y += size * LEADING;
    });
    y += PARAGRAPH * size;
  }
  if (sheet.note) runs.push(...print('note:0', sheet.note, y + 4 * unit, small, 1, INK.dark));
  return { runs, title, page: { from: sheet.from, shown: sheet.items.length, total: issue.ac.total } };
}

/** The title of a canceled issue: large type whose letters have come loose. */
function dropped(issue, set, x, y, color) {
  let top = y;
  let from = 0;
  return set.lines.flatMap((line) => {
    const runs = spill(issue, line.text, {
      x, y: top, height: line.h, sx: line.sx / 1.1, sy: line.sy / 1.1, color, from, least: 3, more: 5, drop: 0.06,
    });
    top += line.h + set.gap;
    from += line.text.length + 1;
    return runs;
  });
}
