// Promises of the CLI, the client and the parser that hold for every combination of inputs, not for one example.
// A law takes the public functions and returns its counterexamples, so the second half can run it on a build that breaks the promise.

import assert from 'node:assert/strict';
import test from 'node:test';

import { main } from '../bin/roadmap-ctl.mjs';
import { createOrcaClient } from '../lib/orca.mjs';
import { parseMetaValue, validateMetaPatch } from '../lib/roadmap-meta.mjs';
import { PARENT, createFakeOrca, loadDemo, now, seededRandom } from '../test-support/demo.mjs';

const REAL = { main, createOrcaClient, parseMetaValue, validateMetaPatch };
const KNOWN = { team: 'DEMO', parent: PARENT, project: 'Empty' };
const UNKNOWN = { team: 'NOPE', parent: 'DEMO-404', project: 'Missing' };
const envName = (scope) => `ROADMAP_${scope.toUpperCase()}`;

/** Runs a read command on the demo roadmap plus an empty project and, unless `teams` is 1, a second team. */
async function read({ main: run }, argv, { env = {}, teams = 2 } = {}) {
  const demo = loadDemo();
  demo.teams = [demo.teams[0], { ...demo.teams[0], id: 'team-ops', key: 'OPS', name: 'Ops' }].slice(0, teams);
  demo.projects = [{ id: 'project-empty', name: KNOWN.project, url: null }];
  let text = '';
  const code = await run([...argv, '--json'], {
    env, now, orca: createFakeOrca(demo), stdout: { write: (chunk) => { text += chunk; } }, stderr: { write() {} },
  });
  const { result, error } = JSON.parse(text);
  return { code, text, error, scope: result?.scope };
}

const LAWS = {
  'a scope flag makes the scope environment irrelevant': async (api) => {
    const bad = [];
    for (const [flag, value] of Object.entries(KNOWN)) {
      const alone = await read(api, ['status', `--${flag}`, value]);
      for (const team of ['', 'OPS', UNKNOWN.team]) for (const parent of ['', KNOWN.parent, UNKNOWN.parent]) for (const project of ['', KNOWN.project, UNKNOWN.project]) {
        const env = { ROADMAP_TEAM: team, ROADMAP_PARENT: parent, ROADMAP_PROJECT: project };
        if ((await read(api, ['status', `--${flag}`, value], { env })).text !== alone.text) bad.push([flag, env]);
      }
    }
    return bad;
  },
  'an unknown team, parent or project is refused, not shown as an empty roadmap': async (api) => {
    const bad = [];
    for (const [scope, value] of Object.entries(UNKNOWN)) {
      if ((await read(api, ['status', `--${scope}`, value])).code === 0) bad.push(`--${scope} ${value}`);
      if ((await read(api, ['status'], { env: { [envName(scope)]: value } })).code === 0) bad.push(`${envName(scope)}=${value}`);
    }
    return bad;
  },
  'an empty scope flag is refused, not ignored': async (api) => {
    const bad = [];
    for (const command of ['status', 'ready']) for (const scope of [[], ...Object.entries(KNOWN).map(([flag, value]) => [`--${flag}`, value])]) {
      if ((await read(api, [command, ...scope], { teams: 1 })).code !== 0) bad.push(`${command} ${scope}: the command itself fails`);
      for (const flag of ['workspace', 'team', 'parent', 'project']) {
        const { error } = await read(api, [command, ...scope, `--${flag}`, ''], { teams: 1 });
        if (!['invalid_argument', 'usage'].includes(error?.code)) bad.push(`${command} ${scope} --${flag} "": ${error?.code}`);
      }
    }
    return bad;
  },
  'a scope that names something has its id': async (api) => {
    const bad = [];
    for (const [flag, value] of Object.entries(KNOWN)) {
      const { scope } = await read(api, ['status', `--${flag}`, value]);
      for (const part of ['workspace', 'team', 'project']) if (scope[part] && !scope[part].id) bad.push(`--${flag} ${value}: scope.${part}`);
      if (!scope[flag]) bad.push(`--${flag} ${value}: no scope.${flag}`);
    }
    return bad;
  },
  '--team only picks the workspace of a parent view': async (api) => {
    const alone = await read(api, ['status', '--parent', PARENT]);
    const bad = [];
    for (const team of ['DEMO', 'OPS']) if ((await read(api, ['status', '--parent', PARENT, '--team', team])).text !== alone.text) bad.push(team);
    return bad;
  },
  'a value that the meta parser reads can be saved again': async (api) => {
    const random = seededRandom(29);
    const scalars = ['null', 'true', '12', '-0.5', '"a, b"', 'word', '한글', '""', '~'];
    const scalar = () => scalars[Math.floor(random() * scalars.length)];
    const bad = [];
    for (let round = 0; round < 300; round += 1) {
      const text = random() < 0.5 ? scalar() : `[${Array.from({ length: Math.floor(random() * 4) }, scalar).join(', ')}]`;
      const parsed = api.parseMetaValue(text);
      if (parsed.ok && api.validateMetaPatch({ custom: parsed.value }).length > 0) bad.push(text);
    }
    return bad;
  },
  'a missing required argument never starts Orca': async (api) => {
    const bad = [];
    for (const missing of [undefined, null, '']) {
      const calls = {
        'saveIssue team': (orca) => orca.saveIssue({ team: missing, title: 'T' }),
        'saveIssue title': (orca) => orca.saveIssue({ team: 'DEMO', title: missing }),
        getIssue: (orca) => orca.getIssue(missing),
        listStates: (orca) => orca.listStates(missing),
        'setStatus issue': (orca) => orca.setStatus(missing, 'Done'),
        'setStatus state': (orca) => orca.setStatus('DEMO-1', missing),
        'addRelation other': (orca) => orca.addRelation('DEMO-1', missing, 'blocks'),
        'addRelation type': (orca) => orca.addRelation('DEMO-1', 'DEMO-2', missing),
        addComment: (orca) => orca.addComment(missing, 'text'),
        listTasks: (orca) => orca.listTasks(missing),
        setBot: (orca) => orca.setBot(missing, {}),
      };
      for (const [name, call] of Object.entries(calls)) {
        let started = 0;
        const execFileImpl = (_file, _args, _options, done) => { started += 1; done(null, '{"ok":true,"result":{}}', ''); };
        const code = await call(api.createOrcaClient({ command: 'orca', execFileImpl })).then(() => 'accepted', (error) => error.code);
        if (started > 0 || code !== 'orca_invalid_argument') bad.push(`${name} ${JSON.stringify(missing)}: ${code}, started ${started}`);
      }
    }
    return bad;
  },
};

