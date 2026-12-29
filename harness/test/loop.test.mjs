import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ACTIONS, MAX_FAILS, readLoop, readVerdict, stepsFor } from '../lib/loop.mjs';
import { seededRandom, shuffled } from '../test-support/demo.mjs';

const sha = (digit) => String(digit).repeat(40);
const lines = (...rows) => rows.filter((row) => row !== null).join('\n');
const quoted = (text) => text.split('\n').map((row) => `> ${row}`).join('\n');
const block = (info, text) => lines(`\`\`\`${info}`, text, '```');

/** A report as the evidence-review skill asks for it. `head` makes it a code review, `reviewed` a spec review. */
const report = (verdict, { head, reviewed, repeated } = {}) => lines(
  `Verdict: ${verdict}`,
  `Mode: ${head ? 'change' : 'spec'}`,
  head ? `Head: ${sha(head)}` : `Reviewed: ${reviewed}`,
  repeated === undefined ? null : `Repeated: ${repeated}`,
  '',
  'Blocking: 1. 합성 지적입니다.',
);
const code = (verdict, head, repeated) => report(verdict, { head, repeated });
const spec = (verdict, hour, repeated) => report(verdict, { reviewed: `2026-01-01T0${hour}:00:00.000Z`, repeated });

/** Comments as Orca returns them, one minute apart. */
const thread = (...bodies) => bodies.map((body, index) => (
  { id: `comment-${index + 1}`, body, createdAt: `2026-01-02T00:0${index}:00.000Z`, bodyTruncated: false }));

// --- the next action --------------------------------------------------------------------------

const SECOND_FAIL = (repeated) => [code('fail', 1), code('fail', 2, repeated)];

/** name, bodies from old to new, action, fails in a row, complexity */
const TABLE = [
  ['no review', [], 'none', 0],
  ['comments that are no review', ['[Stage 3 완료]\n\n결과입니다.'], 'none', 0],
  ['first fail', [code('fail', 1)], 'fix', 1],
  ['second fail with the same cause', SECOND_FAIL('1, 3'), 'relay', 2],
  ...['none', '0', '없음', '0건', 'none (모두 새 지적입니다)', '없음 (모두 새 지적입니다)']
    .map((value) => [`second fail, Repeated: ${value}`, SECOND_FAIL(value), 'fix', 2]),
  ...[undefined, '2건 모두 새 지적', 'timer 누수가 남음'].map((value) => [`second fail, Repeated unclear: ${value}`, SECOND_FAIL(value), 'fix', 2]),
  ['third fail', [...SECOND_FAIL('1'), code('fail', 3, '1')], 'ask-owner', 3],
  ['fourth fail', [...SECOND_FAIL('1'), code('fail', 3), code('fail', 4)], 'ask-owner', 4],
  ['the same head twice', [code('fail', 1), code('fail', 1, '1')], 'fix', 1],
  ['the same spec text twice', [spec('fail', 1), spec('fail', 1, '1')], 'fix', 1],
  ['a pass that the reviewer took back for the same head', [code('fail', 1), code('pass', 2), code('fail', 2, 'none')], 'fix', 2],
  ['a pass in between', [code('fail', 1), code('pass', 2), code('fail', 3, '1')], 'fix', 1],
  ['a pass at the end', [...SECOND_FAIL('1'), code('pass', 3)], 'none', 0],
  ['spec fails do not count for the code', [spec('fail', 1), spec('fail', 2, '1'), spec('pass', 3), code('fail', 1)], 'fix', 1],
  ['second spec fail with the same cause', [spec('fail', 1), spec('fail', 2, '2')], 'relay', 2],
  ['low, first fail', [code('fail', 1)], 'fix', 1, 'low'],
  ['low, second fail', SECOND_FAIL(), 'upgrade', 2, 'low'],
  ['low, second fail with the same cause', SECOND_FAIL('1'), 'upgrade', 2, 'low'],
  ['after an upgrade', [...SECOND_FAIL('1'), '[medium 승격] R3: 합성 사유', code('fail', 3, '1')], 'fix', 1],
  ['after an upgrade in bold', [...SECOND_FAIL('1'), '**[medium 승격]** R3: 합성 사유', code('fail', 3, '1')], 'fix', 1],
  ['nothing since the upgrade', [...SECOND_FAIL('1'), '[medium 승격] R3: 합성 사유'], 'none', 0],
  ['the old format', [code('fail', 1), 'VERDICT: APPROVE'], 'unreadable', null],
  ['no Mode line', [code('fail', 1), `Verdict: fail\nHead: ${sha(2)}`], 'unreadable', null],
  ['an unreadable review that was followed by a good one', [code('fail', 1), 'VERDICT: APPROVE', code('fail', 2)], 'fix', 2],
  ['the same report as a quote', [code('fail', 1), lines('[Stage 3 수정 1]', '', quoted(code('fail', 1)), '', '1번을 고쳤습니다.')], 'fix', 1],
  ['another report as an example below prose', [code('fail', 1), lines('제목입니다.', '', '형식은 이렇습니다.', '', block('text', code('fail', 2)))], 'fix', 1],
  ['a report in a text block below the title', [code('fail', 1), lines('# 재리뷰', '', block('text', code('fail', 2, '1')))], 'relay', 2],
];

