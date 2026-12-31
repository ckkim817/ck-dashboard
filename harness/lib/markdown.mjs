// What a reader of a Markdown text really sees: code fences, quotes and HTML comments told apart. Pure.

/** Code spans with any number of backticks. The second group is the code. */
export const CODE = /(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)/g;
const CODE_OR_COMMENT = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|<!--/;

/** One line without its HTML comments. A comment that starts inside a code span is code. */
function withoutComments(line, open) {
  let [text, rest, hidden] = ['', line, open];
  while (rest !== '') {
    if (hidden) {
      const end = rest.indexOf('-->');
      if (end === -1) break;
      [rest, hidden] = [rest.slice(end + 3), false];
    } else {
      const next = CODE_OR_COMMENT.exec(rest);
      const end = next ? next.index + next[0].length : rest.length;
      hidden = next?.[0] === '<!--';
      text += rest.slice(0, hidden ? next.index : end);
      rest = rest.slice(end);
    }
  }
  return { text, hidden };
}

/** Every line as { text, fence, quote }. `fence` numbers the code fence the line belongs to and is 0 outside of one. */
export function readLines(markdown) {
  let [fence, count, hidden] = [null, 0, false];
  return markdown.split(/\r?\n/).map((line) => {
    const mark = hidden ? null : /^ *(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      const closes = mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && mark[2].trim() === '';
      if (closes) fence = null;
      return { text: closes ? '' : line, fence: count, quote: false };
    }
    if (mark && !(mark[1][0] === '`' && mark[2].includes('`'))) {
      [, fence] = mark;
      count += 1;
      return { text: '', fence: count, quote: false };
    }
    const seen = withoutComments(line, hidden);
    hidden = seen.hidden;
    return { text: seen.text, fence: 0, quote: /^ {0,3}>/.test(line) };
  });
}

/** The text that is neither code fence, quote nor HTML comment, line by line. */
export const liveLines = (markdown) => readLines(markdown).map(({ text, fence, quote }) => (fence || quote ? '' : text));
