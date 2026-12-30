// A repository like the real one in a temporary folder, for the tests of the gate. Nothing in it can reach the real one.
import { execFileSync, spawn } from 'node:child_process';
import { constants, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

export const WEB = realpathSync(path.join(import.meta.dirname, '..'));
/** No git setting of this computer may play a part, and no real name may get into a commit. */
export const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  LANG: process.env.LANG ?? 'en_US.UTF-8',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 'Demo',
  GIT_AUTHOR_EMAIL: 'demo@example.invalid',
  GIT_COMMITTER_NAME: 'Demo',
  GIT_COMMITTER_EMAIL: 'demo@example.invalid',
};
/** After a commit git packs the repository in the background, and a clone that comes at that moment misses a file. */
export const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'maintenance.auto=false', '-C', cwd, ...args], {
    env,
    encoding: 'utf8',
    maxBuffer: 2 ** 28,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/** Resolves with { code, text, seconds }. What is stopped after `limit` seconds has no result, and says so. */
export const run = (cwd, file, args, { more = {}, limit = 60, input = '' } = {}) =>
  new Promise((resolve) => {
    const began = performance.now();
    const child = spawn(file, args, { cwd, env: { ...env, ...more } });
    let text = '';
    const timer = setTimeout(() => {
      text += `\nNO RESULT: stopped after ${limit} s, loadavg ${loadavg()[0].toFixed(1)}`;
      child.kill(); // a gate leaves nothing behind then
    }, limit * 1000);
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (some) => (text += some));
    child.stdin.on('error', () => {}).end(input);
    child.once('error', (error) => resolve({ code: null, text: error.message, seconds: 0 }));
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code: code ?? signal, text: text.trimEnd(), seconds: (performance.now() - began) / 1000 });
    });
  });
/** Changes one file, and it is a mistake of the test when that changes nothing. */
export const edit = (at, file, change) => {
  const before = readFileSync(path.join(at, file), 'utf8');
  const after = change(before);
  if (after === before) throw new Error(`nothing to change in ${file}`);
  writeFileSync(path.join(at, file), after);
};
export const write = (at, file, text) => {
  mkdirSync(path.dirname(path.join(at, file)), { recursive: true });
  writeFileSync(path.join(at, file), text);
};

/** Everything in this folder becomes a commit, also when nothing has changed. */
export const commit = (at, message = 'demo') => {
  git(at, 'add', '-A');
  git(at, 'commit', '-q', '--allow-empty', '-m', message);
};

/**
 * Runs cases side by side: [[name, async (place) => what is wrong, or null]]. `placeOf(i)` makes what a lane works with, and `after` puts it in order again.
 * --only takes the cases with this word in their name, --show prints every name with its time. One entry per failure, and the last line is the verdict.
 */
export async function runCases(all, { lanes = 4, placeOf = () => null, after = () => {} } = {}) {
  const { only = '', show } = parseArgs({ options: { only: { type: 'string' }, show: { type: 'boolean' } } }).values;
  const chosen = all.filter(([name]) => name.includes(only));
  const queue = [...chosen];
  const bad = [];
  const lane = async (_, i) => {
    const place = await placeOf(i);
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, ask] = next;
      const began = performance.now();
      const wrong = await Promise.resolve(place)
        .then(ask)
        .catch((error) => error.stack);
      if (show) console.log(`${wrong === null ? 'ok   ' : 'WRONG'} ${((performance.now() - began) / 1000).toFixed(1)} s  ${name}`);
      if (wrong !== null) bad.push(`${name}\n    ${wrong.trim().split('\n').slice(0, 40).join('\n    ')}`);
      await after(place);
    }
  };
  await Promise.all(Array.from({ length: Math.min(lanes, chosen.length) }, lane));
  if (bad.length > 0) console.log(bad.join('\n'));
  // A word that fits no case has tested nothing.
  const isFine = bad.length === 0 && chosen.length > 0;
  console.log(`${isFine ? 'ok' : 'FAIL'} ${chosen.length} cases, ${bad.length} wrong`);
  process.exitCode = isFine ? 0 : 1;
}

/**
 * { root, origin, clone(name), reset(at), packages(at), remove() }. A clone is a repository with web/ and its installed packages, where `origin/main` has every
 * file. A link to node_modules would switch `import/no-restricted-paths` off without a word, so the packages are a copy (on write, where the disk can).
 * `prepare` changes the files before they get to main. `origin` is a bare repository, so a test can also push to it.
 */
export function makeLab(prepare = () => {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ck-gate-cases-')));
  const remove = () => rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  process.once('exit', remove); // also when a test breaks half way
  const seed = path.join(root, 'seed');
  const isSource = (from) => !/^(node_modules|\.cache|dist)$/.test(path.basename(from));
  cpSync(WEB, path.join(seed, 'web'), { recursive: true, verbatimSymlinks: true, filter: isSource });
  // A gate that takes a slot calls the slot-lock of the repository, and the tests compare web/ with the engine.
  cpSync(path.join(WEB, '../harness'), path.join(seed, 'harness'), { recursive: true, verbatimSymlinks: true, filter: isSource });
  write(seed, '.gitignore', 'node_modules/\n.cache\ndist\n');
  prepare(seed);
  git(seed, 'init', '-q', '-b', 'main');
  commit(seed, 'main');
  const origin = path.join(root, 'origin.git');
  git(root, 'clone', '-q', '--bare', seed, origin);
  const packages = (at) => {
    const to = path.join(at, 'web/node_modules');
    rmSync(to, { recursive: true, force: true });
    cpSync(path.join(WEB, 'node_modules'), to, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
  };
  return {
    root,
    origin,
    remove,
    packages,
    clone(name, { from = origin, hasPackages = true } = {}) {
      const at = path.join(root, name);
      git(root, 'clone', '-q', from, at);
      if (hasPackages) packages(at);
      return at;
    },
    /** Takes back whatever a case has changed, except in node_modules. */
    reset(at) {
      git(at, 'checkout', '-q', '--', '.');
      git(at, 'clean', '-fdq');
    },
  };
}
