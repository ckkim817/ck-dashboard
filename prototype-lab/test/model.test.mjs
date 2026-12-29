import assert from 'node:assert/strict';
import test from 'node:test';

import { modelOf, SNAPSHOTS } from './support.mjs';
import { agenda, page, plain } from '../src/model/agenda.mjs';
import { breaks, evenly, wrap } from '../src/model/fit.mjs';
import { count, countOf, josa } from '../src/model/josa.mjs';
import { rng } from '../src/model/rng.mjs';
import { settle } from '../src/model/settle.mjs';
import { around, easedBy, freedBy, ringsOf, STATES, stateOf, toModel, upcoming } from '../src/model/state.mjs';

const statesOf = (model) => Object.fromEntries(model.issues.map((issue) => [issue.key, issue.state]));
const unknownsOf = (model) => model.issues.filter((issue) => issue.unknown).map((issue) => issue.key);

// ---- states

test('the first of the eight states that fits wins', () => {
  // Every flag at once, then one less each time.
  const issue = { inCycle: true, status: 'done', tentative: true, inFlight: true, isReady: true };
  assert.equal(stateOf(issue), 'cycle');
  assert.equal(stateOf({ ...issue, inCycle: false }), 'done');
  assert.equal(stateOf({ ...issue, inCycle: false, status: 'canceled' }), 'canceled');
  assert.equal(stateOf({ ...issue, inCycle: false, status: 'active' }), 'tentative');
  assert.equal(stateOf({ ...issue, inCycle: false, status: 'active', tentative: false }), 'live');
  assert.equal(stateOf({ status: 'active', isReady: true }), 'active');
  assert.equal(stateOf({ status: 'todo', isReady: true }), 'ready');
  assert.equal(stateOf({ status: 'todo', isReady: false }), 'blocked');
});

test('demo, cycle and rich together show all eight states', () => {
  const seen = new Set(['demo', 'cycle', 'rich'].flatMap((kind) => modelOf(kind).issues.map((issue) => issue.state)));
  assert.deepEqual([...seen].sort(), [...STATES].sort());
});

test('what is waited for is unknown when relations are cut off or lead out of the roadmap', () => {
  assert.deepEqual(unknownsOf(modelOf('demo')), []);
  assert.deepEqual(unknownsOf(modelOf('rich')), ['DEMO-9', 'DEMO-17']);
  assert.deepEqual(unknownsOf(modelOf('cycle')), ['DEMO-6']);
  assert.deepEqual(modelOf('cycle').get('DEMO-6').blockers, ['DEMO-5']); // what is known stays next to it
  assert.deepEqual(modelOf('rich').get('DEMO-17').blockers, []);

  const snapshot = structuredClone(SNAPSHOTS.demo);
  const of = (key) => snapshot.issues.find((issue) => issue.identifier === key);
  of('DEMO-7').unmetHardDeps.push('DEMO-99');
  Object.assign(of('DEMO-6'), { depsUnknown: true }); // it can start, and a flag alone does not change that
  assert.deepEqual(unknownsOf(toModel(snapshot)), ['DEMO-7']);
});

test('levels follow the chain of what is still open', () => {
  const demo = modelOf('demo');
  assert.deepEqual(['DEMO-5', 'DEMO-7', 'DEMO-11', 'DEMO-12'].map((key) => demo.get(key).level), [0, 1, 2, 2]);
  assert.equal(modelOf('demo', 'DEMO-5').get('DEMO-11').level, 2);
  assert.equal(modelOf('demo', 'DEMO-5', 'DEMO-7', 'DEMO-9').get('DEMO-12').level, 0);
});

// ---- the lead

test('one issue owns the screen: most criteria met, then most waiting behind it, then the shorter title', () => {
  const live = (identifier, title, checked, dependents = []) => ({
    identifier, number: Number(identifier.split('-')[1]), title, summary: '', status: 'active',
    inFlight: true, inCycle: false, isReady: false, isBlocked: false, tentative: false, depsUnknown: false, unmetHardDeps: [],
    ac: { checked, total: 4, items: [] }, deps: { hard: [], soft: [] }, dependents: { hard: dependents },
  });
  const leadOf = (...issues) => toModel({ issues, roadmap: null, dag: { order: [] }, stats: { progress: { done: 0, total: 3 } } }).lead?.key ?? null;
  assert.equal(leadOf(live('DEMO-2', '가나다', 1), live('DEMO-3', '가나다라', 3)), 'DEMO-3');
  assert.equal(leadOf(live('DEMO-2', '가나다', 1), live('DEMO-3', '가나다라', 1, ['DEMO-2'])), 'DEMO-3');
  assert.equal(leadOf(live('DEMO-2', '가나다', 1), live('DEMO-3', '가나', 1)), 'DEMO-3');
  assert.equal(leadOf(), null);
  assert.equal(modelOf('cycle').lead, null);
});