test('the newest loop decides the action, whatever the order of the comments', () => {
  const random = seededRandom(18);
  for (const [name, bodies, action, fails, complexity = 'high'] of TABLE) {
    const comments = thread(...bodies);
    const loop = readLoop(comments, { complexity });
    assert.deepEqual([loop.action, loop.fails], [action, fails], name);
    for (let round = 0; round < 5; round += 1) assert.deepEqual(readLoop(shuffled(comments, random), { complexity }), loop, name);
  }
  assert.deepEqual(new Set(TABLE.map(([, , action]) => action)), new Set(ACTIONS));
});

test('readLoop returns the newest review and how many there were since the last upgrade', () => {
  const comments = thread(spec('pass', 1), '[medium 승격] R2: 합성 사유', spec('fail', 2), spec('pass', 3), code('fail', 1), code('fail', 1, 'none'));
  assert.deepEqual(readLoop(comments, { complexity: 'medium' }), {
    mode: 'change', fails: 1, action: 'fix', reviews: { spec: 2, change: 1 },
    last: { id: 'comment-6', createdAt: comments[5].createdAt, readable: true, verdict: 'fail', mode: 'change', of: sha(1), repeated: false },
  });
  assert.deepEqual(readLoop([]), { mode: null, fails: 0, action: 'none', last: null, reviews: { spec: 0, change: 0 } });
  assert.deepEqual(readLoop(thread(code('fail', 1), 'VERDICT: APPROVE')), {
    mode: null, fails: null, action: 'unreadable', reviews: { spec: 0, change: 1 },
    last: { id: 'comment-2', createdAt: '2026-01-02T00:01:00.000Z', readable: false },
  });
});

// --- reading one comment ----------------------------------------------------------------------

const GOOD = code('fail', 1);
const swap = (from, to) => {
  assert.ok(GOOD.includes(from), from);
  return GOOD.replace(from, to);
};

