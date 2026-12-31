// node web/scripts/base.mjs [<commit>] [--online]   builds the page as it was before this branch and prints its folder.
// Only git objects are read: no checkout, no stash, no worktree, so unsaved work can neither get in nor get lost.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { BusyError, exitOf } from './busy.mjs';

const web = realpathSync(path.join(import.meta.dirname, '..'));
const repo = path.dirname(web);
const store = path.join(web, '.cache/base');
const KEEP = 3; // About 6 MB each. A branch needs one, and one more after every rebase.
export class BaseError extends Error {}
// Inside a git hook the GIT_ variables point at another repository. The others would build another page, or tell the scanner whom to ask.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT|BUN|NODE|CK)_/.test(name)));
const git = (args, options) => {
  try {
    return execFileSync('git', ['-C', repo, ...args], { env, maxBuffer: 1024 ** 3, stdio: ['ignore', 'pipe', 'pipe'], ...options });
  } catch (error) {
    throw new BaseError(`git ${args.join(' ')}: ${String(error.stderr).trim().split('\n')[0]}`);
  }
};
const files = (dir, rel = '') =>
  readdirSync(path.join(dir, rel), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(dir, path.join(rel, e.name)) : [path.join(rel, e.name)]))
    .sort();
const sums = (dir) =>
  Object.fromEntries(
    files(dir).map((f) => [
      f,
      createHash('sha256')
        .update(readFileSync(path.join(dir, f)))
        .digest('hex'),
    ]),
  );
/** A kept result counts only while every file is what it was. */
const intact = (dir) => {
  try {
    return JSON.stringify(sums(path.join(dir, 'page'))) === readFileSync(path.join(dir, 'page.json'), 'utf8');
  } catch {
    return false;
  }
};
/** Here and at once: a process that goes on in the background would count as left behind by the test that asks for the base. */
const discard = (dir) => rmSync(dir, { recursive: true, force: true });
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};
const LIMIT = 60; // seconds for one command. They take less than one
const run = (cmd, args, cwd, hint, more = {}) => {
  const r = spawnSync(cmd, args, { cwd, env: { ...env, ...more }, encoding: 'utf8', timeout: LIMIT * 1000 });
  if (r.error?.code === 'ETIMEDOUT')
    throw new BusyError(`the base is not built, no answer in ${LIMIT} s: ${cmd} ${args[0]} ${args[1] ?? ''}`);
  if (r.status !== 0)
    throw new BaseError(
      `the base cannot be built: ${cmd} ${args[0]} ${args[1] ?? ''}\n${`${r.stdout}${r.stderr}${r.error?.message ?? ''}`.trim().split('\n').slice(0, 6).join('\n')}${hint ? `\n${hint}` : ''}`,
    );
};

/** Every file must be the one of the commit, byte for byte. `git archive` leaves out what is `export-ignore` and rewrites what is `export-subst`, `ident`, `eol` or `filter`,
 *  without a word, and those attributes may stand in any .gitattributes of that commit or in .git/info/attributes. */
function assertWhole(dir, commit, parts) {
  const id = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  const wrong = String(git(['ls-tree', '-r', '-z', commit, '--', ...parts]))
    .split('\0')
    .filter(Boolean)
    .flatMap((row) => {
      const [, mode, type, blob, file] = /^(\d+) (\w+) (\w+)\t([\s\S]*)$/.exec(row);
      if (type !== 'blob') return [[file, `is a ${type}, not a file`]];
      const at = path.join(dir, file);
      const stat = lstatSync(at, { throwIfNoEntry: false });
      if (!stat) return [[file, 'is missing']];
      const bytes = mode === '120000' ? Buffer.from(stat.isSymbolicLink() ? readlinkSync(at) : '') : readFileSync(at);
      return id(bytes) === blob ? [] : [[file, 'has other bytes']];
    });
  if (!wrong.length) return;
  const [[file, what]] = wrong;
  const above = file.split('/').map((_, i, all) => all.slice(0, i + 1).join('/')); // an attribute of a folder counts for all in it
  const attributes = [
    ...new Set(
      String(git(['check-attr', `--source=${commit}`, '-a', '-z', '--', ...above]))
        .split('\0')
        .map((_, i, all) => (i % 3 ? null : `${all[i + 1]}: ${all[i + 2]}`))
        .filter((it) => it && !/^(undefined|diff|merge|linguist-\w+): /.test(it)),
    ),
  ];
  throw new BaseError(
    `git archive did not give the files of ${commit.slice(0, 12)}: ${file} ${what}${wrong.length > 1 ? ` (and ${wrong.length - 1} more)` : ''}. Its attributes: ${attributes.join(', ') || 'none'}. Remove them from .gitattributes`,
  );
}

