// Everything around the board: the scope, how fresh the data is, the numbers and filters, the list of
// warnings, the legend, and the line at the bottom that reports results.

import { FILTERS, kpisOf, parentRoadmaps } from '../core/model.mjs';
import { WARNINGS, describeError, formatMinutes, formatTime } from '../core/text.mjs';
import { formatView, parseView } from '../core/url.mjs';
import { button, h, on, s, safeLink, setContent } from './dom.mjs';

// ---------------------------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------------------------

const roadmapText = (key, title, percent) => `${key} / ${title} (${percent}%)`;

/** Everything that can be opened: `{ group, id, view, text, url }`. */
const scopesOf = ({ roadmaps, teams, projects }) => [
  ...roadmaps.map((roadmap) => ({
    group: '로드맵', id: roadmap.identifier, view: { parent: roadmap.identifier, workspace: roadmap.workspaceId },
    text: roadmapText(roadmap.identifier, roadmap.title, roadmap.progressPercent), url: roadmap.url,
  })),
  ...teams.map((team) => ({
    group: '팀', id: team.key, view: { team: team.key, workspace: team.workspaceId }, text: `${team.key} / ${team.name}`, url: team.url,
  })),
  ...projects.map((project) => ({
    group: '프로젝트', id: project.id, view: { project: project.id, workspace: project.workspaceId }, text: project.name, url: project.url,
  })),
];

/** The scope of a snapshot in the same form. */
function currentScope({ scope, roadmap, stats }) {
  const workspace = scope.workspace?.id;
  if (scope.kind === 'parent') {
    return {
      group: '로드맵', id: scope.parent, view: { parent: scope.parent, workspace },
      text: roadmapText(scope.parent, roadmap.title, stats.progress.percent), url: roadmap.url,
    };
  }
  return scope.kind === 'team'
    ? { group: '팀', id: scope.team.key, view: { team: scope.team.key, workspace }, text: `${scope.team.key} / ${scope.team.name}` }
    : { group: '프로젝트', id: scope.project.id, view: { project: scope.project.id, workspace }, text: scope.project.name };
}

const isSame = (a, b) => a.group === b.group && a.id === b.id
  && (!a.view.workspace || !b.view.workspace || a.view.workspace === b.view.workspace);

/** The title of what is on screen, for the browser tab. */
export const scopeTitle = ({ roadmap, scope }) => roadmap?.title ?? scope.project?.name ?? scope.team?.name ?? '';

