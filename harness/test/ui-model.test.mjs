import assert from 'node:assert/strict';
import test from 'node:test';

import { STATUS_BY_CODE } from '../dashboard/http.mjs';
import {
  META_FIELDS, createdSince, fieldErrors, isStored, issueRequest, mergeDraft, metaForm, metaPatch, otherMeta, roadmapRequest,
} from '../dashboard/public/js/core/forms.mjs';
import {
  FILTERS, cardLabel, closePath, columnName, dependencyGroups, kpisOf, openWarnings, signalOf, variantOf, wouldCycle,
} from '../dashboard/public/js/core/model.mjs';
import {
  COMPLEXITIES, ISSUE_KEY_RE, PHASES, UNASSIGNED_LANE, WARNINGS, defaultBadge, describeError, formatDateTime, formatMinutes, formatTime,
  initials,
} from '../dashboard/public/js/core/text.mjs';
import { WARNING_SEVERITY } from '../lib/dag.mjs';
import * as meta from '../lib/roadmap-meta.mjs';
import { readGolden } from '../test-support/demo.mjs';
import { cycleDemo, randomDemo, richDemo, snapshotOf } from '../test-support/ui-fixtures.mjs';

// Nothing in core/ may reach the network on its own.
globalThis.fetch = () => { throw new Error('core/ must not use the global fetch'); };

const golden = readGolden();
const [rich, cycle] = await Promise.all([snapshotOf(richDemo()), snapshotOf(cycleDemo())]);
const byKey = (snapshot) => Object.fromEntries(snapshot.issues.map((issue) => [issue.identifier, issue]));
const mapIssues = (snapshot, read) => Object.fromEntries(snapshot.issues.map((issue) => [issue.identifier, read(issue)]));

// ---------------------------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------------------------

const PLAIN = {
  identifier: 'DEMO-9', title: 'Title', lane: 'Lane', badge: 'Badge', col: 1, status: 'todo', tone: 'idle', tentative: false, isReady: false,
  inCycle: false, depsUnknown: false, unmetHardDeps: [], inFlight: false, ac: { total: 0, checked: 0 },
};

test('the look of a card is the first that fits', () => {
  // Every row also fits the looks of all rows below it.
  const looks = [
    ['done', { status: 'done', tentative: true, tone: 'active', isReady: true }],
    ['canceled', { status: 'canceled', tentative: true, tone: 'active', isReady: true }],
    ['tentative', { tentative: true, tone: 'active', status: 'active', isReady: true }],
    ['active', { tone: 'active', isReady: true }],
    ['active', { status: 'active', isReady: true }],
    ['ready', { isReady: true }],
    ['idle', {}],
  ];
  for (const [look, fields] of looks) assert.equal(variantOf({ ...PLAIN, ...fields }), look, JSON.stringify(fields));
  assert.deepEqual(mapIssues(golden, variantOf), {
    'DEMO-3': 'active', 'DEMO-4': 'idle', 'DEMO-5': 'idle', 'DEMO-6': 'idle', 'DEMO-7': 'idle', 'DEMO-8': 'tentative',
  });
});

test('a card shows the most important signal only', () => {
  const signals = [
    ['순환', { inCycle: true, depsUnknown: true, unmetHardDeps: ['DEMO-1'], isReady: true }],
    ['선행 미확인', { depsUnknown: true, unmetHardDeps: ['DEMO-1'], isReady: true }],
    ['선행 2', { unmetHardDeps: ['DEMO-1', 'DEMO-2'], isReady: true }],
    ['착수 가능', { isReady: true }],
    [undefined, { isReady: true, inFlight: true }],
    [undefined, {}],
  ];
  for (const [text, fields] of signals) assert.equal(signalOf({ ...PLAIN, ...fields })?.text, text, JSON.stringify(fields));
  for (const status of ['done', 'canceled']) {
    const settled = { ...PLAIN, status, depsUnknown: true, unmetHardDeps: ['DEMO-1'], isReady: true };
    assert.equal(signalOf(settled), null);
    assert.equal(signalOf({ ...settled, inCycle: true }).text, '순환');
  }
  assert.deepEqual(mapIssues(golden, (issue) => signalOf(issue)?.text), {
    'DEMO-3': undefined, 'DEMO-4': '선행 1', 'DEMO-5': '선행 1', 'DEMO-6': '선행 1', 'DEMO-7': '선행 3', 'DEMO-8': undefined,
  });
  assert.equal(byKey(golden)['DEMO-3'].inFlight, true);
});