test('a report needs one clear Verdict, Mode and Head or Reviewed line', () => {
  const readable = {
    plain: GOOD,
    'windows line ends': GOOD.replaceAll('\n', '\r\n'),
    'below a title and prose': lines('# 코드 리뷰', '', '설명입니다.', '', GOOD),
    'in a text block below the title': lines('# 코드 리뷰', '', block('text', GOOD)),
    'in a text block at the start': block('text', GOOD),
    'with a note': swap('Verdict: fail', 'Verdict: fail (VERDICT: REQUEST_CHANGES)'),
    'as a list': GOOD.replace(/^(?=Verdict|Mode|Head)/gm, '* '),
    'with code marks': swap(sha(1), `\`${sha(1)}\``),
    'the same line twice': `${GOOD}\n\nVerdict: fail`,
    'after inline code that looks like a fence': lines('```x``` 로 확인했습니다.', '', GOOD),
    'after a fence that a list item opens': lines('실행했습니다.', '', '- ```sh', '  node --test', '  ```', '', GOOD),
    'after a longer fence with a fence inside': lines('````markdown', '```text', code('pass', 2), '```', '````', '', GOOD),
  };
  for (const [name, body] of Object.entries(readable)) {
    assert.deepEqual(readVerdict(body), { readable: true, verdict: 'fail', mode: 'change', of: sha(1), repeated: null }, name);
  }
  assert.deepEqual(readVerdict('Verdict: pass (VERDICT: APPROVE)\n* Mode: spec\nReviewed: 2026-01-01T00:00:00.000Z'),
    { readable: true, verdict: 'pass', mode: 'spec', of: '2026-01-01T00:00:00.000Z', repeated: null });

  const unclear = {
    'no Mode': swap('Mode: change\n', ''),
    'an unknown Mode': swap('Mode: change', 'Mode: code'),
    'an unknown Verdict': swap('Verdict: fail', 'Verdict: blocked'),
    'an empty Verdict': swap('Verdict: fail', 'Verdict:'),
    'no Head': swap(`Head: ${sha(1)}\n`, ''),
    'a short SHA': swap(sha(1), sha(1).slice(0, 7)),
    'two SHAs in one line': swap(sha(1), `${sha(1)} ${sha(2)}`),
    'a spec review without Reviewed': swap('Mode: change', 'Mode: spec'),
    'an empty Reviewed': 'Verdict: fail\nMode: spec\nReviewed: ',
    'two Verdicts': `${GOOD}\nVerdict: pass`,
    'two Modes': `${GOOD}\nMode: spec`,
    'two Heads': `${GOOD}\nHead: ${sha(2)}`,
    'the old format': 'VERDICT: APPROVE',
    'the old format in bold': '- **Verdict**: `REQUEST_CHANGES` (합성)',
  };
  for (const [name, body] of Object.entries(unclear)) assert.deepEqual(readVerdict(body), { readable: false }, name);

  const others = {
    'no verdict': '[Stage 3 완료]\n\n끝났습니다.',
    'a quote': quoted(GOOD),
    'a text block below prose': lines('제목', '', '설명입니다.', '', block('text', GOOD)),
    'a json block': block('json', GOOD),
    'a block without a language': block('', GOOD),
    'a block that is still open': `\`\`\`sh\n${GOOD}`,
    'the template': 'Verdict: pass | fail\nMode: change | spec\nHead: <full SHA>',
    'a sentence about a verdict': '리뷰의 `Verdict: fail`을 고쳤습니다.',
    'a sentence that starts with one': '`Verdict: fail`의 6건을 고쳤습니다.',
  };
  for (const [name, body] of Object.entries(others)) assert.equal(readVerdict(body), null, name);
});

test('Repeated is true only for a list of finding numbers', () => {
  const read = (...values) => readVerdict(`${GOOD}\n${values.map((value) => `Repeated: ${value}`).join('\n')}`).repeated;
  for (const value of ['1', '1, 3', '#1, #3', '1번, 3번', '1 (같은 경합), 3', '`1`, `3`', '12,3', '1 (`readLoop()`의 경합), 3']) {
    assert.equal(read(value), true, value);
  }
  for (const value of ['', 'none', '0', '0건', '0개', '없음', '해당 없음', 'None', 'none (모두 새 지적입니다)', '없음.', '없음: 모두 새 지적입니다']) {
    assert.equal(read(value), false, value);
  }
  for (const value of ['2건 모두 새 지적', 'timer 누수가 남음', '1번이 남음', '(1, 3)', '1과 3', '0번', '없음으로 보기 어렵습니다', 'none | <numbers>']) {
    assert.equal(read(value), null, value);
  }
  assert.equal(readVerdict(GOOD).repeated, null, 'no line');
  assert.equal(read('1', '1'), true);
  for (const pair of [['1', 'none'], ['1', '1, 3']]) assert.equal(read(...pair), null, pair.join(' and '));
});

// --- steps ------------------------------------------------------------------------------------

const stepsOf = (bodies, complexity) => stepsFor(readLoop(thread(...bodies), { complexity }));

