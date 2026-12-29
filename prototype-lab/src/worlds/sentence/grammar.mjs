// The grammar of 문장: a model in, Korean sentences out. "A가 끝나면 B가 열린다" is the dependency, so every hard edge that is still
// open is said by exactly one clause. An issue wears its state only in the sentence that states it. Where it is merely waited
// for, it is plain text.
//
// A sentence is `{ kind, parts, edges }`. A part is `{ text }`, `{ text, issue }` for a name, `{ text, issue, mention: true }`
// for a name in plain text, `{ text, stick: true }` for what follows without a space, or `{ text, fold: [issue] }`.

import { count, countOf, josa } from '../../model/josa.mjs';
import { isPast, ringsOf } from '../../model/state.mjs';

const FOLD = 5; // so many finished names become a number
const SOUND = '\u00a0'; // "이 일이" stays on one line

const say = (text) => ({ text });
const glue = (text) => ({ text, stick: true });
const name = (issue) => ({ text: issue.title, issue });
const mention = (issue) => ({ text: issue.title, issue, mention: true });

/** "A, B와 C가": the particle follows the last sound of the name before it. */
function list(issues, particle, as = name) {
  return issues.flatMap((issue, index) => {
    const left = issues.length - 1 - index;
    if (!left) return [as(issue), glue(josa[particle](issue.title))];
    return [as(issue), glue(left === 1 ? josa.과(issue.title) : ','), say(' ')];
  });
}

const pairs = (before, after) => before.flatMap((one) => after.map((other) => [one.key, other.key]));

/** Everybody who waits for the same set stands in one sentence. */
function groupsOf(issues, model, without = null) {
  const groups = new Map();
  for (const issue of issues) {
    const blockers = issue.blockers.filter((key) => key !== without);
    const id = blockers.join();
    if (!groups.has(id)) groups.set(id, { by: blockers.map(model.get), issues: [] });
    groups.get(id).issues.push(issue);
  }
  return [...groups.values()];
}

/** "A는 B를, B는 C를, C는 A를 기다리고": no full stop, this sentence does not end. */
function circle(ring) {
  const parts = ring.flatMap((issue, index) => {
    const next = ring[(index + 1) % ring.length];
    const last = index === ring.length - 1;
    return [
      name(issue), glue(josa.은(issue.title)), say(' '), mention(next), glue(`${josa.을(next.title)}${last ? '' : ','}`),
      say(last ? ' 기다리고' : ' '),
    ];
  });
  return { kind: 'ink', parts, edges: ring.map((issue, index) => [ring[(index + 1) % ring.length].key, issue.key]) };
}