test('the label of a card says everything in one sentence', () => {
  assert.equal(cardLabel(byKey(golden)['DEMO-3']), '대출 코어, 순서 1, DEMO-3, 대출 규칙 엔진, spec 리뷰, 실행 중, 수용 기준 5개 중 2개 완료');
  // The visible key of a tentative card is "제안 / L1", so the label has to name the issue.
  assert.match(byKey(golden)['DEMO-8'].keyLabel, /^제안/);
  assert.match(cardLabel(byKey(golden)['DEMO-8']), /잠정, DEMO-8, /);
  assert.equal(cardLabel(PLAIN), 'Lane, 순서 2, DEMO-9, Title, Badge, 수용 기준 없음');
  assert.deepEqual([columnName(0, 3), columnName(3, 3), columnName(2, null)], ['순서 1', '잠정', '순서 3']);
});

// ---------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------

test('a number and its filter always count the same cards', async () => {
  const snapshots = await Promise.all(Array.from({ length: 100 }, (_, index) => (
    snapshotOf(randomDemo({ seed: 1000 + index, count: 4 + (index % 40), links: index })))));
  const seen = new Set();
  for (const snapshot of [golden, rich, cycle, ...snapshots]) {
    const values = new Map(kpisOf(snapshot).map(({ id, value }) => [id, value]));
    for (const id of ['done', 'active', 'ready', 'blocked', 'inFlight', 'tentative']) {
      assert.equal(snapshot.issues.filter(FILTERS.get(id)).length, values.get(id), id);
      if (values.get(id) > 0) seen.add(id);
    }
    // Here the number counts cycles, while the filter shows their issues.
    assert.equal(snapshot.issues.some(FILTERS.get('cycle')), values.has('cycle'));
  }
  assert.equal(seen.size, 6);
});

test('the numbers above the board come from the statistics of the engine', () => {
  assert.deepEqual(kpisOf(golden).map(({ id, value, note }) => [id, value, note]), [
    ['progress', '0%', '0/5'], ['done', 0, undefined], ['active', 1, undefined], ['ready', 0, undefined], ['blocked', 4, undefined],
    ['inFlight', 1, undefined], ['tentative', 1, undefined], ['ac', '2/12', undefined], ['warnings', 0, undefined],
  ]);
  assert.equal(kpisOf(cycle).find(({ id }) => id === 'cycle').value, 1);
  const withoutOrca = { ...golden, orca: { ...golden.orca, available: false } };
  assert.equal(kpisOf(withoutOrca).find(({ id }) => id === 'inFlight').value, '확인 불가');
});

test('notes for information do not count as something to look at', () => {
  assert.deepEqual(rich.warnings.map(({ severity }) => severity).sort(), ['info', 'warn']);
  assert.deepEqual(openWarnings(rich).map(({ code }) => code), ['phase_state_mismatch']);
});

// ---------------------------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------------------------

test('each dependency group knows the request that removes its entries', () => {
  const issue = {
    identifier: 'DEMO-5', deps: { hard: ['DEMO-1'], soft: ['DEMO-3'] }, dependents: { hard: ['DEMO-2'], soft: ['DEMO-4'] }, related: ['DEMO-6'],
  };
  assert.deepEqual(dependencyGroups(issue).map(({ id, items }) => [id, items]), [
    ['blocked-by', [{ key: 'DEMO-1', removal: { issue: 'DEMO-5', kind: 'blocked-by', other: 'DEMO-1' } }]],
    ['blocks', [{ key: 'DEMO-2', removal: { issue: 'DEMO-5', kind: 'blocks', other: 'DEMO-2' } }]],
    ['soft', [{ key: 'DEMO-3', removal: { issue: 'DEMO-5', kind: 'soft', other: 'DEMO-3' } }]],
    // The later issue holds a soft dependency, so the request goes there.
    ['soft-dependents', [{ key: 'DEMO-4', removal: { issue: 'DEMO-4', kind: 'soft', other: 'DEMO-5' } }]],
    ['related', [{ key: 'DEMO-6', removal: { issue: 'DEMO-5', kind: 'related', other: 'DEMO-6' } }]],
  ]);
});