/** Text that the steps of an action must have, in any order. */
const REQUIRED_STEPS = {
  none: [[code('pass', 1)], ['No fail is open']],
  fix: [[code('fail', 1)], ['worker who did the work', 'Only if', 'compacted several times', 'nothing more', 'same worktree', '--worktree path:',
    'only the issue, the PR and the links of the fail comments', 'No notes, summary or temp files']],
  relay: [SECOND_FAIL('1'), [
    'gh pr view <n> --json headRefName,headRefOid', sha(2), 'ask the old worker', 'until the PR is merged', 'git fetch origin <headRefName>',
    '--worktree new-child --base-branch origin/<headRefName>', 'startFlags.impl', 'Do not use --retry-of', 'No notes, summary or temp files',
    'writes down the cause', 'before it reads the fix comments', 'git merge-base --is-ancestor <Base> HEAD', 'gh pr edit <n> --base main',
    '[Relay] change', 'same reviewer']],
  upgrade: [SECOND_FAIL(), ['rule 10 of the low-triage skill'], 'low'],
  'ask-owner': [[...SECOND_FAIL(), code('fail', 3)], ['ask the owner', 'open findings', 'recommend']],
  unreadable: [[code('fail', 1), 'VERDICT: APPROVE'], ['comment-2', '`Verdict:`', '`Mode:`', '`Head:`', '`Reviewed:`', 'run this again']],
};

const missingSteps = (steps, needed) => needed.filter((part) => !steps.join('\n').includes(part));

test('every action has its steps', () => {
  assert.deepEqual(Object.keys(REQUIRED_STEPS).sort(), [...ACTIONS].sort());
  for (const [action, [bodies, needed, complexity]] of Object.entries(REQUIRED_STEPS)) {
    assert.equal(readLoop(thread(...bodies), { complexity }).action, action);
    const steps = stepsOf(bodies, complexity);
    assert.ok(steps.length > 0 && steps.every((step) => typeof step === 'string' && step.trim()), action);
    assert.deepEqual(missingSteps(steps, needed), [], action);
    assert.equal(steps.join('\n').includes('/tmp'), false, action);
  }

  const [bodies, needed] = REQUIRED_STEPS.fix;
  const withoutHandover = stepsOf(bodies).filter((step) => !step.includes('compacted'));
  assert.ok(missingSteps(withoutHandover, needed).includes('compacted several times'), 'the rule for compacted sessions lives only here');
});

test('a relay of a spec starts a new author from the default base', () => {
  const steps = stepsOf([spec('fail', 1), spec('fail', 2, '2')]);
  assert.deepEqual(missingSteps(steps, ['issue body is the handover', '--worktree new-child from the default base', 'startFlags.brainstorm',
    'checks the disputed facts itself', 'only the sections the findings name', '[Relay] spec', 'same reviewer']), []);
  assert.doesNotMatch(steps.join('\n'), /git push|--base-branch|startFlags\.impl/);
});

test('an unclear Repeated line of the second fail is asked for first', () => {
  const first = (repeated) => stepsOf(SECOND_FAIL(repeated))[0];
  for (const value of [undefined, '2건 모두 새 지적', 'timer 누수가 남음']) {
    assert.match(first(value), /`Repeated:` line is missing or unclear\. First ask the reviewer/, String(value));
  }
  assert.doesNotMatch(first('none'), /Repeated/);
  assert.doesNotMatch(stepsOf([code('fail', 1)])[0], /Repeated/, 'the first fail repeats nothing');
  assert.equal(MAX_FAILS, 3);
});

// --- the push commands of a relay, run for real -------------------------------------------------

const GIT_ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  ...Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((role) => [[`GIT_${role}_NAME`, 'Test'], [`GIT_${role}_EMAIL`, 'test@example.com']])),
};

/**
 * A stacked PR whose old worktree has a commit that was never pushed, an untracked and an ignored file. A new worktree takes over,
 * pushes with `push`, rebases after the parent landed as a squash commit, and pushes with `pushRebased`. Returns what one can see.
 */
