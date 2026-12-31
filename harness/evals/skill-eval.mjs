#!/usr/bin/env node
// Does the new text of a rule or skill beat the old one? Both answer the same cases, one case per call, without tools.
//
// Usage: skill-eval.mjs --file <repo path> --old <file|none> --new <file> --cases <file.json>
//          [--effort medium] [--cap-usd 2] [--cap-calls 120] [--cap-s 300] [--parallel 8]
//          [--owner <YYYY-MM-DD>] [--cache <file>]
//
// Prints one record for records.json. Exit codes: 0 the text may go in, 1 it may not or the run stopped, 2 wrong input, no call made.
// Finished answers are kept, so a stopped run goes on where it was. --owner: the day the owner asked for every added sentence.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { MODEL, RESERVE, ask as askModel, authProblem, killAll } from './agents.mjs';
import { OWNER_BYTES, addedSentences, caseProblems, digest, isPastDay, isShorter, promptFor, readLabel } from './cases.mjs';
import { ACCEPTED, nextRuns, verdictOf } from './verdict.mjs';

/** Part of every cache key: raise it when the question or the reading of an answer changes. */
const PROTOCOL = 2;
const CALL_MS = 120_000;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const OPTIONS = {
  file: {}, old: {}, new: {}, cases: {}, owner: {},
  effort: { default: 'medium' }, parallel: { default: '8' },
  'cap-usd': { default: '2' }, 'cap-calls': { default: '120' }, 'cap-s': { default: '300' },
  cache: { default: path.join(os.homedir(), '.cache', 'skill-eval.jsonl') },
};

function refuse(problems) {
  console.error(problems.map((problem) => `skill-eval: ${problem}`).join('\n'));
  process.exit(2);
}
const attempt = (what, action) => { try { return action(); } catch (error) { return refuse([`${what}: ${error.message}`]); } };

function readInput() {
  const { values: o } = attempt('options', () => parseArgs({ options: Object.fromEntries(Object.entries(OPTIONS).map(([name, one]) => [name, { type: 'string', ...one }])) }));
  const problems = ['file', 'old', 'new', 'cases'].filter((name) => !o[name]).map((name) => `--${name} is missing`);
  const number = (name, max, { whole = false, min = 0 } = {}) => {
    const value = /^\d+(?:\.\d+)?$/.test(o[name]) ? Number(o[name]) : NaN;
    if (!(value >= min && value <= max) || (whole && !Number.isInteger(value))) problems.push(`--${name} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}`);
    return value;
  };
  const cap = { usd: number('cap-usd', 20), calls: number('cap-calls', 1000, { whole: true }), ms: number('cap-s', 3600) * 1000 };
  const parallel = number('parallel', 16, { whole: true, min: 1 });
  if (!EFFORTS.includes(o.effort)) problems.push(`--effort must be one of ${EFFORTS.join(', ')}`);
  if (o.owner !== undefined && !isPastDay(o.owner)) problems.push('--owner must be a past day, YYYY-MM-DD');
  if (problems.length > 0) refuse(problems);

  const read = (name) => attempt(`--${name}`, () => readFileSync(o[name], 'utf8'));
  const text = { old: o.old === 'none' ? '' : read('old'), new: read('new') };
  const raw = read('cases');
  const spec = attempt('--cases', () => JSON.parse(raw));
  const added = addedSentences(text.old, text.new);
  if (text.new.trim() === '') problems.push('the new text is empty');
  if (text.new === text.old) problems.push('the two texts are the same');
  if (o.owner && Buffer.byteLength(added.join('\n')) > OWNER_BYTES) problems.push(`--owner covers at most ${OWNER_BYTES} bytes of added sentences: add a case that the old text gets wrong`);
  problems.push(...caseProblems(spec, { old: text.old, now: text.new }));
  if (problems.length > 0) refuse(problems);
  return { o, cap, parallel, text, spec, added, casesDigest: digest(raw) };
}

const { o, cap, parallel, text, spec, added, casesDigest } = readInput();
const started = Date.now();
const spent = { usd: 0, calls: 0 };
let stopped = null;