test('a cycle is found before the request, along hard edges only', () => {
  const { edges } = golden;
  assert.deepEqual(wouldCycle(edges, 'DEMO-7', 'DEMO-3'), ['DEMO-3', 'DEMO-4', 'DEMO-7', 'DEMO-3']);
  assert.equal(wouldCycle(edges, 'DEMO-3', 'DEMO-7'), null);
  assert.equal(wouldCycle(edges, 'DEMO-8', 'DEMO-7'), null); // DEMO-7 -> DEMO-8 is soft
  assert.deepEqual(wouldCycle(edges, 'DEMO-4', 'DEMO-4'), ['DEMO-4', 'DEMO-4']);
  // It also ends in a graph that has a cycle already.
  assert.equal(wouldCycle(cycle.edges, 'DEMO-2', 'DEMO-3'), null);
  assert.deepEqual(closePath(['DEMO-1', 'DEMO-2']), ['DEMO-1', 'DEMO-2', 'DEMO-1']);
});

// ---------------------------------------------------------------------------------------------
// Texts
// ---------------------------------------------------------------------------------------------

test('phases, badges, keys and warnings agree with the library', () => {
  for (const [phase, badge] of PHASES) {
    assert.equal(badge, meta.defaultBadge(phase), phase);
    assert.equal(defaultBadge(phase), badge);
    assert.equal(meta.inferPhase({ meta: { phase }, stateType: 'unstarted' }), phase);
    assert.deepEqual(meta.validateMetaPatch({ phase }), []);
  }
  // The first two come from the Linear state and cannot be chosen.
  for (const phase of ['done', 'canceled', 'in-my-own-words']) assert.equal(defaultBadge(phase), meta.defaultBadge(phase), phase);
  for (const complexity of COMPLEXITIES) assert.deepEqual(meta.validateMetaPatch({ complexity }), []);
  assert.equal(String(ISSUE_KEY_RE), String(meta.ISSUE_KEY_RE));
  assert.equal(UNASSIGNED_LANE, meta.UNASSIGNED_LANE);
  assert.deepEqual([...WARNINGS.keys()].sort(), Object.keys(WARNING_SEVERITY).sort());
});

test('every error of the server has a title and shows its code, except where that would mislead', () => {
  for (const code of [...Object.keys(STATUS_BY_CODE), 'something_new', 'constructor']) {
    const { title, actions, detail } = describeError({ code, message: 'server text' });
    assert.notEqual(title, '', code);
    assert.ok(actions.every((action) => ['retry', 'demo', 'picker'].includes(action)), code);
    assert.equal(detail, code === 'cycle_check_incomplete' ? null : `${code}: server text`);
  }
  assert.deepEqual(describeError({ code: 'network', message: 'fetch failed' }), {
    title: '대시보드 서버에 연결할 수 없습니다',
    hint: '터미널에서 roadmap-ctl dashboard start를 실행한 뒤 다시 시도하세요.',
    actions: ['retry'],
    detail: null,
  });
});

test('times are local and anything else is empty', () => {
  const date = new Date(2026, 0, 9, 7, 5, 3);
  assert.equal(formatTime(date.toISOString()), '07:05:03');
  assert.equal(formatTime(date.getTime()), '07:05:03');
  assert.equal(formatDateTime(date.toISOString()), '2026-01-09 07:05');
  for (const value of [null, undefined, '', 'soon']) assert.deepEqual([formatTime(value), formatDateTime(value)], ['', '']);
  assert.deepEqual([60, 89, 90, 624, 900].map(formatMinutes), ['1분', '1분', '2분', '10분', '15분']);
  assert.deepEqual(['Haru Demo', 'sol', '하루', ' a  b c', '', null].map(initials), ['HD', 'SO', '하루', 'AB', '', '']);
});

// ---------------------------------------------------------------------------------------------
// Editing metadata
// ---------------------------------------------------------------------------------------------

const EMPTY_FORM = { lane: '', phase: '', code: '', badge: '', domain: '', complexity: '', tentative: false, summary: '' };
const issueWith = (fields) => ({ meta: fields });

test('the form holds the stored values, not the derived ones', () => {
  assert.deepEqual(metaForm(issueWith({})), EMPTY_FORM);
  assert.deepEqual(metaForm(issueWith({ lane: UNASSIGNED_LANE, tentative: 'True', summary: ' two\n lines ', code: 7 })), {
    ...EMPTY_FORM, tentative: true, summary: 'two lines', code: '7',
  });
  assert.deepEqual(Object.keys(EMPTY_FORM).sort(), [...META_FIELDS].sort());
  assert.deepEqual(otherMeta(issueWith({ lane: 'A', soft_deps: ['DEMO-2'], owner: 'x' })), [['soft_deps', ['DEMO-2']], ['owner', 'x']]);
});

