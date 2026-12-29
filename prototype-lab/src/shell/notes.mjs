// Mining notes: which parts of which world are kept, dropped or mixed with something else. Kept in this browser only.

import { FINDS } from '../content/bans.mjs';
import { WORLDS } from '../worlds/index.mjs';

export const STORE = 'ckd-lab-notes-v1';
export const MARKS = ['살린다', '버린다', '섞는다'];

const fresh = () => Object.fromEntries(WORLDS.map(({ id }) => [id, FINDS[id].map((find) => ({ find, mark: null, note: '' }))]));

/** What was saved, one line per find. Finds that are new in the code join, and anything unreadable starts afresh. */
export function readNotes(storage) {
  const notes = fresh();
  let saved;
  try {
    saved = JSON.parse(storage.getItem(STORE) ?? '{}');
  } catch {
    return notes;
  }
  for (const { id } of WORLDS) {
    const lines = Array.isArray(saved?.[id]) ? saved[id].filter((line) => typeof line?.find === 'string') : [];
    for (const { find, mark, note } of lines) {
      const line = { find, mark: MARKS.includes(mark) ? mark : null, note: typeof note === 'string' ? note : '' };
      const known = notes[id].findIndex((other) => other.find === find);
      if (known >= 0) notes[id][known] = line;
      else notes[id].push(line);
    }
  }
  return notes;
}

export const saveNotes = (storage, notes) => storage.setItem(STORE, JSON.stringify(notes));

/** All five worlds as one Markdown text, ready for an issue comment. */
export function toMarkdown(notes) {
  const parts = WORLDS.map(({ id, name }, index) => {
    const lines = MARKS.map((mark) => {
      const finds = notes[id].filter((line) => line.mark === mark)
        .map(({ find, note }) => (note.trim() ? `${find} (${note.trim().replace(/\s+/g, ' ')})` : find));
      return `* ${mark}: ${finds.join(', ') || '없음'}`;
    });
    const open = notes[id].filter((line) => !line.mark).map((line) => line.find);
    return [`### ${index + 1}. ${name}`, '', ...lines, ...(open.length ? [`* 아직 정하지 않음: ${open.join(', ')}`] : [])].join('\n');
  });
  return `## 캐낼 것\n\n${parts.join('\n\n')}\n`;
}
