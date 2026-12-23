import assert from 'node:assert/strict';
import test from 'node:test';

import { FILTERS, reach } from '../dashboard/public/js/core/model.mjs';
import { colorDot, h, s, safeLink } from '../dashboard/public/js/ui/dom.mjs';
import { buildRoadmapBody } from '../lib/roadmap-meta.mjs';
import { WORKSPACE_ID, addIssue, createFakeOrca, findIssue, unrelate } from '../test-support/demo.mjs';
import {
  all, answer, answerDocument, buttonsOf, createBrowser, failure, flush, lostConnection, openPage, withAttribute, withClass,
} from '../test-support/fake-dom.mjs';
import { ROADMAP, buildDemo, cycleDemo, emptyDemo, richDemo, snapshotOf } from '../test-support/ui-fixtures.mjs';

globalThis.fetch = () => { throw new Error('The page must use the fetch it is given'); };

const POLL_MS = 120_000; // for the 15 issues of the rich roadmap
const SETTLE_MS = 1500; // from a write to the read that follows it

const tagsIn = (root, ...tags) => all(root, ({ tagName }) => tags.includes(tagName));
const partOf = ({ element }, id) => withAttribute(element('drawer'), 'data-part', id)[0];
const writesOf = ({ calls }) => calls.filter(({ method }) => method !== 'GET');
const noticeOf = ({ element }) => withClass(element('notice'), 'notice-text')[0].textContent;
const keyOf = (card) => card.getAttribute('data-key');
const keysWith = (page, name) => page.cards().filter(({ classList }) => classList.contains(name)).map(keyOf);

/** The control that belongs to a label, found the way a person finds it. */
function control(root, label) {
  const { attributes } = tagsIn(root, 'LABEL').find(({ textContent }) => textContent === label);
  return withAttribute(root, 'id', attributes.for)[0];
}

/** The message below that control, and whether it counts as an error. */
function noteAt(root, label) {
  const input = control(root, label);
  const [note] = withAttribute(root, 'id', input.getAttribute('aria-describedby'));
  return { text: note.hidden ? '' : note.textContent, isError: input.getAttribute('aria-invalid') === 'true' };
}

/** Changes the metadata of an issue behind the back of the page. */
function editBody(demo, key, from, to) {
  const issue = findIssue(demo, key);
  assert.ok(issue.description.includes(from), from);
  issue.description = issue.description.replace(from, to);
}

// ---------------------------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------------------------

test('elements take only harmless attributes, and missing children do not show', () => {
  globalThis.document = createBrowser().document;
  for (const name of ['style', 'onclick', 'innerHTML', 'srcdoc', 'href', 'src', 'target', 'formaction', 'xlink:href']) {
    for (const value of ['x', null]) {
      assert.throws(() => h('a', { [name]: value }), TypeError, name);
      assert.throws(() => s('a', { [name]: value }), TypeError, name);
    }
  }
  const attributes = { class: 'x', hidden: true, disabled: false, title: null, role: undefined, 'aria-hidden': true, 'data-dep-row': 'a' };
  const node = h('p', attributes, null, 'a', undefined, ['b', null, false], 0);
  assert.equal(node.textContent, 'ab0');
  assert.deepEqual(node.attributes, { class: 'x', hidden: '', 'aria-hidden': 'true', 'data-dep-row': 'a' });
});

test('only absolute http addresses become links', () => {
  globalThis.document = createBrowser().document;
  for (const address of [
    'javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,<b>x</b>', 'blob:https://example.com/x',
    'file:///etc/hosts', '/issue/1', '//example.com/x', 'example.com',
  ]) {
    const node = safeLink(address, '표');
    assert.deepEqual([node.tagName, node.textContent, node.attributes], ['SPAN', `표 (${address})`, { class: 'plain-address' }]);
  }
  const link = safeLink('https://example.com/fees', '표');
  assert.deepEqual([link.tagName, link.textContent], ['A', '표']);
  assert.deepEqual(link.attributes, { href: 'https://example.com/fees', target: '_blank', rel: 'noopener noreferrer' });
  assert.equal(safeLink(null, '표'), null);
});

test('only plain hex colors are used', () => {
  globalThis.document = createBrowser().document;
  assert.equal(colorDot('#4EA7fc').style.backgroundColor, '#4EA7fc');
  for (const color of [null, undefined, '', 'red', '#fff', '#4ea7fc80', 'url(x)', '#4ea7fc;x']) assert.equal(colorDot(color), null);
});

// ---------------------------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------------------------

test('a card shows key, badge, title, summary and criteria as text, in the order of the graph', async () => {
  const page = await openPage();
  const { issues, dag } = await snapshotOf(richDemo());
  assert.deepEqual(page.cards().map(keyOf), dag.order);
  for (const { identifier, keyLabel, badge, title, summary, ac } of issues) {
    const card = page.card(identifier);
    assert.equal(card.tagName, 'BUTTON');
    assert.deepEqual(
      ['card-key', 'badge', 'card-title', 'card-summary', 'card-ac'].map((name) => withClass(card, name)[0].textContent),
      [keyLabel, badge, title, summary, `${ac.checked}/${ac.total}`],
    );
    const [bar] = tagsIn(card, 'PROGRESS');
    assert.deepEqual([bar.getAttribute('value'), bar.getAttribute('max')], [String(ac.checked), String(ac.total)]);
    assert.ok(card.getAttribute('aria-label').includes(identifier));
  }
  // The label of a tentative card does not name the issue, so its spoken name has to.
  assert.equal(withClass(page.card('DEMO-14'), 'card-key')[0].textContent, '제안 / L1');
});

test('a card without criteria has no bar', async () => {
  const page = await openPage({ demo: buildDemo({ lanes: ['A'], issues: [{ key: 'DEMO-2', title: '작업', lane: 'A', ac: [0, 0] }] }) });
  assert.deepEqual(tagsIn(page.card('DEMO-2'), 'PROGRESS'), []);
  assert.equal(withClass(page.card('DEMO-2'), 'card-ac')[0].textContent, 'AC 없음');
});

/** A roadmap in which everything that somebody can write is `text`. */
function demoOf(text) {
  const demo = buildDemo({
    title: text,
    lanes: [text],
    live: ['DEMO-2'],
    issues: [
      {
        key: 'DEMO-2', title: text, summary: text, lane: text, code: text, badge: text, domain: text,
        state: 'In Progress', labels: ['core'], who: 'sol',
      },
      { key: 'DEMO-3', title: text, summary: text, lane: `${text} 2`, code: text, phase: 'proposed', tentative: true, soft: ['DEMO-2'] },
    ],
    outside: [{ key: 'DEMO-90', title: text }],
    links: [['DEMO-90', 'blocks', 'DEMO-2']],
    comments: { 'DEMO-2': [{ id: 'c', body: text, createdAt: '2026-01-12T10:00:00.000Z', parentId: null, user: { id: 'p', displayName: text } }] },
    attachments: { 'DEMO-2': [{ id: 'a', title: text, url: 'https://example.com/' }] },
  });
  const issue = findIssue(demo, 'DEMO-2');
  issue.labels[0].name = text;
  issue.state.name = text;
  issue.assignee.displayName = text;
  issue.project = { id: 'project-1', name: text };
  issue.description = issue.description.replace('code:', `owner: ${JSON.stringify(text)}\ncode:`);
  Object.assign(demo.worktrees[0], { displayName: text, workspaceStatus: text });
  demo.workers.run_demo[0].agent = text;
  demo.tasks.run_demo[0].title = `DEMO-2 ${text}`;
  return demo;
}

/** Opens an issue of that roadmap with everything that unfolds, and has a change refused with the same text. */
async function describePage(text) {
  const page = await openPage({
    demo: demoOf(text), routes: { 'PATCH /api/issues/DEMO-2/meta': () => failure(400, 'invalid_meta_value', { message: text }) },
  });
  page.card('DEMO-2').click();
  partOf(page, 'extras').open = true;
  await flush();
  control(partOf(page, 'meta'), 'domain').enter('other');
  page.action('save-meta').click();
  await flush();
  const { body, title } = page.document;
  return {
    title,
    tags: all(body, () => true).map(({ tagName }) => tagName),
    count: body.textContent.split(text).length - 1,
    notice: noticeOf(page),
  };
}

test('markup from Linear or the server stays text everywhere', async () => {
  const markup = "<img src=x onerror='alert(1)'><script>alert(2)</script>"; // double quotes would be escaped inside roadmap-meta
  const plain = await describePage('plain');
  const wild = await describePage(markup);
  assert.deepEqual(wild.tags, plain.tags);
  assert.ok(!wild.tags.some((tag) => ['IMG', 'SCRIPT'].includes(tag)));
  assert.equal(wild.count, plain.count);
  assert.ok(plain.count > 40, `only ${plain.count} texts were checked`);
  assert.equal(wild.title, `${markup} / 로드맵`);
  assert.equal(wild.notice, `입력한 값을 확인하세요invalid_meta_value: ${markup}`);
});

test('other tools find every part of the page by its name', async () => {
  const page = await openPage({ demo: cycleDemo() });
  const { body } = page.document;
  assert.deepEqual(withAttribute(body, 'data-kpi').map((pill) => pill.getAttribute('data-kpi')),
    ['progress', 'done', 'active', 'ready', 'blocked', 'inFlight', 'tentative', 'cycle', 'ac', 'warnings']);
  page.card('DEMO-3').click();
  for (const name of ['refresh', 'new-issue', 'new-roadmap', 'toggle-demo', 'close-drawer', 'save-meta', 'add-dep', 'remove-dep']) {
    assert.equal(page.action(name)?.tagName, 'BUTTON', name);
  }
  for (const id of ['drawer', 'notice', 'create-issue', 'create-roadmap', 'scope-select']) assert.ok(page.element(id), id);
  assert.ok(page.cards().every(({ classList }) => classList.contains('card'))); // no other element has a data-key
  assert.deepEqual(withAttribute(body, 'data-edge').map((line) => line.getAttribute('data-edge')).sort(), [
    'DEMO-2->DEMO-3:hard', 'DEMO-2->DEMO-7:hard', 'DEMO-3->DEMO-4:hard', 'DEMO-4->DEMO-5:hard', 'DEMO-5->DEMO-3:hard', 'DEMO-5->DEMO-6:hard',
  ]);
});