for (const [name, law] of Object.entries(LAWS)) test(name, async () => assert.deepEqual(await law(REAL), []));

// --- A law that cannot fail proves nothing. Each build below breaks one promise the way a reviewed implementation once did. ---

const withArgv = (change) => ({ ...REAL, main: (argv, deps) => main(change(argv, deps.env), deps) });
const withSnapshot = (change) => ({
  ...REAL,
  main: async (argv, deps) => {
    let text = '';
    const code = await main(argv, { ...deps, stdout: { write: (chunk) => { text += chunk; } } });
    const answer = JSON.parse(text);
    const changed = change(answer, argv, code) ?? answer;
    deps.stdout.write(JSON.stringify(changed));
    return changed.ok ? 0 : code;
  },
});
const has = (argv, flag) => argv.includes(`--${flag}`);

const BROKEN = {
  'a scope flag makes the scope environment irrelevant':
    withArgv((argv, env) => (has(argv, 'parent') && !has(argv, 'team') && env.ROADMAP_TEAM ? [...argv, '--team', env.ROADMAP_TEAM] : argv)),
  'an unknown team, parent or project is refused, not shown as an empty roadmap':
    withSnapshot(({ error }) => (error?.code === 'not_found' ? { ok: true, result: { scope: { kind: 'project' }, issues: [] } } : undefined)),
  'an empty scope flag is refused, not ignored':
    withArgv((argv) => argv.filter((word, index) => word !== '' && argv[index + 1] !== '')),
  'a scope that names something has its id':
    withSnapshot((answer) => { if (answer.result?.scope.project) answer.result.scope.project.id = null; }),
  '--team only picks the workspace of a parent view':
    withSnapshot((answer, argv) => { if (has(argv, 'parent') && has(argv, 'team')) answer.result.scope.team = { key: argv[argv.indexOf('--team') + 1] }; }),
  'a value that the meta parser reads can be saved again':
    { ...REAL, validateMetaPatch: (patch) => (Object.values(patch).flat().includes(null) ? ['null'] : validateMetaPatch(patch)) },
  'a missing required argument never starts Orca': {
    ...REAL,
    createOrcaClient: (options) => {
      const orca = createOrcaClient(options);
      return { ...orca, saveIssue: ({ team, title, ...rest }) => orca.saveIssue({ team: team ?? 'DEMO', title: title ?? 'T', ...rest }) };
    },
  },
};

test('every law finds the build that breaks it', async () => {
  assert.deepEqual(Object.keys(BROKEN), Object.keys(LAWS));
  for (const [name, api] of Object.entries(BROKEN)) assert.notDeepEqual(await LAWS[name](api), [], name);
});
