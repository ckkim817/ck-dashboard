// The page address and the request paths. A view is what the address says:
// `{ demo, parent, team, project, workspace, issue }`, with null for whatever is missing.

import { ISSUE_KEY_RE } from './text.mjs';

const SCOPE = ['parent', 'team', 'project', 'workspace'];

const keyOf = (value) => (ISSUE_KEY_RE.test(value ?? '') ? value.toUpperCase() : null);

/** Reads a query string. Unknown names and malformed keys are dropped, because the server refuses them. */
export function parseView(search) {
  const query = new URLSearchParams(search);
  const text = (name) => query.get(name)?.trim() || null;
  const parent = keyOf(text('parent'));
  return {
    demo: query.get('demo') === '1',
    parent,
    team: text('team'),
    project: parent ? null : text('project'),
    workspace: text('workspace'),
    issue: keyOf(text('issue')),
  };
}

const toQuery = (entries) => {
  const query = new URLSearchParams(entries.filter(([, value]) => value)).toString();
  return query === '' ? '' : `?${query}`;
};

/** The query string of a view, or an empty string. */
export const formatView = (view) => toQuery([
  ['demo', view.demo ? '1' : null], ...SCOPE.map((name) => [name, view[name]]), ['issue', view.issue],
]);

export const hasScope = (view) => Boolean(view.parent || view.team || view.project);

/** Whether two views read the same data. The open card does not matter. */
export const isSameScope = (a, b) => formatView({ ...a, issue: null }) === formatView({ ...b, issue: null });

export function snapshotPath(view, { include = [], refresh = false } = {}) {
  const scope = view.parent ? { ...view, project: null } : view;
  return `/api/snapshot${toQuery([
    ...SCOPE.map((name) => [name, scope[name]]), ['include', include.join(',')], ['refresh', refresh ? '1' : null],
  ])}`;
}