test('the page says what it shows, and shows only that', async () => {
  for (const [mode, hidden, options] of [
    ['loading', [true, false], { routes: { 'GET /api/snapshot': () => new Promise(() => {}) } }],
    ['picker', [true, false], { address: '/' }],
    ['board', [false, true], {}],
    ['empty', [false, false], { demo: emptyDemo() }],
    ['error', [true, false], { routes: { 'GET /api/snapshot': lostConnection } }],
  ]) {
    const page = await openPage(options);
    assert.equal(page.mode, mode);
    assert.deepEqual([page.element('board').hidden, page.element('message').hidden], hidden, mode);
  }
});

// ---------------------------------------------------------------------------------------------
// Filters and paths
// ---------------------------------------------------------------------------------------------

/** What a filter or a path must not change. Compare it with `sameBoard`. */
const boardOf = (page) => ({ cards: page.cards(), places: page.cards().map(({ style }) => ({ ...style })), requests: page.calls.length });
function sameBoard(page, before) {
  const now = boardOf(page);
  assert.ok(now.cards.every((card, index) => card === before.cards[index]));
  assert.deepEqual([now.places, now.requests], [before.places, before.requests]);
}

const pressedOf = (page) => withAttribute(page.element('summary'), 'aria-pressed', 'true').map((pill) => pill.getAttribute('data-kpi'));

test('a number marks its cards without moving anything, one number at a time', async () => {
  const page = await openPage({ demo: cycleDemo() });
  const { issues, dag } = await snapshotOf(cycleDemo());
  const before = boardOf(page);
  const { classList } = page.element('board');
  for (const [id, matches] of FILTERS) {
    withAttribute(page.element('summary'), 'data-kpi', id)[0].click();
    assert.deepEqual(pressedOf(page), [id]);
    assert.equal(classList.contains('has-filter'), true);
    const expected = new Set(issues.filter(matches).map(({ identifier }) => identifier));
    assert.deepEqual(keysWith(page, 'is-match'), dag.order.filter((key) => expected.has(key)), id);
  }
  withAttribute(page.element('summary'), 'data-kpi', 'cycle')[0].click();
  assert.deepEqual([pressedOf(page), keysWith(page, 'is-match'), classList.contains('has-filter')], [[], [], false]);
  sameBoard(page, before);
});

test('the filter for cycles ends with the last cycle, because its number is gone too', async () => {
  const demo = cycleDemo();
  const page = await openPage({ demo });
  withAttribute(page.element('summary'), 'data-kpi', 'cycle')[0].click();
  assert.deepEqual(keysWith(page, 'is-match'), ['DEMO-3', 'DEMO-4', 'DEMO-5']);
  unrelate(demo, 'DEMO-5', 'blocks', 'DEMO-3');
  await page.clock.advance(POLL_MS);
  assert.deepEqual(withAttribute(page.element('summary'), 'data-kpi', 'cycle'), []);
  assert.equal(page.element('board').classList.contains('has-filter'), false);

  withAttribute(page.element('summary'), 'data-kpi', 'ready')[0].click();
  await page.clock.advance(POLL_MS);
  assert.deepEqual(pressedOf(page), ['ready']); // the others stay
});

test('pointing at a card shows its path, and leaving it brings back the path of the open card', async () => {
  const page = await openPage();
  const { edges, dag } = await snapshotOf(richDemo());
  const board = page.element('board');
  const assertPath = (key) => {
    const path = key ? reach(edges, key) : { nodes: new Set(), edges: new Set() };
    assert.deepEqual(keysWith(page, 'is-path'), dag.order.filter((card) => path.nodes.has(card)), key);
    const lines = withAttribute(board, 'data-edge').filter(({ classList }) => classList.contains('is-path'));
    assert.deepEqual(new Set(lines.map((line) => line.getAttribute('data-edge'))), path.edges, key);
    assert.equal(board.classList.contains('has-path'), key !== null);
  };
  page.card('DEMO-7').click();
  const before = boardOf(page);
  assertPath('DEMO-7');

  page.card('DEMO-9').dispatch('mouseenter');
  await page.clock.advance(119);
  assertPath('DEMO-7');
  await page.clock.advance(1);
  assertPath('DEMO-9');
  // Nothing flashes on the way from one card to the next.
  page.card('DEMO-9').dispatch('mouseleave');
  await page.clock.advance(60);
  page.card('DEMO-6').dispatch('mouseenter');
  await page.clock.advance(60);
  assertPath('DEMO-9');
  await page.clock.advance(60);
  assertPath('DEMO-6');
  page.card('DEMO-6').dispatch('mouseleave');
  await page.clock.advance(120);
  assertPath('DEMO-7');

  page.card('DEMO-3').focus();
  assertPath('DEMO-3');
  page.action('refresh').focus();
  assertPath('DEMO-7');
  sameBoard(page, before);

  page.action('close-drawer').click();
  page.action('refresh').focus();
  assertPath(null);
});

test('a filter wins over the open card, and pointing wins over the filter', async () => {
  const page = await openPage();
  const { classList } = page.element('board');
  const looks = () => [classList.contains('has-filter'), classList.contains('has-path')];
  page.card('DEMO-7').click();
  assert.deepEqual(looks(), [false, true]);
  withAttribute(page.element('summary'), 'data-kpi', 'done')[0].click();
  assert.deepEqual(looks(), [true, false]);
  page.card('DEMO-9').dispatch('mouseenter');
  await page.clock.advance(120);
  assert.deepEqual(looks(), [false, true]);
});

test('pointing at a card does nothing once its board is gone', async () => {
  const neverForTeams = (call, read) => (call.path.includes('team=') ? new Promise(() => {}) : read(call));
  const page = await openPage({ routes: { 'GET /api/snapshot': neverForTeams } });
  const card = page.card('DEMO-7');
  card.focus(); // and it reports the blur while it is removed
  card.dispatch('mouseleave');
  await page.clock.advance(40);
  page.element('scope-select').enter(`?team=DEMO&workspace=${WORKSPACE_ID}`);
  await page.clock.advance(1000);
  card.dispatch('mouseleave'); // too late, but harmless
  await page.clock.advance(1000);
  assert.deepEqual([page.mode, page.cards()], ['loading', []]);
});

test('a new width moves the cards and keeps them', async () => {
  const page = await openPage({ width: 1600 });
  const { cards, places } = boardOf(page);
  const lineOf = () => withAttribute(page.element('board'), 'data-edge', 'DEMO-4->DEMO-14:soft')[0].children[0].getAttribute('d');
  const line = lineOf();
  page.resize(2400);
  assert.ok(page.cards().every((card, index) => card === cards[index]));
  const [tentative, first] = ['DEMO-14', 'DEMO-2'].map((key) => cards.indexOf(page.card(key)));
  assert.notEqual(page.card('DEMO-14').style.left, places[tentative].left);
  assert.equal(page.card('DEMO-2').style.left, places[first].left);
  assert.notEqual(lineOf(), line);
});

// ---------------------------------------------------------------------------------------------
// Around the board
// ---------------------------------------------------------------------------------------------

test('the scope selector lists everything that can be opened and says what is open', async () => {
  const page = await openPage();
  const select = page.element('scope-select');
  assert.deepEqual(select.children.map((group) => group.getAttribute('label')), ['로드맵', '팀']);
  assert.equal(select.selectedOption.textContent, 'DEMO-1 / 도서관 대출 시스템 v2 (27%)');
  assert.equal(select.value, `?parent=DEMO-1&workspace=${WORKSPACE_ID}`);
  assert.deepEqual(tagsIn(page.element('toolbar'), 'A').map((link) => link.getAttribute('href')), ['https://linear.app/demo/issue/DEMO-1']);
});

test('a new snapshot replaces the list of scopes only when it differs, because it may be open', async () => {
  const demo = richDemo();
  const page = await openPage({ demo });
  const { selectedOption: option } = page.element('scope-select');
  findIssue(demo, 'DEMO-9').title = '새 제목';
  await page.clock.advance(POLL_MS);
  assert.match(page.card('DEMO-9').textContent, /새 제목/);
  assert.equal(page.element('scope-select').selectedOption, option);

  findIssue(demo, ROADMAP).title = '도서관 대출 시스템 v3';
  await page.clock.advance(POLL_MS);
  assert.equal(page.element('scope-select').selectedOption.textContent, 'DEMO-1 / 도서관 대출 시스템 v3 (27%)');
});

test('the back button opens the scope before', async () => {
  const page = await openPage();
  page.card('DEMO-7').click(); // does not add an entry
  page.element('scope-select').enter(`?team=DEMO&workspace=${WORKSPACE_ID}`);
  await flush();
  assert.deepEqual([page.entries.length, page.document.title], [2, 'Demo Team / 로드맵']);
  page.back();
  await flush();
  assert.equal(page.document.title, '도서관 대출 시스템 v2 / 로드맵');
  assert.equal(page.element('drawer-title').textContent, '연체료 계산과 정산 배치');
});

/** The page with one more history entry for each of `issues`: the same roadmap with that card open, or with none for null. */
async function openHistory(issues) {
  const page = await openPage();
  for (const issue of issues) page.window.history.pushState(null, '', `/?parent=DEMO-1${issue ? `&issue=${issue}` : ''}`);
  page.window.history.pushState(null, '', '/?parent=DEMO-1');
  return page;
}
const readsOf = (page) => page.paths().filter((path) => path.startsWith('GET /api/snapshot')).length;
const openCardOf = (page) => page.element('drawer-title')?.textContent ?? null;

