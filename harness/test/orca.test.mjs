import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { DEFAULT_ORCA_PATH, OrcaError, createOrcaClient, resolveOrcaCommand } from '../lib/orca.mjs';

const FAKE = path.join(import.meta.dirname, '..', 'test-support', 'fake-orca.mjs');
const UUID = '00000000-0000-4000-8000-000000000001';
const ok = (result) => ({ json: { ok: true, result } });
const failed = (code, data) => ({ json: { ok: false, error: { code, message: `fake ${code}`, data } }, exit: 1 });

/** A client whose ORCA_CLI_COMMAND is a real executable that answers with `responses` in order. */
function fakeCli(t, responses, options = {}) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'orca-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const log = path.join(directory, 'calls.jsonl');
  const plan = path.join(directory, 'plan.json');
  writeFileSync(plan, JSON.stringify(responses));
  const env = {
    ...process.env, ORCA_CLI_COMMAND: FAKE, FAKE_ORCA_LOG: log, FAKE_ORCA_PLAN: plan, ROADMAP_HARNESS_STATE_DIR: directory,
  };
  const waits = [];
  const client = createOrcaClient({ env, sleep: async (ms) => { waits.push(ms); }, ...options });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []);
  return { client, calls, waits, env };
}

const rejection = (promise) => promise.then(() => assert.fail('expected a rejection'), (error) => error);

test('resolveOrcaCommand prefers the environment, then the app bundle, then PATH', () => {
  const nowhere = { exists: () => false };
  assert.equal(resolveOrcaCommand({ ORCA_CLI_COMMAND: '/opt/my orca' }, { exists: () => true }), '/opt/my orca');
  assert.equal(resolveOrcaCommand({ ORCA_CLI_COMMAND: '' }, { exists: (file) => file === DEFAULT_ORCA_PATH }), DEFAULT_ORCA_PATH);
  assert.equal(resolveOrcaCommand({}, { ...nowhere, platform: 'darwin' }), 'orca');
  assert.equal(resolveOrcaCommand({}, { ...nowhere, platform: 'linux' }), 'orca-ide');
});

test('pretty and compact success envelopes both give the result', async (t) => {
  const pretty = JSON.stringify({ id: 'x', ok: true, result: { teams: [{ key: 'DEMO' }] }, _meta: { runtimeId: 'r' } }, null, 2);
  const { client } = fakeCli(t, [{ stdout: `${pretty}\n` }, ok({ runs: [{ id: 'run_1' }] })]);
  assert.deepEqual(await client.listTeams(), [{ key: 'DEMO' }]);
  assert.deepEqual(await client.listRuns(), [{ id: 'run_1' }]);
});

test('an error envelope becomes an OrcaError with every detail', async (t) => {
  const { client } = fakeCli(t, [{ ...failed('linear_invalid_state', { states: ['Todo'] }), stderr: 'error: nope\n' }]);
  const error = await rejection(client.setStatus('DEMO-1', 'Nope'));
  assert.ok(error instanceof OrcaError);
  assert.equal(error.name, 'OrcaError');
  assert.equal(error.code, 'linear_invalid_state');
  assert.equal(error.message, 'fake linear_invalid_state');
  assert.deepEqual(error.data, { states: ['Todo'] });
  assert.equal(error.exitCode, 1);
  assert.equal(error.stderr, 'error: nope\n');
  assert.equal(error.timedOut, false);
  assert.deepEqual(error.args, ['linear', 'status', 'set', 'DEMO-1', '--to', 'Nope', '--json']);
});

