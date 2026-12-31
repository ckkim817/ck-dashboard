// Every text that instructs agents needs a record of skill-eval.mjs for exactly that text. The records of a file form a
// chain: each one was measured against the text of the one before, and the last one is the text in the repository.
// This finds a text that nobody measured and a record that does not add up. It cannot find a record somebody made up.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { instructionFiles, saidLines } from '../lib/agent-text.mjs';
import { MIN, OWNER_BYTES, caseProblems, digest, isPastDay, isShorter, sentencesOf } from './cases.mjs';
import { ACCEPTED, verdictOf } from './verdict.mjs';

/**
 * The texts from before this check as { file: [digest, bytes] }. Nobody measured them. They start the chain of their file, so
 * a line stays as long as its file: a new text gets a record. The test compares the list with the one the branch started from.
 */
export const UNMEASURED = {
  '.agents/skills/verify-ck-dashboard/SKILL.md': ['7a6256bdfd0bea06', 5778],
  'AGENTS.md': ['49015399d321e422', 2123],
  'harness/bot/SOUL.md': ['7ce2ec073d9aefca', 3980],
  'harness/skills/author-verify-skill/SKILL.md': ['079df12d5bdc3b4d', 2432],
  'harness/skills/evidence-review/SKILL.md': ['c3d52799f0a51176', 4460],
  'harness/skills/issue-worker-protocol/SKILL.md': ['df797f6bd46f6d60', 3543],
  'harness/skills/linear-roadmap-harness/SKILL.md': ['3bfd890f911ee812', 5992],
  'harness/skills/low-triage/SKILL.md': ['bb154e5c044c6343', 5887],
  'harness/skills/stacked-pr/SKILL.md': ['275dcd98b9c92a46', 2584],
  'harness/skills/worker-rules/SKILL.md': ['5fd8db27a26d0678', 4699],
  'web/AGENTS.md': ['331a2e9c957f287b', 1627],
};

/** Those of `files` whose line in `list` is not the one in `source`, an earlier version of this module. */
export function changedSince(source, files, list = UNMEASURED) {
  const before = new Map(Array.from(source.matchAll(/^  '(.+)': \['(.+)', (\d+)\],$/gm), ([, file, text, bytes]) => [file, `${text},${bytes}`]));
  return files.filter((file) => before.get(file) !== list[file]?.join());
}

/**
 * The commit of origin/main that this checkout started from: what is not in it is new. A clone without it (depth 1) could not tell
 * a made-up chain of records from the one on main, so that is an error. Two places get null, which means that no record counts as
 * new: an unpacked copy, which has no commits, and CI, whose checkout has a depth of 1. All other checks of the records run there.
 */
export function startOf(repo, inCI = Boolean(process.env.CI)) {
  // A git hook that runs the tests names its own repository in these variables.
  const env = { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined };
  const git = (...args) => spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' });
  const isCopy = !existsSync(path.join(repo, '.git')) || git('rev-parse', '--verify', '--quiet', 'HEAD').status === 1;
  if (isCopy) return null;
  const { status, stdout } = git('merge-base', 'origin/main', 'HEAD');
  if (status === 0) return stdout.trim();
  if (inCI) return null;
  throw new Error('no common commit with origin/main, so nobody can tell which records are new: git fetch --unshallow origin main:refs/remotes/origin/main (GitHub Actions: fetch-depth: 0)');
}

/** A text that is no better passes at most 1.6% of its tries (computed for 16 to 40 cases), so three stay below 5%. */
const MAX_TRIED = 3;
/** What a `facts` record may change: bytes in its pairs, the same number in the size of the text, and words more or less. */
const FACTS = { bytes: 200, words: 2 };

/** `harness/skills/low-triage/SKILL.md` -> `low-triage.json`, `web/AGENTS.md` -> `web-agents.json`. */
export const casesFor = (file) => (path.basename(file) === 'SKILL.md' ? `${path.basename(path.dirname(file))}.json` : `${file.replace(/\.md$/, '').replaceAll('/', '-').toLowerCase()}.json`);