test('the back button follows the open card too, without another read when the board has it', async () => {
  const page = await openHistory([null, 'DEMO-7', 'DEMO-7']);
  const before = page.cards();
  page.card('DEMO-5').click();
  page.action('new-issue').click();
  const seen = [];
  for (let step = 0; step < 3; step += 1) {
    page.back();
    await flush();
    seen.push([page.entries.at(-1).search, openCardOf(page)]);
  }
  const card = ['?parent=DEMO-1&issue=DEMO-7', '연체료 계산과 정산 배치'];
  assert.deepEqual(seen, [card, card, ['?parent=DEMO-1', null]]);
  assert.deepEqual([page.element('create-issue').open, readsOf(page)], [false, 1]);
  assert.ok(page.cards().every((node, index) => node === before[index]));
});

test('the back button reads again for an issue that may be newer than the board', async () => {
  const page = await openHistory([null, 'DEMO-77']);
  page.back();
  assert.equal(page.mode, 'loading');
  page.back(); // before the answer: now nobody asks for that issue any more
  await flush();
  assert.deepEqual([page.mode, openCardOf(page), noticeOf(page)], ['board', null, '']);

  const other = await openHistory(['DEMO-77']);
  other.back();
  await flush();
  assert.deepEqual([readsOf(other), noticeOf(other)], [2, '주소에 있는 DEMO-77 이슈가 이 범위에 없습니다.']);
});

test('warnings unfold with an explanation, the message of the engine and a way to the issue', async () => {
  const page = await openPage();
  const [pill] = withAttribute(page.element('summary'), 'data-kpi', 'warnings');
  const list = page.element('warnings');
  assert.deepEqual([pill.getAttribute('aria-expanded'), list.hidden], ['false', true]);
  pill.click();
  assert.deepEqual([pill.getAttribute('aria-expanded'), list.hidden], ['true', false]);
  assert.deepEqual(list.children.map(({ textContent }) => textContent), [
    '주의phase와 Linear state가 맞지 않습니다DEMO-11: phase "brainstorming" does not fit its Linear stateDEMO-11',
    '참고취소된 선행 이슈는 더 기다리지 않습니다DEMO-12 no longer waits for DEMO-13, which was canceledDEMO-12DEMO-13',
  ]);
  withClass(list, 'key-button')[0].click();
  assert.match(page.element('drawer-title').textContent, /^사서용 관리 화면/);
});

test('without a roadmap in the scope no issue can be created, and the page says why', async () => {
  const demo = richDemo();
  demo.issues = demo.issues.filter(({ identifier }) => identifier !== ROADMAP);
  const page = await openPage({ demo, address: '/?team=DEMO' });
  assert.equal(page.action('new-issue').disabled, true);
  assert.equal(page.element(page.action('new-issue').getAttribute('aria-describedby')).textContent, '이 범위에는 이슈를 넣을 로드맵이 없습니다');
});

// ---------------------------------------------------------------------------------------------
// Drawer: what can only be read
// ---------------------------------------------------------------------------------------------

