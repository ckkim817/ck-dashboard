// Keeps the orchestrator kit (two skills, bot/, AGENTS.md) in step with the code it describes.
// Each check is a function from text to a list of problems, so that it can also be shown to fail.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { MAX_FAILS, readVerdict } from '../lib/loop.mjs';
import { HEADINGS, MAX_LINES, TYPES } from '../lib/pr-check.mjs';
import { defaultBadge } from '../lib/roadmap-meta.mjs';
import { ORCHESTRATOR, POLICY, workerStartFlags } from '../lib/routing.mjs';
import { BANNED_PUNCT, GUARDS, checkSkills } from '../lib/skills.mjs';
import { POOLS } from '../lib/slot-lock.mjs';
import { runCli } from '../test-support/cli.mjs';
import { callsOf, createFakeOrca, loadDemo } from '../test-support/demo.mjs';

const HARNESS = path.join(import.meta.dirname, '..');
const read = (file) => readFileSync(path.join(HARNESS, file), 'utf8');

const ORCHESTRATOR_SKILL = read('skills/linear-roadmap-harness/SKILL.md');
const WORKER_SKILL = read('skills/issue-worker-protocol/SKILL.md');
const EVIDENCE_REVIEW = read('skills/evidence-review/SKILL.md');
const LOW_TRIAGE = read('skills/low-triage/SKILL.md');
const STACKED_PR = read('skills/stacked-pr/SKILL.md');
const SKILLS_README = read('skills/README.md');
const WORKER_RULES = read('skills/worker-rules/SKILL.md');
const SOUL = read('bot/SOUL.md');
const SETUP = read('bot/SETUP.md');
const AGENTS = read('../AGENTS.md');

const lineCount = (text) => text.replace(/\n$/, '').split('\n').length;

/** `text` with one passage replaced; fails when the passage is gone, so no negative case goes stale. */
function broken(text, from, to) {
  assert.ok(text.includes(from), `nothing to break: ${from}`);
  return text.replace(from, to);
}

// --- roadmap-ctl commands ---------------------------------------------------------------------

/** Command name -> flags it takes, read from the usage text. */
function readUsage(usage) {
  const entries = usage.slice(0, usage.indexOf('\n  --help')).split(/\n(?= {2}[a-z])/).slice(1).map((entry) => entry.trim());
  return new Map(entries.map((entry) => {
    const scope = entry.includes('[scope]') ? ['--team', '--parent', '--project'] : [];
    return [/^[a-z]+(?: [a-z]+)?(?=\s|$)|^[a-z]+/.exec(entry)[0], new Set(['--json', '--workspace', ...scope, ...entry.match(/--[a-z-]+/g) ?? []])];
  }));
}

/** Every `roadmap-ctl ...` in code, inline or fenced, without comments and with continued lines joined. */
function roadmapCommands(text) {
  const fences = [...text.matchAll(/^ *(`{3,})[^\n]*\n([\s\S]*?)^ *\1 *$/gm)].map(([, , code]) => code);
  const prose = text.replace(/^ *(`{3,})[^\n]*\n[\s\S]*?^ *\1 *$/gm, '');
  const inline = [...prose.matchAll(/`([^`\n]+)`/g)].map(([, code]) => code);
  return [...fences, ...inline]
    .flatMap((code) => code.replace(/\\\n\s*/g, ' ').split('\n'))
    .map((line) => /(?:^|\s|\/)roadmap-ctl(?:\.mjs)? +([^#]*)/.exec(line)?.[1].trim())
    .filter(Boolean);
}

function unknownCommands(text, usage) {
  const commands = readUsage(usage);
  return roadmapCommands(text).filter((command) => command !== '--help').flatMap((command) => {
    const words = command.split(/\s+/);
    const name = [2, 1].map((count) => words.slice(0, count).join(' ')).find((candidate) => commands.has(candidate));
    if (!name) return [`unknown command: ${command}`];
    return words.filter((word) => /^--[a-z]/.test(word) && !commands.get(name).has(word)).map((flag) => `unknown flag ${flag}: ${command}`);
  });
}

test('every roadmap-ctl command in the kit exists', async () => {
  const { stdout: usage } = await runCli(['--help']);
  const texts = { ORCHESTRATOR_SKILL, WORKER_SKILL, EVIDENCE_REVIEW, LOW_TRIAGE, SOUL, SETUP };
  for (const [name, text] of Object.entries(texts)) {
    assert.ok(roadmapCommands(text).length > 0, name);
    assert.deepEqual(unknownCommands(text, usage), [], name);
  }

  const problemsOf = (text) => unknownCommands(text, usage);
  assert.equal(problemsOf(broken(ORCHESTRATOR_SKILL, 'DEMO-4 --blocked-by', 'DEMO-4 --waits-for')).length, 1);
  assert.equal(problemsOf(broken(WORKER_SKILL, 'roadmap-ctl meta set', 'roadmap-ctl meta put')).length, 1);
  assert.equal(problemsOf(broken(EVIDENCE_REVIEW, 'roadmap-ctl pr check', 'roadmap-ctl pr lint')).length, 1);
  assert.equal(problemsOf(broken(SETUP, 'roadmap-ctl.mjs install', 'roadmap-ctl.mjs setup')).length, 1);
  assert.equal(problemsOf('`roadmap-ctl ready --soul-path x`').length, 1, 'a flag of another command');
});

// --- phases and the first dispatch line -------------------------------------------------------

/** Phases an agent is told to set: the list in rule 3, `phase=<x>`, "phase `<x>`" and the worker table. */
function phasesIn(text) {
  const listed = /`phase` is one of ([^.]*)\./.exec(text)?.[1] ?? '';
  const rows = [...text.matchAll(/^ *\| (?:author|implementer) .*$/gm)].map(([row]) => row).filter((row) => !row.includes('-protocol'));
  return [
    ...[listed, ...rows].flatMap((part) => [...part.matchAll(/`([a-z-]+)`/g)].map(([, phase]) => phase)),
    ...[...text.matchAll(/phase(?:=| `)([a-z-]+)/g)].map(([, phase]) => phase),
  ];
}