// ---- what if

test('a finished issue frees whoever only waited for it, and the snapshot stays as it was', () => {
  const before = structuredClone(SNAPSHOTS.demo);
  const next = modelOf('demo', 'DEMO-5');
  assert.deepEqual(['DEMO-5', 'DEMO-7', 'DEMO-9', 'DEMO-11'].map((key) => next.get(key).state), ['done', 'ready', 'ready', 'blocked']);
  assert.equal(next.progress.done, modelOf('demo').progress.done + 1);
  assert.deepEqual(freedBy(modelOf('demo'), 'DEMO-5'), ['DEMO-7', 'DEMO-9']);
  assert.deepEqual(freedBy(modelOf('demo'), 'DEMO-7'), []); // DEMO-11 waits for two more
  assert.deepEqual(SNAPSHOTS.demo, before);
  assert.deepEqual(statesOf(modelOf('demo').after('DEMO-5')), statesOf(next));
});

test('whoever waits for more than one issue has one thing less to wait for', () => {
  const demo = modelOf('demo');
  assert.deepEqual(demo.get('DEMO-11').blockers.length > 1 && easedBy(demo, 'DEMO-7').includes('DEMO-11'), true);
  assert.deepEqual(easedBy(demo, 'DEMO-5').filter((key) => freedBy(demo, 'DEMO-5').includes(key)), []);
  for (const issue of demo.issues) {
    const answers = [...freedBy(demo, issue.key), ...easedBy(demo, issue.key)].sort();
    assert.deepEqual(answers, demo.issues.filter((other) => other.blockers.includes(issue.key)).map((other) => other.key).sort());
  }
  assert.deepEqual(easedBy(modelOf('cycle'), 'DEMO-5').includes('DEMO-4'), false); // finishing it does not end the cycle
});

test('a cycle stays a cycle, and whoever has no criteria counts all the same', () => {
  assert.deepEqual(ringsOf(modelOf('cycle')).map((ring) => ring.map((issue) => issue.key).sort()), [['DEMO-3', 'DEMO-4', 'DEMO-5']]);
  assert.equal(modelOf('cycle', 'DEMO-5').get('DEMO-5').state, 'cycle');
  assert.deepEqual(freedBy(modelOf('cycle'), 'DEMO-5'), []);
  assert.equal(settle(SNAPSHOTS.demo, ['DEMO-2', 'DEMO-99']), SNAPSHOTS.demo); // already finished, or not there
});

test('canceled is over: nobody waits for it, and it is not counted as finished', () => {
  const rich = modelOf('rich');
  assert.equal(rich.get('DEMO-13').state, 'canceled');
  assert.ok(rich.issues.every((issue) => !issue.blockers.includes('DEMO-13')));
  assert.equal(rich.progress.done, rich.issues.filter((issue) => issue.state === 'done').length);
});

test('the rest of the roadmap can be walked to its end', () => {
  const demo = modelOf('demo');
  const keys = upcoming(demo);
  assert.equal(keys[0], demo.lead.key);
  assert.equal(new Set(keys).size, keys.length);
  const open = demo.issues.filter((issue) => !['done', 'canceled', 'tentative'].includes(issue.state));
  assert.deepEqual(open.map((issue) => issue.key).sort(), [...keys].sort());
});

test('around an issue: everything before and behind it, and what it only looks at', () => {
  const { hard, soft } = around(modelOf('demo'), 'DEMO-9');
  assert.deepEqual([...hard].sort(), ['DEMO-11', 'DEMO-12', 'DEMO-2', 'DEMO-3', 'DEMO-5', 'DEMO-9']);
  assert.deepEqual([...soft], ['DEMO-8']);
});

// ---- criteria