test('the drawer has ten parts in a fixed order, with everything about the issue', async () => {
  const demo = richDemo();
  editBody(demo, 'DEMO-7', 'code: H3', 'owner: "library team"\ncode: H3');
  const page = await openPage({ demo });
  assert.equal(page.element('drawer').hidden, true);
  page.card('DEMO-7').click();
  assert.equal(page.element('drawer').hidden, false);
  assert.deepEqual(withAttribute(page.element('drawer'), 'data-part').map((part) => part.getAttribute('data-part')),
    ['head', 'state', 'summary', 'criteria', 'dependencies', 'meta', 'session', 'routing', 'extras', 'body']);

  const texts = Object.fromEntries(withAttribute(page.element('drawer'), 'data-part').map((part) => [part.getAttribute('data-part'), part.textContent]));
  assert.equal(texts.head, 'DEMO-7 / H3구현 중Linear에서 열기닫기연체료 계산과 정산 배치');
  for (const pair of [
    'Linear stateIn Progress', 'phaseimplementing', 'lane대출 코어', 'complexityhigh', 'domainbackend', '담당자HDHaru Demo', 'labelcore',
    '우선순위high', 'estimate5', '마감일2026-02-06',
  ]) assert.ok(texts.state.includes(pair), pair);
  assert.match(texts.summary, /하루 단위로 연체료를 계산하고/);
  assert.match(texts.criteria, /^수용 기준 3\/9✓연체료 계산과 정산 배치의 기준 1/);
  assert.match(texts.routing, /^모델 routingbrainstorm\S+ \(\w+\)impl\S+ \(\w+\)review\S+ \(\w+\)$/);
  assert.match(texts.body, /# Context|```roadmap-meta/);
  assert.equal(partOf(page, 'body').open, false);

  // A metadata key without an input can be read, but not changed.
  assert.match(texts.meta, /여기서 바꿀 수 없는 메타owner"library team"$/);
  assert.ok(!tagsIn(partOf(page, 'meta'), 'LABEL').some(({ textContent }) => textContent === 'owner'));
});

test('the drawer of a tentative issue shows its key, and warnings appear at their issue', async () => {
  const page = await openPage();
  page.card('DEMO-14').click();
  assert.match(partOf(page, 'head').textContent, /^DEMO-14제안 \/ L1잠정/);
  assert.equal(withClass(partOf(page, 'state'), 'warning').length, 0);
  page.card('DEMO-11').click();
  assert.match(withClass(partOf(page, 'state'), 'warning')[0].textContent, /^phase와 Linear state가 맞지 않습니다/);
});

test('what a new snapshot does not change stays in the drawer, with the focus and the place in the text', async () => {
  const demo = richDemo();
  const page = await openPage({ demo, routes: { 'DELETE /api/issues/DEMO-7/deps': () => new Promise(() => {}) } });
  page.card('DEMO-7').click();
  const remove = page.action('remove-dep', page.element('drawer'));
  const [text] = tagsIn(partOf(page, 'body'), 'PRE');
  text.scrollTop = 300;
  remove.focus();
  findIssue(demo, 'DEMO-9').title = '새 제목';
  await page.clock.advance(POLL_MS);
  assert.match(page.card('DEMO-9').textContent, /새 제목/);
  assert.equal(page.document.activeElement, remove);

  editBody(demo, 'DEMO-7', 'code: H3', 'code: H33');
  await page.clock.advance(POLL_MS);
  assert.match(withClass(page.element('drawer'), 'drawer-labels')[0].textContent, /H33/);
  assert.match(text.textContent, /code: H33/);
  assert.deepEqual([tagsIn(partOf(page, 'body'), 'PRE')[0] === text, text.scrollTop], [true, 300]);

  remove.click();
  assert.equal(remove.disabled, true); // it still takes part in what the page does
});

test('comments and attachments are read once, on demand, for all issues', async () => {
  let isDown = false;
  const page = await openPage({ routes: { 'GET /api/snapshot': (call, read) => (isDown ? failure(502, 'linear_timeout') : read(call)) } });
  const cards = page.cards();
  const requests = () => page.paths().filter((path) => path.includes('include='));
  page.card('DEMO-7').click();
  await flush();
  assert.deepEqual(requests(), []);

  partOf(page, 'extras').open = true;
  await flush();
  assert.deepEqual(requests(), ['GET /api/snapshot?parent=DEMO-1&include=comments%2Cattachments']);
  assert.match(partOf(page, 'extras').textContent, /에 읽음다시 읽기Haru Demo \/ .*지점마다 다를 수 있어요.*Sol Sample \/ .*읽도록 바꿨습니다.*연체료 표$/);
  assert.equal(withClass(partOf(page, 'extras'), 'is-reply').length, 1);
  assert.ok(page.cards().every((card, index) => card === cards[index])); // the board does not change

  page.card('DEMO-5').click();
  partOf(page, 'extras').open = true;
  await flush();
  assert.match(partOf(page, 'extras').textContent, /댓글 없음첨부 없음$/);
  assert.equal(requests().length, 1);

  const again = () => tagsIn(partOf(page, 'extras'), 'BUTTON')[0];
  again().click();
  await flush();
  assert.equal(requests()[1], 'GET /api/snapshot?parent=DEMO-1&include=comments%2Cattachments&refresh=1');
  isDown = true;
  again().click();
  await flush();
  assert.equal(partOf(page, 'extras').textContent, '댓글과 첨부요청을 처리하지 못했습니다다시 읽기');
  assert.equal(requests().length, 3);

  // Another scope starts from nothing.
  isDown = false;
  page.element('scope-select').enter(`?team=DEMO&workspace=${WORKSPACE_ID}`);
  await flush();
  page.card('DEMO-7').click();
  assert.equal(requests().length, 3);
  partOf(page, 'extras').open = true;
  await flush();
  assert.match(requests()[3], /team=DEMO/);
});

test('addresses from Linear that are not http stay text', async () => {
  const demo = richDemo();
  findIssue(demo, 'DEMO-7').url = 'javascript:alert(1)';
  demo.attachments['DEMO-7'] = [
    { id: 'a', title: '파일 0', url: 'data:text/html,<b>x</b>' }, { id: 'b', title: '파일 1', url: 'https://example.com/fees' },
  ];
  const page = await openPage({ demo });
  page.card('DEMO-7').click();
  partOf(page, 'extras').open = true;
  await flush();
  assert.match(partOf(page, 'head').textContent, /Linear에서 열기 \(javascript:alert\(1\)\)/);
  assert.match(partOf(page, 'extras').textContent, /파일 0 \(data:text\/html,<b>x<\/b>\)파일 1$/);
  const links = tagsIn(page.document.body, 'A');
  assert.deepEqual(links.map((link) => link.getAttribute('href')), ['https://linear.app/demo/issue/DEMO-1', 'https://example.com/fees']);
  assert.ok(links.every((link) => link.getAttribute('rel') === 'noopener noreferrer' && link.getAttribute('target') === '_blank'));
});

test('the running worker comes first, with the worktree it works in', async () => {
  const demo = richDemo();
  const [live] = demo.workers.run_demo;
  demo.workers.run_demo.unshift({ ...live, dispatchId: 'ctx_old', taskId: 'task_old', liveness: 'dead', outcome: 'succeeded', agent: 'claude/old' });
  demo.tasks.run_demo.unshift({ id: 'task_old', status: 'completed', title: 'DEMO-7 Stage 1: spec', dispatchId: 'ctx_old' });
  const page = await openPage({ demo });
  page.card('DEMO-7').click();
  assert.deepEqual(withClass(partOf(page, 'session'), 'worker').map(({ textContent }) => textContent), [
    'claude/claude-opus-5-6 실행 중DEMO-7 Stage 3: implementationstate ready / outcome in_progress',
    'claude/oldDEMO-7 Stage 1: specstate ready / outcome succeeded',
  ]);
  const [worktree] = withClass(partOf(page, 'session'), 'worktree');
  assert.match(worktree.textContent, /^demo-7-workbranchdev\/demo-7-work경로\/workspace\/demo-7-work상태in-progress마지막 활동2026-01-20 /);

  page.card('DEMO-2').click();
  assert.equal(partOf(page, 'session').textContent, 'Orca 작업연결된 워커 없음');
});

test('without an answer from Orca the page does not claim that nobody works', async () => {
  const noOrca = () => { throw new Error('down'); };
  const orca = createFakeOrca(richDemo(), { listWorktrees: noOrca, listRuns: noOrca, listWorkers: noOrca, listTasks: noOrca });
  const page = await openPage({ routes: { 'GET /api/snapshot': async () => answerDocument(await snapshotOf(richDemo(), { orca })) } });
  page.card('DEMO-7').click();
  assert.equal(partOf(page, 'session').textContent, 'Orca 작업Orca 작업 정보를 읽지 못했습니다.');
  assert.equal(withAttribute(page.element('summary'), 'data-kpi', 'inFlight')[0].textContent, '워커 실행 중확인 불가');
});

test('an issue that is gone closes the drawer and the page says so', async () => {
  const demo = richDemo();
  const page = await openPage({ demo, address: '/?parent=DEMO-1&issue=DEMO-7' });
  assert.equal(page.element('drawer-title').textContent, '연체료 계산과 정산 배치');
  demo.children[ROADMAP] = demo.children[ROADMAP].filter((key) => key !== 'DEMO-7');
  await page.clock.advance(POLL_MS);
  assert.equal(page.element('drawer').hidden, true);
  assert.equal(noticeOf(page), 'DEMO-7 이슈가 이 범위에서 빠져 상세를 닫았습니다.');
  assert.equal(page.entries.at(-1).search, '?parent=DEMO-1');

  const other = await openPage({ address: '/?parent=DEMO-1&issue=DEMO-77' });
  assert.deepEqual([other.mode, noticeOf(other)], ['board', '주소에 있는 DEMO-77 이슈가 이 범위에 없습니다.']);
});

// ---------------------------------------------------------------------------------------------
// Drawer: metadata
// ---------------------------------------------------------------------------------------------

/** The page with an open card. `patch` answers its metadata request. */
async function openMeta({ key = 'DEMO-7', demo = richDemo(), patch } = {}) {
  const page = await openPage({ demo, routes: { [`PATCH /api/issues/${key}/meta`]: patch } });
  page.card(key).click();
  return { ...page, card: page.card, form: () => partOf(page, 'meta'), save: () => page.action('save-meta') };
}

test('saving sends only what changed, and nothing when nothing did', async () => {
  const stored = { lane: '대출 코어', code: 'H3' };
  const page = await openMeta({ patch: ({ body }) => answer(200, { ok: true, result: { changed: true, meta: { ...stored, ...body.meta } } }) });
  assert.equal(page.save().disabled, true);
  page.save().click();
  tagsIn(page.form(), 'FORM')[0].dispatch('submit'); // Enter in an input
  await flush();
  assert.deepEqual(writesOf(page), []);

  const summary = control(page.form(), '요약');
  const old = summary.value;
  summary.enter('다른 요약');
  assert.equal(page.save().disabled, false);
  summary.enter(old);
  assert.equal(page.save().disabled, true);

  control(page.form(), 'phase').enter('reviewing');
  control(page.form(), 'domain').enter('');
  page.save().click();
  await flush();
  assert.deepEqual(writesOf(page).map(({ path, body }) => [path, body]), [
    ['/api/issues/DEMO-7/meta', { workspace: WORKSPACE_ID, meta: { phase: 'reviewing', domain: null } }],
  ]);
  assert.equal(noticeOf(page), 'DEMO-7의 메타를 저장했습니다.');
  assert.equal(withAttribute(page.element('notice'), 'role', 'status')[0].textContent, noticeOf(page));
});

test('the form never corrects what is being typed', async () => {
  const page = await openMeta();
  for (const label of ['code', 'badge', 'domain', '요약']) {
    const input = control(page.form(), label);
    const text = `${input.value} `;
    input.enter(text);
    assert.equal(input.value, text, label);
    assert.equal(page.save().disabled, true, label); // a space alone is nothing to save
  }
});

test('the form explains what a phase does before it is saved', async () => {
  const page = await openMeta({ key: 'DEMO-6' });
  control(page.form(), 'phase').enter('verifying');
  assert.deepEqual(noteAt(page.form(), 'badge'), { text: 'phase를 바꾸면 기본 배지로 바뀝니다', isError: false });
  assert.equal(control(page.form(), 'badge').placeholder, '검증 중');
  page.card('DEMO-14').click();
  const form = partOf(page, 'meta');
  assert.equal(noteAt(form, '잠정').text, '');
  control(form, '잠정').enter(false);
  assert.equal(noteAt(form, '잠정').text, 'phase가 proposed면 잠정으로 남습니다');
  assert.match(withClass(form, 'counter')[0].textContent, /^요약 13\/140$/);
});

test('an option that a tool picks counts too, although it sends no input event', async () => {
  const page = await openMeta();
  const pick = (root, label, value) => {
    const select = control(root, label);
    select.value = value;
    select.dispatch('change');
  };
  pick(page.form(), 'phase', 'verifying');
  assert.deepEqual([page.save().disabled, keysWith(page, 'is-unsaved')], [false, ['DEMO-7']]);
  const dependencies = partOf(page, 'dependencies');
  control(dependencies, '이슈 키').enter('DEMO-11'); // waits for DEMO-7 already
  pick(dependencies, '종류', 'blocks');
  assert.equal(noteAt(dependencies, '이슈 키').text, '');
  pick(dependencies, '종류', 'blocked-by');
  assert.match(noteAt(dependencies, '이슈 키').text, /^순환이 생깁니다/);
});

test('unsaved input stays with its issue until it is saved or set back', async () => {
  const page = await openMeta();
  control(page.form(), 'code').enter('H33');
  assert.deepEqual(keysWith(page, 'is-unsaved'), ['DEMO-7']);
  page.card('DEMO-5').click();
  assert.equal(control(partOf(page, 'meta'), 'code').value, 'H1');
  page.action('close-drawer').click();
  page.element('scope-select').enter(`?team=DEMO&workspace=${WORKSPACE_ID}`);
  await flush();
  assert.deepEqual(keysWith(page, 'is-unsaved'), ['DEMO-7']);
  page.card('DEMO-7').click();
  assert.equal(control(partOf(page, 'meta'), 'code').value, 'H33');
  page.action('reset-meta').click();
  assert.equal(control(partOf(page, 'meta'), 'code').value, 'H3');
  assert.deepEqual(keysWith(page, 'is-unsaved'), []);
  assert.deepEqual(writesOf(page), []);
});

test('a new snapshot leaves the input alone and marks what changed on the server', async () => {
  const demo = richDemo();
  const page = await openMeta({ demo });
  const [code, badge, domain] = ['code', 'badge', 'domain'].map((name) => control(page.form(), name));
  code.focus();
  code.enter('H33');
  const card = page.card('DEMO-7');
  editBody(demo, 'DEMO-7', 'code: H3', 'code: H3b\nbadge: "새 배지"');
  await page.clock.advance(POLL_MS);
  assert.notEqual(page.card('DEMO-7'), card); // the board was drawn again
  assert.equal(control(page.form(), 'code'), code);
  assert.equal(page.document.activeElement, code);
  assert.equal(code.value, 'H33');
  assert.deepEqual(noteAt(page.form(), 'code'), { text: '그사이 값이 바뀌었습니다: H3b', isError: false });
  assert.deepEqual([badge.value, domain.value], ['새 배지', 'backend']); // untouched inputs follow the server
  assert.deepEqual([noteAt(page.form(), 'badge').text, noteAt(page.form(), 'domain').text], ['', '']);
});

test('refused metadata stays in the form with the reason at each input', async () => {
  const errors = [{ key: 'code', message: 'too long' }, { key: 'summary', message: 'one line only' }];
  const page = await openMeta({ patch: () => failure(400, 'invalid_meta_value', { data: { errors } }) });
  control(page.form(), 'code').enter('H'.repeat(99));
  control(page.form(), '요약').enter('새 요약');
  page.save().click();
  await flush();
  assert.deepEqual(['code', '요약', 'domain'].map((label) => noteAt(page.form(), label)), [
    { text: '서버가 받지 않았습니다: too long', isError: true },
    { text: '서버가 받지 않았습니다: one line only', isError: true },
    { text: '', isError: false },
  ]);
  assert.deepEqual([control(page.form(), 'code').value, control(page.form(), '요약').value], ['H'.repeat(99), '새 요약']);
  assert.equal(withAttribute(page.element('notice'), 'role', 'alert')[0].children[0].textContent, '입력한 값을 확인하세요');
  assert.equal(page.save().disabled, false);

  control(page.form(), 'code').enter('H4'); // the reason goes away with the value it was about
  assert.deepEqual(noteAt(page.form(), 'code'), { text: '', isError: false });
  assert.equal(noteAt(page.form(), '요약').isError, true);
  await page.clock.advance(3_600_000);
  assert.equal(writesOf(page).length, 1);
});

test('without a clear answer the page looks whether the metadata was saved', async () => {
  for (const isSaved of [true, false]) {
    const demo = richDemo();
    const page = await openMeta({
      demo,
      patch() {
        if (isSaved) editBody(demo, 'DEMO-7', 'code: H3', 'code: H33');
        return failure(504, 'linear_timeout');
      },
    });
    control(page.form(), 'code').enter('H33');
    page.save().click();
    await flush();
    assert.equal(noticeOf(page), '결과를 확인하지 못해 다시 읽는 중입니다.');
    await page.clock.advance(SETTLE_MS);
    assert.equal(noticeOf(page), isSaved
      ? 'DEMO-7의 메타를 저장했습니다.응답은 받지 못했지만 다시 읽어 확인했습니다.'
      : '요청을 처리하지 못했습니다linear_timeout: about linear_timeout다시 읽어 보니 바뀌지 않았습니다. 다시 시도할 수 있습니다.');
    assert.equal(control(page.form(), 'code').value, 'H33');
    assert.equal(page.save().disabled, isSaved); // with nothing left to save, or ready for another try
    assert.equal(writesOf(page).length, 1);
  }
});

// ---------------------------------------------------------------------------------------------
// Drawer: dependencies
// ---------------------------------------------------------------------------------------------

const rowsOf = (page) => withAttribute(partOf(page, 'dependencies'), 'data-dep-row')
  .map((row) => [row.getAttribute('data-dep-row'), row.textContent]);

test('each kind of dependency is removed with its own request', async () => {
  const removed = () => answer(200, { ok: true, result: { changed: true } });
  const cases = [
    ['DEMO-6', 'blocked-by', 'DEMO-5', 'DEMO-6', { kind: 'blocked-by', other: 'DEMO-5' }],
    ['DEMO-6', 'blocks', 'DEMO-12', 'DEMO-6', { kind: 'blocks', other: 'DEMO-12' }],
    ['DEMO-6', 'related', 'DEMO-10', 'DEMO-6', { kind: 'related', other: 'DEMO-10' }],
    ['DEMO-15', 'soft', 'DEMO-12', 'DEMO-15', { kind: 'soft', other: 'DEMO-12' }],
    // The later issue stores a soft dependency, so the request goes to that one.
    ['DEMO-15', 'soft-dependents', 'DEMO-16', 'DEMO-16', { kind: 'soft', other: 'DEMO-15' }],
  ];
  for (const [card, group, key, target, removal] of cases) {
    const page = await openPage({ routes: { [`DELETE /api/issues/${target}/deps`]: removed } });
    page.card(card).click();
    const row = withAttribute(partOf(page, 'dependencies'), 'data-dep-row', group).find(({ textContent }) => textContent.startsWith(key));
    page.action('remove-dep', row).click();
    await flush();
    assert.deepEqual(writesOf(page).map(({ method, path, body }) => [method, path, body]), [
      ['DELETE', `/api/issues/${target}/deps`, { workspace: WORKSPACE_ID, ...removal }],
    ]);
    assert.equal(noticeOf(page), `${target}의 의존성에서 ${removal.other} 이슈를 제거했습니다.`);
  }
});

test('issues outside of the view have a title and a state, and those inside open', async () => {
  const page = await openPage();
  page.card('DEMO-9').click();
  assert.deepEqual(rowsOf(page), [
    ['blocked-by', 'DEMO-3계정 기본 보안 적용Done제거'], ['blocked-by', 'DEMO-90사내 인증 서버 교체In Progress제거'], ['blocks', 'DEMO-8대출 API 서버Todo제거'],
  ]);
  withClass(partOf(page, 'dependencies'), 'link-button')[1].click();
  assert.equal(page.element('drawer-title').textContent, '대출 API 서버');
  assert.equal(page.entries.at(-1).search, '?parent=DEMO-1&issue=DEMO-8');
});

/** Opens a card and asks for one more dependency. `respond` answers the request. */
async function addDependency(card, kind, other, respond) {
  const page = await openPage({ routes: { [`POST /api/issues/${card}/deps`]: respond } });
  page.card(card).click();
  const form = partOf(page, 'dependencies');
  control(form, '종류').enter(kind);
  control(form, '이슈 키').enter(other);
  return { page, form, problem: () => withClass(form, 'problem')[0] };
}

test('a dependency that would close a cycle shows the whole cycle and cannot be forced', async () => {
  const refuse = () => failure(409, 'would_create_cycle', { data: { path: ['DEMO-2', 'DEMO-3', 'DEMO-90'] } });
  const { page, form, problem } = await addDependency('DEMO-2', 'blocked-by', 'demo-90', refuse);
  page.action('add-dep').click();
  await flush();
  assert.deepEqual(writesOf(page)[0].body, { workspace: WORKSPACE_ID, kind: 'blocked-by', other: 'DEMO-90' });
  assert.deepEqual([problem().hidden, problem().textContent],
    [false, '추가하면 의존성이 순환합니다DEMO-2 → DEMO-3 → DEMO-90 → DEMO-2']);
  assert.deepEqual([page.action('force-dep'), control(form, '이슈 키').value], [null, 'demo-90']);

  // The edges on screen give the same warning before anything is sent.
  control(form, '이슈 키').enter('DEMO-12');
  assert.deepEqual(noteAt(form, '이슈 키'), { text: '순환이 생깁니다: DEMO-2 → DEMO-12 → DEMO-2', isError: false });
  assert.equal(problem().hidden, true);
});

test('only an unfinished check can be overruled, and only by pressing the button', async () => {
  const { page, problem } = await addDependency('DEMO-2', 'blocks', 'DEMO-90', ({ body }) => (
    body.force ? answer(200, { ok: true, result: { changed: true } }) : failure(409, 'cycle_check_incomplete', { message: 'use --force' })));
  page.action('add-dep').click();
  await flush();
  assert.equal(problem().textContent, '순환이 생기는지 끝까지 확인하지 못했습니다확인하지 못했지만 추가하기');
  await page.clock.advance(3_600_000);
  assert.equal(writesOf(page).length, 1);
  page.action('force-dep').click();
  await flush();
  const common = { workspace: WORKSPACE_ID, kind: 'blocks', other: 'DEMO-90' };
  assert.deepEqual(writesOf(page).map(({ body }) => body), [common, { ...common, force: true }]);
  assert.deepEqual([problem().hidden, noticeOf(page)], [true, 'DEMO-2의 의존성에 DEMO-90 이슈를 추가했습니다.']);
});

test('an unfinished dependency stays with its issue until it is added', async () => {
  const { page } = await addDependency('DEMO-10', 'soft', 'DEMO-9', () => answer(200, { ok: true, result: { changed: true } }));
  const input = () => ['종류', '이슈 키'].map((label) => control(partOf(page, 'dependencies'), label).value);
  page.card('DEMO-8').click();
  assert.deepEqual(input(), ['blocked-by', '']);
  page.action('close-drawer').click();
  await page.clock.advance(POLL_MS);
  page.card('DEMO-10').click();
  assert.deepEqual(input(), ['soft', 'DEMO-9']);
  page.action('add-dep').click();
  await flush();
  assert.deepEqual(writesOf(page)[0].body, { workspace: WORKSPACE_ID, kind: 'soft', other: 'DEMO-9' });
  assert.equal(input()[1], '');
});

test('a key that cannot be right is not sent', async () => {
  const { page, form } = await addDependency('DEMO-2', 'related', 'demo', () => assert.fail('nothing should be sent'));
  for (const [key, text] of [['demo', 'DEMO-3처럼 이슈 키를 입력하세요'], ['', 'DEMO-3처럼 이슈 키를 입력하세요'], ['demo-2', '자기 자신은 고를 수 없습니다']]) {
    control(form, '이슈 키').enter(key);
    page.action('add-dep').click();
    assert.deepEqual(noteAt(form, '이슈 키'), { text, isError: true });
  }
  await flush();
  assert.deepEqual(writesOf(page), []);
});

// ---------------------------------------------------------------------------------------------
// New issue
// ---------------------------------------------------------------------------------------------

const TITLE = '알림 설정 화면';
const URL_OF_NEW = 'https://linear.app/demo/issue/DEMO-91';

/** The page with the open dialog and a title in it. `create` answers the request and may change `demo`. */
async function openIssueDialog({ demo = richDemo(), create, title = TITLE, ...options } = {}) {
  const routes = { ...options.routes, 'POST /api/issues': (call) => create(call, demo) };
  const page = await openPage({ demo, ...options, routes });
  page.action('new-issue').click();
  const dialog = page.element('create-issue');
  control(dialog, '제목').enter(title);
  return {
    page, demo, dialog,
    submit: () => page.action('submit', dialog),
    problem: () => withClass(dialog, 'problem')[0],
  };
}

const addNewIssue = (demo, title = TITLE) => addIssue(demo, 'DEMO-91', { parent: ROADMAP, title });
const created = ({ body }, demo) => {
  addNewIssue(demo, body.title);
  return answer(201, { ok: true, result: { identifier: 'DEMO-91', url: URL_OF_NEW, warnings: ['DEMO-80 was not found'] } });
};

test('a new issue is sent once with every field, then opened, and the dialog starts empty again', async () => {
  const { page, dialog, submit } = await openIssueDialog({ create: created });
  assert.equal(page.document.activeElement, control(dialog, '제목'));
  assert.deepEqual([control(dialog, '부모 로드맵').value, control(dialog, '부모 로드맵').disabled], ['DEMO-1', true]);
  control(dialog, 'lane').enter('웹 화면');
  control(dialog, 'code').enter('H10');
  control(dialog, 'complexity').enter('low');
  control(dialog, 'domain').enter('frontend');
  control(dialog, 'phase').enter('brainstorming');
  control(dialog, '요약').enter('알림을\n고른다');
  control(dialog, '먼저 끝나야 하는 이슈').enter('demo-10, DEMO-6');
  control(dialog, '참고 선행').enter('DEMO-8');
  submit().click();
  await flush();
  assert.deepEqual(writesOf(page).map(({ method, path, body }) => [method, path, body]), [['POST', '/api/issues', {
    workspace: WORKSPACE_ID, parent: 'DEMO-1', title: TITLE,
    meta: { lane: '웹 화면', code: 'H10', phase: 'brainstorming', complexity: 'low', domain: 'frontend', summary: '알림을 고른다' },
    blockedBy: ['DEMO-10', 'DEMO-6'], softDeps: ['DEMO-8'],
  }]]);
  assert.equal(dialog.open, false);
  assert.equal(noticeOf(page), 'DEMO-91 이슈를 만들었습니다.DEMO-80 was not foundLinear에서 열기');

  await page.clock.advance(SETTLE_MS);
  assert.equal(page.element('drawer-title').textContent, TITLE);
  assert.ok(page.card('DEMO-91').revealed > 0);
  page.action('new-issue').click();
  assert.deepEqual(['제목', 'lane', 'code', 'complexity', 'domain', '요약', '먼저 끝나야 하는 이슈'].map((label) => control(dialog, label).value),
    ['', '', '', '', '', '', '']);
  assert.deepEqual(withClass(dialog, 'chip'), []);
  assert.equal(control(dialog, 'phase').value, 'backlog');
});

test('a tentative issue is always a proposal', async () => {
  const { page, dialog, submit } = await openIssueDialog({ create: created });
  control(dialog, '잠정').enter(true);
  assert.deepEqual([control(dialog, 'phase').value, control(dialog, 'phase').disabled], ['proposed', true]);
  submit().click();
  await flush();
  assert.deepEqual(writesOf(page)[0].body.meta, { phase: 'proposed', tentative: true });
});

test('several keys are entered one after the other', async () => {
  const { page, dialog } = await openIssueDialog();
  const input = control(dialog, '이 이슈를 기다리는 이슈');
  const chips = () => withClass(dialog, 'chip').map(({ textContent }) => textContent.replace('×', ''));
  input.focus();
  for (const [text, key] of [['demo-3', 'Enter'], ['demo-4', ','], ['demo-3', ' ']]) {
    input.enter(text);
    assert.equal(page.press(key).defaultPrevented, true);
    assert.equal(input.value, '');
  }
  assert.deepEqual(chips(), ['DEMO-3', 'DEMO-4']);
  input.enter('demo-5');
  assert.equal(page.press('Enter', { isComposing: true }).defaultPrevented, false); // the input method takes this Enter
  assert.deepEqual(chips(), ['DEMO-3', 'DEMO-4']);
  input.dispatch('change'); // leaving the input
  assert.deepEqual(chips(), ['DEMO-3', 'DEMO-4', 'DEMO-5']);
  page.press('Backspace');
  tagsIn(dialog, 'BUTTON').find((node) => node.getAttribute('aria-label') === 'DEMO-3 빼기').click();
  assert.deepEqual(chips(), ['DEMO-4']);
});

test('in a view with several roadmaps the parent decides which lanes there are', async () => {
  const demo = richDemo();
  addIssue(demo, 'DEMO-80', { parent: null, title: '두 번째 로드맵', description: buildRoadmapBody({ lanes: ['가', '나'], meta: {} }) });
  const { dialog, page } = await openIssueDialog({ demo, address: '/?team=DEMO' });
  const parent = control(dialog, '부모 로드맵');
  const lanes = () => control(dialog, 'lane').options.map(({ textContent }) => textContent);
  assert.equal(parent.disabled, false);
  parent.enter('DEMO-1');
  assert.deepEqual(lanes(), ['미분류', '인프라', '대출 코어', 'API 서버', '웹 화면', '검증 및 마무리']);
  control(dialog, 'lane').enter('API 서버');
  parent.enter('DEMO-80');
  assert.deepEqual([lanes(), control(dialog, 'lane').value], [['미분류', '가', '나'], '']);
  await page.clock.advance(900_000); // a new snapshot keeps the choice
  assert.equal(parent.value, 'DEMO-80');
});

test('input that cannot work is explained at its field and not sent', async () => {
  const { page, dialog, submit } = await openIssueDialog({ create: () => assert.fail('nothing should be sent') });
  const enter = (values) => Object.entries(values).forEach(([label, value]) => control(dialog, label).enter(value));
  for (const [values, label, text] of [
    [{ 제목: ' ' }, '제목', '제목을 입력하세요'],
    [{ 제목: '--force' }, '제목', '제목은 -로 시작할 수 없습니다'],
    [{ 제목: TITLE, '참고 선행': 'nope' }, '참고 선행', '이슈 키 형식이 아닙니다: NOPE'],
    [{ '먼저 끝나야 하는 이슈': 'demo-3', '이 이슈를 기다리는 이슈': 'DEMO-3' }, '이 이슈를 기다리는 이슈', '먼저 끝나야 하는 이슈에도 있습니다: DEMO-3'],
  ]) {
    enter(values);
    submit().click();
    assert.deepEqual(noteAt(dialog, label), { text, isError: true });
    assert.equal(dialog.open, true);
  }
  await flush();
  assert.deepEqual(writesOf(page), []);
});

test('pressing the button twice sends one request, and nothing else can be saved meanwhile', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { page, dialog, submit } = await openIssueDialog({ create: () => promise });
  page.card('DEMO-7').click();
  control(partOf(page, 'meta'), 'code').enter('H33');
  const buttons = () => [
    submit(), page.action('submit', page.element('create-roadmap')), page.action('save-meta'), page.action('add-dep'), page.action('remove-dep'),
  ].map(({ disabled }) => disabled);
  assert.deepEqual(buttons(), [false, false, false, false, false]);
  submit().click();
  assert.deepEqual(buttons(), [true, true, true, true, true]);
  submit().click();
  tagsIn(dialog, 'FORM')[0].dispatch('submit');
  tagsIn(partOf(page, 'meta'), 'FORM')[0].dispatch('submit');
  await flush();
  assert.equal(writesOf(page).length, 1);
  resolve(failure(400, 'invalid_argument', { data: { field: 'title' } }));
  await flush();
  assert.deepEqual(buttons(), [false, false, false, false, false]);
  assert.equal(writesOf(page).length, 1);
});

