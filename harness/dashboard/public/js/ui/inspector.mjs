// The drawer with everything about one issue, and the forms that change it. A new snapshot replaces only
// what looks different, so that nobody loses the place while reading. The forms always stay, because a
// replaced input loses what is being typed.

import { META_FIELDS, fieldErrors, metaPatch, otherMeta } from '../core/forms.mjs';
import { closePath, dependencyGroups, wouldCycle } from '../core/model.mjs';
import {
  COMPLEXITIES, ISSUE_KEY_RE, PHASES, UNASSIGNED_LANE, WARNINGS, defaultBadge, describeError, formatDateTime, formatTime, initials,
} from '../core/text.mjs';
import { button, colorDot, field, fillSelect, h, on, onEdit, safeLink, setContent } from './dom.mjs';

const SUMMARY_LENGTH = 140; // the engine cuts longer summaries on the card

const DEPENDENCY_KINDS = [
  ['blocked-by', '먼저 끝나야 하는 이슈'], ['blocks', '이 이슈를 기다리는 이슈'], ['soft', '참고 선행'], ['related', '관련'],
];
const PHASE_OPTIONS = [['', '자동'], ...[...PHASES].map(([phase, badge]) => [phase, `${phase} (${badge})`])];
const COMPLEXITY_OPTIONS = [['', '없음'], ...COMPLEXITIES.map((name) => [name, name])];

/** The lanes an issue can move to: those of its roadmap, or those of the board if that is unknown. */
export function laneOptions({ roadmap, roadmaps, lanes }, parent) {
  const owner = roadmap ?? roadmaps.find(({ identifier }) => identifier === parent);
  const names = owner?.lanes ?? lanes.map(({ name }) => name);
  return [['', UNASSIGNED_LANE], ...names.filter((name) => name !== UNASSIGNED_LANE).map((name) => [name, name])];
}

/** Suggestions for an input: every issue, or every value that is already in use. */
export const issueOptions = (snapshot, except) => snapshot.issues.filter(({ identifier }) => identifier !== except)
  .map(({ identifier, title }) => h('option', { value: identifier }, title));
export const domainOptions = (snapshot) => [...new Set(snapshot.issues.map(({ domain }) => domain).filter(Boolean))].sort()
  .map((domain) => h('option', { value: domain }));

// ---------------------------------------------------------------------------------------------
// What can only be read
// ---------------------------------------------------------------------------------------------

const facts = (pairs) => h('dl', { class: 'facts' }, pairs
  .filter(([, value]) => value !== null && value !== undefined && value !== '')
  .flatMap(([name, value]) => [h('dt', null, name), h('dd', null, value)]));

const renderState = (issue, { warnings }) => [
  facts([
    ['Linear state', issue.state && [colorDot(issue.state.color), issue.state.name]],
    ['phase', issue.phase],
    ['lane', issue.lane],
    ['complexity', issue.complexity ?? '없음'],
    ['domain', issue.domain ?? '없음'],
    ['wave', issue.wave ?? '없음'],
    ['담당자', issue.assignee
      ? [h('span', { class: 'avatar', 'aria-hidden': true }, initials(issue.assignee.displayName)), issue.assignee.displayName]
      : '없음'],
    ['label', issue.labels.length ? issue.labels.map(({ name, color }) => h('span', { class: 'label' }, colorDot(color), name)) : null],
    ['프로젝트', issue.project?.name],
    ['우선순위', issue.priority ? issue.priorityLabel : null],
    ['estimate', issue.estimate],
    ['마감일', issue.dueDate],
    ['수정', formatDateTime(issue.updatedAt)],
  ]),
  ...warnings.filter(({ issues }) => issues.includes(issue.identifier)).map(({ code, severity, message }) => (
    h('div', { class: `warning is-${severity}` }, h('p', null, WARNINGS.get(code) ?? code), h('p', { class: 'detail' }, message)))),
];

