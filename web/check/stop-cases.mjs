// What is left of a gate that somebody stops, and what the shell and the home folder can tell `gate.mjs merge`.
//   slot-lock --pool cpu -- node web/check/stop-cases.mjs [--only <word>] [--show]
// A small repository with the real scripts of the gate, the slots and the lockfile. The other tools are stand-ins that wait when a case says so, the
// packages come from a made-up registry, and every case has a home folder with temporary files and slots of its own.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { POOLS } from '../../harness/lib/slot-lock.mjs';
import { commit, edit, env, git, run, runCases, WEB, write } from './lab.mjs';
import { serve, shelf } from './registry.mjs';

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ck-stop-cases-')));
process.once('exit', () => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
const pack = (name, days = 400) => ({ name, version: '1.0.0', days });
let isHanging = false;
let asked = 0;
const fault = () => {
  if (isHanging) asked += 1;
  return isHanging ? { hang: true } : null;
};
const registry = await serve(shelf([pack('demo-a'), pack('demo-b'), pack('demo-young', 1)]), { fault });
/** It has the same packages, and says that all of them are old. */
const liar = await serve(shelf([pack('demo-a'), pack('demo-b'), pack('demo-young')]));

// ---- the repository ----
const seed = path.join(root, 'seed');
for (const file of ['bin/slot-lock.mjs', 'lib/slot-lock.mjs'])
  write(seed, `harness/${file}`, readFileSync(path.join(WEB, '../harness', file), 'utf8'));
for (const name of ['gate', 'merge', 'report', 'slot', 'part', 'lockfile', 'busy', 'base', 'sweep'])
  write(seed, `web/scripts/${name}.mjs`, readFileSync(path.join(WEB, `scripts/${name}.mjs`), 'utf8'));
// A gate takes no registry from the shell, so the made-up one has to stand in the script.
edit(seed, 'web/scripts/lockfile.mjs', (text) =>
  text.replace("const NPM = 'https://registry.npmjs.org';", `const NPM = '${registry.url}';`),
);
/** Says ok. When ~/demo has its name, it makes a temporary folder, writes ~/mark and waits. `deaf` does not listen to a signal. */
const standIn = (name) => `import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
export const TESTS = ['scripts/tests.mjs'];
if (import.meta.main) {
  const demo = path.join(homedir(), 'demo');
  const [who, how] = (existsSync(demo) ? readFileSync(demo, 'utf8') : '').split(':');
  const out = process.argv.indexOf('--out');
  if (out > 0) mkdirSync(process.argv[out + 1], { recursive: true });
  if (who === '${name}') {
    mkdtempSync(path.join(tmpdir(), 'ck-room-'));
    if (how === 'deaf') for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => {});
    writeFileSync(path.join(homedir(), 'mark'), '');
    setInterval(() => {}, 1000);
  } else console.log('${name === 'static' ? 'ok:' : 'ok'} demo'); // the words of the real one
}
`;
for (const [name, file] of Object.entries({
  static: 'web/scripts/static.mjs',
  tests: 'web/scripts/tests.mjs',
  build: 'web/scripts/build.mjs',
  client: 'web/scripts/skip.mjs',
  worlds: 'web/check/worlds-run.mjs',
  compiler: 'web/check/type-bugs.mjs',
  page: 'web/e2e/run.mjs',
  skills: 'harness/bin/skills-ctl.mjs',
}))
  write(seed, file, standIn(name));
write(seed, '.gitignore', 'node_modules/\n.cache/\ndist/\n');
write(seed, '.agents/skills/README.md', 'demo\n');
const settings = readFileSync(path.join(WEB, 'bunfig.toml'), 'utf8')
  .split('\n[lint]')[0]
  .replace('[install]\n', `[install]\nregistry = "${registry.url}/"\n`)
  .replace(/^dir = .*$/m, `dir = "${root}/bun-cache"`);
const unguarded = settings.replace(/\[install\.security\]\n.*\n/, '');
if (unguarded === settings || !settings.includes(`${root}/bun-cache`))
  throw new Error('bunfig.toml has other settings than this test knows');
/** Settings that ask nobody, as a shell could name them. */
const other = path.join(root, 'other.toml');
writeFileSync(other, unguarded);
const web = path.join(seed, 'web');
/** package.json, and the lockfile that Bun writes for it, without the addresses that it writes only for another registry. */
async function need(...names) {
  const dependencies = Object.fromEntries(names.map((name) => [name, '1.0.0']));
  write(web, 'package.json', `${JSON.stringify({ name: 'app', private: true, dependencies }, null, 2)}\n`);
  write(web, 'bunfig.toml', unguarded);
  const { code, text } = await run(web, 'bun', ['install', '--lockfile-only', '--minimum-release-age=0']);
  if (code !== 0) throw new Error(text);
  write(
    web,
    'bun.lock',
    readFileSync(path.join(web, 'bun.lock'), 'utf8').replaceAll(new RegExp(`"${registry.url}/[^"]*", (\\{.*\\}, "sha512-)`, 'g'), '"", $1'),
  );
  write(web, 'bunfig.toml', settings);
}
git(seed, 'init', '-q', '-b', 'main');
await need('demo-a');
commit(seed, 'main');
for (const [branch, name] of [
  ['good', 'demo-b'],
  ['young', 'demo-young'],
]) {
  git(seed, 'switch', '-q', '-c', branch, 'main');
  await need('demo-a', name);
  commit(seed, branch);
}
// This branch has lost the scanner too. Then the gate of the merged files has to find the young package itself.
git(seed, 'switch', '-q', '-c', 'blind', 'young');
write(web, 'bunfig.toml', unguarded);
commit(seed, 'blind');
git(seed, 'switch', '-q', 'main');
git(root, 'clone', '-q', '--bare', seed, 'origin.git');
let count = 0;
/** A clone and a home folder for one case alone. */
const caseOf = (branch) => {
  const [at, HOME] = ['case', 'home'].map((name) => path.join(root, `${name}-${count}`));
  count += 1;
  git(root, 'clone', '-q', '-b', branch, 'origin.git', at);
  const own = { HOME, TMPDIR: path.join(HOME, 'tmp'), SLOT_LOCK_DIR: path.join(HOME, 'slots') };
  mkdirSync(own.TMPDIR, { recursive: true });
  return { at, own };
};

// ---- processes ----
const look = async () => {
  const { text } = await run('/', '/bin/ps', ['-A', '-ww', '-o', 'pid=,ppid=,stat=,command=']);
  return text
    .split('\n')
    .map((line) => /^ *(\d+) +(\d+) +(\S+) +(.*)$/.exec(line))
    .filter(Boolean)
    .map(([, pid, parent, state, command]) => ({ pid: Number(pid), parent: Number(parent), state, command }));
};
let seen = { at: -Infinity, rows: null };
/** The table of processes, at most `age` ms old: the cases that run at the same time look only once. */
const rows = (age = 0) => {
  if (performance.now() - seen.at > age) seen = { rows: look(), at: performance.now() };
  return seen.rows;
};
/** All that a process has started, and what those have started. */
const under = (pid, all) => all.filter(({ parent }) => parent === pid).flatMap((one) => [one, ...under(one.pid, all)]);
const alive = async (list) => {
  const now = new Map((await rows()).filter(({ state }) => !/[EZ]/.test(state)).map((one) => [one.pid, one.command]));
  return list.filter(({ pid, command }) => now.get(pid) === command);
};
/** Slots that somebody has all the time. */
const full = path.join(root, 'full');
const holders = ['cpu', 'browser'].flatMap((pool) =>
  Array.from({ length: POOLS[pool] }, () =>
    spawn('node', [path.join(seed, 'harness/bin/slot-lock.mjs'), '--pool', pool, '--', 'sh', '-c', 'echo in; exec sleep 600'], {
      env: { ...env, SLOT_LOCK_DIR: full },
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
  ),
);
await Promise.all(holders.map(({ stdout }) => new Promise((resolve) => stdout.once('data', resolve))));

const isWaiting = (pool) => (family) => family.some(({ command }) => command.includes(`slot-lock.mjs --pool ${pool} `));
const isMarked = (_, { HOME }) => existsSync(path.join(HOME, 'mark'));
const CODES = { SIGTERM: 143, SIGINT: 130, SIGHUP: 129 };
/** Starts a gate, sends the signal as soon as `when` says so, and says what is left a second after its end. It has at most `limit` seconds to end. */
const stopped = (signal, args, { branch = 'main', isFull = false, demo = '', when, limit = 4.5 }) =>
  async function () {
    const { at, own } = caseOf(branch);
    const more = { ...own, ...(isFull ? { SLOT_LOCK_DIR: full } : {}) };
    writeFileSync(path.join(own.HOME, 'demo'), demo);
    const child = spawn('node', ['web/scripts/gate.mjs', ...args], {
      cwd: at,
      env: { ...env, ...more },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (some) => (text += some));
    const ended = new Promise((resolve) => child.once('exit', (code, by) => resolve(code ?? by)));
    let family = [];
    const start = performance.now();
    while (performance.now() - start < 45_000 && child.exitCode === null && !when(family, own)) {
      await delay(50);
      family = under(child.pid, await rows(40));
    }
    if (!when(family, own)) {
      child.kill();
      return `the case has not begun: ${text.trim().split('\n').slice(0, 3).join(' | ')}`;
    }
    await delay(100);
    family = under(child.pid, await rows());
    const began = performance.now();
    child.kill(signal);
    const code = await ended;
    const seconds = (performance.now() - began) / 1000;
    await delay(1000);
    const left = await alive(family);
    const logs = path.join(at, 'web/.cache/gate');
    const files = [...readdirSync(own.TMPDIR), ...(existsSync(logs) ? readdirSync(logs) : [])];
    for (const { pid } of left) process.kill(pid, 'SIGKILL');
    const wrong = [
      ...(family.length > 0 ? [] : ['it had started nothing']),
      ...(code === CODES[signal] ? [] : [`exit ${code}, not ${CODES[signal]}`]),
      ...(seconds < limit ? [] : [`${seconds.toFixed(1)} s until it has ended`]),
      ...left.map(({ command }) => `still running: ${command.replaceAll(root, '').slice(0, 100)}`),
      ...files.map((file) => `still there: ${file}`),
      ...(text === '' ? [] : [`it has said: ${text.trim().split('\n')[0].slice(0, 120)}`]),
    ];
    return wrong.join('; ') || null;
  };

/** [group, name, ask] */
const CASES = [];
for (const signal of Object.keys(CODES))
  CASES.push(
    [`${signal}, waiting for a cpu slot`, stopped(signal, ['1'], { isFull: true, when: isWaiting('cpu') })],
    [`${signal}, a part without a slot`, stopped(signal, ['0', '--only', 'static'], { demo: 'static', when: isMarked })],
    [`${signal}, a part in a slot`, stopped(signal, ['2', '--only', 'client'], { demo: 'client', when: isMarked })],
    [`${signal}, merge, a part of the merged files`, stopped(signal, ['merge'], { branch: 'good', demo: 'tests', when: isMarked })],
    [
      `${signal}, merge, the merged files wait for a slot`,
      stopped(signal, ['merge'], { branch: 'good', isFull: true, when: isWaiting('cpu') }),
    ],
    // The scanner of `bun ci` is a process of its own, and it waits for a registry that does not answer.
    [
      `alone: ${signal}, merge, during \`bun ci\``,
      stopped(signal, ['merge'], {
        branch: 'good',
        when: (family) => asked > 0 && family.some(({ command }) => /\bbun\b.* -e /.test(command)),
      }),
    ],
  );
CASES.push(
  ['SIGTERM, waiting for the browser slot', stopped('SIGTERM', ['2', '--only', 'page'], { isFull: true, when: isWaiting('browser') })],
  // slot-lock kills it after 5 seconds.
  [
    'SIGTERM, a part that does not listen to it',
    stopped('SIGTERM', ['2', '--only', 'client'], { demo: 'client:deaf', when: isMarked, limit: 9 }),
  ],
  [
    'SIGINT, a part of the merged files that does not listen to it',
    stopped('SIGINT', ['merge'], { branch: 'good', demo: 'tests:deaf', when: isMarked, limit: 12 }),
  ],
  [
    'what a killed gate has left goes with the next one, and nothing of a living one',
    async () => {
      const { at, own } = caseOf('main');
      // Pid 99999999 cannot exist, and this test is alive.
      const [gone, stays] = [99_999_999, process.pid].map((pid) => path.join(own.TMPDIR, `ck-gate-${pid}-demo`));
      for (const folder of [gone, stays]) mkdirSync(folder);
      const { code, text } = await run(at, 'node', ['web/scripts/gate.mjs', '0', '--only', 'static'], { more: own });
      const left = readdirSync(own.TMPDIR);
      return code === 0 && left.length === 1 && existsSync(stays) ? null : `exit ${code}: ${text}, left: ${left.join(', ')}`;
    },
  ],
);

// ---- what the shell and the home folder say ----
const YOUNG = /demo-young@1\.0\.0 is 1\.0 days old, wait until it is 7/;
/** `bun ci` itself has to refuse it. The gate of the merged files would find it too, but only after it has been installed. */
const REFUSED = new RegExp(`${YOUNG.source}[^]*bun ci has failed in the merged files$`);
const LOUD = {
  CK_LOCK_OFFLINE: '1',
  BUN_OPTIONS: `--config=${other}`,
  BUN_CONFIG_REGISTRY: 'http://127.0.0.1:9/',
  npm_config_registry: 'http://127.0.0.1:9/',
  NODE_ENV: 'production',
};
const LIAR = { CK_REGISTRY: liar.url, CK_LOCK_CACHE: path.join(root, 'seen-liar') };
/** `gate.mjs merge` from a shell with these variables and a home folder with these files. */
const merged = (branch, more, wantedCode, wanted, files = {}) =>
  async function () {
    const { at, own } = caseOf(branch);
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(own.HOME, name), text);
    const { code, text } = await run(at, 'node', ['web/scripts/gate.mjs', 'merge'], { more: { ...own, ...more } });
    const left = readdirSync(own.TMPDIR);
    return code === wantedCode && wanted.test(text) && left.length === 0
      ? null
      : `exit ${code}, left: ${left.join(', ') || 'nothing'}\n${text}`;
  };
const HOME_FILES = { '.bunfig.toml': unguarded, '.npmrc': `registry=${liar.url}/\n` };
CASES.push(
  ['settings: a young package', merged('young', {}, 1, REFUSED)],
  ['settings: a young package, CK_LOCK_OFFLINE=1', merged('young', { CK_LOCK_OFFLINE: '1' }, 1, REFUSED)],
  ['settings: a young package, BUN_OPTIONS', merged('young', { BUN_OPTIONS: `--config=${other}` }, 1, REFUSED)],
  ['settings: a young package, and Bun has no scanner', merged('blind', {}, 1, YOUNG)],
  ['settings: a young package, CK_REGISTRY has a registry that calls it old', merged('young', LIAR, 1, REFUSED)],
  [
    'settings: a young package, all of it in the shell and in the home folder',
    merged('young', { ...LOUD, ...LIAR }, 1, REFUSED, HOME_FILES),
  ],
  [
    'settings: a good package, and a shell with all of it',
    merged('good', { ...LOUD, CK_REGISTRY: 'http://127.0.0.1:9' }, 0, /^ok merge: /m),
  ],
  [
    'settings: base.mjs --online, CK_LOCK_OFFLINE=1',
    async () => {
      const { at, own } = caseOf('young');
      const more = { ...own, CK_LOCK_OFFLINE: '1', ...LIAR };
      const { code, text } = await run(at, 'node', ['web/scripts/base.mjs', 'young', '--online'], { more });
      return code === 1 && YOUNG.test(text) ? null : `exit ${code}: ${text}`;
    },
  ],
);

try {
  // While the registry does not answer, nothing else may ask it. So those cases come last, and nobody else runs then.
  const isAlone = ([name]) => name.startsWith('alone: ');
  const running = new Set();
  const order = [...CASES.filter((one) => !isAlone(one)), ...CASES.filter(isAlone)].map((one) => [
    one[0],
    async (place) => {
      if (isAlone(one)) {
        while ([...running].some((other) => !isAlone(other))) await delay(50);
        isHanging = true;
      }
      running.add(one);
      try {
        return await one[1](place);
      } finally {
        running.delete(one);
      }
    },
  ]);
  await runCases(order, { lanes: 5 });
} finally {
  await Promise.all([registry.close(), liar.close()]);
  await Promise.all(holders.map((child) => new Promise((resolve) => child.once('exit', resolve).kill())));
}
