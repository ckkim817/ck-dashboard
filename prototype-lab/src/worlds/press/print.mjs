// The small print of 눌림: names pressed flat into rows, and type that was dropped and never set again.

import { rng } from '../../model/rng.mjs';
import { inkFor, printLine } from './set.mjs';
import { PRINT, WOOD, advanceOf, inkOf, spanOf, standard } from './type.mjs';

export const ROW = 9; // between two rows
const SPILT = 1.08; // how much wider a line gets when its letters are dropped
export const latestFirst = (a, b) => b.no - a.no;

/**
 * Names in rows that stay ragged on the right. `s` is height against width. Returns `{ runs, height, left }`, where `left` are
 * the issues that did not find a place in `rows` rows.
 */
export function strips(issues, { x, y, width, height, unit, s = 0.72, rows = 4, color = inkFor }) {
  const sy = height / (standard(PRINT).above + standard(PRINT).below);
  const runs = [];
  const left = [];
  let [u, v, row] = [x, y, 1];
  for (const issue of issues) {
    const spilt = issue.state === 'canceled';
    const long = ((spanOf(issue.title, PRINT) * sy) / s) * (spilt ? SPILT : 1);
    const squeeze = Math.min(1, width / long);
    const wide = long * squeeze;
    if (u > x && u + wide > x + width) {
      u = x;
      v += height + ROW * unit;
      row += 1;
    }
    if (row > rows) {
      left.push(issue);
      continue;
    }
    const place = { x: u, y: v, height, face: PRINT };
    if (spilt) runs.push(...spill(issue, issue.title, { ...place, sx: (sy / s) * squeeze, sy, color: color(issue), id: '/' }));
    else runs.push(...printLine({ ...place, text: issue.title, s: s / squeeze, key: issue.key, pieces: wordsOf(issue, color(issue)) }));
    u += wide + 36 * unit;
  }
  return { runs, left, height: row * (height + ROW * unit) - ROW * unit };
}

/** Small names have their own pieces, so that a block of the wall and its small name can take over from each other. */
function wordsOf(issue, color) {
  let at = 0;
  return issue.title.split(' ').map((text, index) => {
    at += text.length + 1;
    return { id: `${issue.key}/${index}`, text, at: at - text.length - 1, color };
  });
}

/** Canceled is pied type: every letter is still there, but the line was dropped. The same issue always falls the same way. */
export function spill(issue, text, { x, y, height, sx, sy, color, face = WOOD, id = ':', from = 0, least = 7, more = 15, drop = 0.45 }) {
  const next = rng(issue.key + text);
  const runs = [];
  let u = x;
  [...text].forEach((letter, index) => {
    const wide = advanceOf(letter, face) * sx;
    if (letter === ' ') {
      u += wide;
      return;
    }
    const ink = inkOf(letter, face);
    const turn = (next() < 0.5 ? -1 : 1) * (least + more * next());
    const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    const [cx, cy] = [u + wide / 2, y + height / 2 + (next() - 0.5) * drop * height];
    // from the middle of the letter to the corner of its line box, turned
    const [dx, dy] = [-((ink.left + ink.right) / 2) * sx, -((ink.above + ink.below) / 2 + ink.baseline - ink.above) * sy];
    runs.push({
      id: `${issue.key}${id}L${from + index}`, key: issue.key, text: letter, face, sx, sy, turn, color, hollow: 0, fade: 1,
      x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos,
    });
    u += wide * SPILT;
  });
  return runs;
}
