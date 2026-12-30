import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { stepsFor } from '../lib/loop.mjs';
import { RoadmapError } from '../lib/sync.mjs';
import { runCli } from '../test-support/cli.mjs';
import {
  FakeOrcaError, PARENT, WORKSPACE_ID, addIssue, callsOf, createFakeOrca, findIssue, loadDemo, readGolden, relate, setState,
} from '../test-support/demo.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'bin', 'roadmap-ctl.mjs');
const SKILLS_CLI = path.join(ROOT, 'bin', 'skills-ctl.mjs');
const SLOT_CLI = path.join(ROOT, 'bin', 'slot-lock.mjs');
const SNAP_CLI = path.join(ROOT, 'bin', 'snap-ctl.mjs');
const INSTALLED = ['roadmap-ctl', 'skills-ctl', 'slot-lock', 'snap-ctl'];

function temporaryDirectory(t) {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'cli-test-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** Mutations that record their arguments and answer with `result`, or throw it when it is an error. */
function recordingMutations(result = { identifier: 'DEMO-9', url: 'https://linear.app/demo/issue/DEMO-9', changed: true, meta: {} }) {
  const calls = [];
  const names = ['createRoadmap', 'createIssue', 'setMeta', 'addDependency', 'removeDependency'];
  const mutations = Object.fromEntries(names.map((name) => [name, async ({ orca, onWarning, ...args }) => {
    calls.push([name, args]);
    if (result instanceof Error) throw result;
    return result;
  }]));
  return { mutations, calls, orca: createFakeOrca(loadDemo()) };
}

// --- status and ready -------------------------------------------------------------------------

test('status --json prints the snapshot and nothing else on stdout', async () => {
  const demo = loadDemo();
  assert.deepEqual((await runCli(['status', '--parent', PARENT, '--json'], { orca: createFakeOrca(demo) })).json,
    { ok: true, result: readGolden() });

  addIssue(demo, 'DEMO-20', { description: 'no meta' });
  const { code, json, stderr } = await runCli(['status', '--parent', PARENT, '--json'], { orca: createFakeOrca(demo) });
  assert.equal(code, 0);
  assert.equal(json.result.warnings.length, 1);
  assert.match(stderr, /^roadmap-ctl: info: DEMO-20 has no roadmap-meta block \[meta_missing\]\n$/);
});

test('status for people names every issue and the ready line', async () => {
  const demo = loadDemo();
  setState(demo, 'DEMO-3', 'Done');
  const { code, stdout, stderr } = await runCli(['status', '--parent', PARENT], { orca: createFakeOrca(demo) });
  assert.equal(code, 0);
  for (const { identifier, title } of demo.issues) {
    assert.ok(stdout.includes(identifier), identifier);
    assert.ok(stdout.includes(title), title);
  }
  assert.match(stdout, /^Ready: DEMO-4, DEMO-5, DEMO-6$/m);
  assert.match(stdout, /^Progress 1\/5 \(20%\)/m);
  assert.match(stdout, /^Wave 2: DEMO-7$/m);
  assert.match(stdout, /제안 \/ L1 \(DEMO-8\)/);
  assert.equal(stderr.includes('undefined'), false);
});

test('issue text cannot send control sequences to the terminal', async () => {
  const demo = loadDemo();
  findIssue(demo, 'DEMO-4').title = 'evil\u001b[2J\u009b31m\u202etitle\nReady: DEMO-4';
  addIssue(demo, 'DEMO-20', { description: '```roadmap-meta\nsoft_deps: ["\\u001b[31mx"]\nlane: "\\u001b]0;x\\u0007"\n```' });
  for (const command of ['status', 'ready']) {
    const { stdout, stderr } = await runCli([command, '--parent', PARENT], { orca: createFakeOrca(demo) });
    assert.doesNotMatch(stdout + stderr, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e]/);
    assert.doesNotMatch(stdout, /^Ready: DEMO-4$/m);
  }
});

test('status --no-orca skips Orca session data', async () => {
  const orca = createFakeOrca(loadDemo());
  const { json } = await runCli(['status', '--parent', PARENT, '--no-orca', '--json'], { orca });
  assert.equal(json.result.orca.available, false);
  assert.deepEqual(callsOf(orca, 'listWorktrees'), []);
});

/** DEMO-3 done, and one ready issue already being worked on. */
function readyDemo() {
  const demo = loadDemo();
  setState(demo, 'DEMO-3', 'Done');
  demo.workers.run_demo_b = [
    { dispatchId: 'ctx_5', taskId: 'task_5', state: 'ready', outcome: 'in_progress', liveness: 'live', terminalState: 'active', workspace: 'x' },
    { dispatchId: 'ctx_4', taskId: 'task_4', state: 'succeeded', liveness: 'live', terminalState: 'reclaimable', workspace: 'x' },
  ];
  demo.tasks.run_demo_b = [
    { id: 'task_5', status: 'dispatched', title: 'DEMO-5 brainstorm' }, { id: 'task_4', status: 'completed', title: 'DEMO-4 brainstorm' },
  ];
  return demo;
}

test('ready --json lists what can be dispatched', async () => {
  const { code, json: { result } } = await runCli(['ready', '--parent', PARENT, '--json'], { orca: createFakeOrca(readyDemo()) });
  assert.equal(code, 0);
  assert.deepEqual(Object.keys(result), ['schemaVersion', 'generatedAt', 'scope', 'orchestrator', 'ready', 'startFlags', 'dispatchable', 'inFlight',
    'active', 'blocked', 'waves', 'warnings']);
  assert.deepEqual(Object.keys(result.ready[0]), ['identifier', 'title', 'url', 'lane', 'code', 'complexity', 'domain', 'phase', 'wave',
    'inFlight', 'routing']);
  assert.deepEqual(result.ready.map(({ identifier }) => identifier), ['DEMO-4', 'DEMO-5', 'DEMO-6']);
  assert.deepEqual(result.dispatchable, ['DEMO-4', 'DEMO-6'], 'a finished worker does not hold DEMO-4 back');
  assert.deepEqual(result.inFlight, ['DEMO-5']);
  assert.deepEqual(result.active, []);
  assert.deepEqual(result.blocked, [
    { identifier: 'DEMO-7', title: '전체 흐름 통합 검증', unmetHardDeps: ['DEMO-4', 'DEMO-5', 'DEMO-6'], inCycle: false },
  ]);
  assert.deepEqual(result.waves[0], { index: 1, issues: ['DEMO-4', 'DEMO-5', 'DEMO-6'] });
});

