// The board, and what is shown in its place while there is none. Cards are created once per snapshot:
// filters, paths and the selection only switch classes, and a new width only moves things.

import { routeEdges } from '../core/edges.mjs';
import { METRICS, layoutBoard } from '../core/layout.mjs';
import {
  FILTERS, cardLabel, columnName, cycleEdgeIds, edgeClasses, parentRoadmaps, reach, signalOf, variantOf,
} from '../core/model.mjs';
import { describeError, formatDateTime, formatTime } from '../core/text.mjs';
import { button, h, on, place, s } from './dom.mjs';

const HOVER_MS = 120;
const LONG_KEY = 14; // a longer key label takes a second line, which the summary gives up

// ---------------------------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------------------------

function renderCard(issue) {
  const { ac, keyLabel } = issue;
  const signal = signalOf(issue);
  const classes = ['card', `card-${variantOf(issue)}`];
  if (issue.inCycle) classes.push('is-cycle');
  if (keyLabel.length > LONG_KEY) classes.push('has-long-key');
  return h('button', { type: 'button', class: classes.join(' '), 'data-key': issue.identifier, 'aria-label': cardLabel(issue) },
    h('span', { class: 'card-top' }, h('span', { class: 'card-key' }, keyLabel), h('span', { class: 'badge' }, issue.badge)),
    h('span', { class: 'card-title' }, issue.title),
    h('span', { class: 'card-summary' }, issue.summary),
    h('span', { class: 'card-foot' },
      ac.total ? h('progress', { max: ac.total, value: ac.checked, 'aria-hidden': true }) : null,
      h('span', { class: 'card-ac' }, ac.total ? `${ac.checked}/${ac.total}` : 'AC 없음'),
      h('span', { class: 'card-signals' },
        issue.inFlight ? h('span', { class: 'signal signal-live' }, h('span', { class: 'live-dot' }), '실행 중') : null,
        signal ? h('span', { class: `signal signal-${signal.kind}` }, signal.text) : null,
        h('span', { class: 'signal signal-unsaved' }, '저장 안 됨'))));
}

function renderLine({ id, edge, d, head, dot }, cycleIds) {
  return s('g', { class: edgeClasses(edge, cycleIds), 'data-edge': id },
    s('path', { class: 'edge-line', d }),
    cycleIds.has(id) ? s('path', { class: 'edge-core', d }) : null,
    head ? s('path', { class: 'edge-head', d: head }) : null,
    dot ? s('circle', { class: 'edge-dot', cx: dot[0], cy: dot[1], r: 3.5 }) : null);
}

const renderLane = ({ name, index, issues }) => h('div', { class: index % 2 ? 'lane lane-alt' : 'lane' },
  h('span', { class: 'lane-name' }, name),
  issues.length ? null : h('span', { class: 'lane-hint' }, '이슈 없음'));

// ---------------------------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------------------------

export function createBoard(root, { onSelect, setTimer, clearTimer, performance }) {
  let snapshot = null;
  let parts = null; // the elements that depend on the layout
  let cards = new Map();
  let lines = new Map();
  let width = 0;
  let marks = { selected: null, filter: null, unsaved: new Set() };
  let pointed = null;
  let focused = null;
  let hoverTimer = null;

  function create() {
    const issues = new Map(snapshot.issues.map((issue) => [issue.identifier, issue]));
    cards = new Map(snapshot.dag.order.map((key) => {
      const card = on(renderCard(issues.get(key)), 'click', () => onSelect(key));
      on(card, 'mouseenter', () => point(key));
      on(card, 'mouseleave', () => point(null));
      on(card, 'focus', () => { focused = key; mark(); });
      on(card, 'blur', () => { focused = null; mark(); });
      return [key, card];
    }));
    parts = {
      canvas: h('div', { class: 'canvas' }),
      columns: Array.from({ length: snapshot.dag.columns }, (_, col) => (
        h('span', { class: 'column-name' }, columnName(col, snapshot.dag.tentativeCol)))),
      columnRow: h('div', { class: 'columns' }),
      lanes: snapshot.lanes.map(renderLane),
      lines: s('svg', { class: 'edges', 'aria-hidden': true }),
    };
    parts.columnRow.append(...parts.columns);
    parts.canvas.append(parts.columnRow, ...parts.lanes, parts.lines, ...cards.values());
  }

  function arrange() {
    width = root.clientWidth;
    const layout = layoutBoard(snapshot, { viewportWidth: width });
    const cycleIds = cycleEdgeIds(snapshot);
    place(parts.canvas, { w: layout.width, h: layout.height });
    place(parts.columnRow, { w: layout.width, h: METRICS.headerH });
    parts.columns.forEach((column, col) => place(column, { x: layout.colX[col], w: METRICS.cardW }));
    parts.lanes.forEach((lane, index) => place(lane, { y: layout.lanes[index].y, w: layout.width, h: layout.lanes[index].height }));
    for (const [key, card] of cards) place(card, layout.cards.get(key));
    parts.lines.setAttribute('width', layout.width);
    parts.lines.setAttribute('height', layout.height);
    lines = new Map(routeEdges(layout, snapshot.edges).map((route) => [route.id, renderLine(route, cycleIds)]));
    parts.lines.replaceChildren(...lines.values());
  }

  function mark() {
    if (snapshot === null) return; // the focused card still reports its blur while the board is removed
    const { selected, filter, unsaved } = marks;
    const matches = FILTERS.get(filter);
    // Pointing at a card is the most recent wish, then the filter, then the open card.
    const start = pointed ?? focused ?? (matches ? null : selected);
    const path = cards.has(start) ? reach(snapshot.edges, start) : null;
    root.classList.toggle('has-path', path !== null);
    root.classList.toggle('has-filter', path === null && matches !== undefined);
    for (const issue of snapshot.issues) {
      const key = issue.identifier;
      const { classList } = cards.get(key);
      classList.toggle('is-path', path?.nodes.has(key) ?? false);
      classList.toggle('is-match', matches?.(issue) ?? false);
      classList.toggle('is-selected', key === selected);
      classList.toggle('is-unsaved', unsaved.has(key));
    }
    for (const [id, line] of lines) line.classList.toggle('is-path', path?.edges.has(id) ?? false);
  }

  function point(key) {
    clearTimer(hoverTimer);
    // The same delay for leaving, so that the board does not flash between two cards.
    hoverTimer = setTimer(() => { pointed = key; mark(); }, HOVER_MS);
  }

  function draw(next) {
    const start = performance.now();
    const active = [...cards].find(([, card]) => card === document.activeElement)?.[0];
    clearTimer(hoverTimer);
    [snapshot, pointed, focused] = [next, null, null];
    create();
    arrange();
    root.replaceChildren(parts.canvas);
    cards.get(active)?.focus({ preventScroll: true });
    performance.clearMeasures('board');
    performance.measure('board', { start });
  }

  return {
    update(state) {
      root.hidden = state.snapshot === null;
      marks = state;
      if (state.snapshot === null) {
        clearTimer(hoverTimer);
        [snapshot, cards, lines, pointed, focused] = [null, new Map(), new Map(), null, null];
        root.replaceChildren();
        return;
      }
      if (state.snapshot !== snapshot) draw(state.snapshot);
      mark();
    },

    /** Moves everything to its place for the current width. Does nothing when the width is the same. */
    resize() {
      if (snapshot === null || root.clientWidth === width) return;
      arrange();
      mark();
    },

    reveal: (key) => cards.get(key)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    focus: (key) => cards.get(key)?.focus({ preventScroll: true }),
  };
}