const unknownPhases = (text) => phasesIn(text)
  .filter((phase) => defaultBadge(phase) === phase || phase === 'done' || phase === 'canceled');

test('the skills use only phases that roadmap-ctl knows', () => {
  assert.deepEqual(new Set(phasesIn(ORCHESTRATOR_SKILL)),
    new Set(['backlog', 'brainstorming', 'spec-review', 'implementing', 'reviewing', 'verifying']));
  assert.deepEqual(new Set(phasesIn(WORKER_SKILL)), new Set(['brainstorming', 'spec-review', 'implementing', 'reviewing']));
  for (const text of [ORCHESTRATOR_SKILL, WORKER_SKILL]) assert.deepEqual(unknownPhases(text), []);
  assert.deepEqual(unknownPhases(broken(WORKER_SKILL, '| `reviewing` |', '| `in-review` |')), ['in-review']);
  assert.deepEqual(unknownPhases(broken(ORCHESTRATOR_SKILL, 'phase=verifying', 'phase=done')), ['done']);
});

test('the first dispatch line is the one in the skills README', () => {
  const firstLine = (text) => /^ *(Load the worker-rules skill .*)$/m.exec(text)?.[1];
  assert.ok(firstLine(ORCHESTRATOR_SKILL));
  assert.equal(firstLine(ORCHESTRATOR_SKILL), firstLine(SKILLS_README));
});

// --- model matrix -----------------------------------------------------------------------------

const MODEL_LABELS = { 'claude-opus-5-6': 'Opus 5.6', 'gemini-4-neon': 'Neon' };
const ROLES = {
  en: ['Orchestrator', 'Spec', 'Spec, design', 'Implementation', 'Implementation, design',
    'Feedback and optimization'],
  ko: ['Orchestrator', 'Brainstorming / Spec', 'Brainstorming / Spec (design)', '구현', '구현 (design)', '피드백 / 최적화'],
};

/** Rows of the table whose header ends in low, medium, high. */
function matrixIn(text) {
  const table = /^ *\|[^\n]*\| low \| medium \| high \|\n[^\n]*\n((?: *\|[^\n]*\n)+)/m.exec(text)?.[1] ?? '';
  return table.trimEnd().split('\n').map((row) => row.trim().slice(1, -1).split('|').map((cell) => cell.trim()));
}

const policyMatrix = (roles) => ['orchestrator', 'brainstorm', 'brainstormDesign', 'impl', 'implDesign', 'review'].map((key, i) => {
  const { target, efforts } = POLICY[key];
  return [roles[i], MODEL_LABELS[target.model], efforts.low, efforts.medium, efforts.high];
});

test('the model matrix in the skill and in SOUL.md equals the policy', () => {
  assert.equal(Object.keys(POLICY).length, 6);
  assert.deepEqual(matrixIn(ORCHESTRATOR_SKILL), policyMatrix(ROLES.en));
  assert.deepEqual(matrixIn(SOUL), policyMatrix(ROLES.ko));
  assert.notDeepEqual(matrixIn(broken(SOUL, '| high | xhigh | max |', '| high | high | max |')), policyMatrix(ROLES.ko));
  assert.notDeepEqual(matrixIn(broken(ORCHESTRATOR_SKILL, 'optimization | Neon', 'optimization | Opus 5.6')),
    policyMatrix(ROLES.en));
});

