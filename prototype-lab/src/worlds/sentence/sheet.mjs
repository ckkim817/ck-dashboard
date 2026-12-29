// The hidden sheet on which a paragraph is set. The browser breaks the lines, as in any text. What comes out is one record for
// every word: where it stands, how large it is and what it wears. The visible words are then moved from sheet to sheet.

import { SplitText } from 'gsap/SplitText';

import { agenda, plain } from '../../model/agenda.mjs';
import { largest } from '../../model/fit.mjs';
import { about, compose, noteOf } from './grammar.mjs';
import { LOOKS, measure } from './look.mjs';

const SIDE = 64;
const ENDS = 56;
const TITLE = [5, 4.6, 4.2, 3.9, 3.6, 3.3, 3, 2.8, 2.6, 2.4]; // size of the lead against the text
const PAGE_TITLE = [4.4, 3.8, 3.3, 2.8, 2.4, 2, 1.7]; // and of an opened issue
const PAGE_TEXT = [92, 86, 80, 74, 68, 62, 58, 54];
const NOTE = 0.5; // size of the note against the text
const NOTE_SPACE = 0.27; // em between two words of it
const NOTE_SPACING = -0.02; // em between two letters of it, as in the style sheet
const ASIDE = 34; // px, the largest size of a sentence that is only there while somebody asks
const MOST = 9;
const DRAFT = 100; // px. Sizes are tried by changing the width of the sheet, because letters in a new size cost time

const element = (tag, className = '', text = null) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== null) node.textContent = text;
  return node;
};