const renderCriteria = ({ ac }) => (ac.total
  ? [
    h('ul', { class: 'criteria' }, ac.items.map(({ text, checked }) => h('li', { class: checked ? 'is-met' : null },
      h('span', { class: 'check', role: 'img', 'aria-label': checked ? '충족' : '미충족' }, checked ? '✓' : null), h('span', null, text)))),
    h('p', { class: 'hint' }, '체크는 Linear에서 바꿉니다.'),
  ]
  : [h('p', { class: 'hint' }, '수용 기준이 없습니다.')]);

const renderWorker = ({ live, agent, title, state, outcome }) => h('li', { class: live ? 'worker is-live' : 'worker' },
  h('p', null, live ? h('span', { class: 'live-dot' }) : null, h('strong', null, agent ?? 'agent 정보 없음'), live ? ' 실행 중' : null),
  h('p', null, title),
  h('p', { class: 'detail' }, `state ${state} / outcome ${outcome ?? '없음'}`));

const renderWorktree = (worktree) => h('li', { class: 'worktree' },
  h('p', null, h('strong', null, worktree.displayName)),
  facts([
    ['branch', worktree.branch], ['경로', worktree.path], ['상태', worktree.workspaceStatus],
    ['마지막 활동', formatDateTime(worktree.lastActivityAt)],
  ]));

function renderSession({ orcaSession }, { orca }) {
  if (orca.available === false) return [h('p', { class: 'hint' }, 'Orca 작업 정보를 읽지 못했습니다.')];
  const { workers = [], worktrees = [] } = orcaSession ?? {};
  return [
    workers.length
      ? h('ul', { class: 'plain' }, [...workers].sort((a, b) => b.live - a.live).map(renderWorker))
      : h('p', { class: 'hint' }, '연결된 워커 없음'),
    worktrees.length ? h('ul', { class: 'plain' }, worktrees.map(renderWorktree)) : null,
  ];
}

const renderRouting = ({ routing }) => [
  facts(['brainstorm', 'impl', 'review'].map((stage) => [stage, `${routing[stage].ref} (${routing[stage].effort})`])),
];

const renderComment = ({ author, createdAt, body, parentId }) => h('li', { class: parentId ? 'comment is-reply' : 'comment' },
  h('p', { class: 'detail' }, `${author ?? '작성자 정보 없음'} / ${formatDateTime(createdAt)}`),
  h('p', { class: 'prose' }, body));

/** Comments and attachments, which are read once for all issues. */
function renderExtras(key, { view, extras }, load) {
  if (view.demo) return [h('p', { class: 'hint' }, '샘플에는 없음')];
  const { loading, issues, generatedAt, error } = extras;
  const reload = button({ class: 'button', disabled: loading }, '다시 읽기', () => load({ refresh: true }));
  if (error) return [h('p', { class: 'field-note is-error' }, describeError(error).title), reload];
  if (loading || !issues) return [h('p', { class: 'hint' }, '읽는 중입니다. 이슈가 많으면 오래 걸립니다.')];
  const head = h('div', { class: 'row' }, h('span', { class: 'hint' }, `${formatTime(generatedAt)}에 읽음`), reload);
  const issue = issues.get(key);
  if (!issue) return [head, h('p', { class: 'hint' }, '읽은 뒤에 생긴 이슈입니다.')];
  const { comments, attachments } = issue;
  return [
    head,
    comments.length ? h('ul', { class: 'plain' }, comments.map(renderComment)) : h('p', { class: 'hint' }, '댓글 없음'),
    attachments.length
      ? h('ul', { class: 'plain' }, attachments.map(({ title, url }) => h('li', null, safeLink(url, title ?? url) ?? title)))
      : h('p', { class: 'hint' }, '첨부 없음'),
  ];
}

// ---------------------------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------------------------

