// Fitting words into lines and lines into a room. Words are never split and nothing is cut off.

function greedy(words, max, measure) {
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next) > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  return [...lines, line];
}

/** As few lines as `max` allows, then as even as possible. `measure(text)` is a width. */
export function wrap(text, max, measure) {
  const words = text.split(' ');
  const count = greedy(words, max, measure).length;
  if (count === 1) return [text];
  let low = (max / count) * 0.9;
  let high = max;
  for (let step = 0; step < 9; step += 1) {
    const middle = (low + high) / 2;
    if (greedy(words, middle, measure).length <= count) high = middle;
    else low = middle;
  }
  return greedy(words, high, measure);
}

/** Every way to set `words` in exactly `count` lines. There are many of them when there are many words. */
export function* breaks(words, count) {
  if (count > words.length) return;
  if (count === 1) {
    yield [words.join(' ')];
    return;
  }
  for (let next = 1; next <= words.length - count + 1; next += 1) {
    const line = words.slice(0, next).join(' ');
    for (const rest of breaks(words.slice(next), count - 1)) yield [line, ...rest];
  }
}

/** The way to set `words` in exactly `count` lines whose widest line is the shortest, or null when there are too few words. */
export function evenly(words, count, measure) {
  let ways = words.map((_, first) => { // for everything from one word on: first in one line, then in two, and so on
    const line = words.slice(first).join(' ');
    const width = measure(line);
    return { widest: width, rough: width ** 2, lines: [line] };
  });
  for (let lines = 2; lines <= count; lines += 1) {
    ways = words.map((_, first) => {
      let best = null;
      for (let next = first + 1; ways[next]; next += 1) {
        const line = words.slice(first, next).join(' ');
        const width = measure(line);
        if (best && width > best.widest) break; // it only gets wider
        const [widest, rough] = [Math.max(width, ways[next].widest), width ** 2 + ways[next].rough];
        if (!best || widest < best.widest || (widest === best.widest && rough < best.rough)) {
          best = { widest, rough, lines: [line, ...ways[next].lines] };
        }
      }
      return best;
    });
  }
  return ways[0];
}

/** The largest value between `low` and `high` for which `fits` holds, or `low`. */
export function largest(low, high, fits, steps = 12) {
  if (fits(high)) return high;
  for (let step = 0; step < steps; step += 1) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low;
}
