import assert from 'node:assert/strict';
import test from 'node:test';

import {
  UNASSIGNED_LANE, buildIssueBody, buildRoadmapBody, defaultBadge, extractAcceptanceCriteria, inferBadge, inferPhase,
  inferTentative, inferTone, invalidSoftDeps, normalizeMeta, parseMetaValue, parseRoadmapMeta, serializeRoadmapMeta,
  summarize, upsertRoadmapMeta, validateMetaPatch,
} from '../lib/roadmap-meta.mjs';
import { loadBodies } from '../test-support/demo.mjs';

const block = (...lines) => ['```roadmap-meta', ...lines, '```'].join('\n');
const comment = (...lines) => ['<!-- roadmap-meta', ...lines, '-->'].join('\n');
const metaOf = (body) => parseRoadmapMeta(body).meta;

// --- parse ------------------------------------------------------------------------------------

test('parses every value type of the flat grammar', () => {
  const parsed = parseRoadmapMeta(block(
    'bare: 코어·CLI: 두 번째',
    'double: "따옴표 \\"안\\" \\\\ \\n"',
    "single: 'it''s'",
    'yes: TRUE',
    'no: false',
    'integer: 3',
    'decimal: -2.5',
    'version: 1.2.3',
    'padded: 007',
    'huge: 12345678901234567890',
    'nothing: null',
    'tilde: ~',
    'empty:',
    'array: [코어·CLI, "a, b", \'c\'\'d\', 3, true, null, it\'s]',
    'none: []',
    'trailing: [a, b, ]',
    '',
    '# a comment line',
  ));
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.meta, {
    bare: '코어·CLI: 두 번째',
    double: '따옴표 "안" \\ \n',
    single: "it's",
    yes: true,
    no: false,
    integer: 3,
    decimal: -2.5,
    version: '1.2.3',
    padded: '007',
    huge: '12345678901234567890',
    nothing: null,
    tilde: null,
    empty: '',
    array: ['코어·CLI', 'a, b', "c'd", 3, true, null, "it's"],
    none: [],
    trailing: ['a', 'b'],
  });
});

test('reports the block it read', () => {
  const body = `intro\n\n${block('lane: A')}\n\noutro\n`;
  const { found, form, raw, range } = parseRoadmapMeta(body);
  assert.deepEqual([found, form, raw], [true, 'fence', block('lane: A')]);
  assert.equal(body.slice(...range), raw);
});

test('chooses the right block', () => {
  assert.deepEqual(metaOf(comment('lane: A', 'tentative: true')), { lane: 'A', tentative: true });
  assert.equal(parseRoadmapMeta(comment('lane: A')).form, 'comment');
  assert.deepEqual(metaOf('<!-- roadmap-meta lane: A -->'), { lane: 'A' });

  const both = parseRoadmapMeta(`${block('lane: fence')}\n\n${comment('lane: comment')}`);
  assert.deepEqual([both.form, both.meta], ['fence', { lane: 'fence' }]);

  const twice = parseRoadmapMeta(`${block('lane: old')}\n\ntext\n\n${block('lane: new')}`);
  assert.deepEqual(twice.meta, { lane: 'new' });
  assert.deepEqual(twice.errors.map(({ code, line }) => [code, line]), [['meta_multiple_blocks', 7]]);
});

test('ignores blocks that are only shown as examples', () => {
  const nested = `\`\`\`\`markdown\n${block('lane: example')}\n\`\`\`\``;
  assert.deepEqual(parseRoadmapMeta(nested), { found: false, form: null, meta: {}, raw: null, range: null, errors: [] });
  assert.deepEqual(metaOf(`${nested}\n\n${block('lane: real')}`), { lane: 'real' });
  assert.equal(parseRoadmapMeta(`~~~\n${block('lane: tilde')}\n~~~`).found, false);
  assert.equal(parseRoadmapMeta(`<!--\n${block('lane: hidden')}\n-->`).found, false);
  assert.equal(parseRoadmapMeta(`* item\n\n  ${block('lane: listed').replaceAll('\n', '\n  ')}`).found, false);
  assert.equal(parseRoadmapMeta('```js\n<!-- roadmap-meta\nlane: code\n-->\n```').found, false);
  assert.deepEqual(metaOf(`1. step\n\n    \`\`\`\n    code\n    \`\`\`\n\n${block('lane: after a list')}`), { lane: 'after a list' });
});