test('the skill, SOUL.md and SETUP.md describe how Neon gets xhigh', () => {
  const neon = POLICY.review.target;
  const flags = Object.fromEntries(['medium', 'high', 'xhigh'].map((effort) => [effort, workerStartFlags({ ...neon, effort })]));
  for (const effort of ['medium', 'high', 'xhigh']) assert.ok(SOUL.includes(`- **Neon 워커 \`${effort}\`**: \`${flags[effort]}\``), effort);
  assert.ok(SETUP.includes(`\`${flags.xhigh.replace(`--agent ${neon.agent} `, '')}\``));
  // Skills may not name model ids, so this one explains the suffix.
  assert.match(ORCHESTRATOR_SKILL, /Append `-xhigh` to the model ID and leave out `--effort`/);
  assert.ok(flags.xhigh.endsWith(`${neon.model}-xhigh`));
  for (const text of [ORCHESTRATOR_SKILL, SOUL, SETUP]) {
    assert.match(text, /receipt[^\n]*effort `xhigh`/);
    assert.doesNotMatch(text, /매우 높음|물려받|inherit/, 'no global Orca setting is needed');
  }
  assert.ok(ORCHESTRATOR_SKILL.includes('`startFlags') && SOUL.includes('`startFlags`'));
});

test('the kit keeps the orchestrator itself at high', () => {
  const { agent, model, effort } = ORCHESTRATOR;
  assert.ok(SETUP.includes(`\norca bot set --bot <bot-name> --agent ${agent} --model ${model} --effort ${effort}\n`));
  assert.match(ORCHESTRATOR_SKILL, /Your own effort stays `high`/);
  assert.match(SOUL, /\*\*내 effort\*\*: [^\n]*항상 `high`/);
  for (const text of [ORCHESTRATOR_SKILL, SOUL, SETUP]) assert.doesNotMatch(text, /bot (?:set|apply)[^\n]*xhigh/);
});

// --- review loop, pull requests ---------------------------------------------------------------

/** The line of a numbered rule. */
const rule = (text, number) => new RegExp(`^${number}\\. .*$`, 'm').exec(text)?.[0] ?? '';

/** The report format of evidence-review, filled in as a `spec` or `change` review would. */
function filledReport(text, kind) {
  const template = /^## Report\n[\s\S]*?^```text\n([\s\S]*?)^```$/m.exec(text)?.[1] ?? '';
  const values = { Verdict: 'fail', Mode: kind, Head: 'a'.repeat(40), Base: 'b'.repeat(40), Reviewed: '2026-01-01T00:00:00.000Z', Repeated: '1, 3' };
  const other = kind === 'spec' ? '(change' : '(spec';
  return template.split('\n').filter((line) => !line.includes(other)).map((line) => /^([A-Z][A-Za-z ]*):/.exec(line)?.[1])
    .filter(Boolean).map((name) => `${name}: ${values[name] ?? 'x'}`).join('\n');
}

/** Where the skills and lib/loop.mjs disagree about the review loop. */
function loopProblems({ orchestrator = ORCHESTRATOR_SKILL, review = EVIDENCE_REVIEW } = {}) {
  const problems = [];
  const counts = { two: 2, three: 3, four: 4 };
  if (!rule(orchestrator, 8).includes('`roadmap-ctl loop DEMO-3`')) problems.push('rule 8 command');
  if (counts[/\b(two|three|four) in a row\b/.exec(rule(orchestrator, 8))?.[1]] !== MAX_FAILS) problems.push('rule 8 limit');
  if (!/list in `Repeated` the numbers of your last blocking findings[^.]* such as `1, 3`, or write `none`/.test(rule(review, 10))) problems.push('rule 10');
  if (!rule(review, 11).includes('outside any code block: `roadmap-ctl loop` reads them')) problems.push('rule 11');
  if (!/^Repeated: none \| <numbers>/m.test(review)) problems.push('Repeated line');
  for (const [kind, of] of [['spec', '2026-01-01T00:00:00.000Z'], ['change', 'a'.repeat(40)]]) {
    const verdict = readVerdict(filledReport(review, kind));
    if (verdict?.mode !== kind || verdict.of !== of || verdict.repeated !== true) problems.push(`${kind} report`);
  }
  return problems;
}