const cwd = mkdtempSync(path.join(os.tmpdir(), 'issues-'));
process.on('exit', () => { killAll(); rmSync(cwd, { recursive: true, force: true }); });
for (const [signal, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) process.on(signal, () => process.exit(code));

const auth = await authProblem(cwd);
if (auth) refuse([auth]);

// One line per finished answer, { key, got }, and one per finished run, { series, attempt }.
const lines = existsSync(o.cache) ? readFileSync(o.cache, 'utf8').split('\n').flatMap((line) => { try { return [JSON.parse(line) ?? {}]; } catch { return []; } }) : [];
const answers = new Map(lines.filter(({ got }) => spec.labels.includes(got)).map(({ key, got }) => [key, got]));
const keep = (line) => { mkdirSync(path.dirname(o.cache), { recursive: true }); appendFileSync(o.cache, `${JSON.stringify(line)}\n`); };

const caseOf = new Map(spec.cases.map((one) => [one.id, one]));
const rows = spec.cases.map((one) => ({ id: one.id, guard: one.guard === true, old: [], new: [] }));

/** One call. Anything but one clean label stops the run: a guess would count an error as a wrong answer. */
async function ask({ id, arm, run, prompt, key }) {
  const timeoutMs = Math.max(1, Math.min(CALL_MS, cap.ms - (Date.now() - started)));
  const { error, text: answer, usd } = await askModel(prompt, { cwd, effort: o.effort, timeoutMs });
  spent.usd += usd ?? RESERVE;
  const got = error ? null : readLabel(answer, spec.labels);
  if (got === null) {
    stopped ??= `${id}, ${arm} text, answer ${run + 1}: ${error ?? `not one of the labels: ${JSON.stringify(answer.slice(0, 80))}`}`;
    return;
  }
  answers.set(key, got);
  keep({ key, got });
}

/** Why no further call may start. A running call counts with its whole reserve, so parallel calls cannot pass a limit together. */
function limitReached(flying) {
  if (Date.now() - started >= cap.ms) return `${cap.ms / 1000} s`;
  if (spent.calls >= cap.calls) return `${cap.calls} calls`;
  return spent.usd + (flying + 1) * RESERVE > cap.usd + 1e-9 ? `${cap.usd} usd` : null;
}

async function askAll(jobs) {
  const queue = [...jobs];
  const flying = new Set();
  while (queue.length > 0 || flying.size > 0) {
    while (queue.length > 0 && !stopped && flying.size < parallel && !limitReached(flying.size)) {
      spent.calls += 1;
      const call = ask(queue.shift()).finally(() => flying.delete(call));
      flying.add(call);
    }
    if (flying.size === 0) {
      stopped ??= `limit reached, ${limitReached(0)}`;
      return;
    }
    await Promise.race(flying);
  }
}

for (let next = nextRuns(rows); next.length > 0 && !stopped; next = nextRuns(rows)) {
  const jobs = next.map((one) => {
    const prompt = promptFor(spec, text[one.arm], caseOf.get(one.id));
    return { ...one, prompt, key: digest(JSON.stringify([PROTOCOL, MODEL, o.effort, one.run, prompt])) };
  });
  await askAll(jobs.filter(({ key }) => !answers.has(key)));
  if (!stopped) for (const { id, arm, key } of jobs) rows.find((row) => row.id === id)[arm].push(answers.get(key) === caseOf.get(id).expect);
}

const summary = `${spent.calls} calls, ${spent.usd.toFixed(2)} usd at API prices, ${Math.round((Date.now() - started) / 1000)} s`;

function report() {
  const bytes = { old: Buffer.byteLength(text.old), new: Buffer.byteLength(text.new) };
  const { result, better, worse, fixed, p } = verdictOf(rows, { shorter: isShorter(bytes, added), owner: Boolean(o.owner) });
  const now = digest(text.new);
  // The error rates in verdict.mjs hold for one try. So the record counts the tries against the same old text with the same
  // cases. Another text is one, and so is the same text with another model or effort.
  const series = digest(JSON.stringify([text.old, casesDigest]));
  const attempt = digest(JSON.stringify([now, MODEL, o.effort]));
  const tries = new Set(lines.filter((line) => line.series === series).map((line) => line.attempt));
  if (!tries.has(attempt)) keep({ series, attempt });
  const show = (list) => list.map(Number).join('');
  console.log(JSON.stringify({
    file: o.file, text: now, against: o.old === 'none' ? 'none' : digest(text.old), cases: casesDigest, model: MODEL, effort: o.effort, result, bytes,
    tried: tries.add(attempt).size, ...(result === 'owner' ? { owner: o.owner } : {}), ...(['shorter', 'owner'].includes(result) ? { added } : {}),
    runs: Object.fromEntries(rows.map((row) => [row.id, `${show(row.old)}/${show(row.new)}`])),
  }));
  const names = (list) => list.join(', ') || 'none';
  console.error(`${result}: better ${names(better)}; worse ${names(worse)}; proven ${names(fixed)}; p ${p.toPrecision(3)}; ${bytes.old} -> ${bytes.new} bytes; try ${tries.size} on these cases\n${summary}`);
  return ACCEPTED.includes(result) ? 0 : 1;
}

if (stopped) console.error(`stopped: ${stopped}\n${summary}. Finished answers are kept: the same command goes on from here.`);
process.exitCode = stopped ? 1 : report();