test('a fence left open in a list item ends with the item', () => {
  const body = `* item\n\n  \`\`\`\n  never closed\n\n- [ ] counted\n\n${block('lane: A')}`;
  assert.deepEqual(metaOf(body), { lane: 'A' });
  assert.equal(extractAcceptanceCriteria(body).total, 1);
});

test('broken lines are reported with their line number and never thrown', () => {
  const parsed = parseRoadmapMeta(`title\n\n${block('lane: A', 'no colon here', 'summary: "open', 'lanes: [a, b', '- x: 1', 'code: H1', 'code: H2')}`);
  assert.deepEqual(parsed.meta, { lane: 'A', code: 'H2' });
  assert.deepEqual(parsed.errors.map(({ line }) => line), [5, 6, 7, 8, 10]);
  for (const text of ['[a', '[a]b', '[a,,b]', '[[a]]', '["a]', "['a]", '["a"b]', '[a b', '"a" b', "'a' b", '[', '["a\\']) {
    assert.equal(parseMetaValue(text).ok, false, text);
  }
});

test('missing or strange bodies give an empty result', () => {
  for (const body of [null, undefined, '', 42, 'just text']) {
    const { found, meta, errors } = parseRoadmapMeta(body);
    assert.deepEqual({ found, meta, errors }, { found: false, meta: {}, errors: [] });
  }
  assert.deepEqual(metaOf('```roadmap-meta\nlane: unclosed'), { lane: 'unclosed' });
  assert.deepEqual(metaOf(block('lane: A').replaceAll('\n', '\r\n')), { lane: 'A' });
});

test('a __proto__ key is plain data', () => {
  const meta = metaOf(block('__proto__: [polluted]', 'lane: A'));
  assert.equal(Object.getPrototypeOf(meta), Object.prototype);
  assert.deepEqual(Object.keys(meta), ['__proto__', 'lane']);
  assert.equal(normalizeMeta(meta).lane, 'A');
});

// --- serialize and upsert ---------------------------------------------------------------------

test('what is serialized parses back to the same value', () => {
  const strings = ['a: b', '#x', ' lead', 'trail ', 'true', 'False', '[x]', '[x', 'say "hi"', "it's", "'quoted'", '한글', '3', '-1.5',
    'null', '~', '', 'two\nlines', 'tab\tinside', '\u00a0nbsp', 'a,b', 'a]b', 'a[b', '```', '1e5', '007', '\\n'];
  const meta = {
    ...Object.fromEntries(strings.map((value, index) => [`s${index}`, value])),
    summary: 'plain', emptyList: [], flags: [true, false, null, 0, 12.5], list: strings, on: true, count: 3, nothing: null,
  };
  const text = serializeRoadmapMeta(meta);
  const parsed = parseRoadmapMeta(text);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.meta, meta);
  assert.match(text, /^summary: "plain"$/m);
  assert.match(text, /^s11: 한글$/m);
});

test('serializes standard keys first and keeps the order of the rest', () => {
  assert.equal(serializeRoadmapMeta({ zeta: 1, summary: 'S', code: 'H1', alpha: 2, lane: 'A', skipped: undefined }),
    block('lane: A', 'code: H1', 'summary: "S"', 'zeta: 1', 'alpha: 2'));
  assert.throws(() => serializeRoadmapMeta({ lane: { nested: true } }), TypeError);
  assert.throws(() => serializeRoadmapMeta({ 'bad key': 1 }), TypeError);
});

test('upsert touches only the values it was given', () => {
  const before = '# Title  \r\n\ntrailing spaces   \n\n';
  const after = '\n\n* list\n<!-- note -->\n\n\n';
  const body = `${before}${block('# keep me', 'custom_key:   odd  spacing  ', 'lane:   Old lane  ', '', 'code: H1')}${after}`;
  const result = upsertRoadmapMeta(body, { lane: 'New lane', code: null, phase: 'done', order: undefined });
  assert.equal(result, `${before}${block('# keep me', 'custom_key:   odd  spacing  ', 'lane:   New lane  ', '', 'phase: done')}${after}`);
});

test('an empty or repeated patch changes nothing', () => {
  const bodies = [...Object.values(loadBodies()), comment('lane: A'), 'no block', '', `x\n${block()}\n`];
  for (const body of bodies) {
    assert.equal(upsertRoadmapMeta(body, {}), body);
    assert.equal(upsertRoadmapMeta(body, { lane: undefined }), body);
    assert.equal(upsertRoadmapMeta(body, { absent: null }), body);
    for (const patch of [{ lane: 'B', summary: 'S', soft_deps: ['DEMO-1'] }, { lane: null, code: 'X "1"' }]) {
      const once = upsertRoadmapMeta(body, patch);
      assert.equal(upsertRoadmapMeta(once, patch), once);
    }
  }
  const unquoted = block('summary: same text');
  assert.equal(upsertRoadmapMeta(unquoted, { summary: 'same text' }), unquoted);
});

