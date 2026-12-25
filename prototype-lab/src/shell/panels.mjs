// The two panels of the lab. They stand outside the worlds, a dialog is there only while it is open, and only one is open.

import audit from '../content/audit.json';
import { BANS } from '../content/bans.mjs';
import { josa } from '../model/josa.mjs';
import { WORLDS } from '../worlds/index.mjs';
import { el } from './dom.mjs';
import { MARKS, readNotes, saveNotes, toMarkdown } from './notes.mjs';

/** The ten bans, what this world does instead, and what the last `npm run audit` measured. */
function bansPanel(world) {
  const { id, name } = WORLDS[world - 1];
  const results = audit.worlds[id] ?? [];
  const broken = results.filter((result) => !result.pass).length;
  const summary = results.length ? `마지막 검사는 ${audit.at}, 위반 ${broken}/${results.length}` : '아직 검사하지 않았다';
  return [
    el('h2', {}, `대시보드가 늘 하는 열 가지와 ${name}${josa.이(name)} 대신 한 것`),
    el('p', {}, `${summary}. 같은 검사기로 잰 원래 대시보드는 ${audit.control.filter((result) => !result.pass).length}개를 모두 어긴다.`),
    el('ol', { className: 'bans' }, ...BANS.map((ban) => {
      const result = results.find((other) => other.no === ban.no);
      return el('li', {},
        el('s', {}, ban.title), el('strong', {}, ban.instead[id]),
        el('small', {}, ban.usual),
        el('small', { className: result && !result.pass ? 'broken' : '' }, result ? `${result.pass ? '지킴' : '어김'}: ${result.seen}` : ''));
    })),
  ];
}

/** Candidates to mine, one line each: keep, drop or mix, and why. */
function notesPanel() {
  const notes = readNotes(localStorage);
  const save = () => saveNotes(localStorage, notes);
  const line = (note) => {
    const marks = MARKS.map((mark) => el('button', {
      ariaPressed: note.mark === mark,
      onclick: () => {
        note.mark = note.mark === mark ? null : mark;
        marks.forEach((button, index) => { button.ariaPressed = note.mark === MARKS[index]; });
        save();
      },
    }, mark));
    const why = el('input', {
      value: note.note, ariaLabel: `${note.find} 메모`, spellcheck: false, oninput: () => { note.note = why.value; save(); },
    });
    return el('li', {}, note.find, el('span', { className: 'marks' }, ...marks), why);
  };
  const section = ({ id, name }) => {
    const list = el('ul', {}, ...notes[id].map(line));
    const add = el('input', {
      ariaLabel: `${name}에서 캐낼 것 더하기`, placeholder: '캐낼 것을 적고 Enter',
      onkeydown: (event) => {
        if (event.key !== 'Enter' || event.isComposing || !add.value.trim()) return;
        const note = { find: add.value.trim(), mark: MARKS[0], note: '' };
        if (notes[id].some((other) => other.find === note.find)) return;
        notes[id].push(note);
        list.append(line(note));
        add.value = '';
        save();
      },
    });
    return el('section', {}, el('h3', {}, name), list, add);
  };
  const said = el('span', { role: 'status' });
  const copy = async () => {
    await navigator.clipboard.writeText(toMarkdown(notes));
    said.textContent = '다섯 세계의 메모를 복사했다';
  };
  return [
    el('h2', {}, '캐낼 것'),
    el('p', {}, '다섯 세계에서 살릴 것과 버릴 것을 고른다. 이 브라우저에만 남는다.'),
    ...WORLDS.map(section),
    el('div', { className: 'actions' }, el('button', { onclick: copy }, 'Markdown으로 모두 복사'), said),
  ];
}

export function createPanels(root) {
  let dialog = null;
  let shown = null;
  const fill = (world) => dialog.replaceChildren(...(shown === 'bans' ? bansPanel(world) : notesPanel()));
  return {
    get shown() { return shown; },
    toggle(name, world) {
      const again = shown === name;
      dialog?.close();
      if (again) return;
      shown = name;
      dialog = el('dialog', { className: name, ariaLabel: name === 'bans' ? '대시보드 10대 기본값' : '캐낼 것' });
      const own = dialog;
      own.addEventListener('close', () => {
        own.remove();
        if (dialog === own) dialog = shown = null;
      });
      own.addEventListener('click', (event) => { if (event.target === own) own.close(); });
      fill(world);
      root.append(own);
      own.showModal();
    },
    /** Another world is shown: the list of what it does instead has to follow. */
    follow(world) { if (shown === 'bans') fill(world); },
  };
}
