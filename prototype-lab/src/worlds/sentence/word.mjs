// One word on the screen. It lives as long as the word is said, on whichever sheet, and only its paint changes every frame.

import { clamp } from '../motion.mjs';

const STEP = 10; // Every weight is a font of its own to the browser. Words that get heavier together can share these

export function createWord(parent) {
  const element = document.createElement('b');
  parent.append(element);
  const written = {};
  const set = (name, value) => {
    if (written[name] === value) return;
    written[name] = value;
    if (name.startsWith('--')) element.style.setProperty(name, value);
    else element.style[name] = value;
  };
  const mark = (name, value) => {
    if (value) element.dataset[name] = value;
    else delete element.dataset[name];
  };

  const word = {
    element,
    record: null,
    /** What is animated. `border`, the end of the confirmed ink, runs from 0 to 1 over the whole title. */
    paint: { weight: 0, spacing: 0, left: '', right: '', border: 0, fade: 0 },
    /** How far the border is away from there because it breathes. */
    drift: 0,

    place(record, unit) {
      word.record = record;
      if (element.textContent !== record.text) element.textContent = record.text;
      const { x, y, w, h, size } = record;
      Object.assign(element.style, {
        left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, fontSize: `${size}px`, lineHeight: `${h}px`,
      });
      element.classList.toggle('big', Boolean(record.big));
      element.classList.toggle('hollow', record.look === 'tentative');
      set('--line', `${Math.max(2.2, 2.2 * unit)}px`);
      mark('key', record.key);
      mark('of', record.of);
      mark('text', record.part);
      mark('fold', record.fold && 'names');
    },

    draw() {
      const { weight, spacing, left, right, border, fade } = word.paint;
      const two = left !== right;
      set('fontWeight', String(Math.round(weight / STEP) * STEP));
      set('letterSpacing', `${spacing.toFixed(4)}em`);
      set('opacity', fade > 0.999 ? '' : fade.toFixed(3));
      if (written.two !== two) element.classList.toggle('two', two);
      written.two = two;
      if (two) {
        const [from, to] = word.record.span ?? [0, 1];
        set('color', '');
        set('--left', left);
        set('--right', right);
        set('--border', `${(clamp((border + word.drift - from) / (to - from)) * 100).toFixed(2)}%`);
      } else set('color', left);
    },
  };
  return word;
}