test('a body without a block gets one after a blank line', () => {
  const body = '## Title\n\ntext \n\n\n';
  assert.equal(upsertRoadmapMeta(body, { code: 'H1', lane: 'A' }), `## Title\n\ntext\n\n${block('lane: A', 'code: H1')}`);
  assert.equal(upsertRoadmapMeta('', { lane: 'A' }), block('lane: A'));
  assert.equal(upsertRoadmapMeta(null, { lane: 'A' }), block('lane: A'));
});

test('a new block never lands inside an unclosed fence', () => {
  const result = upsertRoadmapMeta('text\n\n~~~~js\ncode', { lane: 'A' });
  assert.equal(result, `text\n\n~~~~js\ncode\n~~~~\n\n${block('lane: A')}`);
  assert.deepEqual(metaOf(result), { lane: 'A' });
  assert.deepEqual(metaOf(upsertRoadmapMeta('```roadmap-meta', { lane: 'A' })), { lane: 'A' });
  assert.deepEqual(metaOf(upsertRoadmapMeta('```roadmap-meta\ncode: H1', { lane: 'A' })), { code: 'H1', lane: 'A' });
});

test('soft_deps aliases are the same key', () => {
  const alias = block('lane: A', 'softDeps: [DEMO-1]');
  assert.equal(upsertRoadmapMeta(alias, { soft_deps: ['DEMO-2'] }), block('lane: A', 'softDeps: [DEMO-2]'));
  assert.equal(upsertRoadmapMeta(alias, { soft_deps: null }), block('lane: A'));

  const twice = block('soft-deps: [DEMO-1]', 'lane: A', 'soft_deps: [DEMO-2]');
  assert.deepEqual(normalizeMeta(metaOf(twice)).softDeps, ['DEMO-2']);
  assert.equal(upsertRoadmapMeta(twice, { softDeps: ['DEMO-3'] }), block('lane: A', 'soft_deps: [DEMO-3]'));
});

test('a changed comment block becomes a fence at the end', () => {
  const body = `intro\n\n${comment('# note', 'lane: A', 'custom: 1')}\n\noutro\n`;
  const result = upsertRoadmapMeta(body, { lane: 'B', phase: 'done' });
  assert.equal(result, `intro\n\n\n\noutro\n\n${block('# note', 'lane: B', 'custom: 1', 'phase: done')}`);
  assert.equal(result.includes('<!--'), false);
  assert.equal(upsertRoadmapMeta(body, {}), body);
  assert.equal(upsertRoadmapMeta(body, { lane: 'A' }), body);
});

test('a broken line is repaired by a patch for its key', () => {
  assert.equal(upsertRoadmapMeta(block('summary: "open', 'badge:'), { summary: 'fixed', badge: 'B' }),
    block('summary: "fixed"', 'badge: B'));
});

// --- normalize and validate -------------------------------------------------------------------

test('normalizeMeta coerces untrusted values and never throws', () => {
  assert.equal(normalizeMeta({ code: 12 }).code, '12');
  assert.deepEqual(normalizeMeta({ soft_deps: 'DEMO-7' }).softDeps, ['DEMO-7']);
  assert.deepEqual(normalizeMeta({ softDeps: ['demo-7', 'nope', 3, null, 'DEMO-7'] }).softDeps, ['DEMO-7']);
  assert.deepEqual(invalidSoftDeps({ softDeps: ['demo-7', 'nope', 3] }), ['NOPE', '3']);
  assert.equal(normalizeMeta({ tentative: 'TRUE' }).tentative, true);
  assert.equal(normalizeMeta({ tentative: 'yes' }).tentative, false);
  assert.equal(normalizeMeta({ tentative: 1 }).tentative, false);
  assert.equal(normalizeMeta({ lane: ['A'] }).lane, null);
  assert.equal(normalizeMeta({ lane: '  ' }).lane, null);
  assert.equal(normalizeMeta({ complexity: 'HIGH' }).complexity, 'high');
  assert.equal(normalizeMeta({ complexity: 'huge' }).complexity, null);
  assert.deepEqual(normalizeMeta({ lanes: ['A', 2] }).lanes, ['A', '2']);
  assert.deepEqual(normalizeMeta({ lanes: 'A' }).lanes, ['A']);
  const empty = {
    lane: null, code: null, phase: null, badge: null, complexity: null, domain: null, tentative: false, softDeps: [],
    summary: null, roadmap: false, lanes: [], repo: null,
  };
  for (const input of [null, undefined, 'text', 7, [], {}, { lanes: 7, soft_deps: null, lane: {}, summary: Symbol('x') }]) {
    assert.deepEqual(normalizeMeta(input), empty);
  }
});