test('ready --json gives the worker-start flags of every open issue', async () => {
  const flagsOf = async (demo) => (await runCli(['ready', '--parent', PARENT, '--json'], { orca: createFakeOrca(demo) })).json.result.startFlags;
  const flags = await flagsOf(readyDemo());
  assert.deepEqual(Object.keys(flags), ['DEMO-4', 'DEMO-5', 'DEMO-6', 'DEMO-7', 'DEMO-8'], 'DEMO-3 is done');
  assert.deepEqual(flags['DEMO-6'], {
    brainstorm: '--agent claude --model claude-opus-5-6 --effort xhigh',
    impl: '--agent claude --model claude-opus-5-6 --effort xhigh',
    review: '--agent antigravity --model gemini-4-neon-xhigh',
  });
  assert.equal(flags['DEMO-4'].review, '--agent antigravity --model gemini-4-neon --effort high');
  assert.ok((await flagsOf(loadDemo()))['DEMO-3'], 'an active issue is not ready, but its later stages need workers');
});

test('an issue set to domain design gets max, a frontend issue does not', async () => {
  const orca = createFakeOrca(readyDemo());
  const authorFlags = async () => {
    const { json: { result } } = await runCli(['ready', '--parent', PARENT, '--json'], { orca });
    const { brainstorm, impl, review } = result.startFlags['DEMO-6'];
    assert.equal(review, '--agent antigravity --model gemini-4-neon-xhigh');
    return [brainstorm, impl];
  };
  const opus = (effort) => `--agent claude --model claude-opus-5-6 --effort ${effort}`;
  assert.deepEqual(await authorFlags(), [opus('xhigh'), opus('xhigh')], 'DEMO-6 is a high frontend issue');
  const { code, json } = await runCli(['meta', 'set', 'DEMO-6', 'domain=design', '--json'], { orca });
  assert.deepEqual([code, json.result.changed, json.result.meta.domain], [0, true, 'design']);
  assert.deepEqual(await authorFlags(), [opus('max'), opus('max')]);
});

test('ready --json keeps the orchestrator at high while a high-complexity issue is ready or active', async () => {
  const demo = readyDemo();
  for (const state of ['Todo', 'In Progress']) {
    setState(demo, 'DEMO-6', state);
    const { json: { result } } = await runCli(['ready', '--parent', PARENT, '--json'], { orca: createFakeOrca(demo) });
    assert.equal(result.startFlags['DEMO-6'].review, '--agent antigravity --model gemini-4-neon-xhigh', 'DEMO-6 has high complexity');
    assert.equal(result.orchestrator.effort, 'high', state);
  }
});

test('ready routes each issue', async () => {
  const { json: { result } } = await runCli(['ready', '--parent', PARENT, '--json'], { orca: createFakeOrca(readyDemo()) });
  const routingOf = (key) => {
    const { brainstorm, impl, review } = result.ready.find(({ identifier }) => identifier === key).routing;
    return [brainstorm.model, brainstorm.effort, impl.model, impl.effort, review.effort, review.intendedEffort, review.recheckEffort];
  };
  assert.deepEqual(routingOf('DEMO-6'), ['claude-opus-5-6', 'xhigh', 'claude-opus-5-6', 'xhigh', 'xhigh', 'xhigh', 'high']);
  assert.deepEqual(routingOf('DEMO-4'), ['claude-opus-5-6', 'high', 'claude-opus-5-6', 'high', 'high', 'high', 'high']);
});

test('ready never offers issues whose dependencies are contradictory or incomplete', async () => {
  const demo = loadDemo();
  setState(demo, 'DEMO-3', 'Done');
  relate(demo, 'DEMO-4', 'blocks', 'DEMO-3');
  demo.truncatedRelations.push('DEMO-5');
  const { code, json: { result } } = await runCli(['ready', '--parent', PARENT, '--json'], { orca: createFakeOrca(demo) });
  assert.equal(code, 0);
  assert.deepEqual([result.dispatchable, result.ready.map(({ identifier }) => identifier)], [['DEMO-6'], ['DEMO-6']]);
  assert.deepEqual(result.warnings.map(({ code: warning }) => warning), ['cycle_detected', 'relations_truncated']);
});

test('ready for people shows routes and blockers', async () => {
  const { stdout } = await runCli(['ready', '--parent', PARENT], { orca: createFakeOrca(readyDemo()) });
  assert.match(stdout, /^Dispatchable: DEMO-4, DEMO-6$/m);
  assert.match(stdout, /DEMO-5 .*already in flight/);
  assert.match(stdout, /impl claude\/claude-opus-5-6@xhigh/);
  assert.match(stdout, /^Blocked: DEMO-7 <- DEMO-4, DEMO-5, DEMO-6$/m);
});

test('a dependency cycle shows up without failing the command', async () => {
  const demo = loadDemo();
  relate(demo, 'DEMO-7', 'blocks', 'DEMO-3');
  const { code, stdout, stderr } = await runCli(['status', '--parent', PARENT], { orca: createFakeOrca(demo) });
  assert.equal(code, 0);
  assert.match(stdout, /^Unscheduled: .*DEMO-3 \(cycle\)/m);
  assert.match(stderr, /error: Dependency cycle/);
});

test('scope: flags replace the environment, the environment beats auto', async () => {
  const scopeFor = async (argv, env) => {
    const { json } = await runCli(['status', '--no-orca', '--json', ...argv], { env, orca: createFakeOrca(loadDemo()) });
    return json.ok ? json.result.scope.kind : json.error.code;
  };
  assert.equal(await scopeFor([], {}), 'team');
  assert.equal(await scopeFor([], { ROADMAP_PARENT: PARENT }), 'parent');
  assert.equal(await scopeFor(['--team', 'DEMO'], { ROADMAP_PARENT: PARENT }), 'team');
  assert.equal(await scopeFor(['--parent', PARENT], { ROADMAP_PROJECT: 'Library', ROADMAP_TEAM: 'NOPE' }), 'parent');
  assert.equal(await scopeFor([], { ROADMAP_PROJECT: 'Missing' }), 'not_found');
  assert.equal(await scopeFor([], { ROADMAP_PARENT: 'not a key' }), 'invalid_argument');
  assert.equal(await scopeFor([], { ROADMAP_TEAM: 'NOPE' }), 'not_found');

  const orca = createFakeOrca(loadDemo());
  await runCli(['status', '--parent', PARENT], { env: { ROADMAP_WORKSPACE: WORKSPACE_ID }, orca });
  assert.deepEqual(callsOf(orca, 'listTeams'), []);
});