const command = (file, old) => `node harness/evals/skill-eval.mjs --file ${file} --old ${old === 'none' ? old : `<(git show origin/main:${file})`} --new ${file} --cases harness/evals/cases/${casesFor(file)}`;

/** The rows of verdict.mjs from `runs`, or null when they do not fit the cases. */
function rowsOf(runs, cases) {
  if (Object.keys(runs ?? {}).length !== cases.length) return null;
  const rows = cases.map(({ id, guard }) => {
    const [, old, now] = /^([01]{1,9})\/([01]{1,9})$/.exec(runs[id]) ?? [];
    return old && { id, guard: guard === true, old: [...old].map((one) => one === '1'), new: [...now].map((one) => one === '1') };
  });
  return rows.every(Boolean) ? rows : null;
}

const isDigest = (value) => typeof value === 'string' && /^[0-9a-f]{16}$/.test(value);

/** `shorter` and `owner` rest on the list of new sentences. */
function addedProblems({ result, owner, added, bytes }, text) {
  const gone = added.filter((sentence) => text !== null && !text.includes(sentence)).map((sentence) => `not in the text: ${sentence.slice(0, 60)}`);
  if (result === 'shorter') return gone;
  const size = Buffer.byteLength(added.join('\n'));
  return [
    ...gone,
    !isPastDay(owner) && '"owner" needs the day',
    size > OWNER_BYTES && `the owner's word covers ${OWNER_BYTES} bytes, not ${size}`,
    bytes.new - bytes.old > size + added.length && 'the text grew by more than the sentences the owner asked for',
  ].filter(Boolean);
}

const undo = (changed, text) => changed.reduce((all, [from, to]) => all.replaceAll(to, () => from), text);
const words = (text) => text.split(/\s+/).length;

/**
 * `facts` is a typo or a changed path, command or name, without a run. `changed` is [[old, new], ...]: undone, it gives the old
 * text, and each sentence its old one, so no rule comes, goes or is struck out. One word can still turn a rule around, and no
 * check sees that: whoever reviews the pull request reads `changed`. `text` is null when it is gone.
 */
function factsProblems({ reason, changed, against, bytes }, text) {
  if (typeof reason !== 'string' || reason.trim() === '') return ['"facts" needs a reason'];
  const isPair = (pair) => pair?.length === 2 && pair.every((one) => typeof one === 'string' && one !== '') && pair[0] !== pair[1];
  if (!Array.isArray(changed) || changed.length === 0 || !changed.every(isPair)) return ['"facts" needs "changed": [[old, new], ...]'];
  const size = Math.max(Buffer.byteLength(changed.flat().join('')), Math.abs(bytes.new - bytes.old));
  if (size > FACTS.bytes) return [`"facts" covers ${FACTS.bytes} bytes, not ${size}`];
  if (text === null) return [];
  const old = undo(changed, text);
  if (digest(old) !== against) return ['undoing "changed" does not give the old text'];
  if (old === text) return ['"facts" changes nothing'];
  const more = words(text) - words(old);
  const same = (read) => isDeepStrictEqual(read(text).map((sentence) => undo(changed, sentence)), read(old));
  return [
    Math.abs(more) > FACTS.words && `"facts" covers ${FACTS.words} words more or less, not ${more}`,
    ![sentencesOf, (all) => sentencesOf(saidLines(all).join('\n'))].every(same) && '"facts" adds, removes and joins no sentence',
  ].filter(Boolean);
}

/** The cases of a run: those in the file `raw`, or those that an older run names. Nobody knows which of these were guards. */
function casesOf({ cases, runs }, text, raw) {
  const named = Object.keys(runs ?? {}).map((id) => ({ id }));
  if (text === null) return { cases: named, broken: isDigest(cases) && named.length >= MIN.cases ? [] : [`it needs the digest of its cases and ${MIN.cases} answers or more`] };
  if (raw === null) return { broken: ['its case file is gone'] };
  if (cases !== digest(raw)) return { broken: ['the cases are not the ones it was measured with: run it again'] };
  const spec = JSON.parse(raw);
  return { cases: spec.cases, broken: caseProblems(spec) };
}