test('no failure is followed by another request on its own', async () => {
  for (const respond of [
    () => failure(400, 'invalid_argument'), () => failure(502, 'linear_error'), () => new Response('<html>', { status: 502 }), lostConnection,
    () => failure(503, 'linear_rate_limited', { headers: { 'Retry-After': '30' } }),
  ]) {
    const { page, dialog, submit } = await openIssueDialog({ create: respond });
    submit().click();
    await page.clock.advance(3_600_000);
    assert.equal(writesOf(page).length, 1);
    assert.ok(page.paths().every((path) => !path.includes('refresh=1'))); // only a person skips the cache
    assert.deepEqual([dialog.open, control(dialog, '제목').value], [true, TITLE]);
  }
});

test('an answer that finds its dialog closed is reported on the page', async () => {
  for (const [respond, title] of [
    [() => failure(400, 'invalid_argument', { data: { field: 'title' } }), '입력한 값을 확인하세요'],
    [lostConnection, '대시보드 서버에 연결할 수 없습니다'],
  ]) {
    const { promise, resolve } = Promise.withResolvers();
    const { page, dialog, submit, problem } = await openIssueDialog({ create: () => promise.then(respond) });
    submit().click();
    page.action('close-dialog', dialog).click();
    resolve();
    await flush();
    const [alert] = withAttribute(page.element('notice'), 'role', 'alert');
    assert.equal(alert.children[0].textContent, title);
    assert.match(alert.textContent, /입력한 내용은 그대로 있습니다\. 창을 다시 열어 확인하세요\.$/);
    page.action('new-issue').click();
    assert.deepEqual([control(dialog, '제목').value, problem().hidden], [TITLE, false]);
  }
});

