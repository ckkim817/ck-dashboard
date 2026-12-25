// The drawing of 합, in SVG. It keeps one element for every item of the picture and touches only what has changed.

import { faded, node, px, writer } from '../svg.mjs';
import { cutOf, INK } from './type.mjs';

let stages = 0;

/** What an item is called from one picture to the next. Another text is another item. */
export const idOf = ({ id, chars }) => (chars ? `${id} ${chars.join('')}` : id);

const onRing = ([cx, cy], r, angle) => `${px(cx + Math.sin(angle) * r)} ${px(cy - Math.cos(angle) * r)}`;
export const arcPath = (centre, r, from, to) => (
  `M${onRing(centre, r, from)}A${px(r)} ${px(r)} 0 ${to - from > Math.PI ? 1 : 0} 1 ${onRing(centre, r, to)}`);

export function createStage(root) {
  const name = `dial${++stages}`;
  const svg = node('svg', { class: 'dial' }, root);
  const defs = node('defs', {}, svg);
  const layers = Object.fromEntries(['arc', 'text', 'hand'].map((kind) => [kind, node('g', {}, svg)]));
  const views = new Map();
  const clips = new Set();

  /** The clip that leaves the outer or the inner piece of a letter, in the coordinates of the letter. */
  function clipOf(side, cut) {
    const id = `${name}${side}${Math.round(cut * 1000)}`;
    if (!clips.has(id)) {
      clips.add(id);
      const height = cut * 100;
      const box = side === 'up' ? { y: -140, height: 140 - height } : { y: -height, height: 120 };
      node('rect', { x: -90, width: 180, ...box }, node('clipPath', { id }, defs));
    }
    return `url(#${id})`;
  }

  /** A title or a line of small print. The outer pieces are the text, the inner ones a copy that is not read aloud. */
  function createText({ chars, key, part }) {
    const group = node('g', { class: 'text' }, layers.text);
    if (key) group.dataset.key = key;
    if (part) group.dataset.text = part;
    if (!key && !part) group.ariaHidden = 'true'; // the ghost of a half that has gone
    const grip = node('path', { class: 'grip' }, group);
    const [inner, outer] = [node('g', { 'aria-hidden': 'true' }, group), node('g', {}, group)];
    const write = [group, inner, outer, grip].map(writer);
    const pieces = chars.map((char) => ({ char, up: null, lo: null }));
    const pieceOf = (letter, side) => {
      if (!letter[side]) {
        const element = node('text', {}, side === 'up' ? outer : inner);
        element.textContent = letter.char;
        letter[side] = writer(element);
      }
      return letter[side];
    };
    let drawn = null;

    return (item, unit) => {
      if (!item) {
        group.remove();
        return;
      }
      const { letters, up, lo, color, fade = 1, inner: innerFade = fade, turn = 0, push = null, centre, grips } = item;
      const [whole, below, above, hold] = write;
      whole.style('color', color);
      const [[cx, cy], [dx, dy]] = [centre, push ?? [0, 0]];
      const moved = `translate(${px(cx + dx)}px,${px(cy + dy)}px) rotate(${turn}rad) translate(${px(-cx)}px,${px(-cy)}px)`;
      whole.style('transform', turn || push ? moved : '');
      above.style('opacity', faded(fade));
      below.style('opacity', faded(innerFade));
      if (grips) {
        hold.attribute('d', grips.d);
        hold.style('strokeWidth', px(grips.width));
      }
      if (letters === drawn) return;
      drawn = letters;
      whole.style('strokeWidth', px((300 * unit) / letters[0][6]));
      letters.forEach(([ux, uy, ua, lx, ly, la, size], index) => {
        const letter = pieces[index];
        const isWhole = up === lo && Math.abs(ux - lx) + Math.abs(uy - ly) < 0.004 * size;
        const outerPiece = up !== 'none' && pieceOf(letter, 'up');
        if (outerPiece) {
          outerPiece.style('transform', `translate(${px(ux)}px,${px(uy)}px) rotate(${ua.toFixed(5)}rad) scale(${(size / 100).toFixed(5)})`);
          outerPiece.attribute('clip-path', isWhole ? null : clipOf('up', cutOf(letter.char)));
          outerPiece.attribute('class', up === 'thin' ? 'thin' : null);
        }
        if (isWhole ? !letter.lo : lo === 'none') return;
        const innerPiece = pieceOf(letter, 'lo');
        innerPiece.style('display', isWhole ? 'none' : '');
        if (isWhole) return;
        innerPiece.style('transform', `translate(${px(lx)}px,${px(ly)}px) rotate(${la.toFixed(5)}rad) scale(${(size / 100).toFixed(5)})`);
        innerPiece.attribute('clip-path', clipOf('lo', cutOf(letter.char)));
        innerPiece.attribute('class', lo === 'thin' ? 'thin' : null);
      });
    };
  }

  function createArc() {
    const element = node('path', { fill: 'none' }, layers.arc);
    const { attribute, style } = writer(element);
    return (item) => {
      if (!item) {
        element.remove();
        return;
      }
      attribute('d', arcPath(item.centre, item.r, item.from, item.to));
      attribute('stroke', item.color);
      attribute('stroke-width', px(item.width));
      style('opacity', faded(item.fade));
    };
  }

  /** The pull of a zip: a line and a bead. */
  function createHand({ of }) {
    const group = node('g', { class: 'hand' }, layers.hand);
    group.dataset.of = of;
    const [line, bead] = [node('path', { stroke: INK.ink }, group), node('circle', { cx: 0, fill: INK.ink }, group)];
    const [whole, stick, dot] = [group, line, bead].map(writer);
    return (item, unit) => {
      if (!item) {
        group.remove();
        return;
      }
      whole.style('transform', `translate(${px(item.centre[0])}px,${px(item.centre[1])}px) rotate(${item.angle.toFixed(5)}rad)`);
      whole.style('opacity', faded(item.fade));
      stick.attribute('d', `M0 ${px(-item.out)}V${px(-item.inside)}`);
      stick.attribute('stroke-width', px(3.4 * unit));
      dot.attribute('cy', px(-item.out));
      dot.attribute('r', item.bead ? px(8 * unit) : '0');
    };
  }

  const create = { text: createText, arc: createArc, hand: createHand };
  return {
    element: svg,
    resize: (width, height) => svg.setAttribute('viewBox', `0 0 ${width} ${height}`),
    /** While titles travel, every one of them is a layer of its own. */
    set moving(on) { svg.classList.toggle('moving', on); },
    draw(items, unit) {
      const seen = new Set();
      for (const item of items) {
        const id = idOf(item);
        seen.add(id);
        if (!views.has(id)) views.set(id, create[item.kind](item));
        views.get(id)(item, unit);
      }
      for (const [id, update] of views) {
        if (seen.has(id)) continue;
        update(null);
        views.delete(id);
      }
    },
    destroy: () => svg.remove(),
  };
}