// --- loop -------------------------------------------------------------------------------------

const [HEAD_1, HEAD_2] = ['1'.repeat(40), '2'.repeat(40)];
const fail = (head, extra = '') => `Verdict: fail\nMode: change\nHead: ${head}\n${extra}`;

/** Runs `loop DEMO-3` on these comment bodies. `answer` changes what Orca returns. */
async function runLoop(bodies, { argv = ['DEMO-3', '--json'], answer = (result) => result } = {}) {
  const demo = loadDemo();
  demo.comments['DEMO-3'] = bodies.map((body, index) => (
    { id: `comment-${index + 1}`, body, bodyTruncated: false, createdAt: `2026-01-02T00:0${index}:00.000Z` }));
  const orca = createFakeOrca(demo, { getIssue: async (id, options, original) => answer(await original(id, options)) });
  return { ...await runCli(['loop', ...argv], { orca }), orca };
}

test('loop --json returns the same eight keys for every kind of issue', async () => {
  const cases = [
    [[], { mode: null, fails: 0, action: 'none', last: null, reviews: { spec: 0, change: 0 } }],
    [[fail(HEAD_1), fail(HEAD_2, 'Repeated: 1')], {
      mode: 'change', fails: 2, action: 'relay', reviews: { spec: 0, change: 2 },
      last: { id: 'comment-2', createdAt: '2026-01-02T00:01:00.000Z', readable: true, verdict: 'fail', mode: 'change', of: HEAD_2, repeated: true },
    }],
    [[fail(HEAD_1), 'VERDICT: APPROVE'], {
      mode: null, fails: null, action: 'unreadable', reviews: { spec: 0, change: 1 },
      last: { id: 'comment-2', createdAt: '2026-01-02T00:01:00.000Z', readable: false },
    }],
  ];
  for (const [bodies, loop] of cases) {
    const { code, json, stderr, orca } = await runLoop(bodies);
    assert.deepEqual([code, stderr], [0, '']);
    assert.deepEqual(json, { ok: true, result: { identifier: 'DEMO-3', complexity: 'high', ...loop, steps: stepsFor(loop) } }, loop.action);
    assert.deepEqual(orca.calls, [['getIssue', 'DEMO-3', { workspace: undefined, comments: true }]], 'one read and nothing else');
  }
});

test('loop reads the complexity from the issue', async () => {
  const withComplexity = (value) => (result) => ({ ...result, issue: { ...result.issue, description: value && `\`\`\`roadmap-meta\ncomplexity: ${value}\n\`\`\`` } });
  const run = async (value) => {
    const { json: { result } } = await runLoop([fail(HEAD_1), fail(HEAD_2, 'Repeated: 1')], { answer: withComplexity(value) });
    return [result.complexity, result.action];
  };
  assert.deepEqual(await run('low'), ['low', 'upgrade']);
  assert.deepEqual(await run('high'), ['high', 'relay']);
  for (const value of ['huge', '', null]) assert.deepEqual(await run(value), [null, 'relay'], String(value));
});

test('loop for people starts with the action and the newest review', async () => {
  const { code, stdout } = await runLoop([fail(HEAD_1)], { argv: ['DEMO-3'] });
  assert.equal(code, 0);
  assert.deepEqual(stdout.split('\n').slice(0, 3),
    ['DEMO-3: fix', `Newest review: change fail, 1 in a row, of ${HEAD_1}`, '1. Send the findings to the worker who did the work.']);
  assert.match((await runLoop([], { argv: ['DEMO-3'] })).stdout, /^DEMO-3: none\n1\. /);
  assert.match((await runLoop(['VERDICT: APPROVE'], { argv: ['DEMO-3'] })).stdout, /^DEMO-3: unreadable\n1\. Comment comment-1 /);
  const evil = await runLoop(['Verdict: pass\nMode: spec\nReviewed: x\u001b[2J\u202e\n'], { argv: ['DEMO-3'] });
  assert.doesNotMatch(evil.stdout, /[\u0000-\u0009\u000b-\u001f\u202e]/);
});

test('loop does not count when a comment may be missing', async () => {
  const comments = (change) => (result) => ({ ...result, comments: change(result.comments) });
  const meta = (change) => (result) => ({ ...result, meta: { ...result.meta, ...change } });
  const cases = {
    'more comments': [meta({ sections: { comments: { hasMore: true } } }), []],
    'a partial answer': [meta({ partial: true }), []],
    'no list': [comments(() => undefined), []],
    'a cut comment': [comments(([first, second]) => [first, { ...second, bodyTruncated: true }]), ['comment-2']],
  };
  for (const [name, [answer, truncated]] of Object.entries(cases)) {
    const { code, json, stderr } = await runLoop([fail(HEAD_1), 'long text'], { answer });
    assert.deepEqual([code, json.error.code, json.error.data], [3, 'comments_incomplete', { truncated }], name);
    for (const id of truncated) assert.ok(json.error.message.includes(id) && stderr.includes(id), name);
  }
});

test('loop passes Orca errors on and refuses anything but one issue key', async () => {
  const failing = createFakeOrca(loadDemo(), { getIssue: () => { throw new FakeOrcaError('linear_network_error'); } });
  const { code, json } = await runCli(['loop', 'DEMO-3', '--json'], { orca: failing });
  assert.deepEqual([code, json.error.code], [1, 'linear_network_error']);
  for (const [argv, expected] of [[[], 'usage'], [['DEMO-3', 'DEMO-4'], 'usage'], [['DEMO'], 'invalid_argument'], [['--team', 'DEMO'], 'usage']]) {
    const orca = createFakeOrca(loadDemo());
    const refused = await runCli(['loop', ...argv, '--json'], { orca });
    assert.deepEqual([refused.code, refused.json.error.code, orca.calls], [2, expected, []], argv.join(' '));
  }
});

// --- pr check ---------------------------------------------------------------------------------

// Joined or escaped, so that this file passes the check it tests.
const NOREPLY = ['1+dev', 'users.noreply.github.com'].join('@');
const PRIVATE_EMAIL = ['someone', 'corp.example.net'].join('@');
const HOME_PATH = `/Users${'/'}someone/notes`;
const TOKEN = `gh${'p_'}${'a1'.repeat(12)}`;
const EM_DASH = '\u2014';
const PR_TITLE = 'feat: 로그인 추가 (DEMO-3)';
const PR_BODY = '## 배경\n\n로그인이 없습니다.\n\n## 검증\n\n- 테스트가 통과합니다.\n';