test('a patch has only what changed, and null for what was emptied', () => {
  const issue = issueWith({ lane: 'A', phase: 'backlog', badge: 'Mine', tentative: true, summary: 'Text' });
  const form = metaForm(issue);
  assert.deepEqual(metaPatch(issue, form), {});
  assert.deepEqual(metaPatch(issue, { ...form, summary: '  Text \n' }), {}); // spaces are no change
  assert.deepEqual(metaPatch(issue, { ...form, phase: 'reviewing' }), { phase: 'reviewing' }); // the server sets the badge
  assert.deepEqual(metaPatch(issue, { ...form, lane: '', badge: ' ', tentative: false }), { lane: null, badge: null, tentative: null });
  assert.deepEqual(metaPatch(issue, { ...form, code: ' H1 ', summary: 'a\nb' }), { code: 'H1', summary: 'a b' });
  assert.deepEqual(metaPatch(issueWith({}), { ...EMPTY_FORM, tentative: true }), { tentative: true });
});

test('a patch counts as stored when the issue has all of its values', () => {
  const issue = issueWith({ phase: 'reviewing', summary: 'a b' });
  assert.equal(isStored(issue, { phase: 'reviewing', summary: 'a b', badge: null, tentative: null }), true);
  assert.equal(isStored(issue, { phase: 'reviewing', badge: 'x' }), false);
  assert.equal(isStored(issue, { phase: null }), false);
  assert.equal(isStored(issue, { tentative: true }), false);
});

test('unsaved input survives a new version of the issue and is marked when the server changed the same field', () => {
  const draft = mergeDraft(null, issueWith({ phase: 'backlog', code: 'H1', domain: 'backend' }));
  assert.deepEqual(draft.form, draft.base);
  draft.form.phase = 'reviewing';
  draft.form.code = 'H2';

  const merged = mergeDraft(draft, issueWith({ phase: 'verifying', code: 'H1', domain: 'frontend' }));
  assert.deepEqual([merged.form.phase, merged.form.code, merged.form.domain], ['reviewing', 'H2', 'frontend']);
  assert.deepEqual(merged.conflicts, { phase: 'verifying' });

  // The mark stays with the next poll, and goes when both sides agree or the input is set back.
  const again = mergeDraft(merged, issueWith({ phase: 'verifying', code: 'H1' }));
  assert.deepEqual(again.conflicts, { phase: 'verifying' });
  assert.deepEqual(mergeDraft(again, issueWith({ phase: 'reviewing', code: 'H1' })).conflicts, {});
  const setBack = { ...again, form: { ...again.form, phase: 'verifying' } };
  assert.deepEqual(mergeDraft(setBack, issueWith({ phase: 'verifying', code: 'H1' })).conflicts, {});
});

test('input stays as it is typed, because a space at its end can be the start of the next word', () => {
  const issue = issueWith({ domain: 'backend', summary: 'One.' });
  const type = (fields) => {
    const draft = mergeDraft(null, issue);
    return mergeDraft({ ...draft, form: { ...draft.form, ...fields } }, issue);
  };
  for (const fields of [{ summary: 'One. ' }, { summary: 'One.\n' }, { domain: ' backend' }]) {
    assert.deepEqual(type(fields).form, { ...metaForm(issue), ...fields });
  }
  // A space is no change of its own, so the field still follows the server.
  const newer = mergeDraft(type({ summary: 'One. ' }), issueWith({ domain: 'backend', summary: 'Two.' }));
  assert.deepEqual([newer.form.summary, newer.conflicts], ['Two.', {}]);
});

// ---------------------------------------------------------------------------------------------
// New issues and roadmaps
// ---------------------------------------------------------------------------------------------

const ISSUE_FORM = {
  workspace: 'w', parent: 'DEMO-1', title: 'New', lane: '', code: '', complexity: '', domain: '', phase: 'backlog', tentative: false, summary: '',
  blockedBy: [], blocks: [], softDeps: [],
};