/** The folder `page` holds the built page, `harness` the server of that commit. Null when the commit has no web/ yet. */
export function base(ref, { online = false } = {}) {
  const name = ref ?? String(git(['merge-base', 'origin/main', 'HEAD'])).trim();
  let commit;
  try {
    commit = String(git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`])).trim();
  } catch {
    throw new BaseError(`no commit is called ${name}`);
  }
  const parts = ['web', 'harness'].filter((p) => String(git(['ls-tree', '--name-only', commit, '--', p])).trim());
  if (!parts.includes('web')) return null;
  const bun = spawnSync('bun', ['--revision'], { env, encoding: 'utf8' }).stdout?.trim();
  const done = path.join(
    store,
    `${commit.slice(0, 12)}-${createHash('sha256')
      .update([process.version, process.arch, bun, readFileSync(import.meta.filename)].join('\0'))
      .digest('hex')
      .slice(0, 8)}`,
  );
  mkdirSync(store, { recursive: true });
  // What a killed run left behind: its name carries its pid.
  for (const name of readdirSync(store)) {
    const pid = /^\.tmp-(\d+)-/.exec(name)?.[1];
    if (pid && !alive(Number(pid))) discard(path.join(store, name));
  }
  if (intact(done)) {
    utimesSync(done, new Date(), new Date());
    return done;
  }
  // On the same volume as the result, so that the rename is one step.
  const temp = mkdtempSync(path.join(store, `.tmp-${process.pid}-`));
  const inner = path.join(temp, 'web');
  try {
    execFileSync('tar', ['-xf', '-', '-C', temp], { input: git(['archive', '--format=tar', commit, '--', ...parts]) });
    assertWhole(temp, commit, parts);
    run(
      'bun',
      online ? ['ci'] : ['ci', '--offline'],
      inner,
      online ? '' : `With a network, once: node web/scripts/base.mjs ${ref ?? ''} --online`.replace(/  +/g, ' '),
      online ? {} : { CK_LOCK_OFFLINE: '1' }, // this lockfile was checked when it came into main, and the scanner must not ask the registry here
    );
    run(process.execPath, ['scripts/build.mjs', '--out', path.join(temp, 'page')], inner);
    discard(path.join(inner, 'node_modules'));
    writeFileSync(path.join(temp, 'page.json'), JSON.stringify(sums(path.join(temp, 'page'))));
    if (existsSync(done) && !intact(done)) rmSync(done, { recursive: true, force: true });
    try {
      renameSync(temp, done);
    } catch (error) {
      if (!intact(done)) throw error;
    } // Another gate was faster with the same commit.
  } finally {
    if (existsSync(temp)) discard(temp);
  }
  const old = readdirSync(store)
    .filter((n) => !n.startsWith('.tmp-') && path.join(store, n) !== done)
    .map((n) => [statSync(path.join(store, n)).mtimeMs, n])
    .sort((a, b) => b[0] - a[0])
    .slice(KEEP - 1);
  for (const [, name] of old) rmSync(path.join(store, name), { recursive: true, force: true });
  return done;
}
if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    console.log(
      base(
        args.find((a) => a !== '--online'),
        { online: args.includes('--online') },
      ) ?? 'this commit has no web/, so there is nothing to compare with',
    );
  } catch (error) {
    console.log(`${exitOf(error) === 1 ? 'FAIL' : 'NO RESULT'}: ${error.message}`);
    process.exitCode = exitOf(error);
  }
}
