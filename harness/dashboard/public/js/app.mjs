// Starts the page and connects its parts. The state lives here: every change goes through `change`,
// which hands the whole state to every part, and each part redraws only what differs.

import { createApi } from './core/api.mjs';
import { createdSince, isStored, mergeDraft, metaPatch } from './core/forms.mjs';
import { originOf } from './core/model.mjs';
import { createSync } from './core/sync.mjs';
import { describeError } from './core/text.mjs';
import { formatView, hasScope, isSameScope, parseView } from './core/url.mjs';
import { createBoard, createMessage } from './ui/board.mjs';
import { createDialogs } from './ui/create.mjs';
import { createInspector } from './ui/inspector.mjs';
import { createNotice, createSummary, createToolbar, renderLegend, scopeTitle } from './ui/toolbar.mjs';

const NO_VIEW = parseView('');
const NO_EXTRAS = { loading: false, issues: null, generatedAt: null, error: null };
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel'];

const keysOf = (entries) => new Set(entries.map(({ identifier }) => identifier));
/** R, also while a Korean input method is active: then `key` is a Korean letter. */
const isRefreshKey = ({ key, code }) => (/^[a-z]$/i.test(key) ? key.toLowerCase() === 'r' : code === 'KeyR');
const isTyping = ({ target }) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName);