function relay(t, { push, pushRebased }) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'relay-test-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [remote, main, old, fresh] = ['remote.git', 'main', 'old', 'fresh'].map((name) => path.join(root, name));
  const tryGit = (cwd, ...args) => spawnSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' });
  const git = (cwd, ...args) => {
    const { status, stdout, stderr } = tryGit(cwd, ...args);
    assert.equal(status, 0, `git ${args.join(' ')}: ${stderr}`);
    return stdout.trim();
  };
  const commit = (cwd, file, content = `${file}\n`) => {
    writeFileSync(path.join(cwd, file), content);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-q', '-m', `add ${file}`);
    return git(cwd, 'rev-parse', 'HEAD');
  };

  git(root, 'init', '-q', '--bare', '-b', 'main', remote);
  git(root, 'clone', '-q', remote, main);
  git(main, 'checkout', '-q', '-B', 'main');
  commit(main, '.gitignore', '*.log\n');
  git(main, 'push', '-q', 'origin', 'main');
  git(main, 'checkout', '-q', '-b', 'parent');
  const parentHead = commit(main, 'parent.txt');
  git(main, 'worktree', 'add', '-q', '-b', 'feat/child', old);
  const reviewed = commit(old, 'child.txt');
  git(main, 'push', '-q', 'origin', 'parent', 'feat/child');
  const unpushed = commit(old, 'unpushed.txt');
  for (const file of ['untracked.txt', 'ignored.log']) writeFileSync(path.join(old, file), file);
  const leftovers = ['unpushed.txt', 'untracked.txt', 'ignored.log'];

  git(main, 'fetch', '-q', 'origin', 'feat/child');
  git(main, 'worktree', 'add', '-q', '-b', 'relay', fresh, 'origin/feat/child');
  const start = {
    head: git(fresh, 'rev-parse', 'HEAD') === reviewed,
    status: git(fresh, 'status', '--porcelain', '--ignored'),
    leftovers: leftovers.filter((file) => existsSync(path.join(fresh, file))),
  };

  const runPush = (command, lastPushed) => {
    const [program, ...rest] = command.replaceAll('<headRefName>', 'feat/child').replaceAll('<last pushed SHA>', lastPushed).split(' ');
    assert.equal(program, 'git');
    tryGit(fresh, ...rest);
    return {
      remoteIsNew: git(remote, 'rev-parse', 'refs/heads/feat/child') === git(fresh, 'rev-parse', 'HEAD'),
      published: leftovers.filter((file) => git(remote, 'ls-tree', '-r', '--name-only', 'refs/heads/feat/child').split('\n').includes(file)),
      // A late push of the old worker, first a plain one and then with the lease it knows.
      oldPushes: [['push', 'origin', 'feat/child'], ['push', `--force-with-lease=refs/heads/feat/child:${reviewed}`, 'origin', 'HEAD:refs/heads/feat/child']]
        .map((args) => (tryGit(old, ...args).status === 0 ? 'accepted' : 'refused')),
      oldIsIntact: git(old, 'rev-parse', 'HEAD') === unpushed && leftovers.every((file) => existsSync(path.join(old, file))),
    };
  };

  const fixed = commit(fresh, 'fix.txt');
  const afterFix = runPush(push, reviewed);

  git(main, 'checkout', '-q', 'main');
  git(main, 'merge', '-q', '--squash', 'parent');
  git(main, 'commit', '-q', '-m', 'parent (#1)');
  git(main, 'push', '-q', 'origin', 'main');
  git(fresh, 'fetch', '-q', 'origin');
  git(fresh, 'rebase', '-q', '--onto', 'origin/main', parentHead);
  return { start, afterFix, afterRebase: runPush(pushRebased, fixed) };
}

test('the push commands of a relay publish the new worktree and nothing of the old one', (t) => {
  const commands = [...stepsOf(SECOND_FAIL('1')).join('\n').matchAll(/`(git push [^`]+)`/g)].map(([, command]) => command);
  assert.equal(commands.length, 2);
  const [push, pushRebased] = commands;
  const good = { remoteIsNew: true, published: [], oldIsIntact: true, oldPushes: ['refused', 'refused'] };
  const start = { head: true, status: '', leftovers: [] };
  assert.deepEqual(relay(t, { push, pushRebased }), { start, afterFix: good, afterRebase: good });

  // By branch name, git takes the local branch of the old worktree.
  const byName = (command) => command.replace(' HEAD:refs/heads/<headRefName>', ' <headRefName>');
  const wrong = relay(t, { push: byName(push), pushRebased: byName(pushRebased) });
  assert.deepEqual([wrong.afterFix.remoteIsNew, wrong.afterFix.published], [false, ['unpushed.txt']]);
});

test('loop.mjs reaches nothing outside: no Node built-ins, process, network or clock', () => {
  const source = readFileSync(path.join(import.meta.dirname, '..', 'lib', 'loop.mjs'), 'utf8');
  for (const forbidden of ['node:', 'import ', 'process.', 'fetch(', 'Date.now', 'new Date', 'Math.random']) {
    assert.equal(source.includes(forbidden), false, forbidden);
  }
});