/** A repository with one commit on main, which is also origin/main, and the PR branch checked out. */
function prRepo(t) {
  const dir = path.join(temporaryDirectory(t), 'repo');
  mkdirSync(dir);
  const git = (args, email = NOREPLY) => {
    const identity = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((role) => [[`GIT_${role}_NAME`, 'Dev'], [`GIT_${role}_EMAIL`, email]]));
    const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...identity };
    const { status, stdout, stderr } = spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
    assert.equal(status, 0, `git ${args.join(' ')}: ${stderr}`);
    return stdout.trim();
  };
  /** Writes files, or deletes those that are null, commits and returns the first seven digits of the SHA. */
  const commit = (message, files = {}, email = NOREPLY) => {
    for (const [file, content] of Object.entries(files)) {
      if (content === null) rmSync(path.join(dir, file));
      else writeFileSync(path.join(dir, file), content);
    }
    git(['add', '-A']);
    git(['commit', '-q', '--allow-empty', '-m', message], email);
    return git(['rev-parse', 'HEAD']).slice(0, 7);
  };
  git(['init', '-q', '-b', 'main']);
  commit('chore: 시작', { 'a.txt': 'one\n' });
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  git(['checkout', '-q', '-b', 'feat/login']);
  return { dir, git, commit };
}

/** Runs `pr check` in the repository. `pullRequest` is what `gh pr view` answers; without it gh fails. */
async function runPrCheck(repo, { argv, env = {}, title = PR_TITLE, body = PR_BODY, pullRequest } = {}) {
  const calls = [];
  const execFileInRepo = (command, args, options, done) => {
    calls.push([command, ...args]);
    if (command !== 'gh') return execFile(command, args, { ...options, cwd: repo.dir }, done);
    if (pullRequest === undefined) return done(new Error('exit 1'), '', 'no pull request found\n');
    return done(null, typeof pullRequest === 'string' ? pullRequest : JSON.stringify(pullRequest), '');
  };
  const result = await runCli(['pr', 'check', ...argv ?? ['--title', title, '--body-file', '-'], '--json'],
    { env: { PATH: process.env.PATH, ...env }, execFile: execFileInRepo, readStdin: async () => body });
  const problems = (result.json.result ?? result.json.error.data)?.problems?.map(({ code, where }) => [code, where]);
  return { ...result, calls, problems, output: result.stdout + result.stderr };
}

test('pr check accepts a good PR, by its text and by its number', async (t) => {
  const repo = prRepo(t);
  repo.commit('feat: 로그인 추가', { 'login.mjs': 'export {};\n' });
  const [base, head] = ['main', 'HEAD'].map((ref) => repo.git(['rev-parse', ref]));
  const expected = { ok: true, result: { base, head, commits: 1, problems: [] } };
  const byText = await runPrCheck(repo);
  assert.deepEqual([byText.code, byText.json], [0, expected]);
  assert.equal(byText.calls.some(([command]) => command === 'gh'), false, 'works without gh');

  const pullRequest = { title: PR_TITLE, body: PR_BODY, isDraft: false, baseRefName: 'main', headRefOid: head };
  repo.commit('not part of the PR');
  const byNumber = await runPrCheck(repo, { argv: ['12'], pullRequest });
  assert.deepEqual([byNumber.code, byNumber.json], [0, expected], 'the head is the one of the PR, not the checkout');
  assert.deepEqual(byNumber.calls[0], ['gh', 'pr', 'view', '12', '--json', 'title,body,isDraft,baseRefName,headRefOid']);

  const draft = await runPrCheck(repo, { argv: ['12'], pullRequest: { ...pullRequest, isDraft: true } });
  assert.deepEqual([draft.code, draft.json.error.code, draft.problems], [3, 'pr_check_failed', [['draft', 'pr']]]);
});

test('pr check looks only at the commits between the base and the head', async (t) => {
  const repo = prRepo(t);
  repo.commit('parent without a type');
  repo.git(['update-ref', 'refs/remotes/origin/feat/parent', 'HEAD']);
  const child = repo.commit('feat: 자식 추가', { 'child.txt': 'x\n' });
  repo.commit('later without a type');
  const pullRequest = { title: PR_TITLE, body: PR_BODY, isDraft: false, baseRefName: 'feat/parent', headRefOid: repo.git(['rev-parse', child]) };
  assert.equal((await runPrCheck(repo, { argv: ['12'], pullRequest })).code, 0);
  assert.equal((await runPrCheck(repo, { argv: ['--title', PR_TITLE, '--body-file', '-', '--base', 'origin/feat/parent', '--head', child] })).code, 0);
  assert.equal((await runPrCheck(repo)).problems.length, 2);
});

test('pr check finds a leak in every commit, also after a later commit removed it', async (t) => {
  const cases = {
    'a deleted file': (repo) => {
      const leak = repo.commit('feat: 설정 추가', { 'config 설정.txt': `ok\n${TOKEN}\n` });
      repo.commit('fix: 설정 제거', { 'config 설정.txt': null });
      return [['public_guard', `${leak}:config 설정.txt:2`]];
    },
    'a commit message': (repo) => [['public_guard', repo.commit(`feat: 로그인 추가\n\n${HOME_PATH}에서 확인했습니다.`)]],
    'a merge commit': (repo) => {
      repo.commit('feat: 왼쪽 변경', { 'a.txt': 'left\n' });
      repo.git(['checkout', '-q', '-b', 'other', 'main']);
      repo.commit('feat: 오른쪽 변경', { 'b.txt': 'right\n' });
      repo.git(['checkout', '-q', 'feat/login']);
      repo.git(['merge', '-q', '--no-ff', '--no-commit', 'other']);
      const merge = repo.commit('chore: 병합', { 'a.txt': `${TOKEN}\n` });
      assert.equal(repo.git(['rev-list', '--parents', '-1', 'HEAD']).split(' ').length, 3);
      repo.commit('fix: 토큰 제거', { 'a.txt': 'left\n' });
      return [['public_guard', `${merge}:a.txt:1`]];
    },
    'an address of a person': (repo) => [['commit_email', repo.commit('feat: 로그인 추가', {}, PRIVATE_EMAIL)]],
    'an em dash that is gone': (repo) => {
      repo.commit('feat: 글 추가', { 'a.txt': `a ${EM_DASH} b\n` });
      repo.commit('fix: 글 수정', { 'a.txt': 'a, b\n' });
      return [];
    },
  };
  for (const [name, build] of Object.entries(cases)) {
    const repo = prRepo(t);
    const expected = build(repo);
    const { code, problems, output } = await runPrCheck(repo);
    assert.deepEqual([code, problems], [expected.length ? 3 : 0, expected], name);
    for (const value of [TOKEN, HOME_PATH, PRIVATE_EMAIL]) assert.equal(output.includes(value), false, name);
  }
});