function createScope(actions) {
  const select = h('select', { id: 'scope-select', 'aria-label': '볼 범위' });
  const link = h('span', { class: 'scope-link' });
  let shown = [];
  on(select, 'change', () => actions.openScope(parseView(select.value)));
  return {
    elements: [select, link],
    update({ mode, snapshot, overview, view }) {
      const inputs = [snapshot, overview, mode === 'loading'];
      if (inputs.every((input, index) => input === shown[index])) return;
      // The old scope stays readable until the new one is there.
      if (mode === 'loading' && shown.length) return;
      shown = inputs;
      const current = snapshot && currentScope(snapshot);
      const known = overview ? scopesOf(overview) : [];
      const listed = current && known.find((scope) => isSame(scope, current));
      const scopes = current ? [{ ...listed, ...current }, ...known.filter((scope) => scope !== listed)] : known;
      const groups = [...Map.groupBy(scopes, ({ group }) => group)];
      setContent(select,
        current ? null : h('option', { value: '' }, mode === 'loading' ? '읽는 중' : known.length ? '고르세요' : '볼 수 있는 범위가 없습니다'),
        groups.map(([label, members]) => h('optgroup', { label },
          members.map((scope) => h('option', { value: formatView(scope.view) }, scope.text)))));
      select.value = current ? formatView(current.view) : '';
      select.disabled = view.demo || scopes.length === 0;
      setContent(link, safeLink(current?.url ?? listed?.url, 'Linear에서 열기'));
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Freshness
// ---------------------------------------------------------------------------------------------

/** How old the board is, and why it could not be updated. Without a board the page says it all. */
function statusTexts({ snapshot, status, view }) {
  if (!snapshot || !status) return ['', ''];
  const { state, generatedAt, seconds, retryAt, error } = status;
  const time = formatTime(generatedAt);
  if (state === 'loading') return ['새로 읽는 중', ''];
  if (state === 'failed') {
    const again = retryAt ? `. ${formatTime(retryAt)} 뒤에 다시 읽습니다` : '';
    return [`갱신 실패, ${time} 기준 화면입니다`, `${describeError(error).title}${again}`];
  }
  return [view.demo ? '샘플 데이터' : `${time} 기준, ${formatMinutes(seconds)}마다 갱신`, ''];
}

// ---------------------------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------------------------

/** Why no issue can be created here, or null. */
function creationProblem({ view, snapshot }) {
  if (view.demo) return '샘플은 편집할 수 없습니다';
  if (snapshot && parentRoadmaps(snapshot).length === 0) return '이 범위에는 이슈를 넣을 로드맵이 없습니다';
  return null;
}

export function createToolbar(root, actions) {
  const scope = createScope(actions);
  const demo = button({ class: 'switch', 'data-action': 'toggle-demo', 'aria-label': '샘플 보기', 'aria-pressed': false },
    [h('span', null, '실시간'), h('span', null, '샘플')], actions.toggleDemo);
  const time = h('span', { class: 'status-time' });
  const problem = h('span', { class: 'status-problem', role: 'alert' });
  const hint = h('span', { class: 'toolbar-hint', id: 'creation-hint' });
  const refresh = button({ class: 'button', 'data-action': 'refresh', title: '단축키 R' }, '새로고침', actions.refresh);
  const newRoadmap = button({ class: 'button', 'data-action': 'new-roadmap' }, '새 로드맵', actions.newRoadmap);
  const newIssue = button({ class: 'button button-primary', 'data-action': 'new-issue', 'aria-describedby': 'creation-hint' },
    '새 이슈', actions.newIssue);
  root.append(
    h('h1', null, '로드맵'), ...scope.elements, demo,
    h('p', { class: 'status' }, time, problem), hint, refresh, newRoadmap, newIssue,
  );
  return {
    update(state) {
      scope.update(state);
      demo.setAttribute('aria-pressed', String(state.view.demo));
      [time.textContent, problem.textContent] = statusTexts(state);
      const reason = creationProblem(state);
      hint.textContent = reason ?? '';
      newIssue.disabled = reason !== null || state.snapshot === null;
      newRoadmap.disabled = state.view.demo;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Numbers and warnings
// ---------------------------------------------------------------------------------------------

const SEVERITIES = new Map([['error', '오류'], ['warn', '주의'], ['info', '참고']]);

const renderWarning = ({ code, severity, message, issues }, known, select) => h('li', { class: `warning is-${severity}` },
  h('span', { class: 'severity' }, SEVERITIES.get(severity) ?? severity),
  h('div', null,
    h('p', null, WARNINGS.get(code) ?? code),
    h('p', { class: 'detail' }, message),
    issues.length ? h('p', { class: 'keys' }, issues.map((key) => (known.has(key)
      ? button({ class: 'key-button' }, key, () => select(key))
      : h('span', { class: 'key' }, key)))) : null));

export function createSummary(root, actions) {
  const row = h('div', { class: 'kpis' });
  const list = h('ul', { class: 'warnings', id: 'warnings', hidden: true });
  const pills = new Map();
  let shown = null;
  root.append(row, list);

  function toggleWarnings(open = list.hidden) {
    list.hidden = !open;
    pills.get('warnings')?.element.setAttribute('aria-expanded', String(open));
  }

  function createPill({ id, label }) {
    const value = h('b');
    const note = h('span', { class: 'kpi-note' });
    const bar = id === 'progress' ? h('progress', { 'aria-hidden': true }) : null;
    const content = [h('i', { class: 'kpi-mark' }), label, bar, value, note];
    const attributes = { class: 'kpi', 'data-kpi': id };
    let element = h('span', attributes, content);
    if (FILTERS.has(id)) element = button({ ...attributes, 'aria-pressed': false }, content, () => actions.setFilter(id));
    if (id === 'warnings') {
      element = button({ ...attributes, 'aria-expanded': false, 'aria-controls': 'warnings' }, content, () => toggleWarnings());
    }
    return { element, value, note, bar };
  }

  function draw(snapshot) {
    const kpis = kpisOf(snapshot);
    for (const kpi of kpis) {
      if (!pills.has(kpi.id)) pills.set(kpi.id, createPill(kpi));
      const { element, value, note, bar } = pills.get(kpi.id);
      value.textContent = String(kpi.value);
      note.textContent = kpi.note ?? '';
      element.classList.toggle('is-zero', kpi.value === 0);
      if (bar) {
        bar.setAttribute('max', Math.max(1, snapshot.stats.progress.total));
        bar.setAttribute('value', snapshot.stats.progress.done);
      }
    }
    const elements = kpis.map(({ id }) => pills.get(id).element);
    // Moving a pill would take the focus away from it, so only a change of the set does that.
    if (elements.length !== row.children.length) row.replaceChildren(...elements);
    const known = new Set(snapshot.issues.map(({ identifier }) => identifier));
    setContent(list, snapshot.warnings.length
      ? snapshot.warnings.map((warning) => renderWarning(warning, known, actions.select))
      : h('li', null, '확인할 것이 없습니다'));
  }

  return {
    update({ snapshot, filter }) {
      root.hidden = snapshot === null;
      if (snapshot === null) toggleWarnings(false);
      else if (snapshot !== shown) draw(snapshot);
      shown = snapshot;
      for (const id of FILTERS.keys()) pills.get(id)?.element.setAttribute('aria-pressed', String(id === filter));
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Legend
// ---------------------------------------------------------------------------------------------

const CARD_LOOKS = [
  ['card-done', '완료'], ['card-active', '진행 중'], ['card-ready', '착수 가능'], ['card-idle', '대기'], ['card-tentative', '잠정'],
  ['card-canceled', '취소'], ['card-idle is-cycle', '순환'],
];
const LINE_LOOKS = [
  ['edge edge-hard', '선행 대기'], ['edge edge-hard is-done', '선행 완료'], ['edge edge-soft', '참고'], ['edge edge-related', '관련'],
  ['edge edge-hard is-cycle', '순환'],
];

const renderLineLook = (look) => s('svg', { class: 'legend-line', width: 38, height: 12, viewBox: '0 0 38 12', 'aria-hidden': true },
  s('g', { class: look },
    s('path', { class: 'edge-line', d: 'M1 6H30' }),
    look.endsWith('is-cycle') ? s('path', { class: 'edge-core', d: 'M1 6H30' }) : null,
    look.endsWith('related') ? null : s('path', { class: 'edge-head', d: 'M30 2L37 6L30 10Z' })));

/** The real looks of cards and lines, so that the legend cannot disagree with the board. */
export const renderLegend = (root) => root.append(h('details', { open: true },
  h('summary', null, '범례'),
  h('ul', null,
    CARD_LOOKS.map(([look, text]) => h('li', null, h('span', { class: `swatch ${look}` }), text)),
    LINE_LOOKS.map(([look, text]) => h('li', null, renderLineLook(look), text)))));

// ---------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------

/** One message at the bottom of the page. It stays until it is closed or the next one replaces it. */
export function createNotice(root) {
  // Screen readers announce changes only in elements that were there before.
  const boxes = { good: h('div', { role: 'status' }), bad: h('div', { role: 'alert' }) };
  const clear = () => {
    root.classList.remove('is-open', 'is-bad');
    Object.values(boxes).forEach((box) => box.replaceChildren());
  };
  root.append(h('div', { class: 'notice-text' }, boxes.good, boxes.bad), button({ class: 'button', 'aria-label': '알림 닫기' }, '닫기', clear));
  return {
    clear,
    /** `details` are more lines, `link` is `{ address, text }`. */
    show(text, { isBad = false, details = [], link = null } = {}) {
      clear();
      root.classList.add('is-open');
      root.classList.toggle('is-bad', isBad);
      boxes[isBad ? 'bad' : 'good'].append(
        h('p', null, text),
        ...details.filter(Boolean).map((line) => h('p', { class: 'detail' }, line)),
        ...[link && safeLink(link.address, link.text)].filter(Boolean),
      );
    },
  };
}