/** The whole roadmap. `unfold`: 'all', or the key of one finished issue that wants to be seen among many. */
export function compose(model, { unfold = null } = {}) {
  const sentences = [];
  const add = (kind, parts, edges = []) => sentences.push({ kind, parts: parts.flat(), edges });
  const of = (state) => model.issues.filter((issue) => issue.state === state);
  const live = of('live').sort((a, b) => b.lead - a.lead || b.ac.share - a.ac.share);
  const [done, active, ready] = [of('done'), of('active'), of('ready')];

  if (done.length) {
    const many = { text: count(done.length), fold: done };
    const total = glue(josa.이(many.text));
    const one = model.get(unfold);
    const who = () => {
      if (done.length < FOLD) return list(done, '이');
      if (unfold === 'all') return [...list(done, '이').slice(0, -1), glue(','), say(' 이렇게 '), many, total];
      return one?.state === 'done' ? [name(one), say(' 등 '), many, total] : [many, total];
    };
    add('done', [say(`${countOf(model.progress.total)} 가지 일 가운데 `), who(), say(' 끝났다.')]);
  }
  if (live.length) add('live', [say('지금 '), list(live, '을'), say(' 하고 있다.')]);
  if (active.length) add('ink', [list(active, '은'), say(' 시작했지만 잡은 사람이 없다.')]);
  if (ready.length) add('ink', [say('이제 '), list(ready, '을'), say(' 시작할 수 있다.')]);

  const waiting = groupsOf(of('blocked').sort((a, b) => a.level - b.level || a.order - b.order), model);
  const known = waiting.filter((group) => group.by.length);
  const blind = waiting.filter((group) => !group.by.length).flatMap((group) => group.issues);
  let last = active.length || ready.length ? [] : live; // whom the sentence before has named
  known.forEach(({ by, issues }, index) => {
    const unsure = issues.filter((issue) => issue.unknown);
    const goesOn = index % 2 === 0 && index < known.length - 1 && !unsure.length;
    const same = by.length === last.length && by.every((issue) => last.includes(issue));
    const these = by.length === 1 ? `이${SOUND}일이` : `이${SOUND}${count(by.length)}${josa.이(count(by.length))}`;
    add('blocked', [
      same ? say(these) : list(by, '이', mention), say(by.length > 1 ? ' 모두 끝나야 ' : ' 끝나면 '), list(issues, '이'), say(goesOn ? ' 열리고,' : ' 열린다.'),
    ], pairs(by, issues));
    if (unsure.length) {
      const who = issues.length > 1 ? [...list(unsure, '이', mention), say(' ')] : [];
      add('blocked', [who, say('더 기다리는 것이 있는지는 아직 모른다.')]);
    }
    last = issues;
  });
  if (blind.length) add('blocked', [list(blind, '은'), say(' 무엇을 기다리는지 아직 모른다.')]);

  for (const issue of [...live, ...active]) { // started although something was, or may be, still open
    const by = issue.blockers.map(model.get);
    if (by.length) add('blocked', [list([issue], '은', mention), say(' '), list(by, '이', mention), say(' 끝나기 전에 시작했다.')], pairs(by, [issue]));
    if (issue.unknown) add('blocked', [list([issue], '이', mention), say(' 기다리는 것이 있는지는 아직 모른다.')]);
  }
  if (of('canceled').length) add('canceled', [list(of('canceled'), '은'), say(' 하지 않기로 했다.')]);
  if (of('tentative').length) add('tentative', [list(of('tentative'), '은'), say(' 아직 정하지 않았다.')]);
  sentences.push(...ringsOf(model).map(circle));
  return sentences;
}

const SAYS = { // before the name, its particle, after it, and what the sentence wears
  done: ['', '이', ' 끝났다.', 'done'],
  live: ['지금 ', '을', ' 하고 있다.', 'live'],
  active: ['', '은', ' 시작했지만 잡은 사람이 없다.', 'ink'],
  ready: ['이제 ', '을', ' 시작할 수 있다.', 'ink'],
  blocked: ['', '은', ' 무엇을 기다리는지 아직 모른다.', 'blocked'],
  canceled: ['', '은', ' 하지 않기로 했다.', 'canceled'],
  tentative: ['', '은', ' 아직 정하지 않았다.', 'tentative'],
};

/** What an issue only looks at: "예약 화면도 참고한다". No waiting, so no edge. */
export function softly(issue, model) {
  const other = issue.soft.map(model.get);
  return other.length ? { kind: 'blocked', parts: [...list(other, '과', mention).slice(0, -1), glue('도'), say(' 참고한다.')], edges: [] } : null;
}