/** What is wrong with the record of a run that let `text` in. The result is worked out again from the answers. */
function runProblems(record, text, raw) {
  const { result, bytes, added } = record;
  const { cases, broken } = casesOf(record, text, raw);
  if (broken.length > 0) return broken;
  const rows = rowsOf(record.runs, cases);
  if (!rows) return ['"runs" does not fit the cases'];
  const listed = Array.isArray(added);
  const real = verdictOf(rows, { shorter: listed && isShorter(bytes, added), owner: listed && record.owner !== undefined }).result;
  return [
    real !== result && `it says ${result}, its answers say ${real}`,
    !ACCEPTED.includes(real) && `${real} does not let a text in`,
    ['better', 'fixed'].includes(real) && !(Number.isInteger(record.tried) && record.tried >= 1 && record.tried <= MAX_TRIED) && `${record.tried} tries on these cases, the limit is ${MAX_TRIED}: write new cases`,
    ...(real === result && ['shorter', 'owner'].includes(real) ? addedProblems(record, text) : []),
  ].filter(Boolean);
}

/** A pull request adds to a file one run, against the text of main, and one `facts` for what was still wrong after it. */
const NEW_RECORDS = /^(?:run )?(?:facts )?$/;

/**
 * `records` is records.json, `merged` the one that the branch started from. A file that `unmeasured` does not list starts with
 * a record against `none`. What is new since `merged` is checked in full, and so is every record from the last run on: with
 * other cases, that run has to be repeated. The older ones have to be the same and are checked by themselves, without their
 * text and cases, which are gone. Fewer records than `merged` has are a revert: the text before the change was let in back then.
 */
export function recordProblems(repo, { records, unmeasured = UNMEASURED, merged = [] }) {
  const files = instructionFiles(repo);
  const gone = [...Object.keys(unmeasured), ...records.map(({ file }) => file)].filter((file) => !files.includes(file));
  return [...new Set(gone)].map((file) => `${file}: there is a record, but no such file`).concat(files.flatMap((file) => {
    let text = readFileSync(path.join(repo, file), 'utf8');
    const [chain, old] = [records, merged].map((list) => list.filter((record) => record.file === file));
    let [last, size] = unmeasured[file] ?? ['none', 0];
    for (const [i, { against, bytes, text: next }] of chain.entries()) {
      if (against !== last || bytes?.old !== size) return [`${file}: record ${i + 1} was not measured against the text before it (${last}, ${size} bytes)`];
      if (!isDigest(next) || !Number.isInteger(bytes.new) || bytes.new <= 0) return [`${file}: record ${i + 1} needs the digest and the size of its text`];
      [last, size] = [next, bytes.new];
    }
    if (last !== digest(text)) return [`${file}: nobody measured this text (${digest(text)}, ${Buffer.byteLength(text)} bytes, after ${last}, ${size} bytes). Run: ${command(file, last)}`];
    const lastRun = chain.findLastIndex(({ result }) => result !== 'facts');
    if (!old.slice(0, chain.length).every((record, i) => chain[i].text === record.text && (i >= lastRun || isDeepStrictEqual(chain[i], record)))) return [`${file}: a record that origin/main has was changed`];
    const added = chain.slice(old.length);
    if (!NEW_RECORDS.test(added.map(({ result }) => (result === 'facts' ? 'facts ' : 'run ')).join(''))) {
      return [`${file}: ${added.length} records are new since origin/main. Keep one run of the final text against the one there, and at most one "facts" after it`];
    }
    const cases = path.join(repo, 'harness/evals/cases', casesFor(file));
    const raw = existsSync(cases) ? readFileSync(cases, 'utf8') : null;
    for (const [i, record] of [...chain.entries()].toReversed()) {
      const isRun = record.result !== 'facts';
      const problems = isRun ? runProblems(record, text, raw) : factsProblems(record, text);
      if (text !== null && record.bytes.new !== Buffer.byteLength(text)) problems.unshift(`the text has ${Buffer.byteLength(text)} bytes, its record says ${record.bytes.new}`);
      if (problems.length > 0) return problems.map((problem) => `${file}: record ${i + 1}: ${problem}`);
      text = isRun || text === null ? null : undo(record.changed, text);
    }
    return [];
  }));
}
