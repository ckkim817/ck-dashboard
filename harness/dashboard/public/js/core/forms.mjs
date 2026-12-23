// What the forms hold and what they send. A form is a plain object: every value is text, except
// `tentative` (true or false) and lists of issue keys. Requests leave out whatever is empty.

import { ISSUE_KEY_RE, UNASSIGNED_LANE } from './text.mjs';

export const META_FIELDS = ['lane', 'phase', 'code', 'badge', 'domain', 'complexity', 'tentative', 'summary'];

const toText = (value) => String(value ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const clean = (value) => (typeof value === 'boolean' ? value : toText(value));
const isEmpty = (value) => value === '' || value === false || value === null || value === undefined
  || (typeof value === 'object' && Object.keys(value).length === 0);
const withoutEmpty = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => !isEmpty(value)));

// ---------------------------------------------------------------------------------------------
// Metadata of an existing issue
// ---------------------------------------------------------------------------------------------

/** The stored values, not the derived ones: an issue without a phase shows "automatic". */
export function metaForm({ meta }) {
  const form = Object.fromEntries(META_FIELDS.map((field) => [field, toText(meta[field])]));
  return {
    ...form,
    lane: form.lane === UNASSIGNED_LANE ? '' : form.lane,
    tentative: form.tentative.toLowerCase() === 'true',
  };
}

/** Metadata keys that the form does not edit. */
export const otherMeta = ({ meta }) => Object.entries(meta).filter(([key]) => !META_FIELDS.includes(key));

/** Only what differs from the issue. An emptied field is `null`, which deletes the key. */
export function metaPatch(issue, form) {
  const stored = metaForm(issue);
  return Object.fromEntries(META_FIELDS
    .filter((field) => clean(form[field]) !== clean(stored[field]))
    .map((field) => [field, isEmpty(clean(form[field])) ? null : clean(form[field])]));
}

/** Whether an issue already has the values of a patch. */
export const isStored = (issue, patch) => Object.entries(patch)
  .every(([field, value]) => clean(metaForm(issue)[field]) === (value ?? (field === 'tentative' ? false : '')));

/**
 * Brings unsaved input up to date with a new version of its issue: `{ base, form, conflicts }`.
 * Untouched fields follow the server. Touched ones stay as they are; when the server value changed
 * meanwhile, `conflicts` keeps the new value until the field is saved or set back. Nothing else is
 * corrected, because a space at the end of a field can be the start of the next word.
 */
export function mergeDraft(draft, issue) {
  const stored = metaForm(issue);
  if (!draft) return { base: stored, form: { ...stored }, conflicts: {} };
  const form = { ...draft.form };
  const conflicts = {};
  for (const field of META_FIELDS) {
    const [typed, before, after] = [form, draft.base, stored].map((values) => clean(values[field]));
    const moved = before !== after;
    if (typed === before) {
      if (moved) form[field] = stored[field];
    } else if (typed !== after && (moved || field in draft.conflicts)) conflicts[field] = stored[field];
  }
  return { base: stored, form, conflicts };
}

// ---------------------------------------------------------------------------------------------
// New issues and roadmaps: `{ body, errors: [{ field, message }] }`
// ---------------------------------------------------------------------------------------------

/** The Orca CLI takes the title as an argument, so it cannot look like an option. */
function checkTitle(title) {
  if (title === '') return [{ field: 'title', message: '제목을 입력하세요' }];
  return title.startsWith('-') ? [{ field: 'title', message: '제목은 -로 시작할 수 없습니다' }] : [];
}

const KEY_FIELDS = ['blockedBy', 'blocks', 'softDeps'];

function checkKeys(field, keys) {
  const wrong = keys.filter((key) => !ISSUE_KEY_RE.test(key));
  return wrong.length ? [{ field, message: `이슈 키 형식이 아닙니다: ${wrong.join(', ')}` }] : [];
}

export function issueRequest(form) {
  const title = toText(form.title);
  const keys = Object.fromEntries(KEY_FIELDS.map((field) => [
    field, [...new Set((form[field] ?? []).map((key) => toText(key).toUpperCase()).filter(Boolean))],
  ]));
  const both = keys.blockedBy.filter((key) => keys.blocks.includes(key));
  const errors = [
    ...(toText(form.parent) ? [] : [{ field: 'parent', message: '부모 로드맵을 고르세요' }]),
    ...checkTitle(title),
    ...KEY_FIELDS.flatMap((field) => checkKeys(field, keys[field])),
    ...(both.length ? [{ field: 'blocks', message: `먼저 끝나야 하는 이슈에도 있습니다: ${both.join(', ')}` }] : []),
  ];
  const meta = withoutEmpty({
    lane: toText(form.lane),
    code: toText(form.code),
    phase: form.tentative ? 'proposed' : toText(form.phase),
    complexity: toText(form.complexity),
    domain: toText(form.domain),
    tentative: form.tentative === true,
    summary: toText(form.summary),
  });
  return { body: withoutEmpty({ workspace: form.workspace, parent: toText(form.parent), title, meta, ...keys }), errors };
}

export function roadmapRequest(form) {
  const title = toText(form.title);
  const lanes = [...new Set(String(form.lanes ?? '').split(/\r?\n/).map((lane) => lane.trim()).filter(Boolean))];
  return {
    body: withoutEmpty({
      workspace: form.workspace,
      title,
      team: toText(form.team),
      lanes,
      summary: toText(form.summary),
      repo: toText(form.repo),
      overview: String(form.overview ?? '').trim(),
    }),
    errors: checkTitle(title),
  };
}

// ---------------------------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------------------------

/** The inputs a refused request is about: `data.errors` names metadata keys, `data.field` a body field. */
export function fieldErrors({ data, message }) {
  const named = Array.isArray(data?.errors)
    ? data.errors.map((error) => ({ field: String(error.key), message: String(error.message) }))
    : [];
  if (typeof data?.field === 'string') named.push({ field: data.field, message: String(message) });
  return named.map((error) => (error.field === 'soft_deps' ? { ...error, field: 'softDeps' } : error));
}

/**
 * What a create request without a clear answer may have left behind: entries with the same title
 * that were not there before it was sent.
 */
export const createdSince = (entries, title, knownKeys) => entries
  .filter((entry) => !knownKeys.has(entry.identifier) && toText(entry.title) === toText(title));
