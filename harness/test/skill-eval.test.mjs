// The paired skill eval: its statistics, its case files and the runner itself. The `claude` on PATH is a fake,
// so no test here calls a model.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { addedSentences, caseProblems, promptFor, readLabel } from '../evals/cases.mjs';
import { ALPHA, compare, nextRuns, runsForFixed, signTest, verdictOf } from '../evals/verdict.mjs';
import { callsOf, installFakeAgents } from '../test-support/fake-agent.mjs';

const EVALS = path.join(import.meta.dirname, '..', 'evals');
const ids = Array.from({ length: 16 }, (_, i) => `C${i + 1}`);
const spec = (edit = {}) => ({
  labels: ['YES', 'NO'], intro: 'You work on a task.', lead: 'These are the rules you loaded:', frame: 'Answer the question.', outro: 'One word: YES or NO.',
  cases: ids.map((id, i) => ({ id, text: `[${id}] question number ${i}`, expect: i % 2 ? 'NO' : 'YES', source: 'a rule that stays', ...(i >= 10 ? { guard: true } : {}) })),
  ...edit,
});
const OLD = 'Old rule.\n';
const NEW = 'Old rule.\nNEWMARK a better rule.\n';

function setUp(t, { answers = {}, cases = spec(), old = OLD, now = NEW, auth } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'skill-eval-test-'));
  const started = [];
  // After a failed test a runner may still be at work, and would write into the folder again.
  t.after(async () => {
    for (const { child } of started) child.kill();
    await Promise.all(started.map(({ done }) => done));
    rmSync(dir, { recursive: true, force: true });
  });
  const truth = Object.fromEntries(spec().cases.map(({ id, expect }) => [id, [expect]]));
  const plan = { newMark: 'NEWMARK', answers: { old: { ...truth, ...answers.old }, new: { ...truth, ...answers.new } }, auth };
  const files = { old, new: now, cases: JSON.stringify(cases) };
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  mkdirSync(path.join(dir, 'tmp'));
  return { dir, started, bin: installFakeAgents(path.join(dir, 'bin'), plan) };
}