test('validateMetaPatch rejects wrong types before a write', () => {
  const rejected = [
    { complexity: 'huge' }, { tentative: 'yes' }, { soft_deps: 'DEMO-7' }, { soft_deps: ['x'] }, { softDeps: [1] }, { lanes: 3 },
    { lanes: [1] }, { roadmap: 1 }, { phase: 'Not Kebab' }, { phase: 3 }, { code: 12 }, { summary: true }, { custom: {} },
    { custom: [[1]] }, { custom: 1e21 }, { custom: NaN }, { 'bad key': 1 }, { lane: ['A'] },
  ];
  for (const patch of rejected) {
    assert.deepEqual(validateMetaPatch(patch).map(({ key }) => key), Object.keys(patch), JSON.stringify(patch));
  }
  assert.deepEqual(validateMetaPatch({
    lane: 'A', code: 'H1', phase: 'spec-review', badge: 'B', complexity: 'low', domain: 'infra', tentative: true,
    soft_deps: ['DEMO-1'], summary: '', roadmap: false, lanes: [], repo: null, custom: 'x', n: 1.5, b: false, list: [1, 'a', null], gone: undefined,
  }), []);
  assert.deepEqual(validateMetaPatch(undefined), []);
});

// --- derived from the body --------------------------------------------------------------------

test('golden: all seven demo bodies parse, and an empty upsert returns them unchanged', () => {
  const bodies = loadBodies();
  const card = (lane, code, complexity, domain, summary, extra = { badge: '대기' }) => (
    { lane, code, phase: 'backlog', complexity, domain, summary, ...extra });
  const expected = {
    'DEMO-2': {
      roadmap: true, lanes: ['대출 코어', 'API 서버', '웹 화면', '검증 및 마무리'], repo: 'demo-library',
      summary: '도서관 대출 시스템 v2: 규칙 엔진, API, 화면을 단계별로 구축',
    },
    'DEMO-3': card('대출 코어', 'H1', 'high', 'backend', '흩어진 대출/연체 규칙을 순수 함수 엔진 하나로 모은다.', { phase: 'spec-review', badge: 'spec 리뷰' }),
    'DEMO-4': card('대출 코어', 'H2', 'medium', 'infra', '반납 예정일 알림을 보내는 예약 작업을 만든다.'),
    'DEMO-5': card('API 서버', 'H3', 'medium', 'backend', '대출, 반납, 연장 요청을 받는 HTTP API를 만든다.'),
    'DEMO-6': card('웹 화면', 'H4', 'high', 'frontend', '회원이 대출 현황을 보고 연장하는 화면을 만든다.'),
    'DEMO-7': card('검증 및 마무리', 'H5', 'medium', 'fullstack', '대출부터 반납까지 전체 흐름을 실제 화면으로 확인한다.', {}),
    'DEMO-8': card('검증 및 마무리', 'L1', 'high', 'frontend', '대출 기록으로 책을 추천하는 기능을 검토한다.',
      { phase: 'proposed', badge: '잠정', tentative: true, soft_deps: ['DEMO-7'] }),
  };
  assert.deepEqual(Object.keys(bodies), Object.keys(expected));
  for (const [key, body] of Object.entries(bodies)) {
    const { meta, errors } = parseRoadmapMeta(body);
    assert.deepEqual(meta, expected[key], key);
    assert.deepEqual(errors, [], key);
    assert.equal(upsertRoadmapMeta(body, {}), body);
  }
});

test('acceptance criteria are counted in their own section only', () => {
  const { total, checked, items } = extractAcceptanceCriteria(loadBodies()['DEMO-3']);
  assert.deepEqual([total, checked], [5, 2]);
  assert.deepEqual(items[1], { text: '예약된 책은 대출을 연장할 수 없다', checked: true });
  assert.deepEqual(items.map((item) => item.checked), [false, true, true, false, false]);

  for (const heading of ['# acceptance criteria', '### 2.1 **Acceptance Criteria** ##', '## 3) 수용 기준', '## 인수 조건', '## 완료 조건']) {
    const body = `- [ ] before\n\n${heading}\n\n+ [x] inside\n\n###### deeper\n\n2) [ ] also inside\n\n# next\n\n- [ ] after`;
    assert.deepEqual(extractAcceptanceCriteria(body).items.map((item) => item.text), ['inside', 'also inside'], heading);
  }
});