test('output that is not a result is reported as bad JSON or a plain exit', async (t) => {
  const long = 'x'.repeat(2000);
  const { client } = fakeCli(t, [{ stdout: long }, { stdout: '[]' }, { stdout: 'boom', stderr: 'crashed', exit: 7 }, ok({})]);
  const bad = await rejection(client.listRuns());
  assert.equal(bad.code, 'orca_bad_json');
  assert.equal(bad.stdout.length, 500);
  assert.equal((await rejection(client.listRuns())).code, 'orca_bad_json');
  const exit = await rejection(client.listRuns());
  assert.deepEqual([exit.code, exit.exitCode, exit.stderr], ['orca_exit', 7, 'crashed']);
  assert.match(exit.message, /crashed/);
  assert.equal((await rejection(client.listRuns())).code, 'orca_bad_json', 'a missing list is not an empty list');
});

test('a missing executable is orca_not_found', async () => {
  const client = createOrcaClient({ env: { ORCA_CLI_COMMAND: '/nonexistent/orca' } });
  assert.equal((await rejection(client.listRuns())).code, 'orca_not_found');
});

test('a hung CLI is killed and reported within the timeout plus one second', async (t) => {
  const { client, calls } = fakeCli(t, [{ hang: true }], { timeoutMs: 700 });
  const started = performance.now();
  const error = await rejection(client.listRuns());
  assert.ok(performance.now() - started < 1700);
  assert.deepEqual([error.code, error.timedOut], ['orca_timeout', true]);
  assert.throws(() => process.kill(calls()[0].pid, 0), { code: 'ESRCH' });
});

test('bodies travel in a private temp file, byte for byte, and never in argv', async (t) => {
  const body = 'line 1\r\n`code` $(whoami) "quotes" \'single\' $HOME \\n 한글 😀\n\n';
  const { client, calls } = fakeCli(t, [ok({ issue: {} })]);
  await client.saveIssue({ team: 'DEMO', title: 'New', body });
  await client.addComment('DEMO-1', body, { replyTo: UUID });
  for (const { argv, body: sent } of calls()) {
    assert.equal(Buffer.from(sent.content, 'base64').equals(Buffer.from(body)), true);
    assert.equal(sent.mode, 0o600);
    assert.equal(path.isAbsolute(sent.file), true);
    assert.equal(argv.some((value) => value.includes('whoami')), false);
    assert.equal(argv.filter((value) => value === '--body-file').length, 1);
  }
});

test('the temp directory is gone after success, failure and timeout', async (t) => {
  const cases = [[ok({ issue: {} }), {}], [failed('linear_write_failed'), {}], [{ hang: true }, { timeoutMs: 700 }]];
  await Promise.all(cases.map(async ([response, options]) => {
    const { client, calls } = fakeCli(t, [response], options);
    await client.saveIssue({ id: 'DEMO-1', body: 'text' }).catch(() => {});
    const [{ body }] = calls();
    assert.match(path.basename(path.dirname(body.file)), /^roadmap-ctl-/);
    assert.equal(existsSync(path.dirname(body.file)), false);
  }));
});

test('shell metacharacters stay inside one argument', async (t) => {
  const { client, calls } = fakeCli(t, [ok({ issue: {} })]);
  for (const title of ['"; rm -rf ~ #', '$(x)', '`y` && z | w']) await client.saveIssue({ team: 'DEMO', title });
  assert.deepEqual(calls().map(({ argv }) => argv[argv.indexOf('--title') + 1]), ['"; rm -rf ~ #', '$(x)', '`y` && z | w']);
});

test('invalid arguments are refused before a process starts', async (t) => {
  const { client, calls } = fakeCli(t, [ok({})]);
  const attempts = [
    () => client.getIssue('DEMO-3; ls'),
    () => client.getIssue('--json'),
    () => client.getIssue(undefined),
    () => client.listIssues({ parentId: 'DEMO' }),
    () => client.saveIssue({ team: 'DEMO', title: '-rf' }),
    () => client.saveIssue({ team: 'DEMO', title: '  ' }),
    () => client.saveIssue({ team: 'DEMO', title: 'two\nlines' }),
    () => client.saveIssue({ team: 'DEMO', title: 'nul\0' }),
    () => client.saveIssue({ title: 'no team' }),
    () => client.saveIssue({ id: 'DEMO-1', body: 42 }),
    () => client.addRelation('DEMO-1', 'DEMO-2', 'blocks; ls'),
    () => client.addRelation('DEMO-1', '--type', 'blocks'),
    () => client.removeRelation('DEMO-1', 'DEMO-2', 'toString'),
    () => client.setStatus('DEMO-1', ''),
    () => client.listTeams({ workspace: '--all' }),
    () => client.setBot('--bot', {}),
  ];
  for (const attempt of attempts) assert.equal((await rejection(attempt())).code, 'orca_invalid_argument', String(attempt));
  assert.equal(calls().length, 0);
});