test('refused input stays in the dialog with the reason at each field, also after closing it', async () => {
  const errors = [{ key: 'code', message: 'too long' }, { key: 'soft_deps', message: 'not a key' }, { key: 'other', message: 'x' }];
  const { page, dialog, submit, problem } = await openIssueDialog({ create: () => failure(400, 'invalid_meta_value', { data: { errors } }) });
  control(dialog, 'code').enter('H'.repeat(99));
  control(dialog, '참고 선행').enter('DEMO-8');
  submit().click();
  await flush();
  const assertInput = () => {
    assert.deepEqual(['code', '참고 선행', '제목'].map((label) => noteAt(dialog, label)), [
      { text: 'too long', isError: true }, { text: 'not a key', isError: true }, { text: '', isError: false },
    ]);
    assert.deepEqual([control(dialog, '제목').value, control(dialog, 'code').value], [TITLE, 'H'.repeat(99)]);
    assert.deepEqual(withClass(dialog, 'chip').map(({ textContent }) => textContent), ['DEMO-8×']);
  };
  assertInput();
  assert.equal(problem().textContent, '입력한 값을 확인하세요invalid_meta_value: about invalid_meta_value');
  assert.equal(page.document.activeElement, control(dialog, 'code'));
  page.action('close-dialog', dialog).click();
  assert.equal(dialog.open, false);
  page.action('new-issue').click();
  assertInput();
});

