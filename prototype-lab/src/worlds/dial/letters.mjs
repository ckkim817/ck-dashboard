// Where the two pieces of every letter stand. A piece is `[x, y, angle]`: the point in the middle of its baseline, and how far
// it leans. A letter is `[...outer piece, ...inner piece, size]`.

import { clamp, lerp } from '../motion.mjs';
import { CUT, OPEN } from './type.mjs';

/** `look(share, own)` answers `{ seam, slip }` in em for a letter at `share` of the title and `own` of its line. */
export function lettersOf(line, look, { r = line.r, size = line.size, at = line.at, centre = line.centre, flip = line.flip } = {}) {
  const side = flip ? -1 : 1;
  const piece = (middle, out, along) => {
    const angle = at + side * ((middle - line.em / 2 + along) * size) / r;
    const base = r + side * (out - CUT) * size;
    return [centre[0] + Math.sin(angle) * base, centre[1] - Math.cos(angle) * base, angle + (flip ? Math.PI : 0)];
  };
  return line.letters.map(({ middle }) => {
    const own = middle / line.em;
    const { seam, slip } = look((line.part + own) / line.parts, own);
    return [...piece(middle, seam / 2, slip / 2), ...piece(middle, -seam / 2, -slip / 2), size];
  });
}

export const WHOLE = () => ({ seam: 0, slip: 0 });

/**
 * The zip of a title: closed from the left as far as the criteria are met, and what is left opens towards the end. `pull` closes
 * the rest, on every line of the title at once, because the hand can go along one ring only.
 */
export function zipOf(issue, { pull = 0, slip = 0 } = {}) {
  const share = lerp(issue.ac.share, 1, pull);
  return (line) => {
    const closed = closedOf(line, pull);
    return (at, own) => ({ slip, seam: own <= closed || share >= 1 ? 0 : OPEN * (0.3 + 0.7 * clamp((at - share) / (1 - share)) ** 0.8) });
  };
}

/** How far a line is zipped up, from 0 to 1. */
export const closedOf = (line, pull) => lerp(clamp(line.issue.ac.share * line.parts - line.part), 1, pull);

/** The same letters after their title has turned around `centre`. */
export function turned(letters, turn, [cx, cy]) {
  if (!turn) return letters;
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  const spin = (x, y, angle) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos, angle + turn];
  return letters.map(([ux, uy, ua, lx, ly, la, size]) => [...spin(ux, uy, ua), ...spin(lx, ly, la), size]);
}

/** On the way from one place to another. Angles take the short way round. */
export function between(from, to, t) {
  if (from === to || t >= 1) return to;
  const near = (a, b) => a + (((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI) * t;
  return to.map((goal, index) => {
    const start = from[index];
    return goal.map((value, place) => (place === 2 || place === 5 ? near(start[place], value) : lerp(start[place], value, t)));
  });
}
