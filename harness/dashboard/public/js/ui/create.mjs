// The dialogs for a new issue and a new roadmap. A dialog keeps its input when it is closed and is
// cleared only by a success. When a request has no clear answer, nothing can be sent again until the
// page has looked whether it worked.

import { fieldErrors, issueRequest, roadmapRequest } from '../core/forms.mjs';
import { COMPLEXITIES, PHASES, describeError } from '../core/text.mjs';
import { button, field, fillSelect, h, on, setContent } from './dom.mjs';
import { domainOptions, issueOptions, laneOptions } from './inspector.mjs';

const textInput = (attributes) => h('input', { type: 'text', autocomplete: 'off', ...attributes });

// ---------------------------------------------------------------------------------------------
// A dialog with a form
// ---------------------------------------------------------------------------------------------

/**
 * - `request()` reads the form as `{ body, errors }`.
 * - `send(body)` answers `{ error, confirm }`. After an unclear answer, `confirm({ refresh })` looks for
 *   entries that may be the new one. It gives null when that failed too.
 * - `reset()` empties the form, `openFound(entry)` leaves the dialog for an entry that was found.
 */
function createFormDialog(root, { title, fields, content, request, send, reset, openFound }) {
  const problem = h('div', { class: 'problem', role: 'alert', hidden: true });
  const submitButton = h('button', { type: 'submit', class: 'button button-primary', 'data-action': 'submit' }, '만들기');
  const form = h('form', null,
    h('header', { class: 'row' }, h('h2', { id: `${root.id}-title` }, title),
      button({ class: 'button', 'data-action': 'close-dialog' }, '닫기', () => root.close())),
    h('div', { class: 'form' }, content),
    problem,
    h('footer', { class: 'row' }, submitButton));
  let busy = false;
  let unclear = false; // the last request may have worked

  function lock() {
    submitButton.disabled = busy || unclear;
  }

  function report(text, ...more) {
    problem.hidden = !text;
    problem.replaceChildren(...(text ? [h('p', null, text), ...more.filter(Boolean)] : []));
  }

  function finish() {
    unclear = false;
    report(null);
    reset();
    root.close();
  }

  function showErrors(errors) {
    for (const { say } of Object.values(fields)) say();
    const known = errors.filter((error) => error.field in fields);
    for (const error of known) fields[error.field].say(error.message, 'error');
    if (known.length) fields[known[0].field].control.focus();
  }

  /** The first look comes on its own. A person can ask for another one, past the cache of the server. */
  async function check(confirm, { refresh = false } = {}) {
    report('결과를 확인하지 못했습니다. 만들어졌는지 다시 읽어 확인하는 중입니다.');
    const found = await confirm({ refresh });
    if (!unclear) return;
    if (found === null) {
      report('다시 읽지 못해 결과를 아직 모릅니다.',
        button({ class: 'button', 'data-action': 'check-again' }, '다시 확인', () => check(confirm, { refresh: true })));
    } else if (found.length) {
      report('요청은 처리됐습니다. 같은 제목으로 새로 생긴 항목이 있습니다.', ...found.map((entry) => (
        button({ class: 'button', 'data-action': 'open-found' }, `${entry.identifier} ${entry.title} 열기`, () => {
          finish();
          openFound(entry);
        }))));
    } else {
      report('같은 제목으로 새로 생긴 항목이 없습니다. 만들어지지 않은 것으로 보입니다.',
        button({ class: 'button', 'data-action': 'create-anyway' }, '그래도 다시 만들기', submit));
    }
  }

  async function submit() {
    if (busy) return;
    const { body, errors } = request();
    showErrors(errors);
    if (errors.length) return;
    unclear = false;
    report(null);
    const { error, confirm } = await send(body);
    if (!error || error.outcome === 'partial') finish();
    else if (error.outcome === 'unknown') {
      unclear = true;
      lock();
      await check(confirm);
    } else {
      const { title: text, detail } = describeError(error);
      report(text, detail && h('p', { class: 'detail' }, detail));
      showErrors(fieldErrors(error));
    }
    lock();
  }

  on(form, 'submit', (event) => {
    event.preventDefault();
    if (!submitButton.disabled) submit();
  });
  root.append(form);
  return {
    open() {
      if (root.open) return;
      root.showModal();
      fields.title.control.focus();
    },
    isOpen: () => root.open,
    update(state) {
      busy = state.busy;
      lock();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------------------------

/** Several issue keys as chips. Enter, a comma, a space or leaving the input adds what was typed. */
function createKeyPicker(list) {
  const chips = h('span', { class: 'chips' });
  const input = textInput({ list, spellcheck: 'false', placeholder: 'DEMO-3' });
  let keys = [];

  function set(next) {
    keys = [...new Set(next)];
    chips.replaceChildren(...keys.map((key) => h('span', { class: 'chip' }, key,
      button({ 'aria-label': `${key} 빼기` }, '×', () => set(keys.filter((other) => other !== key))))));
  }
  function commit() {
    set([...keys, ...input.value.toUpperCase().split(/[\s,]+/).filter(Boolean)]);
    input.value = '';
  }
  on(input, 'change', commit);
  on(input, 'keydown', (event) => {
    if (event.isComposing) return;
    if (['Enter', ',', ' '].includes(event.key) && input.value.trim() !== '') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Backspace' && input.value === '') set(keys.slice(0, -1));
  });
  return {
    input,
    element: h('div', { class: 'key-picker' }, chips, input),
    read() {
      commit();
      return keys;
    },
    clear() {
      input.value = '';
      set([]);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// New issue
// ---------------------------------------------------------------------------------------------

const TEXT_FIELDS = ['parent', 'title', 'lane', 'code', 'complexity', 'domain', 'phase', 'summary'];
const PHASE_OPTIONS = [...PHASES].map(([phase, badge]) => [phase, `${phase} (${badge})`]);
const COMPLEXITY_OPTIONS = [['', '없음'], ...COMPLEXITIES.map((name) => [name, name])];

function createIssueDialog(root, actions) {
  const keyList = h('datalist', { id: 'new-issue-keys' });
  const domainList = h('datalist', { id: 'new-issue-domains' });
  const pickers = { blockedBy: createKeyPicker(keyList.id), blocks: createKeyPicker(keyList.id), softDeps: createKeyPicker(keyList.id) };
  const pickerField = (label, picker) => field(label, picker.input, { wide: true, box: picker.element });
  const fields = {
    parent: field('부모 로드맵', h('select'), { wide: true }),
    title: field('제목', textInput(), { wide: true }),
    lane: field('lane', h('select')),
    code: field('code', textInput({ placeholder: 'H1' })),
    complexity: field('complexity', h('select')),
    domain: field('domain', textInput({ list: domainList.id })),
    phase: field('phase', h('select')),
    tentative: field('잠정', h('input', { type: 'checkbox' })),
    summary: field('요약', h('textarea', { rows: 2 }), { wide: true }),
    blockedBy: pickerField('먼저 끝나야 하는 이슈', pickers.blockedBy),
    blocks: pickerField('이 이슈를 기다리는 이슈', pickers.blocks),
    softDeps: pickerField('참고 선행', pickers.softDeps),
  };
  const control = Object.fromEntries(Object.entries(fields).map(([name, entry]) => [name, entry.control]));
  let snapshot = null;

  function syncPhase() {
    const { checked } = control.tentative;
    if (checked) control.phase.value = 'proposed';
    else if (control.phase.value === 'proposed') control.phase.value = 'backlog';
    control.phase.disabled = checked;
  }
  function syncLanes() {
    const options = laneOptions(snapshot, control.parent.value);
    fillSelect(control.lane, options, options.some(([lane]) => lane === control.lane.value) ? control.lane.value : '');
  }
  on(control.tentative, 'change', syncPhase);
  on(control.parent, 'change', syncLanes);
  fillSelect(control.complexity, COMPLEXITY_OPTIONS, '');
  fillSelect(control.phase, PHASE_OPTIONS, 'backlog');

  const dialog = createFormDialog(root, {
    title: '새 이슈',
    fields,
    content: [...Object.values(fields).map(({ element }) => element), keyList, domainList],
    request: () => issueRequest({
      workspace: snapshot.scope.workspace?.id,
      ...Object.fromEntries(TEXT_FIELDS.map((name) => [name, control[name].value])),
      tentative: control.tentative.checked,
      ...Object.fromEntries(Object.entries(pickers).map(([name, picker]) => [name, picker.read()])),
    }),
    send: actions.createIssue,
    openFound: actions.openIssue,
    reset() {
      for (const name of ['title', 'code', 'domain', 'summary', 'complexity', 'lane']) control[name].value = '';
      for (const picker of Object.values(pickers)) picker.clear();
      control.tentative.checked = false;
      control.phase.value = 'backlog';
      syncPhase();
    },
  });
  return {
    ...dialog,
    update(state) {
      dialog.update(state);
      if (state.snapshot === null || state.snapshot === snapshot) return;
      snapshot = state.snapshot;
      const parents = snapshot.roadmap ? [snapshot.roadmap] : snapshot.roadmaps;
      const options = parents.map(({ identifier, title }) => [identifier, `${identifier} / ${title}`]);
      const { value } = control.parent;
      fillSelect(control.parent, options, options.some(([key]) => key === value) ? value : options[0]?.[0] ?? '');
      control.parent.disabled = options.length < 2;
      syncLanes();
      setContent(keyList, issueOptions(snapshot));
      setContent(domainList, domainOptions(snapshot));
    },
  };
}

// ---------------------------------------------------------------------------------------------
// New roadmap
// ---------------------------------------------------------------------------------------------

function createRoadmapDialog(root, actions) {
  const fields = {
    title: field('제목', textInput(), { wide: true }),
    team: field('팀', h('select'), { wide: true }),
    lanes: field('lane (한 줄에 하나)', h('textarea', { rows: 4 }), { wide: true }),
    summary: field('요약', h('textarea', { rows: 2 }), { wide: true }),
    repo: field('repo', textInput(), { wide: true }),
    overview: field('개요', h('textarea', { rows: 3 }), { wide: true }),
  };
  const control = Object.fromEntries(Object.entries(fields).map(([name, entry]) => [name, entry.control]));
  let teams = [];

  const dialog = createFormDialog(root, {
    title: '새 로드맵',
    fields,
    content: Object.values(fields).map(({ element }) => element),
    request() {
      // A team that is not shown is not sent either. The server chooses then.
      const team = fields.team.element.hidden ? undefined : teams.find(({ id }) => id === control.team.value);
      const texts = ['title', 'lanes', 'summary', 'repo', 'overview'].map((name) => [name, control[name].value]);
      return roadmapRequest({ ...Object.fromEntries(texts), team: team?.key, workspace: team?.workspaceId });
    },
    send: actions.createRoadmap,
    openFound: ({ identifier, workspaceId }) => actions.openScope({ parent: identifier, workspace: workspaceId }),
    reset() {
      for (const name of ['title', 'lanes', 'summary', 'repo', 'overview']) control[name].value = '';
    },
  });
  return {
    ...dialog,
    update(state) {
      dialog.update(state);
      // Without the overview the server chooses the team, so there is nothing to ask.
      fields.team.element.hidden = !state.overview?.teams.length;
      if (!state.overview || state.overview.teams === teams) return;
      teams = state.overview.teams;
      const current = teams.find(({ id }) => id === control.team.value)
        ?? teams.find(({ key }) => key === state.snapshot?.scope.team?.key) ?? teams[0];
      fillSelect(control.team, teams.map(({ id, key, name }) => [id, `${key} / ${name}`]), current?.id ?? '');
    },
  };
}

export function createDialogs({ issue, roadmap }, actions) {
  const dialogs = { issue: createIssueDialog(issue, actions), roadmap: createRoadmapDialog(roadmap, actions) };
  return {
    openIssue: dialogs.issue.open,
    openRoadmap: dialogs.roadmap.open,
    isOpen: () => dialogs.issue.isOpen() || dialogs.roadmap.isOpen(),
    close() {
      issue.close();
      roadmap.close();
    },
    update(state) {
      dialogs.issue.update(state);
      dialogs.roadmap.update(state);
    },
  };
}