test('without that section every checkbox outside code counts', () => {
  const body = '- [ ] one\n\n## Other\n\n* [X] two\n\n~~~\n- [ ] code\n~~~\n\n* list\n\n  ```\n  - [ ] code in a list\n  ```\n\n- [] not a box\n- [y] nor this';
  assert.deepEqual(extractAcceptanceCriteria(body), {
    total: 2, checked: 1, items: [{ text: 'one', checked: false }, { text: 'two', checked: true }],
  });
  assert.deepEqual(extractAcceptanceCriteria(null), { total: 0, checked: 0, items: [] });
});

test('summary falls back from meta to Context prose to any prose to the title', () => {
  const body = '# Doc\n\nintro prose\n\n## 1. Context & Brainstorming\n\n### 1.1 Why\n\n* (작성 예정)\n\n| a | b |\n\n'
    + '```\ncode\n```\n\n> * [ ] The **bold** `code` and [link](https://example.com) stay readable\n\n## 2. Spec\n\nspec prose';
  assert.equal(summarize(body, { summary: 'from meta' }, { title: 'T' }), 'from meta');
  assert.equal(summarize(body, {}, { title: 'T' }), 'The bold code and link stay readable');
  assert.equal(summarize('## Context\n\n* (작성 예정)\n\n## Other\n\n*real* prose with snake_case', {}, { title: 'T' }), 'real prose with snake_case');
  assert.equal(summarize(`## Only headings\n\n---\n\n${block('lane: A')}`, {}, { title: 'T' }), 'T');
  assert.equal(summarize('## Context\n\n* \uff08작성 예정\uff09\n\nreal prose', {}, { title: 'T' }), 'real prose', 'full-width parentheses');
  assert.equal(summarize('## Context\n\n(one) and (two)', {}, { title: 'T' }), '(one) and (two)');
  assert.equal(summarize(null, null), '');
});

test('long summaries are cut by code point', () => {
  const cut = summarize('', { summary: '😀'.repeat(200) }, { maxLen: 10 });
  assert.equal(cut, `${'😀'.repeat(10)}…`);
  assert.equal([...summarize('', { summary: 'x'.repeat(500) })].length, 141);
  assert.equal(summarize('', { summary: 'x'.repeat(140) }), 'x'.repeat(140));
});

test('hostile bodies are handled in linear time', () => {
  const size = 60_000;
  const bodies = [`## a${' '.repeat(size)}b`, '['.repeat(size), `${'* '.repeat(size / 2)}x`, `${'> '.repeat(size / 2)}`,
    `- [ ] ${'*'.repeat(size)}`, '`'.repeat(size), `${' '.repeat(size)}x`, block(`x: [${'"a",'.repeat(size / 4)}`), '<!--'.repeat(size / 4)];
  const started = performance.now();
  for (const body of bodies) {
    parseRoadmapMeta(body);
    extractAcceptanceCriteria(body);
    summarize(body, {}, { title: 'T' });
  }
  assert.ok(performance.now() - started < 1500, `took ${performance.now() - started} ms`);
});

// --- phase, badge, tone, tentative ------------------------------------------------------------

test('each known phase has its badge and tone', () => {
  const table = [
    ['proposed', '잠정', 'tentative'], ['backlog', '대기', 'idle'], ['brainstorming', '브레인스토밍', 'active'],
    ['spec-review', 'spec 리뷰', 'active'], ['implementing', '구현 중', 'active'], ['reviewing', '리뷰·최적화', 'active'],
    ['verifying', '검증 중', 'active'], ['done', '완료', 'done'], ['canceled', '취소', 'canceled'],
  ];
  for (const [phase, badge, tone] of table) {
    assert.equal(defaultBadge(phase), badge);
    assert.equal(inferBadge(phase, {}), badge);
    assert.equal(inferBadge(phase, { badge: '직접 지정' }), '직접 지정');
    assert.equal(inferTone(phase, 'todo'), tone);
    const settled = phase === 'done' || phase === 'canceled';
    if (!settled) assert.equal(inferPhase({ meta: { phase }, stateType: 'unstarted' }), phase);
  }
});