test('every method builds exactly the documented arguments', async (t) => {
  const everything = {
    teams: [], states: [], labels: [], projects: [], issues: [], worktrees: [], workers: [], runs: [], tasks: [], repos: [], bots: [],
  };
  const { client, calls } = fakeCli(t, [ok(everything)]);
  const table = [
    [() => client.listTeams(), 'linear team list --workspace all'],
    [() => client.listTeams({ workspace: 'W' }), 'linear team list --workspace W'],
    [() => client.listStates('DEMO'), 'linear team states --team DEMO'],
    [() => client.listStates('DEMO', { workspace: 'W' }), 'linear team states --team DEMO --workspace W'],
    [() => client.listLabels('DEMO', { workspace: 'W' }), 'linear team labels --team DEMO --workspace W'],
    [() => client.listProjects(), 'linear project list --workspace all'],
    [() => client.listProjects({ query: 'q', workspace: 'W' }), 'linear project list --query q --workspace W'],
    [() => client.listIssues({ team: 'DEMO' }), 'linear list-issues --team DEMO'],
    [() => client.listIssues({ parentId: 'DEMO-2', workspace: 'W' }), 'linear list-issues --parent-id DEMO-2 --workspace W'],
    [() => client.listIssues({ project: 'P', state: 'open', includeArchived: true }),
      'linear list-issues --project P --state open --include-archived'],
    [() => client.getIssue('DEMO-3'), 'linear issue DEMO-3'],
    [() => client.getIssue(UUID, { relations: true, children: true, comments: true, attachments: true, workspace: 'W' }),
      `linear issue ${UUID} --relations --children --comments --attachments --workspace W`],
    [() => client.getIssue('DEMO-3', { relations: true, comments: false }), 'linear issue DEMO-3 --relations'],
    [() => client.saveIssue({ team: 'DEMO', title: 'T', state: 'Todo', parentId: 'DEMO-2', project: 'P', labels: ['a', 'b'], workspace: 'W' }),
      'linear save-issue --team DEMO --title T --state Todo --parent-id DEMO-2 --project P --label a --label b --workspace W'],
    [() => client.saveIssue({ id: 'DEMO-3', title: 'T' }), 'linear save-issue DEMO-3 --title T'],
    [() => client.setStatus('DEMO-3', 'Done', { workspace: 'W' }), 'linear status set DEMO-3 --to Done --workspace W'],
    [() => client.addRelation('DEMO-3', 'DEMO-4', 'blocks'), 'linear relation add DEMO-3 --related DEMO-4 --type blocks'],
    [() => client.removeRelation('DEMO-3', 'DEMO-4', 'blocked-by', { workspace: 'W' }),
      'linear relation remove DEMO-3 --related DEMO-4 --type blocked-by --workspace W'],
    [() => client.listWorktrees(), 'worktree list'],
    [() => client.listWorkers(), 'orchestration worker-list --environment local'],
    [() => client.listWorkers({ runId: 'run_1' }), 'orchestration worker-list --environment local --run run_1'],
    [() => client.listRuns(), 'orchestration run-list'],
    [() => client.listTasks('run_1'), 'orchestration task-list --run run_1'],
    [() => client.listRepos(), 'repo list'],
    [() => client.listBots(), 'bot list'],
    [() => client.setBot('DemoBot', { agent: 'a', model: 'm', effort: 'high' }), 'bot set --bot DemoBot --agent a --model m --effort high'],
  ];
  for (const [call] of table) await call();
  assert.deepEqual(calls().map(({ argv }) => argv.join(' ')), table.map(([, expected]) => `${expected} --json`));

  const covered = new Set(table.map(([call]) => /client\.(\w+)/.exec(String(call))[1]));
  assert.deepEqual(Object.keys(client).filter((name) => !covered.has(name)), ['lockWrites', 'relationStore', 'addComment'],
    'lockWrites and relationStore start no Orca, addComment is covered by the body tests');
});

