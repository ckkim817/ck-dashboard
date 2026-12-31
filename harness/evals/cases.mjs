// Reads and checks a case file, builds the question and reads the answer. Pure.
//
// A case file: { labels, intro, lead, frame, outro, cases: [{ id, text, expect, source, guard? }] }.
// `lead` introduces the text under test. `source` says where the right answer comes from: an owner's decision, a rule
// that is not being changed, a past mistake. A `guard` is a case that may never get worse.
import { createHash } from 'node:crypto';

export const MIN = { cases: 16, guards: 6 };
/** Bytes of added sentences that the owner's word alone can carry in. More needs a case that the old text gets wrong. */
export const OWNER_BYTES = 600;
/** A case that repeats this many letters of an added sentence tests reading, not the rule. */
const SHARED = 30;

/** Short digest of a text, as it stands in the records. */
export const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Whether this is a real day, written YYYY-MM-DD, that has come. */
export const isPastDay = (day) => /^\d{4}-\d\d-\d\d$/.test(day) && Date.parse(day) <= Date.now() && new Date(day).toISOString().startsWith(day);

const plain = (text) => String(text).normalize('NFC').trim().replace(/^[*_`"'\s]+|[*_`"'.!\s]+$/g, '').toLowerCase();

/** The label an answer consists of, or null. A sentence that only mentions a label is no answer. */
export const readLabel = (text, labels) => labels.find((label) => plain(label) === plain(text)) ?? null;

/** Every line of a text, cut at the end of its sentences. */
export const sentencesOf = (text) => text.split('\n').flatMap((line) => line.split(/(?<=[.!?][*`)"]*)\s+/)).map((part) => part.trim()).filter(Boolean);

/** Sentences of `now` that `old` does not have. */
export function addedSentences(old, now) {
  const before = new Set(sentencesOf(old));
  return [...new Set(sentencesOf(now))].filter((sentence) => !before.has(sentence));
}

/** Whether a text got shorter and not only different: it shrank by at least the bytes of its new sentences. */
export const isShorter = (bytes, added) => bytes.new < bytes.old && bytes.old - bytes.new >= Buffer.byteLength(added.join('\n'));

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const letters = (text) => text.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
function sharesRun(a, b) {
  const [short, long] = [letters(a), letters(b)].sort((x, y) => x.length - y.length);
  for (let i = 0; i + SHARED <= short.length; i += 1) if (long.includes(short.slice(i, i + SHARED))) return true;
  return false;
}

const FIELDS = ['labels', 'intro', 'lead', 'frame', 'outro', 'cases'];
const CASE_FIELDS = ['id', 'text', 'expect', 'source', 'guard'];

function problemsOfCase(one, labels, added) {
  if (![one?.id, one?.text, one?.source].every(isText)) return ['needs "id", "text" and "source"'];
  return [
    !labels.includes(one.expect) && '"expect" is not one of the labels',
    one.guard !== undefined && one.guard !== true && '"guard" is true or left out',
    ...Object.keys(one).filter((key) => !CASE_FIELDS.includes(key)).map((key) => `unknown key "${key}"`),
    added.some((sentence) => sharesRun(one.text, sentence)) && 'repeats a sentence that the new text adds',
    added.some((sentence) => sharesRun(one.source, sentence)) && 'its source is the new text itself',
  ].filter(Boolean);
}

/** Everything that would make a result meaningless, as a list. `old` and `now` are the two texts, when known. */
export function caseProblems(spec, { old = '', now = '' } = {}) {
  if (!Array.isArray(spec?.cases) || !Array.isArray(spec.labels)) return ['needs "labels" and "cases"'];
  const { cases, labels } = spec;
  const added = addedSentences(old, now);
  const guards = cases.filter((one) => one?.guard === true).length;
  const twice = (key) => cases.map((one) => String(one?.[key]).trim()).filter((value, i, all) => all.indexOf(value) !== i);
  return [
    ...['intro', 'lead', 'frame', 'outro'].filter((key) => !isText(spec[key])).map((key) => `"${key}" is missing`),
    ...Object.keys(spec).filter((key) => !FIELDS.includes(key)).map((key) => `unknown key "${key}"`),
    (labels.length < 2 || !labels.every(isText) || labels.some((label) => plain(label) === '') || new Set(labels.map(plain)).size < labels.length) && 'labels must be two or more different words',
    cases.length < MIN.cases && `${cases.length} cases, at least ${MIN.cases} are needed`,
    guards < MIN.guards && `${guards} guards, at least ${MIN.guards} are needed`,
    ...labels.filter((label) => !cases.some((one) => one?.expect === label)).map((label) => `no case expects "${label}"`),
    ...['id', 'text'].flatMap((key) => twice(key).map((value) => `the same ${key} twice: ${value.slice(0, 40)}`)),
    ...cases.flatMap((one) => problemsOfCase(one, labels, added).map((problem) => `case ${one?.id ?? '?'}: ${problem}`)),
  ].filter(Boolean);
}

/** One question. The text under test is the only difference between the two arms. */
export function promptFor(spec, rules, one) {
  const shown = rules.trim() === '' ? '' : `\n${spec.lead}\n\n<기준>\n${rules.trim()}\n</기준>\n`;
  return `${spec.intro}\n${shown}\n${spec.frame}\n\n${one.text}\n\n${spec.outro}`;
}