test('the phase comes from the Linear state when the issue is settled, else from meta', () => {
  const phaseOf = (stateType, meta, stateName) => inferPhase({ meta, stateType, stateName });
  assert.equal(phaseOf('completed', { phase: 'implementing' }), 'done');
  assert.equal(phaseOf('canceled', { phase: 'implementing' }), 'canceled');
  assert.equal(phaseOf('duplicate', {}), 'canceled');
  assert.equal(phaseOf('started', { phase: 'done' }, 'In Progress'), 'implementing');
  assert.equal(phaseOf('started', { phase: 'canceled' }, 'In Review'), 'reviewing');
  assert.equal(phaseOf('started', {}, 'In Progress'), 'implementing');
  assert.equal(phaseOf('unstarted', { tentative: true }), 'proposed');
  assert.equal(phaseOf('started', { tentative: true, phase: 'spec-review' }), 'spec-review');
  for (const type of ['unstarted', 'backlog', 'triage', undefined]) assert.equal(phaseOf(type, {}), 'backlog');
  assert.equal(phaseOf('unstarted', { phase: 'Spec Review' }), 'spec-review');
  assert.equal(phaseOf('unstarted', { phase: 'designReview' }), 'design-review');
});

test('a custom phase uses its own name and the tone of its status', () => {
  assert.equal(inferPhase({ meta: { phase: 'blocked-on-legal' }, stateType: 'started' }), 'blocked-on-legal');
  assert.equal(defaultBadge('blocked-on-legal'), 'blocked-on-legal');
  assert.deepEqual(['done', 'canceled', 'active', 'todo'].map((status) => inferTone('blocked-on-legal', status)),
    ['done', 'canceled', 'active', 'idle']);
  assert.equal(defaultBadge('constructor'), 'constructor');
});

test('only open issues are tentative', () => {
  const tentative = (status, meta, phase = 'backlog') => inferTentative({ meta, phase, status });
  assert.equal(tentative('todo', { tentative: true }), true);
  assert.equal(tentative('active', { tentative: 'true' }), true);
  assert.equal(tentative('todo', {}, 'proposed'), true);
  assert.equal(tentative('todo', {}), false);
  assert.equal(tentative('done', { tentative: true }), false);
  assert.equal(tentative('canceled', { tentative: true }, 'proposed'), false);
});

// --- templates --------------------------------------------------------------------------------

test('buildIssueBody writes the four sections and a meta block that parses back', () => {
  const meta = { lane: 'A', code: 'H1', complexity: 'high', tentative: true, soft_deps: ['DEMO-1'], summary: 'a "quoted" one', custom: 3 };
  const body = buildIssueBody({
    context: 'why\n\n```js\nunclosed', spec: 'how', acceptanceCriteria: ['one', 'two\nlines', 'three'], verification: 'proof', meta,
  });
  const headings = ['## 1. Context & Brainstorming', '## 2. Spec', '## 3. Acceptance Criteria', '## 4. Verification & Delivery'];
  assert.deepEqual(body.match(/^## .*$/gm), headings);
  assert.deepEqual(metaOf(body), meta);
  assert.deepEqual(extractAcceptanceCriteria(body).items.map((item) => item.text), ['one', 'two lines', 'three']);
  assert.equal(body.endsWith('\n```'), true);

  const empty = buildIssueBody();
  assert.deepEqual(empty.match(/^## .*$/gm), headings);
  assert.equal(extractAcceptanceCriteria(empty).total, 2);
  assert.match(empty, /^\* 배경 및 목표 작성$/m);
  assert.match(empty, /^\* 검증 결과 및 PR 링크 기록 예정$/m);
  assert.deepEqual(metaOf(empty), {});
});

test('buildRoadmapBody declares its lanes', () => {
  const body = buildRoadmapBody({ overview: 'The plan', lanes: ['코어', '검증 및 마무리'], meta: { summary: 'S' } });
  assert.deepEqual(body.match(/^## .*$/gm), ['## Roadmap Overview', '## Swimlanes']);
  assert.deepEqual(metaOf(body), { roadmap: true, lanes: ['코어', '검증 및 마무리'], summary: 'S' });
  assert.match(body, /^\* \*\*검증 및 마무리\*\*$/m);
  assert.deepEqual(metaOf(buildRoadmapBody()), { roadmap: true, lanes: [] });
  assert.equal(UNASSIGNED_LANE, '미분류');
});
