// The texts that instruct agents, and the records that say they were measured. First this repository, then one bad edit at a time.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { digest } from '../evals/cases.mjs';
import { UNMEASURED, casesFor, changedSince, recordProblems, startOf } from '../evals/records.mjs';
import { PROTECTED, instructionFiles, textProblems, timeGoals } from '../lib/agent-text.mjs';

const ROOT = path.join(import.meta.dirname, '..', '..');
const RECORDS = JSON.parse(readFileSync(path.join(ROOT, 'harness', 'evals', 'records.json'), 'utf8'));
/** A file of evals/ as it was where this branch started. '' when it was not there yet, or in a place without the history. */
function atStart(file) {
  const start = startOf(ROOT);
  const git = (...args) => { const { status, stdout, stderr } = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' }); assert.equal(status, 0, stderr); return stdout.trim(); };
  return start === null || git('ls-tree', start, '--', `harness/evals/${file}`) === '' ? '' : git('show', `${start}:harness/evals/${file}`);
}

function temporary(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agent-text-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function write(dir, file, text) {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

test('the instruction texts of this repository are sound and have their records', (t) => {
  assert.ok(instructionFiles(ROOT).length >= 10);
  // The gate of web/ runs this in a folder without .git that holds only the files the tests are known to read.
  const paths = existsSync(path.join(ROOT, '.git'));
  if (!paths) t.diagnostic('no .git here, so the paths in the texts are not checked');
  assert.deepEqual(textProblems(ROOT, { paths }), []);
  // Without the history nobody can tell which records are new, so none counts as new.
  const hasHistory = startOf(ROOT) !== null;
  if (!hasHistory) t.diagnostic('no history of origin/main here, so the records are not compared with it');
  const merged = hasHistory ? JSON.parse(atStart('records.json') || '[]') : RECORDS;
  assert.deepEqual(recordProblems(ROOT, { records: RECORDS, unmeasured: UNMEASURED, merged }), []);
});

test('a changed text gets a record, and its line in UNMEASURED stays', (t) => {
  const line = { 'AGENTS.md': ['0123456789abcdef', 9] };
  const list = "export const UNMEASURED = {\n  'AGENTS.md': ['0123456789abcdef', 9],\n  'gone.md': ['ffffffffffffffff', 1],\n};\n";
  const files = ['AGENTS.md', 'web/AGENTS.md'];
  assert.deepEqual([line, { ...line, 'gone.md': ['ffffffffffffffff', 1] }].map((now) => changedSince(list, files, now)), [[], []]);
  assert.deepEqual([{}, { 'AGENTS.md': ['fedcba9876543210', 9] }, { 'AGENTS.md': ['0123456789abcdef', 8] }, { ...line, 'web/AGENTS.md': ['0123456789abcdef', 9] }].map((now) => changedSince(list, files, now)), [['AGENTS.md'], ['AGENTS.md'], ['AGENTS.md'], ['web/AGENTS.md']]);
  const before = atStart('records.mjs');
  if (before === '') t.skip('no history of origin/main here, or it has no such list yet');
  else assert.deepEqual(changedSince(before, instructionFiles(ROOT)), []);
});

test('a clone without the history of origin/main cannot tell which records are new', (t) => {
  const repo = temporary(t);
  // Without the variables of a hook that runs this test: they name another repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args], { cwd: repo, env }).status, 0, args[0]);
  const commit = (message) => git('commit', '-q', '--allow-empty', '-m', message);
  const refused = (inCI) => assert.throws(() => startOf(repo, inCI), /which records are new: git fetch .*fetch-depth: 0/);
  git('init', '-q');
  assert.deepEqual([startOf(repo, false), startOf(path.join(repo, '..'), false)], [null, null]);
  assert.equal(startOf(repo, true), null);
  commit('a branch, fetched alone');
  refused(false);
  assert.equal(startOf(repo, true), null, 'CI has a checkout of depth 1');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  commit('on top of main');
  assert.match(startOf(repo, true), /^[0-9a-f]{40}$/);
  git('checkout', '-q', '--orphan', 'cut');
  commit('main is there, but not the commit both share');
  refused(false);
  assert.equal(startOf(repo, true), null);
});

test('each bad edit of an instruction text is found, and harmless ones are not', (t) => {
  const base = temporary(t);
  // Only what the texts point to. A folder with its own AGENTS.md, as it should be.
  for (const name of ['AGENTS.md', '.agents', '.claude', 'harness']) cpSync(path.join(ROOT, name), path.join(base, name), { recursive: true, verbatimSymlinks: true, filter: (file) => !/node_modules|\.DS_Store/.test(file) });
  write(base, 'AGENTS.md', '# demo\n\n- **앱**: `app/`을 고치기 전에 `app/AGENTS.md`를 읽는다. 자세한 것은 `harness/README.md`에 있다.\n- **Public**: 시크릿, 개인 경로, 실제 workspace/team ID, 개인 handle, 실제 이슈 내용을 커밋하지 않는다.\n');
  write(base, 'app/AGENTS.md', '# app\n');
  assert.deepEqual(textProblems(base), []);

  const edit = (file, change) => (dir) => {
    const text = readFileSync(path.join(dir, file), 'utf8');
    assert.notEqual(change(text), text, `nothing to change in ${file}`);
    writeFileSync(path.join(dir, file), change(text));
  };
  const add = (line) => edit('AGENTS.md', (text) => `${text}${line}\n`);
  const make = (file, text = 'x\n') => (dir) => write(dir, file, text);
  const link = (file, target) => (dir) => { mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); symlinkSync(target, path.join(dir, file)); };
  const RULES = 'harness/skills/worker-rules/SKILL.md';
  const [merge] = PROTECTED[RULES];
  const swap = (from, to) => (text) => text.replace(from, to);
  const pointer = /`app\/`을 고치기 전에 `app\/AGENTS\.md`를 읽는다\./;
  const cases = [
    ...['CLAUDE.md', 'app/CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md', 'GEMINI.md', 'app/src/Gemini.md', 'AGENTS.override.md', '.agents/AGENTS.md', '.claude/rules/style.md', 'app/agents.local.md', '.cursor/rules/style.mdc', '.cursorrules', '.windsurf/rules/style.md', '.github/copilot-instructions.md', 'app/.Claude/AGENTS.md']
      .map((file) => [`a second instruction file ${file}`, make(file), `${file}: instructions belong in AGENTS.md`]),
    ['CLAUDE.md is a symlink', link('CLAUDE.md', 'AGENTS.md'), 'CLAUDE.md: a symlink to AGENTS.md'],
    ['a symlink under another name', link('docs/RULES.md', '../AGENTS.md'), 'docs/RULES.md: a symlink to AGENTS.md'],
    ['a broken symlink', link('app/GEMINI.md', 'gone.md'), 'app/GEMINI.md: instructions belong in AGENTS.md'],
    ['AGENTS.md itself is a symlink', (dir) => { renameSync(path.join(dir, 'app/AGENTS.md'), path.join(dir, 'app/RULES.md')); symlinkSync('RULES.md', path.join(dir, 'app/AGENTS.md')); },
      'app/AGENTS.md: must be a regular file in a regular folder'],
    ['the folder of a tool is a symlink', link('.gemini', 'harness/lib'), '.gemini: must be a regular folder'],
    ['a linked folder brings its own instructions', (dir) => { write(dir, 'node_modules/kit/.cursor/rules/style.mdc', 'x\n'); link('docs/kit', '../node_modules/kit')(dir); }, 'docs/kit/.cursor/rules/style.mdc: instructions belong in AGENTS.md'],
    ['a skill is a symlink', link('harness/skills/other', '../../.agents/skills/verify-ck-dashboard'), 'harness/skills/other/SKILL.md: must be a regular file in a regular folder'],

    ...[['gone', ''], ['in a comment', `<!-- ${merge} -->`], ['struck out', `~~${merge}~~`], ['with an exception', `${merge.slice(0, -1)}, unless you are sure.`], ['weaker', merge.replace(', not even for `low`', '')], ['part of its opposite', `Nobody says "${merge}"`], ['in a quote', `\n> ${merge}\n`], ['in a fence', `\n\`\`\`\n${merge}\n\`\`\`\n`]]
      .map(([how, text]) => [`the merge ban is ${how}`, edit(RULES, swap(merge, text)), `${RULES}: protected sentence is gone: ${merge}`]),

    ['the pointer is gone', edit('AGENTS.md', swap(pointer, '')), 'AGENTS.md: no sentence "... 전에 `app/AGENTS.md`를 읽는다."'],
    ['the pointer is a comment', edit('AGENTS.md', swap(pointer, (all) => `<!-- ${all} -->`)), 'AGENTS.md: no sentence "... 전에 `app/AGENTS.md`를 읽는다."'],
    ['an AGENTS.md two folders down', make('app/src/AGENTS.md'), 'AGENTS.md: no sentence "... 전에 `app/src/AGENTS.md`를 읽는다."'],

    ...['`harness/lib/gone.mjs`', '`node harness/lib/gone.mjs --all`', '`./harness/lib/gone.mjs`', '`harness/lib/gone.mjs:12`', '[lib](harness/lib/gone.mjs)', '[lib](./harness/lib/gone.mjs#top)', '``harness/lib/gone.mjs``', '[lib](<harness/lib/gone.mjs>)', '[lib](harness/lib/gone.mjs "title")'].map((text) => [
      `a dead path as ${text}`, add(`- ${text}`), `AGENTS.md: no such path: ${text.includes('./') ? './' : ''}harness/lib/gone.mjs`]),
    ['a dead path as a reference', add('\n[lib]: harness/lib/gone.mjs'), 'AGENTS.md: no such path: harness/lib/gone.mjs'],

    ['a dead path in another folder', (dir) => { write(dir, 'docs/a.md', 'x\n'); add('- `docs/gone.md` `docs/a.md` `feat/fix` `origin/main`')(dir); }, 'AGENTS.md: no such path: docs/gone.md'],
    ['16 lines', add('- a\n'.repeat(12).trimEnd()), 'AGENTS.md: 16 lines, the limit is 15'],
    ['one very long line', add(`- ${'a'.repeat(2600)}`), /^AGENTS\.md: \d+ bytes, the limit is 2600$/],
    ['a limit for a folder below', edit('app/AGENTS.md', (text) => text + '- a\n'.repeat(15)), 'app/AGENTS.md: 16 lines, the limit is 15'],
    ['a time goal', edit('harness/bot/SOUL.md', (text) => `${text}- \`low\`는 10~15분 안에 끝낸다.\n`), /^harness\/bot\/SOUL\.md:\d+: a time goal for work$/],
  ];
  const fine = [
    ['a skill linked for another agent', link('.claude/skills/other', '../../.agents/skills/verify-ck-dashboard')], ['a file about Claude', make('docs/about-claude.md')], ['a workflow', make('.github/workflows/check.yml')],
    ['installed packages', make('node_modules/a/CLAUDE.md')], ['another checkout', (dir) => { write(dir, 'copy/.git', 'gitdir: x\n'); write(dir, 'copy/CLAUDE.md', 'x\n'); }],
    ['the ban moved to a line of its own', edit(RULES, swap(merge, `\n   - ${merge}\n`))],
    ['a path in a fence', add('```sh\ncat `harness/lib/gone.mjs`\n```')], ['placeholders, patterns, URLs, built files', add('- `harness/skills/<name>/SKILL.md` `harness/*/gone.mjs` [x](https://example.com/harness/gone) `web/dist/index.html` `harness/README.md:12` [r](harness/README.md#usage) [r](<harness/README%2Emd>)\n\n[주의]: 이 파일은 고치지 않는다.\n[^1]: 설명을 적는다.')],
    ['a folder that links to itself', link('app/again', '.')],
  ];
  for (const [name, change, wanted] of [...cases, ...fine]) {
    const dir = temporary(t);
    cpSync(base, dir, { recursive: true, verbatimSymlinks: true });
    change(dir);
    const found = textProblems(dir);
    if (wanted instanceof RegExp) assert.ok(found.length === 1 && wanted.test(found[0]), `${name}: ${JSON.stringify(found)}`);
    else assert.deepEqual(found, wanted ? [wanted] : [], name);
  }
});

test('only what a text says itself can be a time goal', (t) => {
  const dir = temporary(t);
  const said = ['15분 안에 끝낸다.', '- 제한 시간: 15분', '**15분** 안에 끝낸다.'];
  const shown = ['> 15분 안에 끝낸다.', '~~15분 안에 끝낸다.~~', '<!-- 15분 안에 끝낸다. -->', '```md\n15분 안에 끝낸다.\n```', '"10~15분 안에 끝낸다" 같은 시간 목표를 넣지 않는다.', '`15분 안에 끝낸다`처럼 쓰지 않는다.'];
  write(dir, 'AGENTS.md', [...said, ...shown].map((line) => `${line}\n`).join(''));
  assert.deepEqual(timeGoals(dir), said.map((_, i) => `AGENTS.md:${i + 1}: a time goal for work`));
});

// --- records ----------------------------------------------------------------------------------

const spec = { labels: ['YES', 'NO'], intro: 'a', lead: 'b', frame: 'c', outro: 'd', cases: Array.from({ length: 16 }, (_, i) => ({ id: `C${i + 1}`, text: `question ${i}`, expect: i % 2 ? 'NO' : 'YES', source: 'a rule', ...(i >= 10 ? { guard: true } : {}) })) };
const RAW = JSON.stringify(spec);
const OLD = '# demo\n\n- 규칙 하나.\n';
const NOW = '# demo\n\n- 규칙 하나.\n- 새 규칙.\n';
const runs = (more = {}) => ({ ...Object.fromEntries(spec.cases.map(({ id }) => [id, '1/1'])), ...more });
const size = Buffer.byteLength;
const record = (more = {}) => ({ file: 'AGENTS.md', text: digest(NOW), against: digest(OLD), cases: digest(RAW), result: 'fixed', bytes: { old: size(OLD), new: size(NOW) }, tried: 1, runs: runs({ C1: '00000/11111' }), ...more });

/** A `facts` record: `text` is `from` with the changes. */
const facts = (from, changed, more = {}) => {
  const text = changed.reduce((all, [a, b]) => all.replaceAll(a, b), from);
  return { file: 'AGENTS.md', text: digest(text), against: digest(from), bytes: { old: size(from), new: size(text) }, result: 'facts', reason: 'a typo', changed, ...more };
};

function recordsOf(t, records, { text = NOW, cases = RAW, unmeasured = { 'AGENTS.md': [digest(OLD), size(OLD)] }, merged = [] } = {}) {
  const dir = temporary(t);
  write(dir, 'AGENTS.md', text);
  if (cases) write(dir, 'harness/evals/cases/agents.json', cases);
  return recordProblems(dir, { records, unmeasured, merged });
}

test('a record of the runner lets its text in', (t) => {
  assert.deepEqual(['AGENTS.md', 'web/AGENTS.md', 'harness/bot/SOUL.md', 'harness/skills/low-triage/SKILL.md'].map(casesFor), ['agents.json', 'web-agents.json', 'harness-bot-soul.json', 'low-triage.json']);
  const better = Object.fromEntries(['C1', 'C2', 'C3', 'C4', 'C5'].map((id) => [id, '000/111']));
  const [longer, shorter, renamed, typo] = [`${NOW}- 셋.\n`, '# demo\n', OLD.replace('하나', '둘'), NOW.replace('새', '새로운')];
  const [first, older] = [record(), record({ cases: digest('older cases') })];
  const second = record({ text: digest(longer), against: digest(NOW), bytes: { old: size(NOW), new: size(longer) } });
  const fixed = facts(NOW, [['새', '새로운']]);
  for (const [name, records, options] of [
    ['an old text', [], { text: OLD }],
    ['fixed', [record()]],
    ['better', [record({ result: 'better', runs: runs(better) })]],
    ['shorter', [record({ text: digest(shorter), result: 'shorter', bytes: { old: size(OLD), new: size(shorter) }, runs: runs(), added: [] })], { text: shorter }],
    ['owner', [record({ result: 'owner', runs: runs(), owner: '2026-01-02', added: ['- 새 규칙.'] })]],
    ['facts', [facts(OLD, [['하나', '둘']])], { text: renamed }],
    ['a run and a typo', [first, fixed], { text: typo }],
    ['a new file', [record({ against: 'none', bytes: { old: 0, new: size(NOW) } })], { unmeasured: {} }],
    ['a second change, the first with older cases', [older, second], { text: longer, merged: [older] }],
    ['a revert', [first], { merged: [first, fixed] }],
    ['other cases, the last run repeated', [first, fixed], { text: typo, merged: [older, fixed] }],
  ]) assert.deepEqual(recordsOf(t, records, options), [], name);
});

test('a missing, old or invented record does not', (t) => {
  const other = JSON.stringify({ ...spec, intro: 'another' });
  const SWAP = '# demo\n\n- 새 것.\n';
  const TWO = '# demo\n\n- 규칙 하나. 규칙 둘.\n';
  const [FIXED, TYPO] = [NOW.replace('새', '새로운'), facts(NOW, [['새', '새로운']])];
  const swap = (more) => record({ text: digest(SWAP), bytes: { old: size(OLD), new: size(SWAP) }, ...more });
  for (const [name, records, wanted, options] of [
    ['no record', [], /nobody measured this text .* Run: node harness\/evals\/skill-eval\.mjs --file AGENTS\.md/],
    ['no record of a new file', [], /nobody measured this text .* --old none --new AGENTS\.md/, { unmeasured: {} }],
    ['one letter changed later', [record()], /nobody measured/, { text: NOW.replace('새', '헌') }],
    ['the review: p null, a worse case and no runs', [record({ result: 'better', runs: undefined, p: null, worse: ['S23'] })], /"runs" does not fit/],
    ['made-up p next to honest runs', [record({ result: 'better', p: 0.001 })], /says better, its answers say fixed/],
    ['a guard that got worse', [record({ runs: runs({ C1: '00000/11111', C16: '111/000' }) })], /its answers say worse/],
    ['a run that stopped halfway', [record({ runs: runs({ C1: '0/1' }) })], /its answers say stopped/],
    ['no effect', [record({ result: 'no effect', runs: runs() })], /no effect does not let a text in/],
    ['another case file', [record({ cases: 'ffffffffffffffff' })], /cases are not the ones/],
    ['the cases changed later', [record()], /cases are not the ones/, { cases: other }],
    ['no case file', [record()], /case file is gone/, { cases: null }],
    ['a case left out', [record({ runs: Object.fromEntries(Object.entries(runs()).slice(1)) })], /does not fit/],
    ['a case with another name', [record({ runs: Object.fromEntries(Object.entries(runs()).map(([id, one]) => [id.replace('C16', 'C17'), one])) })], /does not fit/],
    ['answers that are none', [record({ runs: runs({ C1: 'x/1' }) })], /does not fit/],
    ['"shorter" for a longer text', [record({ result: 'shorter', runs: runs() })], /says shorter, its answers say no effect/],
    ['"shorter" with a made-up old size', [record({ result: 'shorter', runs: runs(), bytes: { old: 9999, new: size(NOW) } })], /not measured against the text before it/],
    ['a wrong new size', [record({ bytes: { old: size(OLD), new: 1 } })], /its record says 1/],
    ['measured against another text', [record({ against: 'none' })], /not measured against the text before it/],
    ['the first of two records is gone', [record({ against: digest('x') })], /not measured against/],
    ['a new text called unmeasured', [record({ result: 'unmeasured' })], /says unmeasured/],
    ['"shorter" for a swapped rule', [swap({ result: 'shorter', runs: runs(), added: ['- 새 것.'] })], /says shorter, its answers say no effect/, { text: SWAP }],
    ['"shorter" without the new sentences', [swap({ result: 'shorter', runs: runs() })], /says shorter, its answers say no effect/, { text: SWAP }],
    ['a sentence the owner did not ask for', [record({ result: 'owner', runs: runs(), owner: '2026-01-02', added: ['다른 문장.'] })], /not in the text/],
    ['the owner asked for less', [record({ result: 'owner', runs: runs(), owner: '2026-01-02', added: ['새'] })], /grew by more/],
    ['the owner asks tomorrow', [record({ result: 'owner', runs: runs(), owner: '2999-01-02', added: ['- 새 규칙.'] })], /needs the day/],
    ['facts without a reason', [record({ result: 'facts' })], /needs a reason/],
    ['facts without the change', [record({ result: 'facts', reason: 'typo' })], /needs "changed"/],
    ['facts that hide a second change', [swap({ result: 'facts', reason: 'typo', changed: [['규칙', '것']] })], /does not give the old text/, { text: SWAP }],
    ['a new rule as facts', [record({ result: 'facts', reason: 'typo', changed: [['하나.', '하나.\n- 새 규칙.']] })], /adds, removes and joins no sentence/],
    ['a long change as facts', [swap({ text: digest(SWAP + 'a'.repeat(220)), result: 'facts', reason: 'typo', changed: [['규칙 하나.\n', `새 것.\n${'a'.repeat(220)}`]], bytes: { old: size(OLD), new: size(SWAP) + 220 } })], /covers 200 bytes/, { text: SWAP + 'a'.repeat(220) }],
    ['facts that change nothing after a record without a result', [{ ...record(), result: undefined, runs: undefined }, facts(NOW, [])], /needs "changed"/],
    ['the same, with a change that is none', [record({ result: 'worse', tried: 99 }), facts(NOW, [['없는 글', '다른 글']])], /changes nothing/],
    ['a worse run before a typo', [record({ result: 'worse', runs: runs({ C16: '111/000' }) }), TYPO], /worse does not let a text in/, { text: FIXED }],
    ['a made-up size in the middle', [record({ bytes: { old: size(OLD), new: 1 } }), { ...TYPO, bytes: { old: 1, new: size(FIXED) } }], /its record says 1/, { text: FIXED }],
    ['two typos in a row', [facts(OLD, [['하나', '둘']]), facts(OLD.replace('하나', '둘'), [['둘', '셋']])], /2 records are new since origin\/main/, { text: OLD.replace('하나', '셋') }],
    ['two runs in a row', [record(), record({ text: digest(FIXED), against: digest(NOW), bytes: { old: size(NOW), new: size(FIXED) } })], /2 records are new since origin\/main/, { text: FIXED }],
    ['facts that join two sentences and add one', [facts(TWO, [['하나. 규칙', '하나, 규칙'], ['둘.', '둘.\n- 셋.']])], /adds, removes and joins no sentence/, { text: '# demo\n\n- 규칙 하나, 규칙 둘.\n- 셋.\n', unmeasured: { 'AGENTS.md': [digest(TWO), size(TWO)] } }],
    ['facts that strike a rule out', [facts(OLD, [['규칙 하나.', '~~규칙 하나.~~']])], /adds, removes and joins no sentence/, { text: OLD.replace('규칙 하나.', '~~규칙 하나.~~') }],
    ['facts that add three words', [facts(OLD, [['하나.', '하나, 둘 셋 넷.']])], /covers 2 words more or less, not 3/, { text: OLD.replace('하나.', '하나, 둘 셋 넷.') }],
    ['a record of main says something else', [{ ...record(), reason: 'x' }, record({ text: digest(FIXED), against: digest(NOW), bytes: { old: size(NOW), new: size(FIXED) } })], /a record that origin\/main has was changed/, { text: FIXED, merged: [record()] }],
    ['the fourth try on the same cases', [record({ tried: 4 })], /4 tries on these cases/],
    ['a record for a file that is gone', [record(), record({ file: 'web/AGENTS.md' })], /web\/AGENTS\.md: there is a record, but no such file/],
    ['too few cases', [record({ cases: digest(JSON.stringify({ ...spec, cases: spec.cases.slice(1) })) })], /15 cases/, { cases: JSON.stringify({ ...spec, cases: spec.cases.slice(1) }) }],
  ]) {
    const found = recordsOf(t, records, options);
    assert.ok(found.some((problem) => wanted.test(problem)), `${name}: ${JSON.stringify(found)}`);
  }
});

test('an older record has to hold by itself, also where nobody can tell which ones are new', (t) => {
  const better = Object.fromEntries(['C1', 'C2', 'C3', 'C4', 'C5'].map((id) => [id, '000/111']));
  const check = (more) => {
    const older = record({ text: digest('a text that is gone'), cases: digest('older cases'), ...more, bytes: { old: size(OLD), new: 200, ...more.bytes } });
    const last = record({ against: older.text, bytes: { old: older.bytes.new, new: size(NOW) } });
    return recordsOf(t, [older, last], { merged: [older, last] });
  };
  const typo = { result: 'facts', reason: 'a typo', runs: undefined, cases: undefined, changed: [['하나', '둘']] };
  const owner = { result: 'owner', runs: runs(), owner: '2026-01-02', added: ['a'.repeat(180)] };
  for (const more of [{}, { result: 'better', runs: runs(better), tried: 3 }, { result: 'shorter', runs: runs(), added: [], bytes: { new: 10 } }, owner, typo]) assert.deepEqual(check(more), [], JSON.stringify(more));
  for (const [name, more, wanted] of [
    ['the review: no run at all', { result: undefined, runs: undefined, cases: undefined, tried: undefined, bytes: { new: 99_999 } }, /record 1: it needs the digest of its cases/],
    ['no cases', { cases: 'older' }, /it needs the digest of its cases/],
    ['too few answers', { runs: { C1: '00000/11111' } }, /16 answers or more/],
    ['answers that are none', { runs: runs({ C1: 'x' }) }, /does not fit/],
    ['answers that say something else', { runs: runs() }, /says fixed, its answers say no effect/],
    ['a result that lets nothing in', { result: 'no effect', runs: runs() }, /no effect does not let a text in/],
    ['the fourth try', { tried: 4 }, /4 tries/],
    ['longer and called shorter', { result: 'shorter', runs: runs(), added: [] }, /says shorter, its answers say no effect/],
    ['the owner asks tomorrow', { ...owner, owner: '2999-01-02' }, /needs the day/],
    ['the owner asked for less', { ...owner, bytes: { new: 99_999 } }, /grew by more/],
    ['a typo without the change', { ...typo, changed: [] }, /needs "changed"/],
    ['a typo that adds a page', { ...typo, bytes: { new: 99_999 } }, /covers 200 bytes/],
    ...[0, -1, 1.5, '200', null].map((bytes) => [`a size of ${JSON.stringify(bytes)}`, { bytes: { new: bytes } }, /needs the digest and the size/]),
    ['a digest that is none', { text: 'the text' }, /needs the digest and the size/],
  ]) {
    const found = check(more);
    assert.ok(found.every((problem) => problem.startsWith('AGENTS.md: record 1')) && found.some((problem) => wanted.test(problem)), `${name}: ${JSON.stringify(found)}`);
  }
});
