// The one control of the lab, in a corner: five worlds, the data, and the way to the panels. At rest it is six words in
// the ink of the world that is shown. It says more when the hand comes near.

import { WORLDS } from '../worlds/index.mjs';
import { el } from './dom.mjs';

const NEAR = 120;
const CHOICES = ['demo', 'live', 'cycle'];
const CORNERS = [[], ['left'], ['top'], ['top', 'left']]; // the lower right one, and where to go when something is written there

export function createSwitcher(root, { onWorld, onData, onToggle, onPanel }) {
  const more = (text) => el('span', { className: 'more' }, text);
  const worlds = WORLDS.map(({ name }, index) => el('button', { onclick: () => onWorld(index + 1) }, `${index + 1}`, more(` ${name}`)));
  const data = el('span');
  const say = el('p', { className: 'say', role: 'status' });
  const bar = el('div', { className: 'bar', role: 'group', ariaLabel: '랩 스위처' },
    el('span', {}, ...worlds),
    data,
    el('span', { className: 'more' },
      el('button', { onclick: () => onPanel('bans') }, 'B 금지 10개'),
      el('button', { onclick: () => onPanel('notes') }, 'N 캐낼 것')),
    say);
  root.append(bar);

  const nameOf = (kind, { count, parent }) => ({
    demo: count ? `Demo ${count}` : 'Demo', live: parent ? `Live ${parent}` : 'Live', cycle: '순환',
  }[kind] ?? `표본 ${kind}`);

  return {
    /** `counts` and `parent` name the data by what is in it, for the kinds that have been read. */
    show({ world, kind, counts, parent }) {
      worlds.forEach((button, index) => { button.ariaPressed = index + 1 === world; });
      const kinds = CHOICES.includes(kind) ? CHOICES : [...CHOICES, kind];
      data.replaceChildren(...kinds.map((other) => el('button', {
        className: other === kind ? '' : 'more',
        ariaPressed: other === kind,
        onclick: () => (other === kind ? onToggle() : onData(other)),
      }, nameOf(other, { count: counts[other], parent }))));
    },
    /** One line in the place of the switcher, until it is taken back with null. */
    tell(text) {
      say.textContent = text ?? '';
      bar.classList.toggle('telling', Boolean(text));
    },
    toggle() { bar.hidden = !bar.hidden; },
    move({ clientX: x, clientY: y }) {
      const box = bar.getBoundingClientRect();
      const away = Math.max(box.left - x, x - box.right, box.top - y, y - box.bottom);
      bar.classList.toggle('near', !bar.hidden && away < NEAR);
    },
    /** Stands in the first corner where nothing is written. */
    place() {
      if (bar.classList.contains('near')) return;
      const stand = (corner) => { for (const side of ['left', 'top']) bar.classList.toggle(side, corner.includes(side)); };
      stand(CORNERS.find((corner) => {
        stand(corner);
        return !covers(bar);
      }) ?? CORNERS[0]);
    },
  };
}

/** Is there a letter of the world under this element? */
function covers(element) {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  for (let x = left; x <= right; x += 12) {
    for (const y of [top + 4, (top + bottom) / 2, bottom - 4]) {
      if (document.elementsFromPoint(x, y).some((other) => other.closest('[data-key], [data-text]'))) return true;
    }
  }
  return false;
}
