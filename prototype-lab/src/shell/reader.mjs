// One button for every issue, in the order of the dependencies, so that Tab, Enter and a screen reader can walk the roadmap.
// The buttons are not drawn. The world shows where the focus is.

import { josa } from '../model/josa.mjs';
import { el } from './dom.mjs';

const SAYS = {
  cycle: () => '서로를 기다리고 있다',
  done: () => '끝났다',
  canceled: () => '하지 않기로 했다',
  tentative: () => '아직 정하지 않았다',
  live: ({ worker }) => (worker ? `${worker}${josa.이(worker)} 하고 있다` : '하고 있다'),
  active: () => '시작했지만 잡은 사람이 없다',
  ready: () => '시작할 수 있다',
  blocked: ({ blockers }) => (blockers.length ? `기다린다: ${blockers.join(', ')}` : '기다린다'),
};

/** What a screen reader says about an issue. */
function sentenceOf(issue) {
  const parts = [issue.title, SAYS[issue.state](issue)];
  if (issue.unknown) parts.push('더 기다리는 것이 있는지는 모른다');
  if (issue.ac.total) parts.push(`조건 ${issue.ac.total}개 가운데 ${issue.ac.checked}개 확인`);
  return `${parts.join('. ')}.`;
}

export function createReader(root, { onFocus, onOpen }) {
  const list = el('ol', { className: 'reader', ariaLabel: '이슈' });
  root.append(list);
  let buttons = new Map();
  let isRenewing = false; // new buttons for the same issues are no new focus
  const focused = () => [...buttons].find(([, button]) => button === root.activeElement)?.[0] ?? null;
  list.addEventListener('focusin', () => { if (!isRenewing) onFocus(focused()); });
  list.addEventListener('focusout', (event) => { if (!isRenewing && !list.contains(event.relatedTarget)) onFocus(null); });

  return {
    focused,
    focus: (key) => buttons.get(key)?.focus(),
    /** Only `keys` can be reached, or all with null. An opened issue leaves nothing else on the screen. */
    show(model, keys = null) {
      const had = focused();
      isRenewing = true;
      buttons = new Map(model.order.map((key) => [key, el('button', { onclick: () => onOpen(key) }, sentenceOf(model.get(key)))]));
      list.replaceChildren(...model.order.filter((key) => !keys || keys.includes(key)).map((key) => el('li', {}, buttons.get(key))));
      if (had) buttons.get(had)?.focus();
      isRenewing = false;
      if (focused() !== had) onFocus(null);
    },
  };
}