test('pr check gives the same answer under any git settings', async (t) => {
  const repo = prRepo(t);
  repo.commit(`feat: 여러 규칙을 어긴 commit\n\n${HOME_PATH}`, { 'a.txt': `one\n${TOKEN}\n\nx ${EM_DASH} y\n`, '한글 파일.txt': `++ b/fake ${TOKEN}\n` }, PRIVATE_EMAIL);
  const { problems } = await runPrCheck(repo);
  assert.equal(problems.length, 5);
  assert.ok(problems.some(([, where]) => where.endsWith(':한글 파일.txt:1')));

  const attributes = path.join(path.dirname(repo.dir), 'attributes');
  writeFileSync(attributes, '* -diff\n');
  const settings = {
    'diff.noprefix': 'true', 'diff.mnemonicPrefix': 'true', 'color.ui': 'always', 'diff.external': 'false', 'core.attributesFile': attributes,
    'core.quotePath': 'true', 'log.showSignature': 'true', 'i18n.logOutputEncoding': 'euc-kr',
  };
  for (const [name, value] of Object.entries(settings)) {
    repo.git(['config', name, value]);
    assert.deepEqual((await runPrCheck(repo)).problems, problems, name);
    repo.git(['config', '--unset', name]);
  }
  const env = { GIT_DIR: path.join(repo.dir, 'nowhere'), GIT_WORK_TREE: repo.dir, GIT_EXTERNAL_DIFF: 'false' };
  assert.deepEqual((await runPrCheck(repo, { env })).problems, problems, 'GIT_*');
});

test('pr check tells wrong usage, a failed command and an empty PR apart', async (t) => {
  const repo = prRepo(t);
  repo.commit('feat: 로그인 추가');
  const pullRequest = { title: PR_TITLE, body: PR_BODY, isDraft: false, baseRefName: 'main', headRefOid: repo.git(['rev-parse', 'HEAD']) };
  const text = ['--title', PR_TITLE, '--body-file', '-'];
  const cases = [
    [2, 'usage', [[], ['12', ...text], ['12', '--title', 'x'], ['12', '--body-file', '-'], ['--title', 'x'], ['--body-file', '-'], ['0'], ['#12'], ['12', '13']]],
    [1, 'command_failed', [['12', '--base', 'nope'], ['12', '--head', 'nope'], ['12', '--base=--all'], [...text, '--base', 'origin/nope']]],
    [3, 'pr_check_failed', [['12', '--head', 'main'], [...text, '--head', 'main']]],
  ];
  const calls = [];
  for (const [exit, expected, commands] of cases) {
    for (const argv of commands) {
      const result = await runPrCheck(repo, { argv, pullRequest });
      assert.deepEqual([result.code, result.json.error.code], [exit, expected], argv.join(' '));
      if (exit === 2) assert.deepEqual(result.calls, [], argv.join(' '));
      if (exit === 3) assert.deepEqual(result.problems, [], 'no commit');
      calls.push(...result.calls);
    }
  }
  const others = {
    'no such PR': undefined,
    'an answer that is no JSON': `${TOKEN} {`,
    'a head that this clone does not have': { ...pullRequest, headRefOid: HEAD_1 },
  };
  for (const [name, answer] of Object.entries(others)) {
    const result = await runPrCheck(repo, { argv: ['12'], pullRequest: answer });
    assert.deepEqual([result.code, result.json.error.code], [1, 'command_failed'], name);
    assert.equal(result.output.includes(TOKEN), false, name);
    calls.push(...result.calls);
  }
  assert.ok(calls.length > 20);
  assert.deepEqual(calls.flat().filter((word) => ['push', 'fetch', 'edit', 'comment'].includes(word)), [], 'nothing is written or fetched');
});

// --- usage and exit codes ---------------------------------------------------------------------

test('usage errors exit 2 with a JSON error', async () => {
  const cases = [
    [[], 'usage'], [['nope'], 'usage'], [['dashboard'], 'usage'], [['status', '--nope'], 'usage'], [['status', 'extra'], 'usage'],
    [['roadmap', 'create'], 'usage'], [['issue', 'create', '--parent', PARENT], 'usage'], [['issue', 'create', '--title', 'T'], 'usage'],
    [['status', '--parent', PARENT, '--project', 'P'], 'usage'], [['ready', '--parent', 'DEMO'], 'invalid_argument'],
    [['meta', 'set', 'DEMO-3'], 'usage'], [['meta', 'set', 'DEMO-3', 'novalue'], 'usage'], [['meta', 'set', 'DEMO-3', 'a=1', '--unset', 'a'], 'usage'],
    [['meta', 'set', 'DEMO', 'lane=A'], 'invalid_argument'], [['meta', 'set', 'DEMO-3', 'lanes=[a'], 'invalid_meta_value'],
    [['meta', 'set', 'DEMO-3', 'complexity=huge'], 'invalid_meta_value'],
    [['dep', 'add', 'DEMO-3'], 'usage'], [['dep', 'add', 'DEMO-3', '--blocks', 'DEMO-4', '--soft', 'DEMO-5'], 'usage'],
    [['dep', 'rm', 'DEMO-3', '--blocks', 'DEMO-4', '--force'], 'usage'], [['dep', 'add', 'x', '--blocks', 'DEMO-4'], 'invalid_argument'],
    [['issue', 'create', '--parent', PARENT, '--title', 'T', '--body-file', '/nonexistent/body.md'], 'invalid_argument'],
    [['dashboard', 'start', '--port', '99999'], 'invalid_argument'], [['bot', 'apply'], 'usage'],
  ];
  for (const [argv, expected] of cases) {
    const orca = createFakeOrca(loadDemo());
    const { code, json } = await runCli([...argv, '--json'], { orca });
    assert.deepEqual([code, json.ok, json.error.code], [2, false, expected], argv.join(' '));
    assert.equal(orca.calls.some(([method]) => /^(save|add|remove|set)/.test(method)), false);
  }
  const plain = await runCli(['nope']);
  assert.deepEqual([plain.code, plain.stdout], [2, '']);
  assert.match(plain.stderr, /^roadmap-ctl: unknown command: nope \[usage\]\n$/);
});