test('comment arguments keep the body file next to the other flags', async (t) => {
  const { client, calls } = fakeCli(t, [ok({})]);
  await client.addComment('DEMO-3', 'hi', { workspace: 'W' });
  const [{ argv, body }] = calls();
  assert.deepEqual(argv, ['linear', 'comment', 'add', 'DEMO-3', '--workspace', 'W', '--body-file', body.file, '--json']);
});

test('listIssues reports truncation', async (t) => {
  const { client } = fakeCli(t, [ok({ issues: [], truncated: true, meta: { limit: null } }), ok({ issues: [] })]);
  assert.deepEqual(await client.listIssues({ team: 'DEMO' }), { issues: [], truncated: true, meta: { limit: null } });
  assert.deepEqual(await client.listIssues({ team: 'DEMO' }), { issues: [], truncated: false, meta: {} });
});

test('reads retry a busy runtime twice, then give up', async (t) => {
  const busy = failed('runtime_unavailable');
  const recovering = fakeCli(t, [busy, busy, ok({ runs: [] })]);
  assert.deepEqual(await recovering.client.listRuns(), []);
  assert.equal(recovering.calls().length, 3);
  assert.deepEqual(recovering.waits, [500, 1500]);

  const down = fakeCli(t, [busy]);
  assert.equal((await rejection(down.client.listRuns())).code, 'runtime_unavailable');
  assert.equal(down.calls().length, 3);

  const other = fakeCli(t, [failed('linear_network_error')]);
  await rejection(other.client.listRuns());
  assert.equal(other.calls().length, 1);
});

test('rate limits wait as long as Linear asks, up to ten seconds', async (t) => {
  const { client, waits } = fakeCli(t, [
    failed('linear_rate_limited', { retryAfter: 3 }), failed('linear_rate_limited', { retryAfter: 600 }), ok({ runs: [] }),
  ]);
  await client.listRuns();
  assert.deepEqual(waits, [3000, 10_000]);
});

test('writes are never retried', async (t) => {
  const { client, calls } = fakeCli(t, [failed('runtime_unavailable')]);
  assert.equal((await rejection(client.setStatus('DEMO-1', 'Done'))).code, 'runtime_unavailable');
  assert.equal(calls().length, 1);
});

test('an unconfirmed write is replayed once with its writeId, and only then', async (t) => {
  const replayed = fakeCli(t, [failed('linear_write_unconfirmed', { writeId: UUID }), ok({ issue: { identifier: 'DEMO-9' } })]);
  assert.deepEqual(await replayed.client.saveIssue({ id: 'DEMO-9', body: 'text' }), { issue: { identifier: 'DEMO-9' } });
  const [first, second] = replayed.calls();
  assert.deepEqual(second.argv, [...first.argv.slice(0, -1), '--write-id', UUID, '--json']);
  assert.equal(second.body.content, first.body.content);

  const stuck = fakeCli(t, [failed('linear_write_unconfirmed', { writeId: UUID })]);
  assert.equal((await rejection(stuck.client.setStatus('DEMO-1', 'Done'))).code, 'linear_write_unconfirmed');
  assert.equal(stuck.calls().length, 2);

  const blind = fakeCli(t, [failed('linear_write_unconfirmed')]);
  assert.equal((await rejection(blind.client.setStatus('DEMO-1', 'Done'))).code, 'linear_write_unconfirmed');
  assert.equal(blind.calls().length, 1);
});