/** `typed` is what stands in the form. It outlives the drawer, which ends with its card. */
function createDependencies(key, typed, actions) {
  const list = h('div', { class: 'groups' });
  const kind = h('select');
  const other = h('input', {
    type: 'text', list: 'dependency-keys', autocomplete: 'off', spellcheck: 'false', placeholder: 'DEMO-3',
  });
  const keys = h('datalist', { id: 'dependency-keys' });
  const kindField = field('종류', kind);
  const otherField = field('이슈 키', other);
  const add = h('button', { type: 'submit', class: 'button', 'data-action': 'add-dep' }, '추가');
  const problem = h('div', { class: 'problem', hidden: true });
  const form = h('form', { class: 'form form-inline' }, kindField.element, otherField.element, add, keys);
  let edges = [];
  let removeButtons = [];
  fillSelect(kind, DEPENDENCY_KINDS, typed.kind);

  function report(error, request) {
    problem.hidden = !error;
    problem.replaceChildren();
    if (!error) return;
    const { title, detail } = describeError(error);
    problem.append(h('p', null, title));
    if (error.code === 'would_create_cycle' && Array.isArray(error.data?.path)) {
      problem.append(h('p', { class: 'keys' }, closePath(error.data.path).join(' → ')));
    } else if (detail) problem.append(h('p', { class: 'detail' }, detail));
    // The server could not decide, so a person may.
    if (error.code === 'cycle_check_incomplete') {
      problem.append(button({ class: 'button', 'data-action': 'force-dep' }, '확인하지 못했지만 추가하기', () => send({ ...request, force: true })));
    }
  }

  async function send(request) {
    report(null);
    const { error } = await actions.addDependency(key, request);
    if (error) report(error, request);
    else {
      typed.other = '';
      actions.redraw();
    }
  }

  /** Warns early, from the edges on screen. The server decides. */
  function hint() {
    report(null);
    const target = other.value.trim().toUpperCase();
    const pair = { 'blocked-by': [target, key], blocks: [key, target] }[kind.value];
    const path = pair && ISSUE_KEY_RE.test(target) ? wouldCycle(edges, ...pair) : null;
    otherField.say(path && `순환이 생깁니다: ${path.join(' → ')}`, 'warn');
  }

  onEdit(form, () => {
    Object.assign(typed, { kind: kind.value, other: other.value });
    hint();
  });
  on(form, 'submit', (event) => {
    event.preventDefault();
    const target = other.value.trim().toUpperCase();
    if (!ISSUE_KEY_RE.test(target)) otherField.say('DEMO-3처럼 이슈 키를 입력하세요', 'error');
    else if (target === key) otherField.say('자기 자신은 고를 수 없습니다', 'error');
    else send({ kind: kind.value, other: target });
  });

  function renderRow({ key: rowKey, removal }, groupId, snapshot, buttons) {
    const inside = snapshot.issues.find(({ identifier }) => identifier === rowKey);
    const known = inside ?? snapshot.externalIssues.find(({ identifier }) => identifier === rowKey);
    const title = known?.title ?? '범위 밖 이슈';
    const remove = button({
      class: 'button', 'data-action': 'remove-dep', 'data-dep-kind': removal.kind, 'data-dep-other': rowKey,
      'aria-label': `${rowKey} 의존성 제거`,
    }, '제거', async () => report((await actions.removeDependency(removal)).error));
    buttons.push(remove);
    return h('li', { 'data-dep-row': groupId },
      h('span', { class: 'key' }, rowKey),
      inside
        ? button({ class: 'link-button' }, title, () => actions.select(rowKey))
        : safeLink(known?.url, title) ?? h('span', null, title),
      known?.state ? h('span', { class: 'label' }, colorDot(known.state.color), known.state.name) : h('span'),
      remove);
  }

  return {
    elements: [list, form, problem],
    draw(issue, snapshot) {
      edges = snapshot.edges;
      const buttons = [];
      const groups = dependencyGroups(issue).filter(({ items }) => items.length);
      const isNew = setContent(list, groups.length
        ? groups.map(({ id, label, items }) => h('div', null,
          h('h4', null, `${label} ${items.length}`),
          h('ul', { class: 'dependencies' }, items.map((item) => renderRow(item, id, snapshot, buttons)))))
        : h('p', { class: 'hint' }, '의존성이 없습니다.'));
      if (isNew) removeButtons = buttons;
      setContent(keys, issueOptions(snapshot, key));
    },
    update(locked) {
      if (other.value !== typed.other) other.value = typed.other;
      for (const control of [kind, other, add, ...removeButtons]) control.disabled = locked;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------------------------

function createMetaForm(key, actions) {
  const text = (attributes) => h('input', { type: 'text', autocomplete: 'off', ...attributes });
  const domains = h('datalist', { id: 'meta-domains' });
  const fields = {
    lane: field('lane', h('select')),
    phase: field('phase', h('select')),
    code: field('code', text({ placeholder: 'H1' })),
    badge: field('badge', text()),
    domain: field('domain', text({ list: domains.id })),
    complexity: field('complexity', h('select')),
    tentative: field('잠정', h('input', { type: 'checkbox' })),
    summary: field('요약', h('textarea', { rows: 3 }), { wide: true }),
  };
  const count = h('p', { class: 'hint counter' });
  const save = h('button', { type: 'submit', class: 'button button-primary', 'data-action': 'save-meta' }, '저장');
  const reset = button({ class: 'button', 'data-action': 'reset-meta' }, '되돌리기', () => actions.resetMeta(key));
  const form = h('form', { class: 'form' },
    Object.values(fields).map(({ element }) => element), domains, h('div', { class: 'row field-wide' }, save, reset, count));
  const others = h('div');
  let refused = new Map(); // messages of the server by field, until the field is edited

  const valueOf = ({ control }) => (control.type === 'checkbox' ? control.checked : control.value);
  onEdit(form, ({ target }) => {
    refused.delete(META_FIELDS.find((name) => fields[name].control === target));
    actions.editMeta(key, Object.fromEntries(META_FIELDS.map((name) => [name, valueOf(fields[name])])));
  });
  on(form, 'submit', async (event) => {
    event.preventDefault();
    refused = new Map();
    const { error } = await actions.saveMeta(key);
    if (!error) return;
    refused = new Map(fieldErrors(error).map((entry) => [entry.field, `서버가 받지 않았습니다: ${entry.message}`]));
    actions.redraw();
  });

  /** One message per field. An error matters more than a change on the server, and that more than a hint. */
  function explain({ base, form: values, conflicts }) {
    const keepsPhase = values.phase === base.phase || values.badge !== base.badge || base.badge === '';
    const hints = {
      badge: keepsPhase ? null : 'phase를 바꾸면 기본 배지로 바뀝니다',
      tentative: values.phase === 'proposed' && !values.tentative ? 'phase가 proposed면 잠정으로 남습니다' : null,
    };
    for (const name of META_FIELDS) {
      if (refused.has(name)) fields[name].say(refused.get(name), 'error');
      else if (name in conflicts) fields[name].say(`그사이 값이 바뀌었습니다: ${conflicts[name] || '없음'}`, 'warn');
      else fields[name].say(hints[name]);
    }
  }

  return {
    elements: [form, others],
    draw(issue, snapshot) {
      setContent(domains, domainOptions(snapshot));
      const rest = otherMeta(issue);
      setContent(others, rest.length
        ? [h('h4', null, '여기서 바꿀 수 없는 메타'), facts(rest.map(([name, value]) => [name, h('code', null, JSON.stringify(value))]))]
        : null);
    },
    update(issue, { snapshot, view, busy, drafts }) {
      const draft = drafts.get(key);
      const { form: values } = draft;
      fillSelect(fields.lane.control, laneOptions(snapshot, issue.parent), values.lane);
      fillSelect(fields.phase.control, PHASE_OPTIONS, values.phase);
      fillSelect(fields.complexity.control, COMPLEXITY_OPTIONS, values.complexity);
      for (const name of ['code', 'badge', 'domain', 'summary']) {
        if (fields[name].control.value !== values[name]) fields[name].control.value = values[name];
      }
      fields.tentative.control.checked = values.tentative;
      fields.badge.control.placeholder = defaultBadge(values.phase || issue.phase);
      const length = [...values.summary.trim()].length;
      count.textContent = `요약 ${length}/${SUMMARY_LENGTH}`;
      count.classList.toggle('is-over', length > SUMMARY_LENGTH);
      explain(draft);

      const changed = Object.keys(metaPatch(issue, values)).length > 0;
      for (const { control } of Object.values(fields)) control.disabled = view.demo;
      save.disabled = view.demo || busy || !changed;
      reset.disabled = !changed || busy;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Drawer
// ---------------------------------------------------------------------------------------------

/** One numbered part of the drawer. `folded` ones open on demand. */
function createPart(id, title, { folded = false, content = [] } = {}) {
  const heading = folded ? h('summary', null, title) : h('h3', null, title);
  const body = h('div', { class: 'part-body' }, content);
  return { heading, body, element: h(folded ? 'details' : 'section', { class: 'part', 'data-part': id }, heading, body) };
}

function createDrawer(key, typed, actions) {
  const labels = h('span', { class: 'drawer-labels' });
  const link = h('span');
  const close = button({ class: 'button', 'data-action': 'close-drawer' }, '닫기', actions.closeDrawer);
  const title = h('h2', { id: 'drawer-title', tabindex: -1 });
  const text = h('pre'); // scrolls on its own, so it stays even when the text changes
  const dependencies = createDependencies(key, typed, actions);
  const meta = createMetaForm(key, actions);
  const parts = {
    state: createPart('state', '상태'),
    summary: createPart('summary', '요약'),
    criteria: createPart('criteria', '수용 기준'),
    dependencies: createPart('dependencies', '의존성', { content: dependencies.elements }),
    meta: createPart('meta', '메타 편집', { content: meta.elements }),
    session: createPart('session', 'Orca 작업'),
    routing: createPart('routing', '모델 routing'),
    extras: createPart('extras', '댓글과 첨부', { folded: true }),
    body: createPart('body', '본문', { folded: true, content: text }),
  };
  const locked = h('p', { class: 'hint', hidden: true }, '샘플은 편집할 수 없습니다.');
  parts.meta.body.prepend(locked);
  on(parts.extras.element, 'toggle', () => { if (parts.extras.element.open) actions.loadExtras(); });

  let shown = {};
  return {
    key,
    title,
    elements: [
      h('header', { class: 'drawer-head', 'data-part': 'head' }, h('div', { class: 'row' }, labels, link, close), title),
      ...Object.values(parts).map(({ element }) => element),
    ],
    update(issue, state) {
      const { snapshot, extras, view } = state;
      if (snapshot !== shown.snapshot) {
        setContent(labels,
          issue.keyLabel.startsWith(key) ? null : h('span', { class: 'key' }, key),
          h('span', { class: 'key' }, issue.keyLabel), h('span', { class: `badge badge-${issue.tone}` }, issue.badge));
        setContent(link, safeLink(issue.url, 'Linear에서 열기'));
        setContent(title, issue.title);
        setContent(parts.criteria.heading, issue.ac.total ? `수용 기준 ${issue.ac.checked}/${issue.ac.total}` : '수용 기준');
        setContent(parts.state.body, renderState(issue, snapshot));
        setContent(parts.summary.body, h('p', { class: 'prose' }, issue.summary));
        setContent(parts.criteria.body, renderCriteria(issue));
        setContent(parts.session.body, renderSession(issue, snapshot));
        setContent(parts.routing.body, renderRouting(issue));
        setContent(text, issue.description ?? '본문 없음');
        dependencies.draw(issue, snapshot);
        meta.draw(issue, snapshot);
      }
      if (extras !== shown.extras) setContent(parts.extras.body, renderExtras(key, state, actions.loadExtras));
      shown = { snapshot, extras };
      locked.hidden = !view.demo;
      dependencies.update(view.demo || state.busy);
      meta.update(issue, state);
    },
  };
}

export function createInspector(root, actions) {
  const unfinished = new Map(); // the dependency that somebody began to enter, by workspace and issue
  let drawer = null;
  return {
    update(state) {
      const issue = state.snapshot?.issues.find(({ identifier }) => identifier === state.selected);
      root.hidden = !issue;
      if (!issue) {
        root.replaceChildren();
        drawer = null;
        return;
      }
      if (drawer?.key !== issue.identifier) {
        const id = `${state.snapshot.scope.workspace?.id} ${issue.identifier}`;
        if (!unfinished.has(id)) unfinished.set(id, { kind: 'blocked-by', other: '' });
        drawer = createDrawer(issue.identifier, unfinished.get(id), actions);
        root.replaceChildren(...drawer.elements);
        root.scrollTop = 0;
      }
      drawer.update(issue, state);
    },
    focus: () => drawer?.title.focus({ preventScroll: true }),
  };
}