test('exit codes follow the error code', async () => {
  const codes = {
    1: ['meta_verify_failed', 'partial_failure', 'dep_remove_failed', 'internal'],
    2: ['invalid_meta_value', 'invalid_argument', 'usage', 'scope_required', 'ambiguous_workspace'],
    3: ['would_create_cycle', 'cycle_check_incomplete', 'write_busy', 'not_found'],
  };
  const run = async (error) => runCli(['dep', 'add', 'DEMO-3', '--blocks', 'DEMO-4', '--json'], recordingMutations(error));
  for (const [exit, list] of Object.entries(codes)) {
    for (const code of list) {
      const result = await run(new RoadmapError(code, 'why', { detail: 1 }));
      assert.equal(result.code, Number(exit), code);
      assert.deepEqual(result.json, { ok: false, error: { code, message: 'why', data: { detail: 1 } } });
    }
  }
  const orcaError = await run(new FakeOrcaError('linear_network_error'));
  assert.deepEqual([orcaError.code, orcaError.json.error.code], [1, 'linear_network_error']);
  assert.equal((await run(new FakeOrcaError('not_found'))).code, 1, 'an Orca code never borrows a CLI meaning');
  const crash = await run(Object.assign(new TypeError('bug'), { code: 'ENOENT' }));
  assert.deepEqual([crash.code, crash.json.error.code], [1, 'internal']);
});

test('help and version', async () => {
  const help = await runCli(['--help']);
  assert.equal(help.code, 0);
  for (const command of ['status', 'ready', 'loop <KEY>', 'pr check <n>', 'pr check --title', 'roadmap create', 'issue create', 'meta set', 'dep add', 'dashboard', 'bot apply', 'install']) {
    assert.ok(help.stdout.includes(command), command);
  }
  assert.match(help.stdout, /^ {2}install .*skills-ctl, slot-lock and snap-ctl/m);
  assert.equal((await runCli(['meta', 'set', '--help'])).code, 0);
  const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal((await runCli(['--version'])).stdout, `${version}\n`);
  assert.deepEqual((await runCli(['--version', '--json'])).json, { ok: true, result: { version } });
});

// --- write commands map arguments -------------------------------------------------------------

test('write commands pass the workspace from flag, then environment, then nothing', async () => {
  const commands = {
    createRoadmap: ['roadmap', 'create', '--title', 'T', '--team', 'DEMO'],
    createIssue: ['issue', 'create', '--parent', PARENT, '--title', 'T'],
    setMeta: ['meta', 'set', 'DEMO-3', 'lane=A'],
    addDependency: ['dep', 'add', 'DEMO-3', '--blocks', 'DEMO-4'],
    removeDependency: ['dep', 'rm', 'DEMO-3', '--blocks', 'DEMO-4'],
  };
  const cases = [
    [['--workspace', 'W'], { ROADMAP_WORKSPACE: 'E' }, 'W'], [[], { ROADMAP_WORKSPACE: 'E' }, 'E'], [[], {}, undefined], [[], { ROADMAP_WORKSPACE: '' }, undefined],
  ];
  for (const [name, argv] of Object.entries(commands)) {
    for (const [extra, env, expected] of cases) {
      const recorder = recordingMutations();
      const { code } = await runCli([...argv, ...extra], { ...recorder, env });
      assert.equal(code, 0);
      assert.deepEqual(recorder.calls.map(([method, args]) => [method, args.workspace, 'workspace' in args]), [[name, expected, true]]);
    }
  }
});

test('write commands map every option', async () => {
  const mapped = async (argv, deps = {}) => {
    const recorder = recordingMutations();
    const { code } = await runCli(argv, { ...recorder, ...deps });
    assert.equal(code, 0);
    const [[, { workspace, ...args }]] = recorder.calls;
    return args;
  };
  assert.deepEqual(await mapped(['meta', 'set', 'DEMO-3', 'phase=implementing', '--unset', 'badge']),
    { id: 'DEMO-3', patch: { phase: 'implementing', badge: null } });
  assert.deepEqual(await mapped(['meta', 'set', 'DEMO-3', 'a=null', 'b=[x, "y, z"]', 'c=1.5', 'd=true', 'e=k=v', 'f=', 'g="12"']),
    { id: 'DEMO-3', patch: { a: null, b: ['x', 'y, z'], c: 1.5, d: true, e: 'k=v', f: '', g: '12' } });
  assert.deepEqual(await mapped(['dep', 'add', 'DEMO-5', '--blocked-by', 'DEMO-3', '--force']),
    { id: 'DEMO-5', kind: 'blocked-by', other: 'DEMO-3', force: true });
  assert.deepEqual(await mapped(['dep', 'add', 'DEMO-5', '--soft', 'DEMO-3']), { id: 'DEMO-5', kind: 'soft', other: 'DEMO-3', force: false });
  assert.deepEqual(await mapped(['dep', 'rm', 'DEMO-5', '--related', 'DEMO-3']), { id: 'DEMO-5', kind: 'related', other: 'DEMO-3' });
  assert.deepEqual(await mapped(['roadmap', 'create', '--title', 'T', '--lanes', 'A, B ,,C', '--repo', 'r', '--summary', 's'], { env: { ROADMAP_TEAM: 'DEMO' } }),
    { team: 'DEMO', title: 'T', lanes: ['A', 'B', 'C'], repo: 'r', summary: 's' });
  assert.deepEqual(await mapped(['issue', 'create', '--parent', PARENT, '--title', 'T', '--lane', 'A', '--code', '12', '--complexity', 'high',
    '--domain', 'infra', '--summary', 's', '--phase', 'backlog', '--tentative', '--blocked-by', 'DEMO-3', '--blocked-by', 'DEMO-4', '--blocks', 'DEMO-7',
    '--soft-dep', 'DEMO-8', '--state', 'Todo', '--body-file', '-'], { readStdin: async () => 'from stdin' }), {
    parent: PARENT, title: 'T', body: 'from stdin', state: 'Todo', blockedBy: ['DEMO-3', 'DEMO-4'], blocks: ['DEMO-7'], softDeps: ['DEMO-8'],
    meta: { lane: 'A', code: '12', phase: 'backlog', complexity: 'high', domain: 'infra', tentative: true, summary: 's' },
  });
  const bare = await mapped(['issue', 'create', '--parent', PARENT, '--title', 'T']);
  assert.deepEqual([bare.body, bare.meta, bare.blockedBy], [undefined, {}, []]);
});