export function createSheet(root) {
  const galley = element('div', 'galley');
  galley.ariaHidden = 'true';
  root.append(galley);
  let [width, height, unit] = [0, 0, 1];
  let zoom = 1; // px of the sheet for one px of the screen
  let owners = new Map(); // what every span was made from

  function resize(w, h) {
    [width, height, unit] = [w, h, Math.min(w / 1600, h / 1000)];
    Object.assign(galley.style, { left: `${SIDE * unit}px`, height: `${height}px` });
  }
  const lineOf = () => width - 2 * SIDE * unit;
  const setSize = (px, isDraft = false) => {
    zoom = isDraft ? DRAFT / px : 1;
    Object.assign(galley.style, { fontSize: `${px * zoom}px`, width: `${lineOf() * zoom}px` });
  };
  const fits = (text) => text.offsetHeight <= (height - 2 * ENDS * unit) * zoom && text.scrollWidth <= (lineOf() + 1) * zoom;
  /** For good. A line that only just fitted may break otherwise at the real size. */
  const settle = (text, size) => {
    for (let px = size; ; px *= 0.99) {
      setSize(px);
      if (fits(text) || px < size * 0.9) return px;
    }
  };

  function newText(wrap) {
    const text = element('div', 'text');
    text.style.textWrap = wrap;
    galley.replaceChildren(text);
    owners = new Map();
    return text;
  }

  /** One span for every sentence and part. `big` is set as the display line, together with the particle that follows it. */
  function write(sentences, big) {
    const nodes = sentences.map((sentence) => {
      const node = element('span');
      let shouted = false;
      for (const part of sentence.parts) {
        const span = element('span', '', part.text);
        const isName = part.issue && !part.mention;
        const look = isName ? sentence.kind : part.fold ? 'done' : 'grammar';
        if (isName && part.issue === big) {
          span.className = 'big';
          shouted = true;
        } else if (part.stick && shouted) {
          if (part.text !== ',') span.className = 'big tail'; // a comma as large as that hangs into the line below
          shouted = false;
        }
        span.style.fontWeight = LOOKS[look].weight;
        owners.set(span, { ...part, look, sentence });
        node.append(span);
      }
      return node;
    });
    // Every word becomes one element that never breaks: 대출/반납 and Taste-First are words too.
    SplitText.create(nodes, { type: 'words', tag: 'b', aria: 'none', reduceWhiteSpace: false }).kill();
    return nodes;
  }

  const scaleTitle = (text, k) => {
    for (const node of text.querySelectorAll('.big')) node.style.fontSize = `${k}em`;
  };

  /** The words of the sheet, in reading order, and an empty sheet. */
  function takeWords(text, extra) {
    const seen = new Map();
    const nth = (id) => {
      seen.set(id, (seen.get(id) ?? -1) + 1);
      return seen.get(id);
    };
    let last = null;
    const words = [...text.querySelectorAll('b')].map((node) => {
      const span = node.parentElement;
      const owner = owners.get(span);
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      const size = parseFloat(style.fontSize);
      const word = {
        text: node.textContent, x: box.left, y: box.top, w: box.width, h: box.height, size, spacing: parseFloat(style.letterSpacing) / size || 0,
        look: owner.look, weight: LOOKS[owner.look].weight,
      };
      if (owner.part) return { ...word, id: `note:${owner.part}:${nth(`${owner.part}${word.text}`)}${word.text}`, part: owner.part };
      const { issue, mention, stick, fold, sentence } = owner;
      word.sentence = sentence;
      if (issue) {
        const name = `${issue.key}${mention ? ' in passing' : ''}`;
        if (span !== last?.span) last = { span, name, key: issue.key, time: nth(name) };
        const index = [...span.querySelectorAll('b')].indexOf(node);
        return { ...word, id: `${name}:${last.time}:${index}`, [mention ? 'of' : 'key']: issue.key, big: span.classList.contains('big') };
      }
      if (stick && last) return { ...word, id: `${last.name}:${last.time}~${word.text}`, after: last.key };
      return { ...word, id: `${extra}~${word.text}:${nth(word.text)}`, ...(fold ? { fold } : {}) };
    });
    galley.replaceChildren();
    return withShares(words);
  }

  /** The whole roadmap: `{ words, sentences, size }`. */
  function rest(model, options) {
    const text = newText('pretty');
    const sentences = compose(model, options);
    text.append(...write(sentences, model.lead).flatMap((node) => [node, ' ']));
    let best = null;
    for (const k of model.lead ? TITLE : [1]) {
      scaleTitle(text, k);
      const size = largest(14 * unit, 104 * unit, (px) => {
        setSize(px, true);
        return fits(text);
      }, 8);
      setSize(size, true);
      const lines = model.lead ? [...text.querySelector('.big').getClientRects()] : [];
      const tops = lines.map((line) => Math.round(line.top));
      const last = lines.filter((line) => Math.round(line.top) === Math.max(...tops));
      const orphan = new Set(tops).size > 1
        && Math.max(...last.map((line) => line.right)) - Math.min(...last.map((line) => line.left)) < width * 0.24 * zoom;
      const score = Math.log((k * size) / unit) + Math.log(Math.min(size / unit, 52)) - (orphan ? 0.3 : 0);
      if (!best || score > best.score) best = { score, k, size };
    }
    scaleTitle(text, best.k);
    const size = settle(text, best.size);
    return { words: takeWords(text, ''), sentences, size, page: null };
  }

  /** One issue on its own page: its sentence with the title as display line, the note, and what follows from it. */
  function page(model, key, from) {
    const issue = model.get(key);
    const items = agenda(issue);
    const { self, after } = about(issue, model);
    const text = newText('wrap');
    const [first, rest_] = [write(self, issue), write(after, null)];
    const most = Math.min(MOST, items.length - from) || 0;

    const notes = new Map();
    const noteFor = (shown) => {
      if (!notes.has(shown)) {
        const words = noteOf(issue, plain(issue.summary), items, from, shown);
        notes.set(shown, { words, widths: words.map((word) => word.reduce((sum, { text: letters, tone }) => sum + widthInNote(letters, tone), 0)) });
      }
      return notes.get(shown);
    };

    /** While the sizes are tried, a chunk of the note is an empty box as wide as its words. */
    const build = (shown, k, size, isDraft = true) => {
      setSize(size, isDraft);
      const [em, across] = [size * zoom * NOTE, lineOf() * zoom];
      text.replaceChildren(...first.flatMap((node) => [node, ' ']));
      scaleTitle(text, k);
      const mark = element('span', '', '\u200b');
      text.append(mark);
      const begins = mark.getBoundingClientRect().left - galley.getBoundingClientRect().left;
      mark.remove();
      const { words, widths } = noteFor(shown);
      const chunks = chunksOf(widths.map((w) => w * em), { size: em, across, begins });
      text.append(...chunks.flatMap((chunk) => [isDraft ? boxOf(chunk) : rowsOf(chunk, words), ' ']), ...rest_.flatMap((node) => [node, ' ']));
      const lone = !rest_.length && text.lastElementChild.getBoundingClientRect().width < across * 0.3;
      return { fits: fits(text), lone };
    };

    let best = null;
    for (let shown = most; shown >= Math.min(1, most) && !(best && best.shown - shown >= 3); shown -= 1) {
      for (const k of PAGE_TITLE) {
        for (const size of PAGE_TEXT) {
          if (k * size > 330) continue;
          const set = build(shown, k, size * unit);
          if (!set.fits) continue;
          const title = Math.min(k * size, 240 / (1 + Math.max(0, issue.title.length - 14) / 22));
          const score = Math.log(title) + 1.2 * Math.log(size) + 0.075 * shown - (set.lone ? 0.3 : 0);
          if (!best || score > best.score) best = { score, shown, k, size };
          if (!set.lone) break;
        }
      }
    }
    best ??= { shown: Math.min(1, most), k: 1.7, size: 52 };
    build(best.shown, best.k, best.size * unit, false);
    return {
      words: takeWords(text, 'page'), sentences: [...self, ...after], size: best.size * unit, page: { from, shown: best.shown, total: items.length },
    };
  }

  /** One more sentence behind the last word: on the rest of its line, or smaller on a line of its own below. */
  function aside(sentence, { words, size }) {
    const text = newText('wrap');
    text.style.whiteSpace = 'nowrap';
    text.append(...write([sentence], null));
    setSize(size);
    const end = words.at(-1);
    const [right, space] = [width - SIDE * unit, (measure(' ', LOOKS.grammar.weight).width + end.spacing) * size];
    const fitsBehind = end.x + end.w + space + text.scrollWidth <= right;
    if (!fitsBehind) setSize(Math.min(size, ASIDE * unit, (size * lineOf()) / text.scrollWidth));
    const extra = takeWords(text, 'aside');
    const [x, y] = fitsBehind ? [end.x + end.w + space, end.y] : [SIDE * unit, end.y + end.h];
    const [dx, dy] = [x - extra[0].x, y - extra[0].y];
    return extra.map((word) => ({ ...word, id: `aside ${word.id}`, x: word.x + dx, y: word.y + dy }));
  }

  function piece({ text, tone, part }) {
    const node = element('span');
    const look = lookInNote(tone);
    node.style.fontWeight = LOOKS[look].weight;
    node.append(element('b', '', text));
    owners.set(node, { part, look });
    return node;
  }

  function rowsOf({ at, middle, end }, words) {
    const chunk = element('span', 'note');
    for (const row of [words.slice(at, middle), words.slice(middle, end)]) {
      const line = element('div');
      row.forEach((word, index) => line.append(index ? ' ' : '', ...word.map(piece)));
      chunk.append(line);
    }
    return chunk;
  }

  function boxOf({ width: wide }) {
    const chunk = element('span', 'note');
    chunk.style.width = `${wide}px`;
    chunk.append(element('div', '', '\u200b'), element('div', '', '\u200b'));
    return chunk;
  }

  return { rest, page, aside, resize, destroy: () => galley.remove() };
}