test('requests leave out whatever is empty, also inside meta', () => {
  assert.deepEqual(issueRequest(ISSUE_FORM), {
    body: { workspace: 'w', parent: 'DEMO-1', title: 'New', meta: { phase: 'backlog' } }, errors: [],
  });
  assert.deepEqual(issueRequest({ ...ISSUE_FORM, workspace: null, phase: '' }).body, { parent: 'DEMO-1', title: 'New' });
  assert.deepEqual(roadmapRequest({ title: 'Map', lanes: ' \n', summary: ' ', repo: '', overview: '\n', team: undefined, workspace: undefined }), {
    body: { title: 'Map' }, errors: [],
  });
  const values = JSON.stringify([issueRequest(ISSUE_FORM).body, roadmapRequest({ title: 'Map' }).body]);
  assert.doesNotMatch(values, /null|""|\[\]|\{\}|false/);
});

test('requests carry every filled field in the form that the server expects', () => {
  assert.deepEqual(issueRequest({
    ...ISSUE_FORM, title: ' New\nissue ', lane: 'A', code: 'H1', complexity: 'high', domain: 'backend', phase: 'reviewing', tentative: true,
    summary: 'a\nb', blockedBy: ['demo-2', 'DEMO-2', ' '], blocks: ['DEMO-3'], softDeps: ['demo-4'],
  }).body, {
    workspace: 'w', parent: 'DEMO-1', title: 'New issue',
    meta: { lane: 'A', code: 'H1', phase: 'proposed', complexity: 'high', domain: 'backend', tentative: true, summary: 'a b' },
    blockedBy: ['DEMO-2'], blocks: ['DEMO-3'], softDeps: ['DEMO-4'],
  });
  assert.deepEqual(roadmapRequest({
    title: 'Map', team: 'DEMO', workspace: 'w', lanes: ' A \r\nB\n\nA', summary: 's', repo: 'r', overview: '\nfirst\n\nsecond\n',
  }).body, { workspace: 'w', title: 'Map', team: 'DEMO', lanes: ['A', 'B'], summary: 's', repo: 'r', overview: 'first\n\nsecond' });
});

test('input that cannot work is reported at its field', () => {
  const errorsOf = (fields) => issueRequest({ ...ISSUE_FORM, ...fields }).errors.map(({ field }) => field);
  assert.deepEqual(errorsOf({}), []);
  assert.deepEqual(errorsOf({ title: ' \n ' }), ['title']);
  assert.deepEqual(errorsOf({ title: '--parent' }), ['title']);
  assert.deepEqual(errorsOf({ parent: '' }), ['parent']);
  assert.deepEqual(errorsOf({ blockedBy: ['DEMO'], blocks: ['12'], softDeps: ['DEMO-2x'] }), ['blockedBy', 'blocks', 'softDeps']);
  assert.deepEqual(errorsOf({ blockedBy: ['DEMO-2'], blocks: ['demo-2'] }), ['blocks']);
  assert.deepEqual(errorsOf({ blockedBy: ['DEMO-2'], softDeps: ['DEMO-2'] }), []);
  assert.deepEqual(roadmapRequest({ title: '-x' }).errors.map(({ field }) => field), ['title']);
});

test('errors of the server find their field, whichever way they name it', () => {
  const data = { errors: [{ key: 'complexity', message: 'must be low' }, { key: 'soft_deps', message: 'must be keys' }] };
  assert.deepEqual(fieldErrors({ message: 'm', data }), [
    { field: 'complexity', message: 'must be low' }, { field: 'softDeps', message: 'must be keys' },
  ]);
  assert.deepEqual(fieldErrors({ message: 'title must be text', data: { field: 'title' } }), [{ field: 'title', message: 'title must be text' }]);
  for (const nothing of [undefined, null, {}, { errors: 'x' }, { field: 7 }]) assert.deepEqual(fieldErrors({ message: 'm', data: nothing }), []);
});

test('only entries that were not there before can be the result of an unclear request', () => {
  const entries = [{ identifier: 'DEMO-2', title: 'Same' }, { identifier: 'DEMO-9', title: 'Same ' }, { identifier: 'DEMO-10', title: 'Other' }];
  assert.deepEqual(createdSince(entries, 'Same', new Set(['DEMO-2'])).map(({ identifier }) => identifier), ['DEMO-9']);
  assert.deepEqual(createdSince(entries, 'Same', new Set(['DEMO-2', 'DEMO-9'])), []);
});