test('a change that has to wait too long for another one is refused', async () => {
  const orca = Object.assign(createFakeOrca(loadDemo()), { lockWrites: async () => ({ holders: ['41'] }) });
  for (const argv of [['meta', 'set', 'DEMO-3', 'order=3'], ['dep', 'add', 'DEMO-8', '--soft', 'DEMO-6'], ['dep', 'add', 'DEMO-8', '--blocks', 'DEMO-6', '--force']]) {
    const { code, json: { ok, error } } = await runCli([...argv, '--json'], { orca });
    assert.deepEqual([code, ok, error.code, error.data], [3, false, 'write_busy', { holders: ['41'] }], argv.join(' '));
  }
  assert.deepEqual(orca.calls, []);
});

test('write commands work through the real library', async () => {
  const demo = loadDemo();
  const orca = createFakeOrca(demo);
  const created = await runCli(['issue', 'create', '--parent', PARENT, '--title', 'Extra', '--lane', 'Nowhere', '--blocked-by', 'DEMO-3', '--json'], { orca });
  assert.deepEqual([created.code, created.json.result.identifier], [0, 'DEMO-9']);
  assert.match(created.stderr, /Nowhere/);
  const meta = await runCli(['meta', 'set', 'DEMO-9', 'phase=implementing', '--json'], { orca });
  assert.deepEqual(meta.json.result, { identifier: 'DEMO-9', changed: true, meta: { lane: 'Nowhere', phase: 'implementing' } });
  const cycle = await runCli(['dep', 'add', 'DEMO-3', '--blocked-by', 'DEMO-9', '--json'], { orca });
  assert.deepEqual([cycle.code, cycle.json.error.code, cycle.json.error.data.path], [3, 'would_create_cycle', ['DEMO-3', 'DEMO-9']]);
  assert.equal((await runCli(['dep', 'rm', 'DEMO-9', '--blocked-by', 'DEMO-3'], { orca })).stdout, 'changed\n');
});

// --- bot apply --------------------------------------------------------------------------------

function botSetup(t, { bots = [{ id: 'id-1', name: 'DemoBot' }], soul = 'new soul\n', existing } = {}) {
  const directory = temporaryDirectory(t);
  const source = path.join(directory, 'source.md');
  if (soul !== null) writeFileSync(source, soul);
  const botsDir = path.join(directory, 'bots');
  const target = path.join(botsDir, 'DemoBot', 'SOUL.md');
  if (existing !== undefined) {
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, existing);
    chmodSync(target, 0o600);
  }
  const demo = { ...loadDemo(), bots };
  const orca = createFakeOrca(demo);
  const run = (...argv) => runCli(['bot', 'apply', ...argv, '--soul-path', source, '--json'], { orca, env: { ORCA_BOTS_DIR: botsDir } });
  return { orca, run, target, botsDir, backups: () => readdirSync(path.dirname(target)).filter((name) => name !== 'SOUL.md') };
}

test('bot apply refuses unknown bots, unsafe names and unsupported efforts', async (t) => {
  const missing = botSetup(t, { bots: [] });
  const result = await missing.run('DemoBot');
  assert.deepEqual([result.code, result.json.error.code], [3, 'bot_not_found']);
  assert.match(result.json.error.message, /in Orca first/);

  const { run, orca, target } = botSetup(t);
  for (const name of ['../x', '.hidden', 'a/b', 'x'.repeat(65)]) {
    const refused = await run(name);
    assert.deepEqual([refused.code, refused.json.error.code], [2, 'invalid_argument'], name);
  }
  for (const effort of ['xhigh', 'medium', 'max']) {
    const refused = await run('DemoBot', '--effort', effort);
    assert.deepEqual([refused.code, refused.json.error.code], [2, 'invalid_argument'], effort);
    assert.match(refused.json.error.message, /gemini-4-neon/);
  }
  assert.deepEqual(callsOf(orca, 'setBot'), []);
  assert.equal(existsSync(target), false);

  const noSoul = botSetup(t, { soul: null });
  const absent = await noSoul.run('DemoBot');
  assert.deepEqual([absent.code, absent.json.error.code], [3, 'soul_not_found']);
});