test('an issue without some of its relations is shown and never offered again', async () => {
  const { page, dialog, submit } = await openIssueDialog({
    create(call, demo) {
      addNewIssue(demo);
      return failure(502, 'partial_failure', {
        data: {
          created: { identifier: 'DEMO-91', url: URL_OF_NEW, warnings: [] },
          failed: [{ kind: 'blocked-by', other: 'DEMO-2', code: 'linear_timeout' }],
        },
      });
    },
  });
  control(dialog, '먼저 끝나야 하는 이슈').enter('DEMO-2');
  submit().click();
  await flush();
  assert.equal(dialog.open, false);
  assert.equal(noticeOf(page), 'DEMO-91 이슈를 만들었지만 일부 관계를 추가하지 못했습니다.blocked-by DEMO-2 (linear_timeout)'
    + '빠진 관계는 이슈를 열어 의존성에서 추가하세요.Linear에서 열기');
  assert.equal(withAttribute(page.element('notice'), 'role', 'alert')[0].textContent, noticeOf(page));
  await page.clock.advance(SETTLE_MS);
  assert.equal(page.element('drawer-title').textContent, TITLE);
  assert.ok(!buttonsOf(page.document.body).some((text) => /다시 만들기|다시 시도/.test(text)));
  page.action('new-issue').click();
  assert.equal(control(dialog, '제목').value, ''); // the same input is not waiting to be sent again
  assert.equal(writesOf(page).length, 1);
});

// --- without a clear answer

const NOT_FOUND = '같은 제목으로 새로 생긴 항목이 없습니다. 만들어지지 않은 것으로 보입니다.그래도 다시 만들기';

test('without a clear answer nothing can be sent until the page has looked for the issue', async () => {
  // An older issue with the same title is not the new one.
  const { page, dialog, submit, problem } = await openIssueDialog({ create: () => failure(504, 'linear_timeout'), title: '대출 규칙 엔진' });
  submit().click();
  await flush();
  const assertLocked = () => {
    assert.match(problem().textContent, /^결과를 확인하지 못했습니다\. 만들어졌는지 다시 읽어 확인하는 중입니다\.$/);
    assert.equal(submit().disabled, true);
    submit().click();
    tagsIn(dialog, 'FORM')[0].dispatch('submit');
  };
  assertLocked();
  page.action('close-dialog', dialog).click();
  page.action('new-issue').click();
  assertLocked();
  assert.equal(writesOf(page).length, 1);

  await page.clock.advance(SETTLE_MS);
  assert.equal(problem().textContent, NOT_FOUND);
  assert.deepEqual([submit().disabled, control(dialog, '제목').value], [true, '대출 규칙 엔진']);
  page.action('create-anyway').click();
  await flush();
  assert.equal(writesOf(page).length, 2);
  assertLocked();
});

test('an issue that was created after all is shown instead of the way to create it again', async () => {
  const { page, dialog, submit, problem } = await openIssueDialog({ create: (call, demo) => { addNewIssue(demo); return lostConnection(); } });
  submit().click();
  await page.clock.advance(SETTLE_MS);
  assert.equal(problem().textContent, `요청은 처리됐습니다. 같은 제목으로 새로 생긴 항목이 있습니다.DEMO-91 ${TITLE} 열기`);
  assert.deepEqual([page.action('create-anyway'), submit().disabled], [null, true]);
  page.action('open-found').click();
  assert.deepEqual([dialog.open, page.element('drawer-title').textContent], [false, TITLE]);
  page.action('new-issue').click();
  assert.deepEqual([control(dialog, '제목').value, submit().disabled, problem().hidden], ['', false, true]);
  assert.equal(writesOf(page).length, 1);
});

test('a read that fails too offers to look again, not to create again', async () => {
  let isDown = false;
  const { page, submit, problem } = await openIssueDialog({
    create() { isDown = true; return failure(502, 'linear_error'); },
    routes: { 'GET /api/snapshot': (call, read) => (isDown ? lostConnection() : read(call)) },
  });
  submit().click();
  await page.clock.advance(SETTLE_MS);
  assert.equal(problem().textContent, '다시 읽지 못해 결과를 아직 모릅니다.다시 확인');
  assert.deepEqual([page.action('create-anyway'), submit().disabled], [null, true]);
  isDown = false;
  page.action('check-again').click();
  await flush();
  assert.match(page.paths().at(-1), /refresh=1$/);
  assert.equal(problem().textContent, NOT_FOUND);
  assert.equal(writesOf(page).length, 1);
});

test('in the view of a project a new issue is looked for below its roadmap', async () => {
  const demo = richDemo();
  const project = { id: 'project-1', name: '도서관', url: 'https://linear.app/demo/project/1' };
  demo.projects.push({ ...project, workspace: demo.teams[0].workspace, teams: [{ id: demo.teams[0].id, key: 'DEMO' }] });
  for (const key of [ROADMAP, 'DEMO-2']) findIssue(demo, key).project = project;
  const { page, submit, problem } = await openIssueDialog({
    demo,
    address: '/?project=project-1',
    create() {
      addNewIssue(demo);
      findIssue(demo, 'DEMO-91').project = null;
      return lostConnection();
    },
  });
  assert.equal(page.document.title, '도서관 / 로드맵');
  submit().click();
  await page.clock.advance(SETTLE_MS);
  assert.equal(page.card('DEMO-91'), null);
  assert.equal(page.paths().at(-1), `GET /api/snapshot?parent=DEMO-1&workspace=${WORKSPACE_ID}`);
  assert.match(problem().textContent, new RegExp(`DEMO-91 ${TITLE} 열기$`));
  // It is not on this board, so it opens together with its roadmap.
  page.action('open-found').click();
  await flush();
  assert.deepEqual([page.document.title, page.element('drawer-title').textContent], ['도서관 대출 시스템 v2 / 로드맵', TITLE]);
  assert.equal(page.entries.at(-1).search, `?parent=DEMO-1&workspace=${WORKSPACE_ID}&issue=DEMO-91`);
});

test('the look for an issue goes on when another scope is opened meanwhile', async () => {
  const demo = richDemo();
  addIssue(demo, 'DEMO-80', { parent: null, title: '두 번째 로드맵', description: buildRoadmapBody({ lanes: ['가'], meta: {} }) });
  demo.children['DEMO-80'] = [];
  for (const isCreated of [true, false]) {
    const { page, dialog, submit, problem } = await openIssueDialog({
      demo, create() { if (isCreated) addNewIssue(demo); return lostConnection(); },
    });
    submit().click();
    await flush();
    page.action('close-dialog', dialog).click();
    page.element('scope-select').enter(`?parent=DEMO-80&workspace=${WORKSPACE_ID}`);
    await flush();
    assert.equal(page.document.title, '두 번째 로드맵 / 로드맵');
    page.action('new-issue').click();
    if (isCreated) {
      assert.match(problem().textContent, new RegExp(`DEMO-91 ${TITLE} 열기$`));
      page.action('open-found').click();
      await flush();
      assert.equal(page.element('drawer-title').textContent, TITLE);
      demo.children[ROADMAP].pop();
    } else assert.equal(problem().textContent, NOT_FOUND);
    assert.equal(writesOf(page).length, 1);
  }
});

test('the back button closes a dialog, which keeps its input', async () => {
  const page = await openPage();
  page.element('scope-select').enter(`?team=DEMO&workspace=${WORKSPACE_ID}`);
  await flush();
  page.action('new-issue').click();
  const dialog = page.element('create-issue');
  control(dialog, '제목').enter(TITLE);
  page.back();
  assert.equal(dialog.open, false);
  await flush();
  page.action('new-issue').click();
  assert.deepEqual([control(dialog, '제목').value, control(dialog, '부모 로드맵').value], [TITLE, 'DEMO-1']);
});

// ---------------------------------------------------------------------------------------------
// New roadmap
// ---------------------------------------------------------------------------------------------

/** The page with the open dialog. `create` answers the request and may change `demo`. */
async function openRoadmapDialog(create, options = {}) {
  const demo = richDemo();
  const page = await openPage({ demo, ...options, routes: { ...options.routes, 'POST /api/roadmaps': (call) => create(call, demo) } });
  page.action('new-roadmap').click();
  await flush();
  const dialog = page.element('create-roadmap');
  control(dialog, '제목').enter('회원 서비스');
  return { page, demo, dialog, submit: () => page.action('submit', dialog), problem: () => withClass(dialog, 'problem')[0] };
}

const addRoadmap = (demo) => {
  addIssue(demo, 'DEMO-91', { parent: null, title: '회원 서비스', description: buildRoadmapBody({ lanes: ['가', '나'], meta: {} }) });
  demo.children['DEMO-91'] = [];
};
const createdRoadmap = (call, demo) => {
  addRoadmap(demo);
  return answer(201, { ok: true, result: { identifier: 'DEMO-91', url: URL_OF_NEW } });
};

test('a new roadmap is sent once and opened', async () => {
  const { page, dialog, submit } = await openRoadmapDialog(createdRoadmap);
  assert.equal(control(dialog, '팀').selectedOption.textContent, 'DEMO / Demo Team');
  control(dialog, 'lane (한 줄에 하나)').enter('가\n\n 나 \n가');
  control(dialog, 'repo').enter('demo-library');
  submit().click();
  await flush();
  assert.deepEqual(writesOf(page).map(({ path, body }) => [path, body]), [
    ['/api/roadmaps', { workspace: WORKSPACE_ID, title: '회원 서비스', team: 'DEMO', lanes: ['가', '나'], repo: 'demo-library' }],
  ]);
  assert.deepEqual([page.mode, page.document.title, dialog.open], ['empty', '회원 서비스 / 로드맵', false]);
  assert.equal(page.entries.at(-1).search, `?parent=DEMO-91&workspace=${WORKSPACE_ID}`);
  assert.equal(noticeOf(page), 'DEMO-91 로드맵을 만들었습니다.Linear에서 열기');
});

