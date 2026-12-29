// The dial at rest as a list of things to draw. The same list is what an opened issue comes from and goes back to.

import { isPast } from '../../model/state.mjs';
import { mix } from '../color.mjs';
import { closedOf, lettersOf, turned, WHOLE, zipOf } from './letters.mjs';
import { arcsOf, slipOf } from './rings.mjs';
import { arcPath } from './stage.mjs';
import { INK, OPEN, SLIP } from './type.mjs';

const GONE = 0.14; // em, the seam of a canceled title
const LOCKED = 0.09; // em, the seam of a title in a circle

export const colorOf = ({ state }) => ({ done: INK.past, canceled: INK.past, live: INK.hot })[state] ?? INK.ink;
/** An undecided title is only an outline, and what is not known leaves the inner pieces open. */
export const stylesOf = ({ state, unknown }) => (state === 'tentative' ? { up: 'thin', lo: 'thin' } : { up: 'fill', lo: unknown ? 'thin' : 'fill' });

/**
 * `turnOf(ring | circle)` is how far it has turned, `fadeOf(key)` how strong the pieces of a title are, `hand` the zip that is
 * being pulled: `{ key, freed, amount, pop }`.
 */
export function createPicture(dial, model) {
  const known = new Map(); // the letters of a title change only with its zip and its slip
  const { unit, reach, centre } = dial;

  function lettersIn(title, hand) {
    const { issue, lines, key } = title;
    const isHeld = hand?.key === key;
    const pull = isHeld ? hand.amount : 0;
    const shareOf = (blocker) => {
      const { share } = model.get(blocker).ac;
      if (blocker !== hand?.key) return share;
      const near = share + (1 - share) * hand.amount;
      return hand.pop >= 1 ? 'done' : near + (1 / 0.85 - near) * hand.pop; // the rest of the way is the snap into line
    };
    const slip = title.circle || issue.state === 'cycle' ? -SLIP : slipOf(issue, shareOf);
    const id = `${pull}/${slip}`;
    const last = known.get(key);
    if (last?.id === id) return last.letters;
    const zip = zipOf(issue, { pull, slip });
    const look = {
      done: () => WHOLE, tentative: () => WHOLE, canceled: () => () => ({ seam: GONE, slip: 0 }), cycle: () => () => ({ seam: LOCKED, slip }),
    }[issue.state] ?? zip;
    const letters = lines.flatMap((line) => lettersOf(line, look(line)));
    known.set(key, { id, letters });
    return letters;
  }

  const gripsOf = (lines) => ({
    d: lines.map(({ centre: middle, r, size, at, half, flip }) => (
      arcPath(middle, r + ((flip ? -1 : 1) * (reach.out - reach.in) * size) / 2, at - half, at + half))).join(''),
    width: (reach.out + reach.in + OPEN) * lines[0].size + 6 * unit,
  });
  for (const title of dial.titles) {
    title.grips = gripsOf(title.lines);
    title.chars = title.lines.flatMap((line) => line.letters.map(({ char }) => char));
  }

  /** How far the two pieces of every open title are out of line, measured on its letters, in px along the ring. */
  function slips() {
    return dial.titles.filter(({ issue }) => !isPast(issue)).map((title) => {
      const radii = title.lines.flatMap(({ letters, r }) => letters.map(() => r));
      const apart = lettersIn(title, null).map(([, , upper, , , lower], index) => Math.abs(upper - lower) * radii[index]);
      return { to: title.key, size: title.lines[0].size, isRing: Boolean(title.circle), least: Math.min(...apart), most: Math.max(...apart) };
    });
  }

  /** Whether any of a title can be seen. Older names wait beyond the right end of their ring. */
  const isInSight = ({ lines: [line], ring }, turn) => !ring || Math.abs(line.at + turn) - line.half < ring.limit + 0.12;

  return {
    slips,
    items({ turnOf, fadeOf, hand, beat }) {
      const items = [];
      for (const title of dial.titles) {
        const { issue, key, lines } = title;
        const turn = turnOf(title.ring ?? title.circle);
        if (!isInSight(title, turn)) continue;
        const [fade, inner] = fadeOf(key);
        const isPulled = hand?.key === key;
        items.push({
          id: key, kind: 'text', key, chars: title.chars, letters: lettersIn(title, hand), ...stylesOf(issue), grips: title.grips,
          centre: lines[0].centre, turn, fade, inner,
          color: isPulled && hand.pop ? mix(colorOf(issue), INK.past, hand.pop) : colorOf(issue), size: lines[0].size,
        });
        if (issue.lead || (isPulled && issue.state !== 'cycle')) {
          items.push(handItem(title, turn, isPulled ? hand.amount : 0, isPulled ? 0 : beat, fade));
        }
      }
      dial.rings.forEach((ring, index) => {
        for (const [order, [from, to]] of arcsOf(ring, turnOf(ring.leader), unit).entries()) {
          items.push({ id: `ring ${index}:${order}`, kind: 'arc', centre, r: ring.r, from, to, width: 1.2 * unit, color: INK.seam, fade: 1 });
        }
      });
      dial.circles.forEach((circle, index) => {
        const turn = turnOf(circle);
        circle.lines.forEach((line, order) => { // a heavy arc leads on to whoever waits for this one
          const next = circle.lines[(order + 1) % circle.lines.length];
          const from = line.at + line.half + circle.pad + turn;
          const to = next.at - next.half - circle.pad + turn + (order === circle.lines.length - 1 ? 2 * Math.PI : 0);
          if (to > from) {
            items.push({
              id: `circle ${index}:${order}`, kind: 'arc', centre: circle.centre, r: circle.r, from, to, width: 3 * unit,
              color: INK.ink, fade: fadeOf(line.key)[0],
            });
          }
        });
      });
      return items;
    },
  };

  /** The pull stands where the seam is being closed right now. */
  function handItem({ key, lines, issue }, turn, pull, beat, fade) {
    const line = lines[Math.min(lines.length - 1, Math.floor(issue.ac.share * lines.length))];
    const angle = line.at - line.half + 2 * line.half * closedOf(line, pull) + turn + beat;
    const out = line.r + (reach.out + OPEN / 2) * line.size + (line.part ? -0.02 * line.size : 12 * unit);
    return {
      id: `hand ${key}`, kind: 'hand', of: key, centre: line.centre, angle, out, inside: line.r - 0.1 * line.size,
      bead: line.part === 0, fade,
    };
  }
}

/** An item that has turned with its ring, as one that has not. Then its letters can travel on their own. */
export const settled = (item) => (item.turn || item.push
  ? {
    ...item, turn: 0, push: null,
    letters: turned(item.letters, item.turn, item.centre).map(([ux, uy, ua, lx, ly, la, size]) => {
      const [dx, dy] = item.push ?? [0, 0];
      return [ux + dx, uy + dy, ua, lx + dx, ly + dy, la, size];
    }),
  }
  : item);