test('the skills describe the review loop that roadmap-ctl counts', () => {
  assert.deepEqual(loopProblems(), []);
  const orchestrator = (from, to) => loopProblems({ orchestrator: broken(ORCHESTRATOR_SKILL, from, to) });
  const review = (from, to) => loopProblems({ review: broken(EVIDENCE_REVIEW, from, to) });
  assert.deepEqual(orchestrator('`roadmap-ctl loop DEMO-3`', 'the table'), ['rule 8 command']);
  assert.deepEqual(orchestrator('three in a row', 'four in a row'), ['rule 8 limit']);
  assert.deepEqual(review('the numbers of your last blocking findings', 'your last blocking findings'), ['rule 10']);
  assert.deepEqual(review('`roadmap-ctl loop` reads them', 'the orchestrator reads them'), ['rule 11']);
  assert.deepEqual(review('Repeated: none | <numbers>', 'Again: none | <numbers>'), ['Repeated line', 'spec report', 'change report']);
  assert.deepEqual(review('Mode: change | spec', 'Kind: change | spec'), ['spec report', 'change report']);
  assert.deepEqual(review('Head: <full SHA>', 'Commit: <full SHA>'), ['change report']);
  assert.deepEqual(review('Reviewed: <updatedAt', 'Read: <updatedAt'), ['spec report']);
});

const withoutPrCheck = ({ orchestrator = ORCHESTRATOR_SKILL, review = EVIDENCE_REVIEW, worker = WORKER_SKILL } = {}) => (
  Object.entries({ orchestrator: rule(orchestrator, 12), review: rule(review, 7), worker: rule(worker, 7) })
    .filter(([, text]) => !text.includes('`roadmap-ctl pr check')).map(([name]) => name));

test('the worker, the reviewer and the orchestrator each run pr check', () => {
  assert.deepEqual(withoutPrCheck(), []);
  assert.deepEqual(withoutPrCheck({ orchestrator: broken(ORCHESTRATOR_SKILL, '`roadmap-ctl pr check <n>` and ', '') }), ['orchestrator']);
  assert.deepEqual(withoutPrCheck({ review: broken(EVIDENCE_REVIEW, '`roadmap-ctl pr check <n>`', 'A command') }), ['review']);
  assert.deepEqual(withoutPrCheck({ worker: broken(WORKER_SKILL, '`roadmap-ctl pr check', '`check') }), ['worker']);
});

/** Pushes and PR edits that would take the wrong branch in a worktree whose local branch has another name than the PR branch. */
function stackProblems(text) {
  const pushes = [...text.matchAll(/git push[^\n`]*/g)].map(([command]) => command);
  const edits = [...text.matchAll(/gh pr edit[^\n`]*/g)].map(([command]) => command);
  return [
    ...pushes.filter((command) => !command.endsWith(' origin HEAD:refs/heads/<PR branch>')
      || !command.includes(' --force-with-lease=refs/heads/<PR branch>:<last pushed SHA> ')),
    ...edits.filter((command) => !command.startsWith('gh pr edit <n> ')),
    ...(pushes.length && edits.length ? [] : ['no command']),
  ];
}

test('stacked-pr pushes HEAD with a lease on a SHA and names the PR it edits', () => {
  assert.deepEqual(stackProblems(STACKED_PR), []);
  for (const [from, to] of [['origin HEAD:refs/heads/<PR branch>', 'origin <PR branch>'], ['<PR branch>:<last pushed SHA>', '<PR branch>'],
    ['--force-with-lease=refs/heads/<PR branch>:<last pushed SHA>', '--force'], ['gh pr edit <n>', 'gh pr edit']]) {
    assert.equal(stackProblems(broken(STACKED_PR, from, to)).length, 1, from);
  }
  assert.deepEqual(stackProblems(''), ['no command']);
});

/** The commit types, the headings in order and the length of a PR body that worker-rules names in rules 10 and 11. */
function writingRules(text) {
  const names = (part) => [...(part ?? '').matchAll(/`([^`]+)`/g)].map(([, name]) => name);
  return {
    types: names(/with type ([^.]*)\./.exec(rule(text, 10))?.[1]),
    headings: names(/`##` headings in order[^:]*: ([^.]*)\./.exec(text)?.[1]),
    lines: Number(/Body: Korean, (\d+) lines at most/.exec(text)?.[1]),
  };
}

