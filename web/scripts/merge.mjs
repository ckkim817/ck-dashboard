// node web/scripts/gate.mjs merge [<commit>]   checks what main will be after this merge. Nothing is merged, and no file of yours is read or changed.
// A gate on the work tree cannot see two things: a file that was never committed, and what main got since this branch began.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const web = realpathSync(path.join(import.meta.dirname, '..'));
const repo = path.dirname(web);
const LOGS = 'web/.cache/gate';
const PAGE = 'harness/dashboard/public';
class MergeError extends Error {}
/** For git only. Inside a git hook the GIT_ variables point at another repository. No question may wait for a person. */
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), GIT_TERMINAL_PROMPT: '0' };
const ask = (args, more = {}) =>
  spawnSync('git', ['-C', repo, ...args], { env: { ...env, ...more }, encoding: 'utf8', timeout: 30_000, maxBuffer: 2 ** 30 });
const answerOf = ({ status, stdout, stderr, error }, args) => {
  if (status !== 0) throw new MergeError(`git ${args.join(' ')}: ${`${stderr ?? ''}${error?.message ?? ''}`.trim().split('\n')[0]}`);
  return stdout.trim();
};
const git = (...args) => answerOf(ask(args), args);
const short = (sha) => sha.slice(0, 7);
const some = (list) => `${list.slice(0, 5).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;
/** Each one is a process group, so that a signal to the gate also reaches the scanner of `bun ci`, a process of its own. */
const run = (file, args, options) =>
  new Promise((resolve) => {
    const child = spawn(file, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (more) => (text += more));
    child.once('error', (error) => resolve({ code: null, text: error.message }));
    child.once('close', (code) => resolve({ code, text: text.trimEnd() }));
  });
/** The files of a tree as a checkout would write them, with an index of its own. `git archive` leaves out what .gitattributes calls export-ignore, and says nothing. */
const lay = (tree, to) => {
  const index = path.join(to, '.index');
  const steps = [
    ['read-tree', tree],
    [`--attr-source=${tree}`, 'checkout-index', '--all', `--prefix=${to}/`],
  ];
  for (const args of steps) answerOf(ask(args, { GIT_INDEX_FILE: index }), args.slice(0, 2));
  rmSync(index);
};
/** What is not committed is not part of the merge. */
const looseIn = () =>
  git('status', '--porcelain', '-z', '--no-renames')
    .split('\0')
    .map((line) => line.replace(/^[ MADRCUT?!]{1,2} /, ''))
    .filter(Boolean);

async function checked(temp, pair, again, options) {
  const { wait, isSwapped } = options;
  const own = { ...options.env, GIT_CEILING_DIRECTORIES: path.dirname(temp) };
  // With the network, as in a new clone: this lockfile goes to main, so the scanner asks the registry for every package that it does not know yet.
  const install = await run('bun', ['ci'], { cwd: path.join(temp, 'web'), env: own });
  if (install.code !== 0) throw new MergeError(`bun ci has failed in the merged files\n${install.text.split('\n').slice(0, 8).join('\n')}`);
  // The gate comes from the merged files too, so a rule that main got meanwhile counts. It takes its slots itself.
  const args = ['web/scripts/gate.mjs', 'merged', '--wait', String(wait), ...(isSwapped ? ['--swapped'] : [])];
  const { code, text } = await run(process.execPath, args, { cwd: temp, env: own });
  if (existsSync(path.join(temp, LOGS))) cpSync(path.join(temp, LOGS), path.join(repo, LOGS), { recursive: true });
  const lines = text.replace(/^again: .*$/m, () => `again: ${again}`);
  if (code === 0) return { code, text: null };
  if (code === 75) return { code, text: `${lines}\nNO RESULT merge: ${pair}. Neither good nor bad, so run it again when less is running` };
  const advice = 'Each side alone may be fine. Merge main into this branch, repair it there and run the gate again';
  return { code: 1, text: `${lines}\nFAIL merge: ${pair} do not fit together. ${advice}` };
}

/** Returns { code, text }. `env` is what `bun ci` and the gate of the merged files get to know of this shell, and `flags` are the options of this command. */
export async function merge(commit, { wait = 600, flags = '', env: known } = {}) {
  const ref = commit ?? 'HEAD';
  const again = `node web/scripts/gate.mjs merge${commit === undefined ? '' : ` ${commit}`}${flags}`;
  // Outside of every checkout, so that neither git nor the search for node_modules/ finds the one of this branch. gate.mjs removes the folder around it.
  const temp = path.join(realpathSync(tmpdir()), 'merged');
  let loose = [];
  /** The verdict stays the last line. Every text goes through here, so none names the temporary folder. The inner gate calls it <temp> already (report.mjs). */
  const answer = (code, text) => {
    const lines = text.replaceAll(path.dirname(temp), '<temp>').replaceAll('<temp>/merged/', '').split('\n');
    if (loose.length > 0) lines.splice(-1, 0, `not committed, so not part of this: ${some(loose)}`);
    return { code, text: lines.join('\n') };
  };
  try {
    // An old origin/main would say "fine" about a main that is long gone, so without an answer there is no verdict.
    git('fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main');
    const main = git('rev-parse', 'refs/remotes/origin/main');
    const head = git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`);
    const pair = `main ${short(main)} + ${short(head)}`;
    if (commit === undefined) loose = looseIn();
    if (git('merge-base', main, head) === head) return answer(0, `ok merge: ${short(head)} is already in main ${short(main)}`);
    const tried = ask(['merge-tree', '--write-tree', '--name-only', '--no-messages', main, head]);
    const [tree, ...both] = tried.stdout.split('\n').filter(Boolean);
    if (tried.status === 1) {
      const isBuilt = both.some((file) => file.startsWith(`${PAGE}/`));
      const write = isBuilt ? `, write the page again with node web/scripts/build.mjs --out ${PAGE}` : '';
      return answer(1, `FAIL merge: ${pair}: both changed ${some(both)}. Merge main into this branch${write} and run the gate again`);
    }
    if (tried.status !== 0) throw new MergeError(`git merge-tree: ${tried.stderr.trim().split('\n')[0]}`);
    // Main has the page of web/. Then the merged files must have it, whatever the branch has deleted.
    const isSwapped = ask(['cat-file', '-e', `${main}:${PAGE}/third-party-notices.txt`]).status === 0;
    for (const folder of [temp, path.join(repo, LOGS)]) mkdirSync(folder, { recursive: true });
    lay(tree, temp);
    const { code, text } = await checked(temp, pair, again, { wait, isSwapped, env: known });
    const next = `This holds only while main is there: gh pr merge <number> --squash --match-head-commit ${head}`;
    return answer(code, text ?? `ok merge: ${pair}. ${next}`);
  } catch (error) {
    if (!(error instanceof MergeError)) throw error;
    const [why, ...details] = error.message.split('\n');
    return answer(1, [...details, `FAIL merge: could NOT be checked. ${why}`].join('\n'));
  }
}
