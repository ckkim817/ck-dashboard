// One issue, opened along its seam. What it waited for stands outside, what waits for it inside, and its criteria in between.

import { agenda, page, plain } from '../../model/agenda.mjs';
import { wrap } from '../../model/fit.mjs';
import { isPast } from '../../model/state.mjs';
import { lettersOf, WHOLE } from './letters.mjs';
import { colorOf, stylesOf } from './picture.mjs';
import { slipOf } from './rings.mjs';
import { broken, emOf, INK, lineOf } from './type.mjs';

const LONG = 11; // em. A longer title parts between its two lines instead of being cut
const LEADING = 1.3;
const BETWEEN = 0.62; // em between two criteria
const STAGGER = 0.04; // s from one criterion to the next

export function openPage(model, key, from, dial) {
  const { unit, width, height, reach } = dial;
  const issue = model.get(key);
  const over = isPast(issue);
  const one = lineOf(issue, issue.title);
  const two = one.em > LONG ? broken(issue, 2) : null;
  const foot = height - 38 * unit;
  const side = width - 88 * unit;
  const cy = (two ? 2.3 : 1.9) * height;
  const centre = [width / 2, cy];
  const items = [];

  /** The ends of an arc hang lower than its middle: the radius at which the lowest ink of a line stands at `y`. */
  const restingAt = (em, size, y) => {
    let r = cy - y;
    for (let step = 0; step < 24; step += 1) r = reach.in * size + (cy - y) / Math.cos(Math.min(1.2, (em * size) / 2 / r));
    return r;
  };

  // ---- the neighbours, a few on every ring
  const emOfRow = (row) => row.reduce((sum, line) => sum + line.em, 0) + 1.4 * (row.length - 1);
  const rowsOf = (issues, size) => {
    const rows = [];
    for (const line of issues.map((other) => lineOf(other, other.title))) {
      const last = rows.at(-1);
      if (last && (emOfRow(last) + 1.4 + line.em) * size <= Math.min(side, 1300 * unit)) last.push(line);
      else rows.push([line]);
    }
    return rows.map((row) => ({ row, em: emOfRow(row), size: Math.min(size, (0.96 * side) / emOfRow(row)) }));
  };
  const setRow = ({ row, em, size }, r, lookOf) => {
    let at = (-em * size) / r / 2;
    for (const line of row) {
      const half = (line.em * size) / r / 2;
      const other = line.issue;
      items.push({
        id: other.key, kind: 'text', key: other.key, chars: line.letters.map(({ char }) => char), ...stylesOf(other),
        color: colorOf(other), centre, size,
        letters: lettersOf(line, lookOf(other), { r, size, at: at + half, centre, flip: false }), fade: 1,
      });
      at += 2 * half + (1.4 * size) / r;
    }
  };
  let outer = cy - 40 * unit; // what is left between the neighbours, seen from the outside and from the inside
  let inner = cy - foot;
  for (const row of rowsOf(issue.before.map(model.get), 30 * unit)) {
    const r = outer - reach.out * row.size;
    setRow(row, r, (other) => () => ({ seam: other.state === 'canceled' ? 0.14 : 0, slip: 0 }));
    outer = r - reach.in * row.size - 20 * unit;
  }
  for (const row of rowsOf(issue.dependents.map(model.get), 34 * unit).reverse()) {
    const r = Math.max(inner + reach.in * row.size, restingAt(row.em, row.size, foot));
    setRow(row, r, (other) => {
      const slip = slipOf(other, (blocker) => model.get(blocker).ac.share) / 2;
      return () => ({ seam: isPast(other) ? 0 : 0.05, slip });
    });
    inner = r + reach.out * row.size + 18 * unit;
  }

  // ---- the title. A short one is cut and each half keeps the ghost of the other, a long one parts between its two lines
  const widest = two ? Math.max(...two.map((line) => line.em)) : one.em;
  const size = Math.min((two ? 92 : 150) * unit, (1420 * unit) / widest, side / widest);
  const [first, last] = two ?? [one, one];
  const outside = outer - reach.out * size;
  const inside = Math.max(inner + reach.in * size, restingAt(last.em, size, foot));
  const lay = (line, r) => lettersOf(line, WHOLE, { r, size, at: 0, centre, flip: false });
  const [upper, lower] = [lay(first, outside), lay(last, inside)];
  const title = {
    id: key, kind: 'text', key, chars: [...issue.title.replaceAll(' ', '')], color: colorOf(issue), centre, size, up: 'fill', lo: 'fill', fade: 1,
    letters: two ? [...upper, ...lower] : upper.map((letter, index) => [...letter.slice(0, 3), ...lower[index].slice(3)]),
  };
  if (!two) {
    const ghost = { kind: 'text', chars: title.chars, color: INK.ghost, centre, size, fade: 1, late: 0.3 };
    items.push(
      { ...ghost, id: 'ghost outside', letters: upper, up: 'none', lo: 'thin' },
      { ...ghost, id: 'ghost inside', letters: lower, up: 'thin', lo: 'none' },
    );
  }
  items.push(title);

  // ---- between the halves: the key and the summary, then the criteria
  const top = outside - reach.in * size - 26 * unit;
  const bottom = inside + reach.out * size + 24 * unit;
  const across = Math.min(1240 * unit, 0.94 * side);
  const small = 27 * unit;
  const wrapped = (text, px) => wrap(text, across / px, emOf);
  const intro = wrapped(`${key}. ${plain(issue.summary)}`.trim(), small);
  const head = intro.length * small * LEADING + 20 * unit;
  const heightOf = (px, list) => list.reduce((sum, item) => sum + wrapped(item.text, px).length * px * LEADING + BETWEEN * px, -BETWEEN * px);
  const set = page(agenda(issue), {
    from, max: 46 * unit, min: Math.max(20, 27 * unit), floor: Math.max(16, 20 * unit), room: 0.88 * (top - bottom) - head,
    height: heightOf, foot: () => 1.7 * small,
  });
  let r = top - Math.max(0, top - bottom - head - heightOf(set.size, set.items)) / 2;
  const put = (text, px, { id, part, color, look = WHOLE, late }) => {
    const line = lineOf(null, text);
    const middle = r - reach.out * px;
    items.push({
      id, kind: 'text', part, chars: line.letters.map(({ char }) => char), color, centre, size: px, up: 'fill', lo: 'fill', fade: 1, late,
      letters: lettersOf(line, look, { r: middle, size: px, at: 0, centre, flip: false }),
    });
    r -= px * LEADING;
    return { half: (line.em * px) / 2 / middle, r: middle };
  };
  intro.forEach((text, index) => put(text, small, { id: `summary ${index}`, part: 'summary', color: INK.past, late: 0.1 }));
  r -= 20 * unit;
  set.items.forEach((item, order) => {
    const met = item.checked;
    const late = 0.12 + STAGGER * Math.abs(order - (set.items.length - 1) / 2);
    wrapped(item.text, set.size).forEach((text, index) => {
      const isCut = !met && set.size >= 34 * unit;
      const row = put(text, set.size, {
        id: `ac/${item.no} ${index}`, part: `ac/${item.no}`, color: met || over ? INK.past : INK.ink,
        look: isCut ? () => ({ seam: 0.09, slip: 0 }) : WHOLE, late,
      });
      if (!met) return; // a criterion that is met is a closed ring again
      const from_ = row.half + (26 * unit) / row.r;
      const to = Math.min(from_ + (170 * unit) / row.r, Math.asin(Math.min(1, side / 2 / row.r)));
      if (to <= from_) return;
      for (const [start, end, name] of [[from_, to, 'right'], [-to, -from_, 'left']]) {
        items.push({
          id: `met/${item.no} ${index} ${name}`, kind: 'arc', centre, r: row.r, from: start, to: end, width: 2 * unit,
          color: INK.past, fade: 1, late,
        });
      }
    });
    r -= BETWEEN * set.size;
  });
  if (set.note) put(set.note, small, { id: 'note', part: 'note', color: INK.past, late: 0.2 });
  return { items, page: { from, shown: set.items.length, total: issue.ac.total } };
}