// ---------------------------------------------------------------------------------------------
// Instead of the board
// ---------------------------------------------------------------------------------------------

const renderRoadmap = (roadmap, open) => h('li', null, button({ class: 'roadmap' }, [
  h('span', { class: 'roadmap-title' }, h('span', { class: 'key' }, roadmap.identifier), roadmap.title),
  h('span', { class: 'roadmap-summary' }, roadmap.summary),
  h('span', { class: 'roadmap-facts' },
    h('progress', { max: 100, value: roadmap.progressPercent, 'aria-hidden': true }),
    `${roadmap.progressPercent}%`,
    h('span', null, `완료 ${roadmap.counts.done}/${roadmap.counts.total}`),
    roadmap.updatedAt ? h('span', null, `${formatDateTime(roadmap.updatedAt)} 수정`) : null),
], () => open({ parent: roadmap.identifier, workspace: roadmap.workspaceId })));

/** Loading, a failed first read, the choice of a roadmap, and "nothing here yet". */
export function createMessage(root, actions) {
  const offers = {
    retry: () => button({ class: 'button button-primary' }, '다시 시도', actions.retry),
    demo: () => button({ class: 'button' }, '샘플로 보기', actions.toggleDemo),
    issue: () => button({ class: 'button button-primary' }, '새 이슈', actions.newIssue),
    roadmap: () => button({ class: 'button button-primary' }, '새 로드맵', actions.newRoadmap),
  };

  function contentOf({ mode, failure, overview, snapshot, retryAt }) {
    const error = failure && describeError(failure);
    if (mode === 'loading') return { title: '로드맵을 읽는 중입니다', body: [h('progress', { 'aria-label': '읽는 중' })] };
    if (mode === 'picker') {
      return {
        title: error?.title ?? '볼 로드맵을 고르세요',
        detail: error?.detail,
        body: [h('ul', { class: 'roadmaps' }, overview.roadmaps.map((roadmap) => renderRoadmap(roadmap, actions.openScope)))],
      };
    }
    if (mode === 'error') {
      const ways = error.actions.filter((action) => action in offers);
      return retryAt
        ? { title: error.title, hint: `${formatTime(retryAt)} 뒤에 다시 읽습니다.`, detail: error.detail }
        : { title: error.title, hint: error.hint, detail: error.detail, offers: ways.length ? ways : ['retry'] };
    }
    if (snapshot === null) return { title: '아직 로드맵이 없습니다', offers: ['roadmap', 'demo'] };
    const title = '아직 이슈가 없습니다';
    return parentRoadmaps(snapshot).length
      ? { title, offers: ['issue'] }
      : { title, hint: '이 범위에는 이슈를 넣을 로드맵이 없습니다.', offers: ['roadmap'] };
  }

  let shown = [];
  return {
    update({ mode, failure, overview, snapshot, status }) {
      root.hidden = mode === 'board';
      const retryAt = mode === 'error' ? status?.retryAt : null;
      const inputs = [
        mode, failure && `${failure.code} ${failure.message}`, mode === 'picker' ? overview : null,
        mode === 'empty' && snapshot && parentRoadmaps(snapshot).length > 0, retryAt,
      ];
      if (inputs.every((input, index) => input === shown[index])) return;
      shown = inputs;
      if (mode === 'board') {
        root.replaceChildren();
        return;
      }
      const { title, hint, detail, body = [], offers: names = [] } = contentOf({ mode, failure, overview, snapshot, retryAt });
      root.replaceChildren(h('div', { class: 'message-box', role: mode === 'error' ? 'alert' : null },
        h('h2', null, title),
        hint ? h('p', null, hint) : null,
        detail ? h('p', { class: 'detail' }, detail) : null,
        ...body,
        names.length ? h('div', { class: 'buttons' }, names.map((name) => offers[name]())) : null));
    },
  };
}