test('a roadmap that is created from the list of roadmaps opens too', async () => {
  const { page, dialog, submit } = await openRoadmapDialog(createdRoadmap, { address: '/' });
  assert.equal(page.mode, 'picker');
  submit().click();
  await flush();
  assert.deepEqual([page.mode, page.document.title, dialog.open], ['empty', '회원 서비스 / 로드맵', false]);
  assert.equal(page.paths().at(-1), 'GET /api/overview'); // the list is out of date now
});

test('without the list of teams the server chooses one', async () => {
  const { page, dialog, submit } = await openRoadmapDialog(() => failure(400, 'invalid_argument', { message: 'Choose a team' }), {
    routes: { 'GET /api/overview': () => failure(502, 'linear_error') },
  });
  assert.equal(tagsIn(dialog, 'LABEL').find(({ textContent }) => textContent === '팀').parentNode.hidden, true);
  submit().click();
  await flush();
  assert.deepEqual(writesOf(page)[0].body, { title: '회원 서비스' });
});

test('a team that is no longer shown is not sent either', async () => {
  let isDown = false;
  const { page, dialog, submit } = await openRoadmapDialog((call, demo) => {
    isDown = true;
    addRoadmap(demo);
    return answer(201, { ok: true, result: { identifier: 'DEMO-91', url: URL_OF_NEW } });
  }, { routes: { 'GET /api/overview': (call, read) => (isDown ? failure(502, 'linear_error') : read(call)) } });
  submit().click();
  await flush();
  page.action('new-roadmap').click();
  control(dialog, '제목').enter('세 번째 로드맵');
  submit().click();
  await flush();
  assert.deepEqual(writesOf(page).map(({ body }) => body), [
    { workspace: WORKSPACE_ID, title: '회원 서비스', team: 'DEMO' }, { title: '세 번째 로드맵' },
  ]);
});

test('a roadmap that was created after all is found in the overview', async () => {
  let isDown = false;
  const { page, dialog, submit, problem } = await openRoadmapDialog((call, demo) => {
    isDown = true;
    addRoadmap(demo);
    return failure(504, 'linear_timeout');
  }, { routes: { 'GET /api/overview': (call, read) => (isDown ? lostConnection() : read(call)) } });
  submit().click();
  await flush();
  assert.equal(page.paths().at(-1), 'GET /api/overview');
  assert.equal(problem().textContent, '다시 읽지 못해 결과를 아직 모릅니다.다시 확인');
  isDown = false;
  page.action('check-again', dialog).click();
  await flush();
  assert.equal(page.paths().at(-1), 'GET /api/overview?refresh=1');
  assert.match(problem().textContent, /DEMO-91 회원 서비스 열기$/);
  page.action('open-found').click();
  await flush();
  assert.deepEqual([page.document.title, dialog.open, writesOf(page).length], ['회원 서비스 / 로드맵', false, 1]);
});

// ---------------------------------------------------------------------------------------------
// Sample
// ---------------------------------------------------------------------------------------------

test('the sample cannot be changed', async () => {
  const page = await openPage({ address: '/?demo=1&parent=DEMO-1' });
  assert.equal(page.action('toggle-demo').getAttribute('aria-pressed'), 'true');
  assert.equal(page.element('creation-hint').textContent, '샘플은 편집할 수 없습니다');
  for (const card of page.cards()) {
    card.click();
    const forms = ['dependencies', 'meta'].map((id) => partOf(page, id));
    const controls = forms.flatMap((part) => tagsIn(part, 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'))
      .filter(({ classList }) => !classList.contains('link-button'));
    assert.ok(controls.length > 12);
    for (const node of controls) {
      assert.equal(node.disabled, true, node.textContent);
      node.click();
    }
    for (const form of forms.flatMap((part) => tagsIn(part, 'FORM'))) form.dispatch('submit');
    assert.match(forms[1].textContent, /샘플은 편집할 수 없습니다/);
  }
  for (const name of ['new-issue', 'new-roadmap']) {
    assert.equal(page.action(name).disabled, true);
    page.action(name).click();
  }
  await flush();
  assert.deepEqual([page.element('create-issue').open, page.element('create-roadmap').open], [false, false]);
  assert.deepEqual(page.paths(), ['GET /api/demo']);

  page.action('toggle-demo').click();
  await flush();
  assert.equal(page.document.title, '도서관 대출 시스템 v2 / 로드맵');
  assert.equal(page.action('new-issue').disabled, false);
});

test('unsaved input stays with the real issue when the sample has one with the same key', async () => {
  const page = await openPage(); // its workspace has the ID of the sample too, as in the preview
  const open = () => {
    page.card('DEMO-4').click();
    return [control(partOf(page, 'meta'), 'code'), control(partOf(page, 'dependencies'), '이슈 키')];
  };
  const [code, other] = open();
  code.enter('F55');
  other.enter('DEMO-9');
  page.action('toggle-demo').click();
  await flush();
  assert.equal(page.element('creation-hint').textContent, '샘플은 편집할 수 없습니다');
  assert.deepEqual([open().map(({ value }) => value), keysWith(page, 'is-unsaved')], [['H3', ''], []]);
  page.action('toggle-demo').click();
  await flush();
  assert.deepEqual([open().map(({ value }) => value), keysWith(page, 'is-unsaved')], [['F55', 'DEMO-9'], ['DEMO-4']]);
});

// ---------------------------------------------------------------------------------------------
// Keyboard and names
// ---------------------------------------------------------------------------------------------

test('Escape closes the dialog, then the drawer, then the filter', async () => {
  const page = await openPage();
  withAttribute(page.element('summary'), 'data-kpi', 'ready')[0].click();
  page.card('DEMO-7').click();
  page.action('new-issue').click();
  const open = () => [page.element('create-issue').open, !page.element('drawer').hidden, pressedOf(page).length === 1];
  assert.deepEqual(open(), [true, true, true]);
  page.press('Escape');
  assert.deepEqual(open(), [false, true, true]);
  page.press('Escape', { isComposing: true }); // this one belongs to the input method
  page.press('Escape', { repeat: true }); // and this one is still the first press
  assert.deepEqual(open(), [false, true, true]);
  page.press('Escape');
  assert.deepEqual(open(), [false, false, true]);
  page.press('Escape');
  assert.deepEqual(open(), [false, false, false]);
  page.press('Escape');
  assert.equal(page.mode, 'board');
});

test('R refreshes, also with a Korean layout, but not while typing', async () => {
  const page = await openPage();
  const reads = async (key, properties) => {
    const count = page.calls.length;
    page.press(key, properties);
    await flush();
    return page.paths(count);
  };
  for (const [key, code] of [['r', 'KeyR'], ['R', 'KeyR'], ['ㄱ', 'KeyR'], ['r', 'KeyO']]) {
    assert.deepEqual(await reads(key, { code }), ['GET /api/snapshot?parent=DEMO-1&refresh=1'], `${key} ${code}`);
  }
  for (const [key, properties] of [
    ['p', { code: 'KeyR' }], ['ㄱ', { code: 'KeyT' }], ['r', { ctrlKey: true }], ['r', { metaKey: true }], ['r', { altKey: true }],
    ['ㄱ', { code: 'KeyR', isComposing: true }], ['r', { repeat: true }],
  ]) assert.deepEqual(await reads(key, properties), [], key);

  page.card('DEMO-7').click();
  for (const input of [control(partOf(page, 'meta'), 'code'), control(partOf(page, 'meta'), '요약'), page.element('scope-select')]) {
    input.focus();
    assert.equal(page.document.activeElement, input);
    assert.deepEqual(await reads('r'), [], input.tagName);
  }
  page.action('new-issue').click();
  page.action('close-dialog').focus();
  assert.deepEqual(await reads('r'), []);
});

test('the focus follows the drawer and comes back to the card', async () => {
  const page = await openPage();
  const { document } = page;
  page.card('DEMO-7').click();
  assert.equal(document.activeElement, page.element('drawer-title'));
  assert.ok(page.card('DEMO-7').revealed > 0);
  page.action('close-drawer').click();
  assert.equal(document.activeElement, page.card('DEMO-7'));
  page.card('DEMO-5').click();
  page.press('Escape');
  assert.equal(document.activeElement, page.card('DEMO-5'));

  const card = page.card('DEMO-5');
  await page.clock.advance(POLL_MS);
  assert.notEqual(page.card('DEMO-5'), card);
  assert.equal(document.activeElement, page.card('DEMO-5'));
});

test('everything that can be used has a name, and pictures are hidden from screen readers', async () => {
  const page = await openPage();
  page.card('DEMO-6').click();
  partOf(page, 'extras').open = true;
  await flush();
  const { body } = page.document;
  const labels = new Map(tagsIn(body, 'LABEL').map((label) => [label.getAttribute('for'), label.textContent]));
  const nameOf = (node) => (node.getAttribute('aria-label') ?? labels.get(node.id) ?? node.textContent).trim();
  const controls = tagsIn(body, 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A', 'SUMMARY');
  assert.ok(controls.length > 60);
  for (const node of controls) assert.notEqual(nameOf(node), '', JSON.stringify(node.attributes));

  const pictures = tagsIn(body, 'svg');
  assert.equal(pictures.length, 6); // the lines of the board and five in the legend
  for (const picture of pictures) assert.equal(picture.getAttribute('aria-hidden'), 'true');
  for (const id of ['drawer', 'create-issue', 'create-roadmap']) {
    assert.notEqual(page.element(page.element(id).getAttribute('aria-labelledby')).textContent, '', id);
  }
  // Screen readers announce only what appears in an element that was there before.
  assert.deepEqual(withAttribute(page.element('notice'), 'role').map((box) => box.getAttribute('role')), ['status', 'alert']);
});