test('pr check uses the types, headings and length of the worker-rules skill', () => {
  const expected = { types: TYPES, headings: HEADINGS, lines: MAX_LINES };
  assert.deepEqual(writingRules(WORKER_RULES), expected);
  for (const [from, to] of [['`docs` or `chore`', '`docs`, `perf` or `chore`'], ['`배경`, `변경 사항`', '`변경 사항`, `배경`'], ['40 lines at most', '50 lines at most']]) {
    assert.notDeepEqual(writingRules(broken(WORKER_RULES, from, to)), expected, from);
  }
});

/** Lines with a time in them. Agents rush or cut corners to meet a target, so the skills give none. */
const timedLines = (texts) => texts.flatMap((text) => text.split('\n')).filter((line) => /[0-9]+ ?-?(minutes?|hours?|분|시간)/.test(line));

test('the skills and SOUL.md set no time targets', () => {
  const skills = readdirSync(path.join(HARNESS, 'skills'), { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .map(({ name }) => read(`skills/${name}/SKILL.md`));
  assert.ok(skills.length >= 7);
  const timed = timedLines([...skills, SOUL]);
  assert.equal(timed.length, 1);
  assert.ok(timed[0].includes('Run suites over 5 minutes once'));
  for (const target of ['Finish within 30 minutes.', 'a 2-hour limit', '리뷰는 20분 안에 끝낸다.', '1시간 이내']) {
    assert.equal(timedLines([...skills, `${SOUL}\n${target}\n`]).length, 2, target);
  }
});

// --- complexity low ---------------------------------------------------------------------------

const LOW_RULES = ['C1', 'C2', 'C3', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'];

/** Conditions and redlines that are not there exactly once, and an upgrade that would leave the old PR open. */
function lowTriageProblems(text) {
  const items = [...text.matchAll(/^- \*\*([CR]\d) [^*\n]+\*\*/gm)].map(([, id]) => id);
  const problems = LOW_RULES.filter((id) => items.filter((item) => item === id).length !== 1);
  if (items.some((id) => !LOW_RULES.includes(id))) problems.push('unknown item');
  const upgrade = text.split(/^## /m).find((section) => section.startsWith('Upgrade\n')) ?? '';
  const [close, raise] = ['gh pr close', 'roadmap-ctl meta set'].map((command) => upgrade.indexOf(command));
  if (close < 0 || raise < close) problems.push('upgrade order');
  return problems;
}

test('low-triage keeps its ten rules and closes the PR before it raises the issue', () => {
  assert.deepEqual(lowTriageProblems(LOW_TRIAGE), []);
  for (const id of LOW_RULES) {
    const item = new RegExp(`^- \\*\\*${id} .*\\n`, 'm').exec(LOW_TRIAGE)[0];
    assert.deepEqual(lowTriageProblems(broken(LOW_TRIAGE, item, '')), [id]);
    assert.deepEqual(lowTriageProblems(broken(LOW_TRIAGE, item, item + item)), [id]);
  }
  const [close] = /^ *gh pr close .*\n/m.exec(LOW_TRIAGE);
  const [raise] = /^ *roadmap-ctl meta set .*\n/m.exec(LOW_TRIAGE);
  assert.deepEqual(lowTriageProblems(broken(LOW_TRIAGE, close + raise, raise + close)), ['upgrade order']);
  assert.deepEqual(lowTriageProblems(broken(LOW_TRIAGE, close, '')), ['upgrade order']);
});

/** What would let a `low` issue leave out a stage: a missing promise in either skill, or wording that says so. */
function stageProblems({ triage = LOW_TRIAGE, orchestrator = ORCHESTRATOR_SKILL, others = [SOUL, AGENTS, SKILLS_README] } = {}) {
  const problems = [];
  if (!/`low` issue goes through all five stages[^.]*written spec[^.]*spec review[^.]*code review/.test(triage)) problems.push('triage');
  if (!/\*\*Five stages\*\*, whatever the complexity\./.test(orchestrator)) problems.push('orchestrator');
  if (!/Use the `low-triage` skill before you set `low` and in every task of a `low` issue\./.test(orchestrator)) problems.push('gate');
  const skipping = /fast.?track|패스트트랙|\bskips? (?:stages?|\d)|스펙 단계 없이/i;
  if ([triage, orchestrator, ...others].some((text) => skipping.test(text))) problems.push('skips');
  return problems;
}

test('a low issue keeps all five stages and passes the gate', () => {
  assert.deepEqual(stageProblems(), []);
  assert.deepEqual(stageProblems({ triage: broken(LOW_TRIAGE, 'a blind spec review and ', '') }), ['triage']);
  assert.deepEqual(stageProblems({ orchestrator: broken(ORCHESTRATOR_SKILL, ', whatever the complexity', '') }), ['orchestrator']);
  assert.deepEqual(stageProblems({ orchestrator: broken(ORCHESTRATOR_SKILL, 'before you set `low` and ', '') }), ['gate']);
  assert.deepEqual(stageProblems({ orchestrator: `${ORCHESTRATOR_SKILL}\nComplexity \`low\` skips 1 and 2.\n` }), ['skips']);
});

/** Who may merge what: the rule for the orchestrator, its copy in SOUL.md, and the ban for workers. */
function mergeProblems({ orchestrator = ORCHESTRATOR_SKILL, soul = SOUL, worker = WORKER_RULES } = {}) {
  const rule = /^13\. \*\*Merge only when the owner says so\.\*\* .*$/m.exec(orchestrator)?.[0] ?? '';
  const never = soul.split(/^## /m).find((section) => section.startsWith('Never\n')) ?? '';
  const line = never.split('\n').find((candidate) => candidate.startsWith('- owner가 요청하지 않은 PR을 머지하거나 승인하지 않는다.')) ?? '';
  const missing = (name, text, needed) => needed.filter((part) => !text.includes(part)).map((part) => `${name}: ${part}`);
  return [
    ...missing('skill', rule, ['One approved exception', '`low` issue', 'passed at the current head', 'contains the latest base', 'CI',
      'pre-merge gate', '`medium` and `high` always wait']),
    ...missing('soul', line, ['예외는 `complexity: low` PR 하나', '현재 head의 Stage 4 블라인드 코드 리뷰 `pass`', '최신 base를 포함', 'CI 통과', '머지 전 필수 게이트 통과',
      '`medium`과 `high`는 항상 owner 승인']),
    ...missing('worker', worker, ['Never merge or approve a PR or turn on auto-merge, not even for `low`.']),
  ];
}

test('only the orchestrator merges, and without asking only a low issue that meets every condition', () => {
  assert.deepEqual(mergeProblems(), []);
  for (const part of ['One approved exception', 'passed at the current head', 'contains the latest base', 'CI and the ', 'pre-merge gate',
    '`medium` and `high` always wait']) {
    assert.equal(mergeProblems({ orchestrator: broken(ORCHESTRATOR_SKILL, part, '') }).length, 1, part);
  }
  for (const part of ['현재 head의 ', 'head가 최신 base를 포함, ', 'CI 통과(있을 때), ', '머지 전 필수 게이트 통과', '`medium`과 `high`는 항상 owner 승인을 받는다.']) {
    assert.equal(mergeProblems({ soul: broken(SOUL, part, '') }).length, 1, part);
  }
  assert.equal(mergeProblems({ worker: broken(WORKER_RULES, ', not even for `low`', '') }).length, 1);
});

/** The slots per pool that rule 5 of the orchestrator names. */
const slotsIn = (text) => Object.fromEntries([...(/^5\. .*share `slot-lock` \(([^)]*)\)/m.exec(text)?.[1] ?? '').matchAll(/`([a-z]+)` (\d+)/g)]
  .map(([, pool, slots]) => [pool, Number(slots)]));

test('the orchestrator skill and the README name the slots that slot-lock has', () => {
  assert.deepEqual(slotsIn(ORCHESTRATOR_SKILL), POOLS);
  assert.notDeepEqual(slotsIn(broken(ORCHESTRATOR_SKILL, '`cpu` 3', '`cpu` 4')), POOLS);
  const rows = [...read('README.md').matchAll(/^\| `([a-z]+)` \| (\d+) \|/gm)].map(([, pool, slots]) => [pool, Number(slots)]);
  assert.deepEqual(Object.fromEntries(rows), POOLS);
});

/** Paths on the AGENTS.md line about files a `low` issue never changes. */
function excludedFiles(text) {
  const line = text.split('\n').find((candidate) => candidate.startsWith('- **`low` 제외 파일**')) ?? '';
  return [...line.matchAll(/`([^`]*\/[^`]*)`/g)].map(([, file]) => file);
}

const missingFiles = (text) => excludedFiles(text).filter((file) => !existsSync(path.join(HARNESS, '..', file)));

test('every file AGENTS.md keeps out of low exists', () => {
  assert.equal(excludedFiles(AGENTS).length, 6);
  assert.deepEqual(missingFiles(AGENTS), []);
  assert.deepEqual(missingFiles(broken(AGENTS, 'harness/lib/dag.mjs', 'harness/lib/gone.mjs')), ['harness/lib/gone.mjs']);
});

// --- one owner per rule, public repository, size ----------------------------------------------

const OWNED_BY_WORKER_RULES = [/co-authored-by/i, /conventional commits/i, /middle dot/i, /존댓말|polite korean/i];
const OWNED_BY_GLOBAL_SKILLS = [...OWNED_BY_WORKER_RULES, /spec-review/i, /squash/i, /needs[ -]you/i,
  /\b(?:opus|sonnet|haiku|neon|claude|gemini|gpt)\b/i];
const matching = (text, patterns) => patterns.filter((pattern) => pattern.test(text)).map(String);

test('rules with an owner elsewhere are not repeated', () => {
  assert.deepEqual(matching(ORCHESTRATOR_SKILL, OWNED_BY_WORKER_RULES), []);
  assert.deepEqual(matching(WORKER_SKILL, OWNED_BY_WORKER_RULES), []);
  assert.deepEqual(matching(AGENTS, OWNED_BY_GLOBAL_SKILLS), []);
  for (const copied of ['Conventional Commits', 'Squash merge', 'Needs you', 'Opus 5.6', 'spec-review', 'middle dot', 'Co-Authored-By',
    '존댓말']) {
    assert.equal(matching(`${AGENTS}\n- ${copied}\n`, OWNED_BY_GLOBAL_SKILLS).length, 1, copied);
  }
});

/** What the one line about polite Korean leaves out: a kind of text it must cover, or an ending it must show. */
function politeGaps(text, kinds) {
  const line = text.split('\n').find((candidate) => candidate.includes('존댓말')) ?? '';
  return [...kinds, '`~합니다`', '`~했습니다`'].filter((needed) => !line.includes(needed));
}

test('worker-rules and SOUL.md ask for polite Korean in the same places', () => {
  const rules = ['PR bodies', 'PR reviews and comments', 'Linear comments'];
  const soul = ['PR 본문', 'PR 리뷰/코멘트', 'Linear 코멘트'];
  assert.deepEqual(politeGaps(WORKER_RULES, rules), []);
  assert.deepEqual(politeGaps(SOUL, soul), []);
  assert.deepEqual(politeGaps(broken(WORKER_RULES, 'and Linear comments are', 'are'), rules), ['Linear comments']);
  assert.deepEqual(politeGaps(broken(SOUL, 'PR 본문, ', ''), soul), ['PR 본문']);
});

/** What the kit no longer says about its two readers: Linear gets the forms, GitHub and the owner get plain explanations. */
function audienceGaps({ review = EVIDENCE_REVIEW, worker = WORKER_SKILL, soul = SOUL } = {}) {
  const line = (name) => soul.split('\n').find((candidate) => candidate.startsWith(`- **${name}**`)) ?? '';
  const skill = ['for Linear only', 'GitHub PR', 'as a person would', 'stage numbers', 'AI or model names', 'unless the PR itself is about them'];
  const needed = {
    review: [rule(review, 12), [...skill, 'line names of the report']],
    worker: [rule(worker, 10), [...skill, 'report line names']],
    writing: [line('글'), ['GitHub PR 리뷰와 코멘트', '사람이 쓴 것처럼', '리뷰 보고 양식', '단계 번호', 'AI/모델 이름', 'PR이 그것을 다룰 때가 아니면', 'Linear 댓글에만']],
    report: [line('보고'), ['억지로 줄이지 않는다', '전문 용어를 쉽게 풀어', '무엇을 하는지', '왜 필요한지', '어떤 효과가 있는지', '확인하지 않은 것은 확인하지 않았다고']],
  };
  const gaps = Object.entries(needed).flatMap(([name, [text, parts]]) => parts.filter((part) => !text.includes(part)).map((part) => `${name}: ${part}`));
  return line('보고').includes('짧게') ? [...gaps, 'report: 짧게'] : gaps;
}

test('the forms for Linear stay out of GitHub, and the owner gets a full explanation', () => {
  assert.deepEqual(audienceGaps(), []);
  const review = (from, to) => audienceGaps({ review: broken(EVIDENCE_REVIEW, from, to) });
  const worker = (from, to) => audienceGaps({ worker: broken(WORKER_SKILL, from, to) });
  const soul = (from, to) => audienceGaps({ soul: broken(SOUL, from, to) });
  assert.deepEqual(review('stage numbers such as `Stage 4`, ', ''), ['review: stage numbers']);
  assert.deepEqual(review(', unless the PR itself is about them', ''), ['review: unless the PR itself is about them']);
  assert.deepEqual(worker('This form is for Linear only: in', 'In'), ['worker: for Linear only']);
  assert.deepEqual(worker(', unless the PR itself is about them', ''), ['worker: unless the PR itself is about them']);
  assert.deepEqual(soul(', 단계 번호(`Stage 4`)', ''), ['writing: 단계 번호']);
  assert.deepEqual(soul('PR이 그것을 다룰 때가 아니면 ', ''), ['writing: PR이 그것을 다룰 때가 아니면']);
  assert.deepEqual(soul('왜 필요한지, ', ''), ['report: 왜 필요한지']);
  assert.deepEqual(soul('남은 일 순서로 쓴다', '남은 일 순서로 짧게 쓴다'), ['report: 짧게']);
});

const publicProblems = (text) => matching(text, [...Object.values(GUARDS), BANNED_PUNCT]);

test('the kit contains nothing a public repository must not', () => {
  for (const text of [SOUL, SETUP, AGENTS]) assert.deepEqual(publicProblems(text), []);
  assert.equal(publicProblems(`${SETUP}\n/Users${'/'}someone/x`).length, 1);
  assert.equal(publicProblems(`${SOUL}\nAB${'-'}12`).length, 1);
  assert.equal(publicProblems(`${AGENTS}\na \u2014 b`).length, 1);
});

test('both skills pass skills-ctl check', () => {
  const { skills, problems } = checkSkills({ dir: path.join(HARNESS, 'skills') });
  assert.deepEqual(problems, []);
  const names = skills.map(({ name }) => name);
  for (const name of ['linear-roadmap-harness', 'issue-worker-protocol']) assert.ok(names.includes(name), name);
});

test('AGENTS.md stays thin and covers this repository', () => {
  assert.ok(lineCount(AGENTS) >= 5 && lineCount(AGENTS) <= 15);
  for (const needed of ['Node 26+', 'ESM', 'npm 의존성 0개', '`cd harness && node --test`', '--experimental-test-coverage', 'Public', 'DEMO-*',
    'SSOT', '`worker-rules`', '`issue-worker-protocol`']) {
    assert.ok(AGENTS.includes(needed), needed);
  }
  assert.equal(existsSync(path.join(HARNESS, '..', 'CLAUDE.md')), false);
});

test('SOUL.md is small and ready to copy as it is', () => {
  assert.ok(lineCount(SOUL) <= 40);
  assert.ok(Buffer.byteLength(SOUL) <= 4000);
  // Orca shows the first paragraph as the description of the bot and cuts it off.
  const [title, blank, purpose, end] = SOUL.split('\n');
  assert.match(title, /^# \S/);
  assert.deepEqual([blank, end], ['', '']);
  assert.ok(purpose.length > 0 && [...purpose].length <= 100);
  // `bot apply` copies bytes; nothing would fill a placeholder in.
  assert.doesNotMatch(SOUL, /<[^>\n]+>|\{\{|TODO/);
});

test('SETUP.md has its eight sections in order', () => {
  assert.ok(lineCount(SETUP) <= 120);
  assert.deepEqual([...SETUP.matchAll(/^## (.+)$/gm)].map(([, heading]) => heading), [
    '준비물', 'CLI와 스킬 설치', '봇 만들기', '커넥터', '봇 설정 적용', '자동화', '동작 확인', '갱신, 되돌리기, 이전',
  ]);
});

// --- bot apply --------------------------------------------------------------------------------

test('bot apply installs the SOUL.md of this repository by default', async (t) => {
  const botsDir = mkdtempSync(path.join(os.tmpdir(), 'roadmap-kit-'));
  t.after(() => rmSync(botsDir, { recursive: true, force: true }));
  mkdirSync(path.join(botsDir, 'DemoBot'));
  const orca = createFakeOrca({ ...loadDemo(), bots: [{ id: 'bot-demo', name: 'DemoBot' }] });
  const apply = async () => {
    const { code, json } = await runCli(['bot', 'apply', 'DemoBot', '--json'], { orca, env: { ORCA_BOTS_DIR: botsDir } });
    assert.equal(code, 0);
    return json.result;
  };

  assert.deepEqual([(await apply()).soulChanged, readFileSync(path.join(botsDir, 'DemoBot', 'SOUL.md'), 'utf8')], [true, SOUL]);
  const again = await apply();
  assert.deepEqual([again.soulChanged, again.backupPath], [false, null]);
  assert.deepEqual(readdirSync(path.join(botsDir, 'DemoBot')), ['SOUL.md']);
  const { agent, model, effort } = ORCHESTRATOR;
  assert.deepEqual(callsOf(orca, 'setBot'), [['DemoBot', { agent, model, effort }], ['DemoBot', { agent, model, effort }]]);
});