const widthInNote = (text, tone) => measure(text, LOOKS[lookInNote(tone)].weight).width + NOTE_SPACING * text.length;
const lookInNote = (tone) => (tone ? `note ${tone}` : 'note');

/**
 * 할주: two small rows inside one line of the text. Which words make a chunk, given their widths, and how wide it gets. The
 * first chunk goes on where the sentence ended, the last one is as narrow as two rows allow.
 */
function chunksOf(widths, { size, across, begins }) {
  const space = NOTE_SPACE * size;
  const count = widths.length;
  const fill = (start, room) => {
    let [end, used] = [start, 0];
    while (end < count && used + widths[end] <= room) {
      used += widths[end] + space;
      end += 1;
    }
    return end;
  };
  const widthOf = (start, end) => widths.slice(start, end).reduce((sum, w) => sum + w + space, -space);
  const chunks = [];
  let room = across - begins - 2;
  if (room < 9 * size) room = across;
  for (let at = 0; at < count;) {
    if (fill(at, room) === at) room = across;
    let middle = Math.max(fill(at, room), at + 1);
    const end = Math.max(fill(middle, room), middle);
    if (end === count) {
      const start = at;
      const narrow = -largest(-room, 0, (negative) => {
        const half = fill(start, -negative);
        return half > start && fill(half, -negative) === count;
      }, 14);
      middle = Math.max(fill(at, narrow), at + 1);
    }
    chunks.push({ at, middle, end, width: Math.max(widthOf(at, middle), widthOf(middle, end)) });
    at = end;
    room = across;
  }
  return chunks;
}

/** Of a title that is being worked on, the confirmed share is inked from the left: where each of its words begins and ends. */
function withShares(words) {
  const live = Map.groupBy(words.filter((word) => word.look === 'live'), (word) => word.key);
  for (const title of live.values()) {
    const total = title.reduce((sum, word) => sum + word.w, 0);
    let before = 0;
    for (const word of title) {
      word.span = [before / total, (before + word.w) / total];
      before += word.w;
    }
  }
  return words;
}