test('bot apply replaces a different SOUL after backing it up', async (t) => {
  const { run, orca, target, backups } = botSetup(t, { existing: 'old soul\n' });
  const { code, json: { result } } = await run('DemoBot');
  assert.equal(code, 0);
  assert.deepEqual(result, {
    bot: 'DemoBot', soulPath: target, soulChanged: true, backupPath: `${target}.bak.20260120080000`,
    model: { agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' }, dryRun: false,
  });
  assert.equal(readFileSync(target, 'utf8'), 'new soul\n');
  assert.equal(statSync(target).mode & 0o777, 0o600);
  assert.equal(readFileSync(result.backupPath, 'utf8'), 'old soul\n');
  assert.deepEqual(callsOf(orca, 'setBot'), [['DemoBot', { agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' }]]);

  const again = await run('DemoBot', '--effort', 'high');
  assert.deepEqual([again.json.result.soulChanged, again.json.result.backupPath], [false, null]);
  assert.deepEqual(backups(), ['SOUL.md.bak.20260120080000']);
  assert.deepEqual(callsOf(orca, 'setBot')[1], callsOf(orca, 'setBot')[0]);

  writeFileSync(target, 'edited by hand\n');
  assert.equal((await run('DemoBot')).json.result.backupPath, `${target}.bak.20260120080000-1`, 'an earlier backup is never overwritten');
});

test('bot apply matches a bot that only has an id, and creates a missing SOUL', async (t) => {
  const { run, target } = botSetup(t, { bots: [{ id: 'DemoBot' }] });
  const { json: { result } } = await run('DemoBot');
  assert.deepEqual([result.soulChanged, result.backupPath], [true, null]);
  assert.equal(readFileSync(target, 'utf8'), 'new soul\n');
});

test('bot apply --dry-run only reports', async (t) => {
  const { run, orca, target, backups } = botSetup(t, { existing: 'old soul\n' });
  const { code, json: { result } } = await run('DemoBot', '--dry-run');
  assert.deepEqual([code, result.dryRun, result.soulChanged], [0, true, true]);
  assert.equal(readFileSync(target, 'utf8'), 'old soul\n');
  assert.deepEqual([backups(), callsOf(orca, 'setBot')], [[], []]);
});

// --- install ----------------------------------------------------------------------------------

test('install creates four working symlinks and is repeatable', async (t) => {
  const directory = path.join(temporaryDirectory(t), 'new', 'bin');
  const run = () => runCli(['install', '--bin-dir', directory, '--json'], { env: { PATH: directory } });
  const link = path.join(directory, 'roadmap-ctl');
  const skillsLink = path.join(directory, 'skills-ctl');
  const slotLink = path.join(directory, 'slot-lock');
  const snapLink = path.join(directory, 'snap-ctl');
  const expected = (changed, skillsChanged, slotChanged, snapChanged) => ({
    path: link, target: realpathSync(CLI), changed,
    skillsCtl: { path: skillsLink, target: realpathSync(SKILLS_CLI), changed: skillsChanged },
    slotLock: { path: slotLink, target: realpathSync(SLOT_CLI), changed: slotChanged },
    snapCtl: { path: snapLink, target: realpathSync(SNAP_CLI), changed: snapChanged },
  });
  const first = await run();
  assert.deepEqual([first.code, first.json.result, first.stderr], [0, expected(true, true, true, true), '']);
  assert.deepEqual(readdirSync(directory).sort(), INSTALLED);
  for (const [file, target] of [[link, CLI], [skillsLink, SKILLS_CLI], [slotLink, SLOT_CLI], [snapLink, SNAP_CLI]]) {
    assert.ok(lstatSync(file).isSymbolicLink());
    assert.equal(realpathSync(file), realpathSync(target));
  }
  assert.deepEqual((await run()).json.result, expected(false, false, false, false));
  rmSync(skillsLink);
  rmSync(slotLink);
  rmSync(snapLink);
  assert.deepEqual((await run()).json.result, expected(false, true, true, true), 'a computer that has only roadmap-ctl');

  const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal((await promisify(execFile)(link, ['--version'])).stdout, `${version}\n`);
  const env = { ...process.env, SLOT_LOCK_DIR: temporaryDirectory(t) };
  assert.equal((await promisify(execFile)(slotLink, ['--pool', 'cpu', '--', 'echo', 'ran'], { env })).stdout, 'ran\n');
  assert.match((await promisify(execFile)(snapLink, ['--help'])).stdout, /^Usage:\n {2}snap-ctl save /);
});

test('the installed skills-ctl uses the skills of its own checkout from any folder', async (t) => {
  const directory = temporaryDirectory(t);
  const elsewhere = temporaryDirectory(t);
  const home = temporaryDirectory(t);
  assert.equal((await runCli(['install', '--bin-dir', directory, '--json'])).code, 0);
  const env = { PATH: [directory, process.env.PATH].join(path.delimiter), HOME: home };
  for (const args of [['check', '--json'], ['sync', '--home', home, '--dry-run', '--json']]) {
    // execFile rejects unless the exit code is 0.
    const { stdout } = await promisify(execFile)('skills-ctl', args, { cwd: elsewhere, env });
    assert.equal(JSON.parse(stdout).result.dir, realpathSync(path.join(ROOT, 'skills')), args[0]);
  }
  assert.deepEqual([readdirSync(home), readdirSync(elsewhere)], [[], []]);
});

test('install replaces other symlinks but never a real file', async (t) => {
  for (const [name, other] of [['roadmap-ctl', 'skills-ctl'], ['skills-ctl', 'roadmap-ctl'], ['slot-lock', 'roadmap-ctl'], ['snap-ctl', 'roadmap-ctl']]) {
    await t.test(name, async (t2) => {
      const directory = temporaryDirectory(t2);
      const link = path.join(directory, name);
      const run = () => runCli(['install', '--bin-dir', directory, '--json']);
      symlinkSync('/nonexistent/old-cli', link);
      const replaced = await run();
      assert.equal(replaced.code, 0);
      assert.equal(replaced.stderr.match(/not on PATH/g).length, 1);
      assert.equal(realpathSync(link), realpathSync(path.join(ROOT, 'bin', `${name}.mjs`)));
      assert.deepEqual(readdirSync(directory).sort(), INSTALLED);

      rmSync(link);
      writeFileSync(link, 'mine');
      for (const prepare of [
        () => rmSync(path.join(directory, other)),
        () => symlinkSync('/nonexistent/old-cli', path.join(directory, other)),
      ]) {
        prepare();
        const before = readdirSync(directory).sort();
        const refused = await run();
        assert.deepEqual([refused.code, refused.json.error.code, refused.json.error.data], [3, 'install_conflict', { path: link }]);
        assert.ok(refused.json.error.message.includes(link));
        assert.deepEqual(readdirSync(directory).sort(), before);
        assert.ok(lstatSync(link).isFile());
        assert.equal(readFileSync(link, 'utf8'), 'mine');
      }
      assert.equal(readlinkSync(path.join(directory, other)), '/nonexistent/old-cli');
    });
  }
});

test('install names roadmap-ctl first when every place is taken', async (t) => {
  const directory = temporaryDirectory(t);
  for (const name of INSTALLED) mkdirSync(path.join(directory, name));
  const { code, json } = await runCli(['install', '--bin-dir', directory, '--json']);
  assert.deepEqual([code, json.error.data], [3, { path: path.join(directory, 'roadmap-ctl') }]);
});

test('a failed install leaves no temporary link behind and can be repeated', async (t) => {
  for (const [name, left] of INSTALLED.map((name, at) => [name, INSTALLED.slice(0, at)])) {
    await t.test(name, async (t2) => {
      const directory = temporaryDirectory(t2);
      const run = () => runCli(['install', '--bin-dir', directory, '--json']);
      // The temporary name is taken, so creating the link fails.
      symlinkSync('/nonexistent', path.join(directory, `${name}.${process.pid}.tmp`));
      const { code, json } = await run();
      assert.deepEqual([code, json.error.code], [1, 'internal']);
      assert.deepEqual(readdirSync(directory), left);
      assert.equal((await run()).code, 0);
      assert.deepEqual(readdirSync(directory).sort(), INSTALLED);
    });
  }
});

test('install defaults to ~/.local/bin of the current user', async (t) => {
  const home = temporaryDirectory(t);
  const { json: { result } } = await runCli(['install', '--json'], { homedir: () => home });
  const directory = path.join(home, '.local', 'bin');
  assert.deepEqual([result.path, result.skillsCtl.path, result.slotLock.path, result.snapCtl.path], INSTALLED.map((name) => path.join(directory, name)));
  assert.deepEqual(readdirSync(directory).sort(), INSTALLED);
});