/** One issue: `self` is what is said about it, `after` what follows from it. */
export function about(issue, model) {
  const self = [];
  const after = [];
  const add = (to, kind, parts, edges = []) => to.push({ kind, parts: parts.flat(), edges });
  const by = issue.blockers.map(model.get);
  if (issue.state === 'cycle') {
    const ring = ringsOf(model).find((other) => other.includes(issue));
    self.push(circle([...ring.slice(ring.indexOf(issue)), ...ring.slice(0, ring.indexOf(issue))]));
  } else if (issue.state === 'blocked' && by.length) {
    add(self, 'blocked', [list(by, '이', mention), say(by.length > 1 ? ' 모두 끝나야 ' : ' 끝나면 '), list([issue], '이'), say(' 열린다.')], pairs(by, [issue]));
  } else {
    const [before, particle, rest, kind] = SAYS[issue.state];
    add(self, kind, [before ? say(before) : [], list([issue], particle), say(rest)]);
    if (by.length) add(self, 'blocked', [list(by, '이', mention), say(' 끝나기 전에 시작했다.')], pairs(by, [issue]));
  }
  if (issue.unknown && (issue.state !== 'blocked' || by.length)) {
    add(self, 'blocked', [say(`${issue.state === 'blocked' ? '더 ' : ''}기다리는 것이 있는지는 아직 모른다.`)]);
  }
  const looksAt = softly(issue, model);
  if (looksAt) self.push(looksAt);

  const waiting = issue.dependents.map(model.get).filter((other) => !isPast(other));
  if (issue.state === 'canceled' && waiting.length) add(after, 'blocked', [say('그래서 '), list(waiting, '은'), say(' 이 일을 더 기다리지 않는다.')]);
  else if (issue.state === 'done') {
    const [free, held] = [['live', 'active', 'ready'], ['blocked', 'cycle', 'tentative']]
      .map((states) => waiting.filter((other) => states.includes(other.state)));
    if (free.length) add(after, 'ink', [say('그래서 '), list(free, '이'), say(' 열렸다.')]);
    if (held.length) add(after, 'blocked', [list(held, '은'), say(' 다른 일이 더 끝나야 한다.')]);
  } else if (issue.state !== 'cycle') {
    const groups = groupsOf(waiting.filter((other) => other.blockers.includes(issue.key)), model, issue.key);
    for (const { by: more, issues } of groups.sort((a, b) => a.by.length - b.by.length)) {
      const start = more.length ? [say(`이${SOUND}일과 `), ...list(more, '이', mention), say(' 모두 끝나야 ')] : [say(`이${SOUND}일이 끝나면 `)];
      add(after, 'blocked', [start, list(issues, '이'), say(' 열린다.')], [...pairs([issue], issues), ...pairs(more, issues)]);
    }
  }
  return { self, after };
}

const ended = (text) => (/[.!?。]$/.test(text) ? text : `${text}.`);

/**
 * What stands in the note of an opened issue: its key, its summary, and `shown` of its criteria from `from` on. As words, and a
 * word is a list of pieces `{ text, tone, part }`, because a particle does not wear the colour of the criterion before it.
 */
export function noteOf(issue, summary, items, from, shown) {
  const words = [];
  const put = (text, tone = '', part = 'note') => {
    for (const word of text.split(' ').filter(Boolean)) words.push([{ text: word, tone, part }]);
  };
  const attach = (text) => {
    const [head, ...rest] = text.split(' ');
    words.at(-1).push({ text: head, tone: '', part: 'note' });
    put(rest.join(' '));
  };
  put(`${issue.key}.`, 'key', 'summary');
  if (summary) put(ended(summary), '', 'summary');
  if (!items.length) {
    put('살필 것은 아직 적히지 않았다.');
    return words;
  }
  const page = items.slice(from, from + shown);
  const met = items.filter((item) => item.checked);
  const open = items.filter((item) => !item.checked);
  const many = count(items.length);
  const toneOf = (item) => (item.checked ? 'met' : 'open');
  if (issue.state === 'canceled') {
    put(`살필 것은 ${many}${josa.이(many) === '이' ? '이었다' : '였다'}.`);
    for (const item of page) put(ended(item.text), 'met', `ac/${item.no}`);
    return words;
  }
  put(`살필 것은 ${many}인데`);
  const isShort = items.length <= 5 && items.every((item) => item.text.length <= 34 && !item.text.includes('.'));
  if (isShort) { // all of them inside one sentence
    const row = (list_) => list_.forEach((item, index) => {
      put(item.text, toneOf(item), `ac/${item.no}`);
      if (index < list_.length - 1) attach(',');
    });
    row(met);
    if (met.length) attach(open.length ? `${josa.은(met.at(-1).text)} 됐고` : '까지 모두 됐다.');
    row(open);
    if (open.length) attach(met.length ? `${josa.이(open.at(-1).text)} 남았다.` : '까지 모두 남았다.');
    return words;
  }
  const [done, left] = [count(met.length), count(open.length)];
  if (met.length && open.length) put(`${done}${josa.은(done)} 됐고 ${left}${josa.이(left)} 남았다.`);
  else put(open.length ? '모두 남았다.' : '모두 됐다.');
  if (shown < items.length) put(`그 가운데 ${shown > 1 ? `${from + 1}부터 ${from + shown}까지는` : `${from + 1}번째는`} 이렇다.`);
  for (const item of page) {
    ended(item.text).split(' ').forEach((word, index) => {
      words.push([{ text: word, tone: `${toneOf(item)}${index ? '' : ' head'}`, part: `ac/${item.no}` }]);
    });
  }
  return words;
}