test('open criteria come first and keep their own number', () => {
  const items = agenda(modelOf('rich').get('DEMO-4'));
  assert.equal(items.length, 98);
  assert.deepEqual(items.map((item) => item.checked), [...Array(74).fill(false), ...Array(24).fill(true)]);
  assert.deepEqual([items[0].no, items[73].no, items[74].no], [25, 98, 1]);
});

test('markdown marks go, words stay', () => {
  assert.equal(plain('**굵게** 그리고 _밑줄_ 아님, `lib/**` 는 그대로'), '굵게 그리고 _밑줄_ 아님, lib/** 는 그대로');
  assert.equal(plain('[문서](https://example.com/a)를 본다  \n 두 줄'), '문서를 본다 두 줄');
  assert.equal(plain('a \\* b * c'), 'a * b * c');
  assert.equal(plain(null), '');
});

test('a page takes the largest size, then fewer criteria, then smaller letters, and loses none', () => {
  const items = Array.from({ length: 20 }, (_, index) => ({ no: index + 1, checked: index >= 12, text: `${index}` }));
  const height = (size, shown) => shown.length * size;
  const options = { max: 50, min: 30, tight: 25, few: 3, floor: 10, height };
  assert.deepEqual(page(items.slice(0, 3), { ...options, room: 500 }), { size: 50, from: 0, items: items.slice(0, 3), more: 0, note: '' });

  const first = page(items, { ...options, room: 270 });
  assert.deepEqual([first.items.length, first.more, first.note], [9, 11, '남은 조건 12개 가운데 1부터 9까지']);
  assert.ok(first.size >= 30 && first.size * 9 <= 270);

  const seen = [];
  for (let from = 0; from < items.length;) {
    const next = page(items, { ...options, room: 95, from });
    assert.ok(next.items.length * next.size <= 95);
    seen.push(...next.items.map((item) => item.no));
    from += next.items.length;
  }
  assert.deepEqual(seen, items.map((item) => item.no));

  const huge = page(items, { ...options, room: 5 }); // even one does not fit: it is shown as small as it gets
  assert.deepEqual([huge.size, huge.items.length], [10, 1]);
  assert.match(page(items, { ...options, room: 270, from: 9 }).note, /^조건 20개 가운데 10부터/);
});

// ---- words

test('the particle follows the last sound', () => {
  assert.deepEqual(['화면', '검토', 'API', 'skills-ctl', 'E2E 검증', '연체료 계산(5)'].map((text) => text + josa.이(text)), [
    '화면이', '검토가', 'API가', 'skills-ctl이', 'E2E 검증이', '연체료 계산(5)가',
  ]);
  assert.deepEqual([josa.은('이름'), josa.은('제목 7'), josa.을('논'), josa.과('물')], ['은', '은', '을', '과']);
  assert.deepEqual([1, 3, 11, 20, 98, 120].map(countOf), ['한', '세', '열한', '스무', '아흔여덟', '120']);
  assert.equal(count(42), '마흔둘');
});

test('a line breaks between words only', () => {
  const lines = wrap('대출/반납 API와 Taste-First 화면', 9, (text) => text.length);
  assert.equal(lines.join(' '), '대출/반납 API와 Taste-First 화면');
  assert.ok(lines.includes('Taste-First'));
});

test('of all ways to set so many lines, the even one has the shortest widest line', () => {
  const words = '야간 반납 핵심 절차 선별 이식: 접수 규칙, return-check, 검수 절차, Sorted Cart'.split(' ');
  const measure = (text) => text.length;
  for (const count of [1, 2, 3, 5, 9, words.length]) {
    const { widest, lines } = evenly(words, count, measure);
    assert.deepEqual([lines.length, lines.join(' ')], [count, words.join(' ')]);
    assert.equal(widest, Math.min(...[...breaks(words, count)].map((way) => Math.max(...way.map(measure)))));
  }
  assert.deepEqual(evenly(['가나다', '라', '마', '바사아'], 3, measure).lines, ['가나다', '라 마', '바사아']);
  assert.equal(evenly(words, words.length + 1, measure), null);
});

test('the same name always gives the same numbers', () => {
  const [a, b, c] = [rng('DEMO-2'), rng('DEMO-2'), rng('DEMO-3')];
  const take = (next) => Array.from({ length: 5 }, next);
  const [first, second, third] = [take(a), take(b), take(c)];
  assert.deepEqual(first, second);
  assert.notDeepEqual(first, third);
  assert.ok(first.every((value) => value >= 0 && value < 1));
});