function start({ dir, bin, started }, extra = []) {
  const args = ['--file', 'rules.md', '--old', path.join(dir, 'old'), '--new', path.join(dir, 'new'), '--cases', path.join(dir, 'cases'), '--cache', path.join(dir, 'cache', 'answers.jsonl'), ...extra];
  const child = spawn(process.execPath, [path.join(EVALS, 'skill-eval.mjs'), ...args], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: path.join(dir, 'tmp'), SECRET_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', ORCA_TERMINAL: 'y' } });
  const out = { stdout: '', stderr: '' };
  for (const name of ['stdout', 'stderr']) child[name].on('data', (chunk) => { out[name] += chunk; });
  const done = new Promise((resolve) => { child.on('close', (code) => resolve({ code, ...out, record: out.stdout ? JSON.parse(out.stdout) : null })); });
  started.push({ child, done });
  return { child, done };
}
const run = (setup, extra) => start(setup, extra).done;
const flip = (label) => (label === 'YES' ? 'NO' : 'YES');
const wrong = (id) => flip(spec().cases.find((one) => one.id === id).expect);
const correct = (id) => flip(wrong(id));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** A killed process needs a moment to go. */
async function gone(pid) {
  for (let i = 0; i < 100 && alive(pid); i += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
  return !alive(pid);
}

// --- statistics -------------------------------------------------------------------------------

test('the sign test is exact, never 0 and never NaN', () => {
  const choose = (n, k) => { let r = 1n; for (let i = 0n; i < BigInt(k); i += 1n) r = (r * (BigInt(n) - i)) / (i + 1n); return r; };
  for (let n = 0; n <= 40; n += 1) {
    for (let better = 0; better <= n; better += 1) {
      let ways = 0n;
      for (let k = better; k <= n; k += 1) ways += choose(n, k);
      assert.ok(Math.abs(signTest(better, n - better) - Number(ways) / 2 ** n) < 1e-12, `${better} of ${n}`);
    }
  }
  assert.ok(Math.abs(signTest(515, 515) - 0.5124275649682872) < 1e-12);
  assert.ok(signTest(1025, 0) > 0 && signTest(5000, 0) > 0);
  for (const bad of [[-1, 0], [1.5, 0], [null, 0], [NaN, 1], ['5', 0]]) assert.throws(() => signTest(...bad), RangeError);
  const passes = (better, worse) => signTest(better, worse) <= ALPHA.better;
  assert.deepEqual([[4, 0], [5, 0], [7, 1], [8, 1], [9, 2], [10, 2]].map(([b, w]) => passes(b, w)), [false, true, false, true, false, true]);
  for (const n of [16, 18, 19, 40, 73, 74]) assert.ok(n / 4 ** runsForFixed(n) <= ALPHA.fixed && n / 4 ** (runsForFixed(n) - 1) > ALPHA.fixed, `${n} cases`);
  assert.ok(ALPHA.better + ALPHA.fixed <= 0.05 + 1e-12);
});

/** Runs the runner's own rule with answers from `ask(arm, i, run)`. */
function play(n, ask, options, guards = []) {
  const rows = Array.from({ length: n }, (_, id) => ({ id, guard: guards.includes(id), old: [], new: [] }));
  const asked = { old: 0, new: 0 };
  for (let next = nextRuns(rows); next.length > 0; next = nextRuns(rows)) {
    for (const { id, arm, run: count } of next) { asked[arm] += 1; rows[id][arm].push(ask(arm, id, count)); }
  }
  return { ...verdictOf(rows, options), asked, rows };
}

test('both texts are always asked the same number of times', () => {
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let round = 0; round < 300; round += 1) {
    const { asked, rows } = play(16, () => random() < 0.6);
    assert.equal(asked.old, asked.new);
    for (const row of rows) assert.equal(row.old.length, row.new.length);
  }
});

test('a text that is no better passes in fewer than 5 of 100 evals', () => {
  let seed = 11;
  const random = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const rounds = 4000;
  for (const [old, now] of [[0.5, 0.5], [0.7, 0.7], [0.8, 0.8], [0.75, 0.7], [0.95, 0.95]]) {
    let passed = 0;
    for (let round = 0; round < rounds; round += 1) if (['better', 'fixed'].includes(play(16, (arm) => random() < (arm === 'old' ? old : now)).result)) passed += 1;
    assert.ok(passed / rounds < 0.03, `${old} to ${now}: ${passed} of ${rounds}`);
  }
});

test('each result has its own condition', () => {
  const table = (oldWrong, newWrong) => (arm, i) => !(arm === 'old' ? oldWrong : newWrong).includes(i);
  assert.equal(play(16, table([0, 1, 2, 3, 4], [])).result, 'better');
  assert.deepEqual([play(16, table([0], [])).result, play(16, table([0], [])).rows[0].old.length], ['fixed', 5]);
  assert.equal(play(16, table([0, 1, 2, 3, 4, 5, 6, 7], [9])).result, 'better', '8 better, 1 worse');
  assert.equal(play(16, table([0, 1, 2, 3, 4, 5, 6, 7], [9]), {}, [9]).result, 'worse', 'the one that got worse is a guard');
  assert.equal(play(16, table([0], [9])).result, 'worse');
  assert.equal(play(16, table([], [])).result, 'no effect');
  assert.equal(play(16, table([], []), { shorter: true }).result, 'shorter');
  assert.equal(play(16, table([], []), { owner: true }).result, 'owner');
  assert.equal(play(16, table([], [9]), { shorter: true, owner: true }).result, 'worse');
  assert.equal(play(16, (arm, i, count) => !(i === 0 && (arm === 'old' || count === 4))).result, 'no effect', 'the new text slips once in five');
  assert.equal(play(16, (arm, i, count) => !(i === 0 && arm === 'new' && count === 0)).result, 'no effect', 'one unlucky first answer is outvoted');
  assert.equal(play(16, (arm, i, count) => !(i < 5 && (count === 0 || arm === 'old'))).result, 'no effect', 'both wrong at first: nobody gets a second chance');
  assert.equal(play(16, (arm, i, count) => !(i < 5 && (count > 0 || arm === 'old'))).result, 'no effect', 'five lucky first answers are outvoted');
  assert.equal(verdictOf([], { shorter: true }).result, 'stopped');
  assert.deepEqual(compare([{ id: 'a', old: [false], new: [true] }]), { better: ['a'], worse: [], p: 0.5 });
});

// --- answers and case files -------------------------------------------------------------------

test('an answer is one label and nothing else', () => {
  const read = (text, labels = ['YES', 'NO']) => readLabel(text, labels);
  assert.deepEqual(['YES', ' yes\n', '**No**', '`NO`.', '"yes"'].map((text) => read(text)), ['YES', 'YES', 'NO', 'NO', 'YES']);
  for (const text of ['정답은 NO입니다. YES가 아닙니다.', 'YES NO', 'YES, because it helps', 'NOT', 'yesterday', '', 'YES\nNO']) assert.equal(read(text), null, text);
  assert.deepEqual([read('통과', ['통과', '실패']), read('실패.', ['통과', '실패']), read('c++', ['c++', 'js']), read('불통과', ['통과', '실패'])], ['통과', '실패', 'c++', null]);
  assert.equal(readLabel('통과'.normalize('NFD'), ['통과', '실패']), '통과');
});

test('a case file that proves nothing is refused', () => {
  const problems = (edit, texts) => caseProblems(edit === null ? null : { ...spec(), ...edit }, texts);
  const cases = (edit) => ({ cases: spec().cases.map(edit) });
  assert.deepEqual(problems({}, { old: OLD, now: NEW }), []);
  for (const [name, edit] of Object.entries({
    'no cases': { cases: [] }, '15 cases': { cases: spec().cases.slice(1) }, '5 guards': cases((one, i) => (i === 15 ? { ...one, guard: undefined } : one)),
    'an unknown label': cases((one, i) => (i ? one : { ...one, expect: 'MAYBE' })), 'no source': cases((one, i) => (i ? one : { ...one, source: ' ' })),
    'the same id twice': cases((one, i) => (i === 1 ? { ...one, id: 'C1' } : one)), 'the same question twice': cases((one, i) => (i === 1 ? { ...one, text: spec().cases[0].text } : one)),
    'tools switched on': { tools: 'Bash' }, 'a list of allowed tools': { allow: ['Bash(ls)'] }, 'tools in a case': cases((one, i) => (i ? one : { ...one, tools: 'Bash' })),
    'one label': { labels: ['YES'] }, 'two labels that read the same': { labels: ['YES', 'yes.'] }, 'only one label is ever right': cases((one) => ({ ...one, expect: 'YES' })), 'no lead': { lead: '' },
  })) assert.ok(problems(edit).length > 0, name);
  assert.ok(problems(null).length > 0);
  const added = 'Read the current help text and the official documentation before you reject a tool.';
  const texts = { old: OLD, now: `${OLD}${added}\n` };
  assert.match(problems(cases((one, i) => (i ? one : { ...one, text: `[C1] The rule says: ${added} Do you follow it?` })), texts)[0], /repeats a sentence/);
  assert.match(problems(cases((one, i) => (i ? one : { ...one, source: added })), texts)[0], /source is the new text/);
  assert.deepEqual(addedSentences('a. b.\nc', 'a. x. b.\nc\nd'), ['x.', 'd']);
  const [one] = spec().cases;
  assert.equal(promptFor(spec(), '', one).includes('<기준>'), false);
  assert.ok(promptFor(spec(), OLD, one).includes(`${spec().lead}\n\n<기준>\nOld rule.\n</기준>`));
});

// --- the runner -------------------------------------------------------------------------------

test('the runner reports a repaired case, and a second run asks nothing', async (t) => {
  const setup = setUp(t, { answers: { old: { C1: [wrong('C1')] } } });
  const { code, record } = await run(setup);
  assert.deepEqual([code, record.result, record.runs.C1, record.runs.C2, record.tried], [0, 'fixed', '00000/11111', '1/1', 1]);
  assert.equal(callsOf(setup.bin).length, 32 + 8);
  const again = await run(setup);
  assert.deepEqual([again.code, again.record, callsOf(setup.bin).length], [0, record, 40]);
  writeFileSync(path.join(setup.dir, 'new'), `${NEW}More.\n`);
  assert.equal((await run(setup)).record.tried, 2, 'a second text');
  assert.equal((await run(setup, ['--effort', 'high'])).record.tried, 3, 'the same text at another effort');
});

test('an error, an unclear answer or a tool call stops the run and is not kept', async (t) => {
  const faults = {
    'an API error with exit 0': { api: true, text: 'YES' }, 'an API error with exit 1': { api: true, exit: 1 }, 'exit 1 with an answer': { exit: 1, text: 'YES' }, 'no result event': { silent: true },
    'no JSON': { garbage: true }, 'a denied tool': { denied: 'Bash' }, 'a tool call': { tool: 'Read' }, 'a call that costs more than its reserve': { usd: 0.11 }, 'an API key': { key: 'ANTHROPIC_API_KEY' }, 'billed extra usage': { overage: true }, 'a loaded tool': { loaded: 'Bash' }, 'a loaded skill': { skill: 'worker-rules' }, 'a sentence': { text: '정답은 NO입니다. YES가 아닙니다.' },
  };
  await Promise.all(Object.entries(faults).map(async ([name, fault]) => {
    const setup = setUp(t, { answers: { old: Object.fromEntries(['C1', 'C3', 'C5', 'C7', 'C9'].map((id) => [id, [fault]])) } });
    const { code, stdout, stderr } = await run(setup);
    assert.deepEqual([code, stdout], [1, ''], `${name}: ${stderr}`);
    assert.match(stderr, /^stopped: C\d, old text, answer 1: /, name);
    const kept = readFileSync(path.join(setup.dir, 'cache', 'answers.jsonl'), 'utf8').trim().split('\n').length;
    assert.ok(kept < callsOf(setup.bin).length, `${name}: the failed call left no answer`);
  }));
});

test('no call can use a tool, and the child sees no session variable', async (t) => {
  const setup = setUp(t);
  await run(setup);
  const calls = callsOf(setup.bin);
  assert.equal(calls.length, 32);
  for (const { args, env, cwd } of calls) {
    assert.equal(args[args.indexOf('--tools') + 1], '');
    for (const flag of ['--safe-mode', '--strict-mcp-config', '--disable-slash-commands']) assert.ok(args.includes(flag), flag);
    assert.equal(args.includes('--bare'), false, 'it never reads the login of a subscription');
    assert.deepEqual(env.filter((name) => /SECRET|ORCA|ANTHROPIC/.test(name)), []);
    assert.equal(/eval|test/i.test(path.basename(cwd)), false, 'the folder name does not give the eval away');
  }
  assert.deepEqual(readdirSync(path.join(setup.dir, 'tmp')), [], 'the work folder is gone');
});

test('the limits hold, also for calls that run side by side or report no cost', async (t) => {
  const costing = (usd) => Object.fromEntries(ids.map((id) => [id, [{ text: correct(id), usd }]]));
  const all = (usd) => ({ old: costing(usd), new: costing(usd) });
  const [none, cheap, unknown, few] = await Promise.all([
    [setUp(t), ['--cap-usd', '0']], [setUp(t, { answers: all(0.09) }), ['--cap-usd', '1', '--parallel', '16']], [setUp(t, { answers: all(null) }), ['--cap-usd', '1', '--parallel', '16']],
    [setUp(t), ['--cap-calls', '7', '--parallel', '16']],
  ].map(async ([setup, extra]) => ({ ...await run(setup, extra), calls: callsOf(setup.bin) })));
  assert.deepEqual([none.code, none.calls.length, none.stdout], [1, 0, '']);
  assert.match(none.stderr, /limit reached, 0 usd/);
  assert.deepEqual([cheap.code, cheap.calls.length], [1, 11], '11 calls for 0.99, a twelfth could pass 1');
  assert.deepEqual([unknown.code, unknown.calls.length], [1, 10], 'a call without a cost counts as its whole reserve');
  assert.deepEqual([few.code, few.calls.length], [1, 7]);
});

test('the time limit ends a call that hangs, with everything it started', async (t) => {
  const setup = setUp(t, { answers: { new: { C1: [{ hang: true }] } } });
  const from = Date.now();
  const { code, stderr } = await run(setup, ['--cap-s', '2']);
  assert.deepEqual([code, /time limit|limit reached, 2 s/.test(stderr)], [1, true], stderr);
  assert.ok(Date.now() - from < 10_000);
  for (const { pid } of callsOf(setup.bin)) assert.ok(await gone(pid) && await gone(-pid), 'no process is left');
});

test('a signal ends the calls and removes the work folder', async (t) => {
  const setup = setUp(t, { answers: { new: Object.fromEntries(ids.map((id) => [id, [{ hang: true }]])) } });
  const { child, done } = start(setup);
  while (callsOf(setup.bin).filter(({ arm }) => arm === 'new').length < 3) await new Promise((resolve) => { setTimeout(resolve, 20); });
  child.kill('SIGTERM');
  assert.equal((await done).code, 143);
  for (const { pid } of callsOf(setup.bin)) assert.ok(await gone(-pid));
  assert.deepEqual(readdirSync(path.join(setup.dir, 'tmp')), []);
});

test('wrong input is exit 2 and calls nothing', async (t) => {
  const setup = setUp(t);
  for (const extra of [['--cap-usd', 'abc'], ['--cap-usd', '-1'], ['--cap-usd', 'Infinity'], ['--parallel', '0'], ['--parallel', '2.5'], ['--cap-s', ''], ['--vendor', 'claude'], ['--effort', 'turbo'],
    ['--owner', '2026-12-26 fake'], ['--owner', '2026-02-30'], ['--owner', '2999-01-01'], ['--tools', 'Bash'], ['--old', '/nowhere'], ['--new', path.join(setup.dir, 'old')]]) {
    const { code, stdout, stderr } = await run(setup, extra);
    assert.deepEqual([code, stdout], [2, ''], `${extra.join(' ')}: ${stderr}`);
  }
  for (const auth of [{ loggedIn: false, authMethod: 'none' }, { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' }, { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'bedrock' }]) {
    const other = setUp(t, { auth });
    const { code, stdout, stderr } = await run(other);
    assert.deepEqual([code, stdout, callsOf(other.bin).length], [2, '', 0]);
    assert.match(stderr, /must be logged in with a Claude subscription/);
  }
  writeFileSync(path.join(setup.dir, 'new'), `${OLD}NEWMARK advice that nobody asked for.\n${Array.from({ length: 40 }, (_, i) => `Advice number ${i} is long enough.\n`).join('')}`);
  assert.match((await run(setup, ['--owner', '2026-12-26'])).stderr, /covers at most 600 bytes/);
  assert.equal(callsOf(setup.bin).length, 0);
});

test('the owner can ask for a sentence, and the record shows which', async (t) => {
  const { code, record } = await run(setUp(t), ['--owner', '2026-12-26']);
  assert.deepEqual([code, record.result, record.owner, record.added], [0, 'owner', '2026-12-26', ['NEWMARK a better rule.']]);
  const worse = await run(setUp(t, { answers: { new: { C2: [wrong('C2')] } } }), ['--owner', '2026-12-26']);
  assert.deepEqual([worse.code, worse.record.result, worse.record.owner], [1, 'worse', undefined]);
});

test('a text is shorter when it saves more than its new sentences add', async (t) => {
  const old = 'A rule. Another rule that nobody needs any more.\n';
  const [cut, swapped] = await Promise.all(['A rule. NEWMARK.\n', 'A rule. NEWMARK rule that nobody ever measured.\n'].map((now) => run(setUp(t, { old, now }))));
  assert.deepEqual([cut.code, cut.record.result, cut.record.added], [0, 'shorter', ['NEWMARK.']]);
  assert.deepEqual([swapped.record.bytes.new < swapped.record.bytes.old, swapped.code, swapped.record.result], [true, 1, 'no effect']);
});

test('the case files in this folder are complete', () => {
  const folder = path.join(EVALS, 'cases');
  const files = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.json')) : [];
  assert.ok(files.length > 0);
  for (const name of files) assert.deepEqual(caseProblems(JSON.parse(readFileSync(path.join(folder, name), 'utf8'))), [], name);
});