/** Everything the page needs from the browser comes in here, so that tests can replace it. */
export function createApp({ window, fetch, clock, setTimer, clearTimer }) {
  const { document, history, location } = window;
  const element = (id) => document.getElementById(id);
  const api = createApi({ fetch });
  const draftsByOrigin = new Map(); // unsaved input survives a change of the scope

  const state = {
    mode: 'loading', // loading, picker, board, empty or error
    view: NO_VIEW, // what was opened, including the card that the address asked for
    snapshot: null,
    overview: null,
    status: null, // from sync
    failure: null, // why there is no board
    selected: null, // the card in the drawer
    filter: null,
    busy: false, // a write is running
    drafts: new Map(), // unsaved metadata by issue key
    unsaved: new Set(), // the keys of drafts that differ from their issue
    extras: NO_EXTRAS, // comments and attachments of all issues
  };

  const issueOf = (key) => state.snapshot?.issues.find(({ identifier }) => identifier === key) ?? null;
  const workspaceId = () => state.snapshot.scope.workspace?.id;

  const sync = createSync({
    clock, setTimer, clearTimer,
    read: (view, { refresh, ...options }) => (view.demo ? api.demo(options) : api.snapshot(view, { refresh, ...options })),
    apply: showSnapshot,
    onStatus(status) {
      change({ status });
      if (status.state === 'failed' && state.snapshot === null) showFailure(status.error);
    },
  });

  function change(patch) {
    Object.assign(state, patch);
    const { snapshot, selected, drafts } = state;
    if (selected && !drafts.has(selected)) drafts.set(selected, mergeDraft(null, issueOf(selected)));
    state.unsaved = new Set([...drafts.keys()].filter((key) => {
      const issue = issueOf(key);
      return issue !== null && Object.keys(metaPatch(issue, drafts.get(key).form)).length > 0;
    }));
    document.documentElement.dataset.view = state.mode;
    document.title = snapshot ? `${scopeTitle(snapshot)} / 로드맵` : '로드맵';
    for (const part of parts) part.update(state);
  }

  /** The open card or, as long as there is no snapshot, the one that will open. */
  const openKey = () => (state.snapshot ? state.selected : state.view.issue);

  /** The address names the scope and the open card. Only a new scope gets its own history entry. */
  function writeAddress(method) {
    history[method](null, '', formatView({ ...state.view, issue: openKey() }) || location.pathname);
  }

  // -------------------------------------------------------------------------------------------
  // Scope
  // -------------------------------------------------------------------------------------------

  /** Leaves the open scope with everything that belongs to it, then finds out what to show. */
  async function open(view) {
    sync.stop();
    dialogs.close(); // the back button also works while one is open
    change({
      mode: 'loading', view, snapshot: null, status: null, failure: null, selected: null, filter: null,
      drafts: new Map(), extras: NO_EXTRAS,
    });
    if (!view.demo && !hasScope(view)) {
      const { answer, error } = await api.health().then((health) => ({ answer: health }), (cause) => ({ error: cause }));
      if (state.view !== view) return;
      if (error) {
        showFailure(error);
        return;
      }
      if (!hasScope(answer.defaultScope)) {
        await pick();
        return;
      }
    }
    await sync.open(view);
    // The other scopes are not needed to show this one, so they come last.
    if (state.view === view && state.snapshot && !view.demo && !state.overview) loadOverview();
  }

  function openScope(view) {
    open({ ...NO_VIEW, ...view });
    writeAddress('pushState');
  }

  /** Resolves to the error, or to null when the overview is there. */
  async function loadOverview(options) {
    let answer;
    try {
      answer = await api.overview(options);
    } catch (error) {
      return error;
    }
    change({ overview: answer.result });
    return null;
  }

  /** Lets a person choose a roadmap. `reason` is the error that led here, if any. */
  async function pick({ reason = null, refresh = false } = {}) {
    const { view } = state;
    sync.stop();
    change({ mode: 'loading', failure: null });
    const error = await loadOverview({ refresh });
    if (state.view !== view) return;
    if (error) change({ mode: 'error', failure: error });
    else change({ mode: state.overview.roadmaps.length ? 'picker' : 'empty', failure: reason });
  }

  function showFailure(error) {
    if (describeError(error).actions.includes('picker')) pick({ reason: error });
    else change({ mode: 'error', failure: error });
  }

  function showSnapshot(snapshot) {
    const isFirst = state.snapshot === null;
    const origin = originOf(snapshot);
    if (!draftsByOrigin.has(origin)) draftsByOrigin.set(origin, new Map());
    const drafts = draftsByOrigin.get(origin);
    for (const issue of snapshot.issues) {
      if (drafts.has(issue.identifier)) drafts.set(issue.identifier, mergeDraft(drafts.get(issue.identifier), issue));
    }

    const wanted = isFirst ? state.view.issue : state.selected;
    const selected = keysOf(snapshot.issues).has(wanted) ? wanted : null;
    // The number of the cycles disappears with the last one, and nobody could switch its filter off.
    const filter = state.filter === 'cycle' && snapshot.stats.cycles === 0 ? null : state.filter;
    change({ snapshot, drafts, selected, filter, failure: null, mode: snapshot.issues.length ? 'board' : 'empty' });
    if (isFirst && selected) showDrawer();
    if (wanted === selected) return;
    notice.show(isFirst ? `주소에 있는 ${wanted} 이슈가 이 범위에 없습니다.` : `${wanted} 이슈가 이 범위에서 빠져 상세를 닫았습니다.`);
    writeAddress('replaceState');
    board.resize();
  }

  // -------------------------------------------------------------------------------------------
  // Selection
  // -------------------------------------------------------------------------------------------

  /** The board gets narrower when the drawer opens, so the card is brought back into view afterwards. */
  function showDrawer() {
    board.resize();
    board.reveal(state.selected);
    inspector.focus();
  }

  function select(key) {
    if (issueOf(key) === null) return;
    change({ selected: key });
    writeAddress('replaceState');
    showDrawer();
  }

  function closeDrawer() {
    const key = state.selected;
    change({ selected: null });
    writeAddress('replaceState');
    board.resize();
    board.focus(key);
  }

  /** Reads comments and attachments once for all issues, because it costs as much as the whole board. */
  async function loadExtras({ refresh = false } = {}) {
    const { view, extras } = state;
    if (view.demo || extras.loading || (extras.issues && !refresh)) return;
    change({ extras: { ...extras, loading: true, error: null } });
    const next = await api.snapshot(view, { include: ['comments', 'attachments'], refresh }).then(({ result, generatedAt }) => ({
      ...NO_EXTRAS,
      issues: new Map(result.issues.map((issue) => [issue.identifier, issue])),
      generatedAt: generatedAt ?? result.generatedAt,
    }), (error) => ({ ...NO_EXTRAS, error }));
    if (state.view === view) change({ extras: next });
  }

  // -------------------------------------------------------------------------------------------
  // Writes
  // -------------------------------------------------------------------------------------------

  /**
   * Sends one write, once. Anything but a refusal may have changed something, so the page reads
   * again; `reread` becomes true when that worked.
   */
  async function write(send) {
    change({ busy: true });
    sync.hold(true);
    const { result = null, error = null } = await send().then((value) => ({ result: value }), (cause) => ({ error: cause }));
    // Refused because another write is running. The end of that one sets the page free.
    if (error?.code === 'busy') return { result, error, reread: null };
    const reread = error?.outcome === 'rejected' ? null : sync.afterWrite({ retryAfter: error?.retryAfter });
    sync.hold(false);
    change({ busy: false });
    return { result, error, reread };
  }

  function showError(error, more = null) {
    const { title, detail } = describeError(error);
    notice.show(title, { isBad: true, details: [detail, more] });
  }

  /**
   * Reports a change of metadata or of a dependency. Without a clear answer it is enough to look
   * whether the change is there now, because both can be repeated without harm.
   */
  async function settle({ error, reread }, isDone, text) {
    if (error?.outcome === 'unknown') {
      notice.show('결과를 확인하지 못해 다시 읽는 중입니다.', { isBad: true });
      const isRead = await reread;
      if (!isRead || !isDone()) {
        showError(error, isRead ? '다시 읽어 보니 바뀌지 않았습니다. 다시 시도할 수 있습니다.' : '다시 읽지 못해 결과를 아직 모릅니다.');
        return { error };
      }
      notice.show(text, { details: ['응답은 받지 못했지만 다시 읽어 확인했습니다.'] });
      return { error: null };
    }
    if (error) showError(error);
    else notice.show(text);
    return { error };
  }

  async function saveMeta(key) {
    const { drafts } = state;
    const { form: sent } = drafts.get(key);
    const patch = metaPatch(issueOf(key), sent);
    if (Object.keys(patch).length === 0) return { error: null };
    const outcome = await write(() => api.patchMeta(key, { workspace: workspaceId(), meta: patch }));
    const issue = issueOf(key);
    if (outcome.result && issue && state.drafts === drafts) {
      // The answer holds what is stored now. What was typed since the request is still unsaved.
      issue.meta = outcome.result.meta;
      drafts.set(key, mergeDraft({ ...drafts.get(key), base: sent, conflicts: {} }, issue));
      change({});
    }
    return settle(outcome, () => issueOf(key) !== null && isStored(issueOf(key), patch), `${key}의 메타를 저장했습니다.`);
  }

  function hasDependency({ issue, kind, other }) {
    const { deps, dependents, related } = issueOf(issue) ?? {};
    return { 'blocked-by': deps?.hard, blocks: dependents?.hard, soft: deps?.soft, related }[kind]?.includes(other) ?? false;
  }

  async function addDependency(issue, { kind, other, force }) {
    const body = { workspace: workspaceId(), kind, other, ...(force ? { force } : {}) };
    const outcome = await write(() => api.addDependency(issue, body));
    return settle(outcome, () => hasDependency({ issue, kind, other }), `${issue}의 의존성에 ${other} 이슈를 추가했습니다.`);
  }

  async function removeDependency({ issue, kind, other }) {
    const outcome = await write(() => api.removeDependency(issue, { workspace: workspaceId(), kind, other }));
    return settle(outcome, () => !hasDependency({ issue, kind, other }), `${issue}의 의존성에서 ${other} 이슈를 제거했습니다.`);
  }

  /** A dialog explains its own errors, but it may have been closed while it waited for the answer. */
  function reportIfClosed(error) {
    if (!dialogs.isOpen()) showError(error, '입력한 내용은 그대로 있습니다. 창을 다시 열어 확인하세요.');
  }

  /**
   * Looks for the issue that a request without a clear answer may have created: a list, or null when
   * reading failed. The first look uses the read that follows every write, `refresh` asks for another.
   */
  function createdIssueFinder({ parent, title, workspace }, { view, snapshot }, reread) {
    const knownKeys = keysOf(snapshot.issues);
    const findIn = (issues) => createdSince(issues, title, knownKeys).map((issue) => ({ ...issue, workspaceId: workspace }));
    // Another scope may be open by now, and a project does not get the new issue.
    const isOnBoard = () => state.view === view && snapshot.scope.kind !== 'project';
    return async ({ refresh }) => {
      const isRead = await (refresh ? isOnBoard() && sync.refresh() : reread);
      if (isOnBoard()) return isRead ? findIn(state.snapshot.issues) : null;
      return api.snapshot({ parent, workspace }, { refresh }).then(({ result }) => findIn(result.issues), () => null);
    };
  }

  async function createIssue(body) {
    const before = { view: state.view, snapshot: state.snapshot };
    const { result, error, reread } = await write(() => api.createIssue(body));
    if (error && error.outcome !== 'partial') {
      reportIfClosed(error);
      return { error, confirm: createdIssueFinder(body, before, reread) };
    }

    const { identifier, url, warnings } = result ?? error.data.created;
    const link = { address: url, text: 'Linear에서 열기' };
    if (error) {
      const failed = error.data.failed.map(({ kind, other, code }) => `${kind} ${other} (${code})`);
      notice.show(`${identifier} 이슈를 만들었지만 일부 관계를 추가하지 못했습니다.`, {
        isBad: true, details: [...failed, '빠진 관계는 이슈를 열어 의존성에서 추가하세요.'], link,
      });
    } else notice.show(`${identifier} 이슈를 만들었습니다.`, { details: warnings, link });
    reread.then(() => { if (state.view === before.view) select(identifier); });
    return { error };
  }

  async function createRoadmap(body) {
    const knownKeys = keysOf(state.overview?.roadmaps ?? []);
    const { result, error } = await write(() => api.createRoadmap(body));
    if (error) {
      reportIfClosed(error);
      return {
        error,
        async confirm({ refresh }) {
          const problem = await loadOverview({ refresh });
          return problem ? null : createdSince(state.overview.roadmaps, body.title, knownKeys);
        },
      };
    }
    notice.show(`${result.identifier} 로드맵을 만들었습니다.`, { link: { address: result.url, text: 'Linear에서 열기' } });
    // The overview lacks the new roadmap. It goes last, because the list of roadmaps shows it until then.
    openScope({ parent: result.identifier, workspace: body.workspace });
    change({ overview: null });
    return { error };
  }

  // -------------------------------------------------------------------------------------------
  // Parts and events
  // -------------------------------------------------------------------------------------------

  const actions = {
    openScope, select, closeDrawer, loadExtras, saveMeta, addDependency, removeDependency, createIssue, createRoadmap,
    redraw: () => change({}),
    retry: () => open(state.view),
    toggleDemo: () => openScope({ ...state.view, demo: !state.view.demo, issue: null }),
    setFilter: (filter) => change({ filter: filter === state.filter ? null : filter }),
    /** An issue that is not on the board opens together with its roadmap. */
    openIssue({ identifier, parent, workspaceId: workspace }) {
      if (issueOf(identifier)) select(identifier);
      else openScope({ parent, workspace, issue: identifier });
    },
    newIssue: () => dialogs.openIssue(),
    newRoadmap() {
      if (!state.overview) loadOverview();
      dialogs.openRoadmap();
    },
    refresh() {
      if (state.mode === 'error') open(state.view);
      else if (state.mode === 'picker' || (state.mode === 'empty' && !state.snapshot)) pick({ refresh: true });
      else sync.refresh();
    },
    editMeta(key, form) {
      state.drafts.set(key, mergeDraft({ ...state.drafts.get(key), form }, issueOf(key)));
      change({});
    },
    resetMeta(key) {
      state.drafts.delete(key);
      change({});
    },
  };

  const notice = createNotice(element('notice'));
  const board = createBoard(element('board'), { onSelect: select, setTimer, clearTimer, performance: window.performance });
  const inspector = createInspector(element('drawer'), actions);
  const dialogs = createDialogs({ issue: element('create-issue'), roadmap: element('create-roadmap') }, actions);
  // The drawer comes before the board, which takes the width that is left.
  const parts = [
    createToolbar(element('toolbar'), actions), createSummary(element('summary'), actions), inspector, board,
    createMessage(element('message'), actions), dialogs,
  ];
  renderLegend(element('legend'));

  const showVisibility = () => sync.setVisible(document.visibilityState === 'visible');
  document.addEventListener('visibilitychange', showVisibility);
  document.addEventListener('keydown', (event) => {
    // A dialog handles its own keys. Its Escape arrives here first, while it is still open.
    if (event.isComposing || event.repeat || dialogs.isOpen()) return;
    if (event.key === 'Escape') {
      if (state.selected) closeDrawer();
      else if (state.filter) change({ filter: null });
    } else if (isRefreshKey(event) && !event.ctrlKey && !event.altKey && !event.metaKey && !isTyping(event)) actions.refresh();
  });
  for (const type of ACTIVITY) window.addEventListener(type, sync.noteActivity, { passive: true });
  window.addEventListener('popstate', () => {
    const view = parseView(location.search);
    const isOpen = isSameScope(view, state.view);
    if (isOpen && view.issue === openKey()) return;
    // Another card of the same board needs no new read, unless the board does not have it.
    if (isOpen && state.snapshot && (view.issue === null || issueOf(view.issue))) {
      dialogs.close();
      if (view.issue) select(view.issue);
      else closeDrawer();
    } else open(view);
  });
  new window.ResizeObserver(() => board.resize()).observe(element('board'));

  return {
    /** Shows what the address asks for. */
    start() {
      showVisibility();
      return open(parseView(location.search));
    },
    stop: sync.stop,
  };
}

if (globalThis.window === globalThis) {
  const { setTimeout, clearTimeout } = globalThis;
  createApp({
    window: globalThis,
    fetch: globalThis.fetch.bind(globalThis),
    clock: Date.now,
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (id) => clearTimeout(id),
  }).start();
}
