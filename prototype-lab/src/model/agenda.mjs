// The criteria of an opened issue: which ones come first, how many fit on one page, and the words without Markdown.

const PAIR = /(?<!\\)(\*{1,3}|_{2,3}|~~)(?=\S)(.*?[^\s\\])\1/gs;
const IMAGE_OR_LINK = /!?\[([^\]]*)\]\([^)]*\)/g;
const ESCAPED = /\\([\\*_{}[\]()#+.!|~<>-])/g;

/** Markdown marks go, words stay. Only pairs are marks, and inside a code span a star is a word: `lib/**` keeps its stars. */
export function plain(text) {
  const code = [];
  return (text ?? '')
    .replace(/`+([^`]+)`+/g, (_, inner) => `\u0001${code.push(inner) - 1}\u0002`)
    .replace(IMAGE_OR_LINK, '$1')
    .replace(PAIR, '$2')
    .replace(PAIR, '$2')
    .replace(ESCAPED, '$1')
    .replace(/\u0001(\d+)\u0002/g, (_, index) => code[index])
    .replace(/\s+/g, ' ')
    .trim();
}

/** What is still open first, then what is confirmed. `no` is the place in the issue itself. */
export function agenda(issue) {
  const items = issue.ac.items.map((item, index) => ({ no: index + 1, checked: item.checked, text: plain(item.text) }));
  return [...items.filter((item) => !item.checked), ...items.filter((item) => item.checked)];
}

/** "남은 조건 74개 가운데 1부터 9까지" */
function notice(items, from, count) {
  const open = items.filter((item) => !item.checked).length;
  const what = from + count <= open ? `남은 조건 ${open}개` : `조건 ${items.length}개`;
  return `${what} 가운데 ${count > 1 ? `${from + 1}부터 ${from + count}까지` : `${from + 1}번째`}`;
}

/**
 * The largest size at which `want` texts fit into `room`. At the smallest size, as many texts as fit.
 *
 * `height(size, items)` measures. When some are left for another page, `note` says where we are and `foot(size)` is kept
 * free for it. Long prose may go down to `tight` so that `few` share a page, and a text that is too long even for a page
 * of its own goes on shrinking down to `floor`.
 */
export function page(items, { from = 0, want = 9, max, min, tight = min, few = 1, floor, room, height, foot = () => 0 }) {
  const wanted = items.slice(from, from + want);
  const more = (count) => items.length - from - count;
  const cut = (count) => from > 0 || more(count) > 0;
  const result = (size, count) => ({
    size, from, items: wanted.slice(0, count), more: more(count), note: cut(count) ? notice(items, from, count) : '',
  });
  const fitting = (size) => {
    let count = wanted.length;
    while (count && height(size, wanted.slice(0, count)) + (cut(count) ? foot(size) : 0) > room) count -= 1;
    return count;
  };
  if (!wanted.length) return result(max, 0);
  for (let size = max; size >= min; size *= 0.97) if (fitting(size) === wanted.length) return result(size, wanted.length);
  const least = Math.max(1, Math.min(few, fitting(tight)));
  for (let size = min; size > floor; size *= 0.97) {
    const count = fitting(size);
    if (count >= least) return result(size, count);
  }
  return result(floor, 1);
}
