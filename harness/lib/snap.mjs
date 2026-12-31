// Saves the state of a working folder outside its repository, and puts it back.
// This module starts no process and reads no clock: `exec`, `acquire`, `openFiles` and `now` come in from the caller.
//
//   $SNAP_HOME/<name>-<hash of the root>/
//     lock/       the lock of lib/slot-lock.mjs, held while anything below is read or written
//     git/        a bare repository. refs/snap/<id> -> commit -> files/ (the folder) and meta.json (what git cannot hold)
//     gc.stamp    when this store was cleaned last
//
// File names go to git on stdin and separated by NUL, never as arguments, so no name needs special care.

import { isUtf8 } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import {
  accessSync, chmodSync, closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync,
  readlinkSync, realpathSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';

const HOUR = 3600;
const TTL = { sensitive: 72 * HOUR, plain: 7 * 24 * HOUR };
const MAX_SNAPSHOTS = 50;
const SWEEP_EVERY = 24 * HOUR;
const LOCK_WAIT_MS = 10_000;
const DB_REREADS = 3;
const DEFAULT_MAX_MIB = 20;

const ID = /^\d{8}T\d{9}-[0-9a-f]{6}$/;
const STORE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}-[0-9a-f]{16}$/;
const MARKER = '.snap-ctl.json';
const NO_INDEX = '.metadata_never_index';
const SYNCED = /^(?:Mobile Documents|CloudStorage|Dropbox|Google Drive|OneDrive)(?: .*)?$/;

/** Ignored files that are saved all the same, by name. */
const WANTED = /^(?:\.env(?:\..*)?|\.envrc|.*\.local\.json|.*\.(?:sqlite3?|db)(?:-wal|-journal)?)$/s;
/** Ignored folders that are never searched for them. */
const PRUNED = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.turbo', '.cache', '.parcel-cache',
  '.gradle', '.tox', '.mypy_cache', '.pytest_cache', 'target', 'dist', 'build', 'out', 'coverage', 'Pods', 'DerivedData']);
const DB = /^(.*\.(?:sqlite3?|db))(?:-wal|-journal)?$/s;
const DB_SHM = /\.(?:sqlite3?|db)-shm$/;
const SENSITIVE = /^(?:\.env(?!\.(?:example|sample|template)$)(?:\..*)?|\.envrc|.*\.local\.json|.*\.(?:key|pem)|id_(?:rsa|ed25519).*|.*\.(?:sqlite3?|db)(?:-wal|-journal)?)$/s;

const OPERATIONS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply'];

const SHADOW_CONFIG = ['core.hooksPath=/dev/null', 'core.fsmonitor=false', 'core.autocrlf=false', 'core.ignoreCase=false', 'core.symlinks=true',
  'core.fileMode=true', 'gc.auto=0', 'maintenance.auto=false', 'commit.gpgSign=false', 'user.name=snap-ctl', 'user.email=snap-ctl@localhost']
  .flatMap((entry) => ['-c', entry]);
const ATTRIBUTES = '* -text -eol -crlf -filter -ident -working-tree-encoding\n';

export class SnapError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

const byCodePoint = (a, b) => (a < b ? -1 : Number(a > b));
const sorted = (values) => [...new Set(values)].sort(byCodePoint);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const joinNul = (names) => names.map((name) => `${name}\0`).join('');
const splitNul = (buffer) => buffer.toString('utf8').split('\0').filter(Boolean);
const inside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
/** What two names have in common when a file system without case, or with another Unicode form, sees one file. */
const fold = (name) => name.normalize('NFC').toLowerCase();
const octal = (mode) => mode.toString(8).padStart(3, '0');
const permissions = (stat) => Number(stat.mode) & 0o777;
const sameFile = (a, b) => a.ino === b.ino && a.dev === b.dev;
export const cleanText = (value) => String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, ' ');

function ignoring(codes, action) {
  try {
    return action();
  } catch (error) {
    if (codes.includes(error.code)) return undefined;
    throw error;
  }
}

/** lstat with nanoseconds, `null` when nothing is there, `{ denied: true }` when we may not look. */
function look(file) {
  try {
    return lstatSync(file, { bigint: true });
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    if (['EACCES', 'EPERM'].includes(error.code)) return { denied: true };
    throw error;
  }
}

/** The object id git gives this content, read in pieces so that the size does not matter. */
function blobId(file, stat) {
  const hash = createHash('sha1');
  if (stat.isSymbolicLink()) {
    const target = readlinkSync(file, { encoding: 'buffer' });
    return hash.update(`blob ${target.length}\0`).update(target).digest('hex');
  }
  hash.update(`blob ${stat.size}\0`);
  const descriptor = openSync(file, 'r');
  try {
    const chunk = Buffer.allocUnsafe(1 << 20);
    for (let length; (length = readSync(descriptor, chunk)) > 0;) hash.update(chunk.subarray(0, length));
  } finally {
    closeSync(descriptor);
  }
  return hash.digest('hex');
}

/** Folder of the store for this root. The hash tells roots apart, the name is for people. */
export function storeName(root) {
  const name = path.basename(root).replace(/[^A-Za-z0-9._-]/g, '').replace(/^[^A-Za-z0-9]+/, '').slice(0, 40);
  return `${name || 'snap'}-${sha256(root).slice(0, 16)}`;
}

const idTime = (id) => Date.parse(id.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})-.*$/, '$1-$2-$3T$4:$5:$6.$7Z'));

/** Ids sort by time, also when the clock went back since the newest one. */
export function nextId(now, newest) {
  const time = Math.max(now.getTime(), newest ? idTime(newest) + 1 : 0);
  return `${new Date(time).toISOString().replace(/[-:.Z]/g, '')}-${randomBytes(3).toString('hex')}`;
}

const dbOf = (name) => DB.exec(name)?.[1] ?? null;
const dbFiles = (db) => [db, `${db}-wal`, `${db}-journal`];

/** Whether an entry of `skipped` stands for this path: the path itself, everything below a folder, every file of a database. */
function isSkipped(skipped, name) {
  const db = dbOf(name);
  return skipped.some((entry) => entry.path === name || entry.path === db || (entry.path.endsWith('/') && name.startsWith(entry.path)));
}

function* foldersOf(name) {
  for (let folder = path.posix.dirname(name); folder !== '.'; folder = path.posix.dirname(folder)) yield folder;
}

/**
 * lstat of a folder below the root, `null` when it or anything above it is no folder. lstat only looks at a link when it is the
 * last part of a path: behind a link in the middle there is a folder that is not ours.
 */
function folderAt(root, name) {
  let stat = null;
  for (const folder of [name, ...foldersOf(name)].reverse()) {
    stat = look(path.join(root, folder));
    if (!stat || stat.denied || !stat.isDirectory()) return null;
  }
  return stat;
}

/** Lets us write into the folders of these files. What was opened goes into `opened`, also when this stops half way. */
function openFolders(root, names, opened) {
  for (const name of sorted(names.flatMap((file) => [...foldersOf(file)]))) {
    const stat = folderAt(root, name);
    if (!stat || (permissions(stat) & 0o700) === 0o700) continue;
    // EPERM: the folder is not ours. Its group may still let us write.
    ignoring(['EPERM'], () => {
      chmodSync(path.join(root, name), (Number(stat.mode) & 0o7777) | 0o700);
      opened.push([name, stat]);
    });
  }
}

/** Gives the folders their permissions back, the deepest first, and empties the list. git may have put something else in their place. */
function closeFolders(root, opened) {
  while (opened.length) {
    const [name, before] = opened.pop();
    const stat = folderAt(root, name);
    if (stat && sameFile(stat, before)) chmodSync(path.join(root, name), Number(before.mode) & 0o7777);
  }
}

const quoted = (word) => (/^[\w./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

/** What a person has to do when the repository moved on since the snapshot. Nothing here is run by snap-ctl. */
export function recoverySteps({ id, saved, current, branchTip, usedElsewhere }) {
  const last = `snap-ctl restore ${id} --worktree-only`;
  const reasons = [
    [saved === null, 'the folder was not a git repository when it was saved'],
    [current === null, 'the folder is not a git repository any more'],
    [saved?.operations.length, `${saved?.operations.join(', ')} was in progress when it was saved`],
    [current?.operations.length, `${current?.operations.join(', ')} is in progress now`],
    [saved && saved.head === null, 'the repository had no commit when it was saved'],
    [usedElsewhere, `another worktree uses ${saved?.branch}`],
  ].filter(([applies]) => applies).map(([, reason]) => reason);
  if (reasons.length) return [`Put the repository in order by hand, because ${reasons.join(' and ')}. Resetting it could break that work.`, last];

  const steps = [];
  if (current.head) steps.push(`git branch snap-rescue-${id} HEAD`);
  if (saved.branch !== current.branch) {
    if (saved.branch && branchTip && branchTip !== saved.head) steps.push(`git branch snap-rescue-${id}-base ${quoted(saved.branch)}`);
    steps.push(saved.branch ? `git symbolic-ref HEAD ${quoted(saved.branch)}` : `git update-ref --no-deref HEAD ${saved.head}`);
  } else if (!saved.branch) {
    steps.push(`git update-ref --no-deref HEAD ${saved.head}`);
  }
  return [...steps, `git reset --mixed ${saved.head}`, last];
}

// ---------------------------------------------------------------------------------------------
// snap-ctl
// ---------------------------------------------------------------------------------------------

/**
 * exec(command, args, { cwd, env, input }) -> { status, stdout: Buffer, stderr: string }
 * acquire(store folder, milliseconds) -> { release() } or null
 * openFiles(paths) -> { files, pids } of what other processes have open, or null when that cannot be found out
 */
export function createSnap({ env, homedir, cwd, uid, platform, now, exec, acquire, openFiles, warn }) {
  const baseEnv = { ...Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('GIT_'))), LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' };
  const shadowEnv = { ...baseEnv, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const seconds = () => Math.floor(now().getTime() / 1000);

  function git(args, { ok = [0], ...options }) {
    const result = exec('git', args, options);
    if (ok.includes(result.status)) return result;
    const name = args.find((arg, index) => /^[a-z]/.test(arg) && args[index - 1] !== '-c');
    throw new SnapError('git_failed', `git ${name} failed: ${cleanText(result.stderr).trim().slice(0, 500) || `exit code ${result.status}`}`);
  }

  function maxFileSize() {
    const value = env.SNAP_MAX_FILE_MIB || String(DEFAULT_MAX_MIB);
    if (!/^[1-9]\d{0,8}$/.test(value)) throw new SnapError('invalid_argument', 'SNAP_MAX_FILE_MIB must be a whole number of at least 1');
    return BigInt(value) * 1024n * 1024n;
  }

  // -------------------------------------------------------------------------------------------
  // The folder that is saved
  // -------------------------------------------------------------------------------------------

  /** Real path, also of a folder that is gone: the part that still exists is resolved. */
  function realPath(file) {
    const rest = [];
    for (let part = path.resolve(cwd, file); ; part = path.dirname(part)) {
      const real = ignoring(['ENOENT', 'ENOTDIR'], () => realpathSync.native(part));
      if (real !== undefined) return { file: path.join(real, ...rest), exists: !rest.length };
      rest.unshift(path.basename(part));
    }
  }

  function findProject(dir) {
    const { file, exists } = realPath(dir ?? cwd);
    let root = file;
    let gitDir = null;
    if (exists) {
      if (!lstatSync(file).isDirectory()) throw new SnapError('invalid_argument', `${file} is not a folder`);
      const options = { cwd: file, env: baseEnv };
      const found = exec('git', ['rev-parse', '--is-inside-git-dir', '--show-toplevel'], options);
      const [insideGitDir, ...top] = found.stdout.toString('utf8').replace(/\n$/, '').split('\n');
      if (insideGitDir === 'true') throw new SnapError('unsafe_root', `${file} belongs to a git folder, not to a working folder`);
      if (found.status === 0) {
        root = realpathSync.native(top.join('\n'));
        gitDir = git(['rev-parse', '--absolute-git-dir'], options).stdout.toString('utf8').replace(/\n$/, '');
      } else {
        for (let folder = file; ; folder = path.dirname(folder)) {
          if (look(path.join(folder, '.git'))) {
            throw new SnapError('git_failed', `git cannot read the repository in ${folder}: ${cleanText(found.stderr).trim().slice(0, 500)}`);
          }
          if (folder === path.dirname(folder)) break;
        }
      }
    }
    if (inside(realPath(homedir()).file, root)) throw new SnapError('unsafe_root', `${root} is the home folder or contains it`);
    return { root, exists, gitDir };
  }

  const projectGit = (project, args, options) => git(['-c', 'core.fsmonitor=false', ...args], { cwd: project.root, env: baseEnv, ...options });

  function gitState(project) {
    if (!project.gitDir) return null;
    const line = (args) => projectGit(project, args, { ok: [0, 1] }).stdout.toString('utf8').trim() || null;
    return {
      branch: line(['symbolic-ref', '-q', 'HEAD']),
      head: line(['rev-parse', '-q', '--verify', 'HEAD^{commit}']),
      index: sha256(projectGit(project, ['ls-files', '--stage', '-z']).stdout),
      operations: OPERATIONS.filter((name) => existsSync(path.join(project.gitDir, name))),
    };
  }

  // -------------------------------------------------------------------------------------------
  // Stores
  // -------------------------------------------------------------------------------------------

  /** Checks SNAP_HOME and returns its path, or null when there is none and `create` is not set. Refuses before it changes anything. */
  function openHome({ root, create = false } = {}) {
    const { file: home, exists } = realPath(env.SNAP_HOME || path.join(homedir(), '.agent-snapshots'));
    const refuse = (why) => { throw new SnapError('unsafe_store', `SNAP_HOME ${home} ${why}`); };
    if (root !== undefined && (inside(home, root) || inside(root, home))) refuse(`and the folder ${root} must not contain each other`);
    if (home.split(path.sep).some((part) => SYNCED.test(part))) refuse('is in a folder that is synced to other computers');
    if (!exists && !create) return null;
    if (exists) {
      const stat = lstatSync(home);
      if (!stat.isDirectory()) refuse('is not a folder');
      if (stat.uid !== uid) refuse('belongs to another user');
      // The marker is always the first entry, so another snap-ctl that is just starting cannot look like a foreign folder.
      if (readdirSync(home).length && !existsSync(path.join(home, MARKER))) refuse(`is not empty and has no ${MARKER}, so it is not a folder of snap-ctl`);
    }
    mkdirSync(home, { recursive: true, mode: 0o700 });
    keepPrivate(home);
    if (create) {
      ignoring(['EEXIST'], () => writeFileSync(path.join(home, MARKER), '{ "version": 1 }\n', { flag: 'wx' }));
      if (platform === 'darwin') excludeFromBackups(home);
    }
    return home;
  }

  function keepPrivate(folder) {
    if (permissions(lstatSync(folder)) !== 0o700) chmodSync(folder, 0o700);
  }

  function excludeFromBackups(home) {
    const done = path.join(home, NO_INDEX);
    if (existsSync(done)) return;
    if (exec('/usr/bin/tmutil', ['addexclusion', home], { cwd: home, env: baseEnv }).status === 0) writeFileSync(done, '');
    else warn('backup_exclusion_failed', `${home} could not be excluded from Time Machine; the next save tries again`);
  }

  const storeAt = (home, name) => {
    const folder = path.join(home, name);
    return { name, folder, git: path.join(folder, 'git'), stamp: path.join(folder, 'gc.stamp') };
  };
  const hasStore = (store) => existsSync(path.join(store.git, 'HEAD'));
  const storesIn = (home) => readdirSync(home).filter((name) => STORE.test(name)).sort(byCodePoint).map((name) => storeAt(home, name)).filter(hasStore);

  const busy = (store, data) => new SnapError('store_busy', `another snap-ctl uses ${store.name}; nothing was done there`, { store: store.name, ...data });

  /** Runs `action` with the lock of the store. Without a lock in time it returns `otherwise()`. */
  async function locked(store, action, { wait = LOCK_WAIT_MS, otherwise = () => { throw busy(store); } } = {}) {
    const lock = await acquire(store.folder, wait);
    if (!lock) return otherwise();
    try {
      keepPrivate(store.folder);
      dropLeftovers(store);
      return await action();
    } finally {
      lock.release();
      // Only an empty folder goes: a store that gc removed, or one that never came to be.
      const gone = ['ENOENT', 'ENOTEMPTY', 'EEXIST'];
      if (!hasStore(store)) for (const folder of [path.join(store.folder, 'lock'), store.folder]) ignoring(gone, () => rmdirSync(folder));
    }
  }

  /** Removes what a killed snap-ctl left: its private index and the lock files of its git. */
  function dropLeftovers(store) {
    for (const folder of ['', 'refs/snap', 'objects', 'objects/info']) {
      const at = path.join(store.git, folder);
      for (const name of ignoring(['ENOENT'], () => readdirSync(at)) ?? []) {
        if (name.endsWith('.lock') || (folder === '' && /^(?:index|restore)\.\d+$/.test(name))) rmSync(path.join(at, name), { force: true });
      }
    }
  }

  function shadowGit(store, project, args, { index, ...options } = {}) {
    // Some commands insist on a working folder even if they use no file of it.
    const folder = project?.exists ? project.root : store.git;
    return git([`--git-dir=${store.git}`, `--work-tree=${folder}`, ...SHADOW_CONFIG, ...args], {
      cwd: folder,
      ...options,
      env: { ...shadowEnv, ...(index && { GIT_INDEX_FILE: index }), ...options.env },
    });
  }

  function initStore(store) {
    const attributes = path.join(store.git, 'info', 'attributes');
    if (existsSync(attributes)) return;
    // The attributes are written last, so without them an earlier start was cut off.
    rmSync(store.git, { recursive: true, force: true });
    git(['init', '-q', '--bare', '--template=', '--object-format=sha1', store.git], { cwd: store.folder, env: shadowEnv });
    mkdirSync(path.dirname(attributes), { recursive: true });
    writeFileSync(`${attributes}.new`, ATTRIBUTES);
    writeStamp(store);
    renameSync(`${attributes}.new`, attributes);
  }

  const writeStamp = (store) => writeFileSync(store.stamp, `${now().toISOString()}\n`);
  function isDue(store) {
    const last = Date.parse((ignoring(['ENOENT'], () => readFileSync(store.stamp, 'utf8')) ?? '').trim());
    return !(now().getTime() - last < SWEEP_EVERY * 1000);
  }

  // -------------------------------------------------------------------------------------------
  // What is in the folder
  // -------------------------------------------------------------------------------------------

  /** Tells for a folder of the project whether it is really there. Links are never followed. */
  function createPlaces(root) {
    const known = new Map([['.', { nested: null }]]);
    return function placeOf(folder) {
      if (known.has(folder)) return known.get(folder);
      const parent = placeOf(path.posix.dirname(folder));
      let place = parent;
      if (!parent.missing && !parent.blocker && !parent.denied) {
        const stat = look(path.join(root, folder));
        if (!stat) place = { ...parent, missing: true };
        else if (stat.denied) place = { ...parent, denied: `${folder}/` };
        else if (!stat.isDirectory()) place = { ...parent, blocker: folder };
        else place = { nested: parent.nested ?? (look(path.join(root, folder, '.git')) ? `${folder}/` : null), mode: permissions(stat) };
      }
      known.set(folder, place);
      return place;
    };
  }

  /** Names in the folder from git, with `?` for untracked ones, and the folders git could not open. */
  function listNames(project, store, args) {
    const options = { index: path.join(store.git, 'no-index') };
    const { stdout, stderr } = project.gitDir ? projectGit(project, args) : shadowGit(store, project, args, options);
    const names = [];
    const unsupported = [];
    for (let start = 0, end; (end = stdout.indexOf(0, start)) >= 0; start = end + 1) {
      const name = stdout.subarray(start, end);
      (isUtf8(name) ? names : unsupported).push(name.toString('utf8'));
    }
    return { names, unsupported, denied: [...stderr.matchAll(/^warning: could not open directory '(.*)': /gm)].map(([, name]) => name) };
  }

  /**
   * Everything snap-ctl looks after. `force` names paths that are taken along even if they are ignored or large, and
   * `covered` paths that count as looked after when a folder is reported as ignored.
   */
  function scan(project, store, { force = [], covered = new Set() } = {}) {
    const files = new Map();
    const skipped = new Map();
    const ignored = [];
    const result = { files, skipped, ignored, places: createPlaces(project.root) };
    if (!project.exists) return result;
    const { root } = project;
    const limit = maxFileSize();
    const forced = new Set(force.flatMap((name) => (dbOf(name) ? dbFiles(dbOf(name)) : [name])));
    const skip = (name, reason) => { if (!skipped.has(name)) skipped.set(name, reason); };

    function add(name, { tracked = false } = {}) {
      if (files.has(name) || DB_SHM.test(name)) return;
      const taken = forced.has(name);
      const place = result.places(path.posix.dirname(name));
      if (place.missing || place.blocker) return;
      if (place.nested && !taken) return void skip(place.nested, 'nested_repo');
      if (place.denied) return void skip(place.denied, 'unreadable');
      const file = path.join(root, name);
      const stat = look(file);
      if (!stat) return;
      if (stat.denied) return void skip(name, 'unreadable');
      if (stat.isDirectory()) {
        if (look(path.join(file, '.git'))) skip(`${name}/`, 'nested_repo');
      } else if (stat.isSymbolicLink()) {
        files.set(name, stat);
      } else if (stat.isFile()) {
        const readable = ignoring(['EACCES', 'EPERM', 'ENOENT'], () => accessSync(file, constants.R_OK) ?? true);
        if (!readable) skip(name, 'unreadable');
        else if (!tracked && !taken && stat.size > limit) skip(name, 'too_large');
        else files.set(name, stat);
      }
    }

    /** Looks for wanted files in an ignored folder. Returns whether something in it is not looked after. */
    function search(folder) {
      if (look(path.join(root, folder, '.git'))) {
        skip(folder, 'nested_repo');
        return false;
      }
      const entries = ignoring(['EACCES', 'EPERM', 'ENOENT'], () => readdirSync(path.join(root, folder), { withFileTypes: true }));
      if (!entries) {
        skip(folder, 'unreadable');
        return false;
      }
      let rest = false;
      for (const entry of entries) {
        const name = folder + entry.name;
        if (entry.isDirectory()) rest = (PRUNED.has(entry.name) || search(`${name}/`)) || rest;
        else if (WANTED.test(entry.name)) add(name);
        else if (!covered.has(name) && !DB_SHM.test(name)) rest = true;
      }
      return rest;
    }

    const known = listNames(project, store, ['ls-files', '-z', '-t', '--cached', '--others', '--exclude-standard']);
    const hidden = listNames(project, store, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']);
    for (const name of [...known.denied, ...hidden.denied]) skip(name, 'unreadable');
    for (const name of known.unsupported) skip(name.slice(2), 'unsupported_name');
    for (const entry of known.names) {
      const name = entry.slice(2);
      if (name.endsWith('/')) skip(name, 'nested_repo');
      else add(name, { tracked: !entry.startsWith('?') });
    }
    for (const name of hidden.unsupported) if (WANTED.test(path.posix.basename(name))) skip(name, 'unsupported_name');
    for (const name of hidden.names) {
      const wanted = WANTED.test(path.posix.basename(name));
      if (!name.endsWith('/')) {
        if (wanted) add(name);
        else if (!covered.has(name) && !DB_SHM.test(name)) ignored.push(name);
      } else if (PRUNED.has(path.posix.basename(name)) || search(name)) {
        ignored.push(name);
      }
    }
    if (forced.size) addForced(result, forced, add, root);
    skipWholeDatabases(result);
    return result;
  }

  function addForced({ files, places }, forced, add, root) {
    const spelled = new Map([...files.keys()].map((name) => [fold(name), name]));
    for (const name of [...forced]) {
      const { blocker } = places(path.posix.dirname(name));
      if (blocker) {
        forced.add(blocker);
        add(blocker);
        continue;
      }
      // The same file under another spelling is already in the list.
      const twin = files.get(spelled.get(fold(name)));
      const stat = twin && !files.has(name) ? look(path.join(root, name)) : null;
      if (!(stat && !stat.denied && sameFile(stat, twin))) add(name);
    }
  }

  /** A database without its log is broken, so one skipped file skips them all. */
  function skipWholeDatabases({ files, skipped }) {
    for (const [name, reason] of [...skipped]) {
      const db = dbOf(name);
      if (!db) continue;
      skipped.delete(name);
      skipped.set(db, reason);
      for (const member of dbFiles(db)) files.delete(member);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Trees
  // -------------------------------------------------------------------------------------------

  /** Writes the state of the folder as a tree. No ref points to it yet. */
  function buildTree(project, store, options) {
    const { files, skipped, ignored, places } = scan(project, store, options);
    const shared = path.join(store.git, 'index');
    const index = path.join(store.git, `index.${process.pid}`);
    // Renamed, not copied: git compares the time of the index with that of the files.
    ignoring(['ENOENT'], () => renameSync(shared, index));
    const run = (args, names) => shadowGit(store, project, args, { index, input: joinNul(names) });
    const add = (names) => run(['update-index', '--add', '--remove', '--replace', '-z', '--stdin'], names);
    const remove = (names) => { if (names.length) run(['update-index', '--force-remove', '-z', '--stdin'], names); };
    const signature = (db) => dbFiles(db).map((name) => look(path.join(project.root, name)))
      .map((stat) => (stat && !stat.denied ? [stat.ino, stat.size, stat.mtimeNs].join() : '')).join('/');

    if (existsSync(index)) remove(splitNul(run(['ls-files', '-z'], []).stdout).filter((name) => !files.has(name)));
    const databases = new Map(sorted([...files.keys()].map(dbOf).filter(Boolean)).map((db) => [db, signature(db)]));
    if (files.size) add([...files.keys()]);
    for (let reread = 1; ; reread += 1) {
      const changed = [...databases].filter(([db, before]) => signature(db) !== before).map(([db]) => db);
      if (!changed.length) break;
      for (const db of changed) {
        for (const name of dbFiles(db)) {
          const stat = look(path.join(project.root, name));
          if (stat && !stat.denied && reread <= DB_REREADS) files.set(name, stat);
          else files.delete(name);
        }
        if (reread > DB_REREADS) {
          skipped.set(db, 'busy_db');
          databases.delete(db);
          remove(dbFiles(db));
        } else {
          databases.set(db, signature(db));
          add(dbFiles(db));
        }
      }
    }
    const filesTree = shadowGit(store, project, ['write-tree'], { index }).stdout.toString().trim();
    renameSync(index, shared);

    const names = [...files.keys()].sort(byCodePoint);
    const modes = names.filter((name) => files.get(name).isFile()).map((name) => [name, permissions(files.get(name))])
      .filter(([, mode]) => mode !== (mode & 0o100 ? 0o755 : 0o644));
    const dirModes = sorted(names.flatMap((name) => [...foldersOf(name)])).map((name) => [name, places(name).mode])
      .filter(([, mode]) => mode !== undefined && mode !== 0o755);
    const text = (entries) => Object.fromEntries(entries.map(([name, mode]) => [name, octal(mode)]));
    const meta = {
      version: 1,
      git: gitState(project),
      modes: text(modes),
      dirModes: text(dirModes),
      skipped: sorted(skipped.keys()).map((name) => ({ path: name, reason: skipped.get(name) })),
      sensitive: names.some((name) => SENSITIVE.test(path.posix.basename(name))),
    };
    const blob = shadowGit(store, project, ['hash-object', '-w', '--stdin'], { input: `${JSON.stringify(meta)}\n` }).stdout.toString().trim();
    const tree = shadowGit(store, project, ['mktree'], { input: `040000 tree ${filesTree}\tfiles\n100644 blob ${blob}\tmeta.json\n` })
      .stdout.toString().trim();
    return { tree, filesTree, files, ignored, places, meta };
  }

  /** Newest first. */
  function readRefs(store) {
    const fields = ['refname:lstrip=2', 'tree', 'authordate:unix', 'committerdate:unix', 'contents:subject'].map((field) => `%(${field})`).join('%00');
    const { stdout } = shadowGit(store, null, ['for-each-ref', '--sort=-refname', `--format=${fields}`, 'refs/snap']);
    return stdout.toString('utf8').split('\n').filter(Boolean).map((line) => {
      const [id, tree, created, seen, label] = line.split('\0');
      return { id, tree, created: Number(created), seen: Number(seen), label };
    });
  }

  /** The meta.json of each ref, null where it cannot be read. */
  function readMetas(store, refs) {
    if (!refs.length) return [];
    const { stdout } = shadowGit(store, null, ['cat-file', '--batch'], { input: refs.map(({ id }) => `refs/snap/${id}:meta.json\n`).join('') });
    let at = 0;
    return refs.map(() => {
      const end = stdout.indexOf(10, at);
      const [, type, size] = stdout.subarray(at, end).toString().split(' ');
      at = end + 1;
      if (type !== 'blob') return null;
      const content = stdout.subarray(at, at + Number(size));
      at += Number(size) + 1;
      return JSON.parse(content.toString('utf8'));
    });
  }

  function commit(store, tree, label) {
    const [newest] = readRefs(store);
    const same = newest?.tree === tree;
    const id = same ? newest.id : nextId(now(), newest?.id);
    const dates = { GIT_AUTHOR_DATE: `@${same ? newest.created : seconds()} +0000`, GIT_COMMITTER_DATE: `@${seconds()} +0000` };
    const oid = shadowGit(store, null, ['commit-tree', tree], { input: `${same ? newest.label : label}\n`, env: dates }).stdout.toString().trim();
    shadowGit(store, null, ['update-ref', `refs/snap/${id}`, oid]);
    return { id, created: !same };
  }

  const treeFiles = (store, id) => new Map(splitNul(shadowGit(store, null, ['ls-tree', '-r', '-z', `refs/snap/${id}:files`]).stdout).map((entry) => {
    const [, mode, oid, name] = /^(\d+) \w+ ([0-9a-f]+)\t(.*)$/s.exec(entry);
    return [name, { mode, oid }];
  }));

  // -------------------------------------------------------------------------------------------
  // save, list
  // -------------------------------------------------------------------------------------------

  async function save({ dir, label = '', skipWorktrees = false } = {}) {
    const project = findProject(dir);
    if (!project.exists) throw new SnapError('invalid_argument', `${project.root} does not exist`);
    if (skipWorktrees && project.gitDir && existsSync(path.join(project.gitDir, 'commondir'))) return null;
    maxFileSize();
    const home = openHome({ root: project.root, create: true });
    const store = storeAt(home, storeName(project.root));
    const tidy = (which, action) => {
      try {
        return action();
      } catch (error) {
        return void warn('gc_failed', `${which.name} could not be cleaned: ${error.message}`);
      }
    };
    const result = await locked(store, () => {
      initStore(store);
      const { tree, files, meta } = buildTree(project, store);
      const saved = commit(store, tree, cleanText(label).trim());
      if (isDue(store)) tidy(store, () => clean(store));
      return { ...saved, root: project.root, files: files.size, sensitive: meta.sensitive, skipped: meta.skipped };
    });
    for (const other of storesIn(home).filter((candidate) => candidate.name !== store.name && isDue(candidate))) {
      try {
        await locked(other, () => { if (hasStore(other)) clean(other); }, { wait: 0, otherwise: () => {} });
      } catch (error) {
        warn('gc_failed', `${other.name} could not be cleaned: ${error.message}`);
      }
    }
    return result;
  }

  /** The store of this folder, or null. Never creates one. */
  function findStore(project) {
    const home = openHome({ root: project.root });
    const store = home && storeAt(home, storeName(project.root));
    return store && hasStore(store) ? store : null;
  }

  async function list({ dir } = {}) {
    const project = findProject(dir);
    const store = findStore(project);
    const iso = (time) => new Date(time * 1000).toISOString();
    const snapshots = !store ? [] : await locked(store, () => {
      if (!hasStore(store)) return [];
      const refs = readRefs(store);
      const metas = readMetas(store, refs);
      return refs.map(({ id, created, seen, label }, at) => ({
        id, createdAt: iso(created), seenAt: iso(seen), label, files: treeFiles(store, id).size,
        sensitive: metas[at]?.sensitive ?? true, skipped: metas[at]?.skipped.length ?? 0,
      }));
    });
    return { root: project.root, snapshots };
  }

  // -------------------------------------------------------------------------------------------
  // restore
  // -------------------------------------------------------------------------------------------

  function readSnapshot(store, id) {
    const [ref] = readRefs(store).filter((candidate) => candidate.id === id);
    const [meta] = ref ? readMetas(store, [ref]) : [];
    if (!meta || shadowGit(store, null, ['cat-file', '-e', `refs/snap/${id}:files`], { ok: [0, 1, 128] }).status) return null;
    return {
      ref: `refs/snap/${id}`, files: treeFiles(store, id), git: meta.git, skipped: meta.skipped,
      modes: new Map(Object.entries(meta.modes)), dirModes: new Map(Object.entries(meta.dirModes)),
    };
  }

  function checkGitState(project, id, saved) {
    const current = gitState(project);
    if (JSON.stringify(saved) === JSON.stringify(current)) return;
    let branchTip = null;
    let usedElsewhere = false;
    if (saved?.branch && current && saved.branch !== current.branch) {
      branchTip = projectGit(project, ['rev-parse', '-q', '--verify', `${saved.branch}^{commit}`], { ok: [0, 1] }).stdout.toString().trim() || null;
      usedElsewhere = splitNul(projectGit(project, ['worktree', 'list', '--porcelain', '-z']).stdout).includes(`branch ${saved.branch}`);
    }
    throw new SnapError('git_state_changed', 'the branch, the commit or the staged files changed since this snapshot, so nothing was restored. '
      + 'Follow the steps in the folder of the project; what was staged is not brought back and has to be staged again', {
      saved, current, steps: recoverySteps({ id, saved, current, branchTip, usedElsewhere }),
    });
  }

  const wantedMode = (target, name) => {
    const recorded = target.modes.get(name);
    return recorded ? parseInt(recorded, 8) : target.files.get(name).mode === '100755' ? 0o755 : 0o644;
  };
  const wantedFolders = (target) => new Map(sorted([...target.files.keys()].flatMap((name) => [...foldersOf(name)]))
    .map((name) => [name, parseInt(target.dirModes.get(name) ?? '755', 8)]));

  /** What has to change, compared with the tree of the current state. */
  function planRestore(project, store, target, current) {
    const { stdout } = shadowGit(store, null, ['diff-tree', '-r', '-z', '--no-renames', '--name-status', current.filesTree, `${target.ref}:files`]);
    const fields = splitNul(stdout);
    const write = [];
    const remove = [];
    for (let at = 0; at < fields.length; at += 2) (fields[at] === 'D' ? remove : write).push(fields[at + 1]);
    const writing = new Set(write);
    const files = [...target.files].filter(([name, { mode }]) => mode !== '120000' && !writing.has(name)
      && permissions(current.files.get(name)) !== wantedMode(target, name)).map(([name]) => name);
    const folders = [...wantedFolders(target)].filter(([name, mode]) => (current.places(name).mode ?? mode) !== mode).map(([name]) => name);
    const removable = remove.filter((name) => !isSkipped(target.skipped, name));
    const databases = sorted([...write, ...removable].map(dbOf).filter(Boolean));
    return { write, remove: removable, chmod: files, chmodFolders: folders, databases };
  }

  /** Everything the plan would destroy without a copy in the tree of the current state. */
  function findBlockers(project, current, { write }) {
    const { root } = project;
    const blockers = [];
    const spelled = new Map([...current.files.keys()].map((name) => [fold(name), name]));
    const unsaved = (name) => {
      const twin = spelled.get(fold(name));
      const stat = twin && look(path.join(root, name));
      return !(stat && !stat.denied && sameFile(stat, current.files.get(twin)));
    };
    const searchFolder = (folder) => {
      const entries = ignoring(['EACCES', 'EPERM'], () => readdirSync(path.join(root, folder), { withFileTypes: true }));
      if (!entries) return void blockers.push(`${folder}/`);
      for (const entry of entries) {
        const name = `${folder}/${entry.name}`;
        if (entry.isDirectory()) searchFolder(name);
        else if (!current.files.has(name) && !DB_SHM.test(name)) blockers.push(name);
      }
    };
    for (const name of write) {
      const { nested, blocker, denied, missing } = current.places(path.posix.dirname(name));
      if (nested) blockers.push(nested);
      else if (denied) blockers.push(denied);
      else if (blocker) {
        if (!current.files.has(blocker)) blockers.push(blocker);
      } else if (!missing) {
        const stat = look(path.join(root, name));
        if (stat?.denied) blockers.push(name);
        else if (stat?.isDirectory()) searchFolder(name);
        else if (stat && !current.files.has(name) && unsaved(name)) blockers.push(name);
      }
    }
    return sorted(blockers);
  }

  function checkDatabases(project, databases) {
    const at = (name) => path.join(project.root, name);
    // From the top, so that nothing behind a link is looked at. `folderAt` would not do: for a folder we may not look at, nobody can tell.
    const isBehindLink = (name) => [...foldersOf(name)].reverse().some((folder) => look(at(folder))?.isSymbolicLink?.());
    const paths = databases.flatMap((db) => [...dbFiles(db), `${db}-shm`]).filter((name) => {
      // SQLite opens the file behind a link, and only the link is replaced.
      if (isBehindLink(name)) return false;
      const stat = look(at(name));
      return stat && (stat.denied || stat.isFile());
    }).map(at);
    if (!paths.length) return;
    const open = openFiles(paths);
    if (open && !open.pids.length) return;
    const named = open ? databases.filter((db) => open.files.some((file) => [...dbFiles(db), `${db}-shm`].includes(path.relative(project.root, file)))) : [];
    throw new SnapError('db_in_use', open
      ? `stop the processes that have a database open (pid ${open.pids.join(', ')}), or use --ignore-open-db; nothing was restored`
      : 'could not find out whether a process has a database open; use --ignore-open-db if none has. Nothing was restored', {
      files: named.length ? named : databases, pids: open?.pids ?? [],
    });
  }

  const notCovered = (target, { files, skipped, ignored }, gone = new Set()) => sorted([...skipped.keys(), ...ignored, ...files.keys()])
    .filter((name) => !target.files.has(name) && !gone.has(name));

  async function restore(id, { dir, dryRun = false, worktreeOnly = false, ignoreOpenDb = false } = {}) {
    if (!ID.test(id)) throw new SnapError('invalid_argument', 'this is not the id of a snapshot; see snap-ctl list');
    const project = findProject(dir);
    const notFound = () => new SnapError('snapshot_not_found', `there is no snapshot ${id} of ${project.root}`);
    const store = findStore(project);
    if (!store) throw notFound();
    return locked(store, () => {
      const target = hasStore(store) ? readSnapshot(store, id) : null;
      if (!target) throw notFound();
      if (!worktreeOnly) checkGitState(project, id, target.git);
      const covered = new Set(target.files.keys());
      const current = buildTree(project, store, { force: [...covered], covered });
      const plan = planRestore(project, store, target, current);
      const blockers = findBlockers(project, current, plan);
      if (blockers.length) {
        throw new SnapError('path_blocked', 'these paths are in the way and cannot be saved first; move them away. Nothing was restored', { paths: blockers });
      }
      if (!ignoreOpenDb) checkDatabases(project, plan.databases);
      const written = sorted([...plan.write, ...plan.chmod, ...plan.chmodFolders.map((name) => `${name}/`)]);
      if (dryRun) {
        const skipped = new Map(current.meta.skipped.map((entry) => [entry.path, entry.reason]));
        const removed = new Set(plan.remove);
        return { id, before: null, dryRun, written, deleted: sorted(removed), untouched: notCovered(target, { ...current, skipped }, removed) };
      }

      const before = commit(store, current.tree, 'before-restore').id;
      const incomplete = (paths, why) => new SnapError('restore_incomplete',
        `${why}; go back with: snap-ctl restore ${before} --worktree-only`, { before, paths });
      let outcome;
      try {
        outcome = applyRestore(project, store, target, current, plan, covered);
      } catch (error) {
        throw incomplete([], `the restore stopped half way: ${error.message}`);
      }
      if (outcome.wrong.length) throw incomplete(outcome.wrong, `${outcome.wrong.length} path(s) are not as they were saved`);
      return { id, before, dryRun, written, deleted: outcome.deleted, untouched: outcome.untouched };
    });
  }

  function applyRestore(project, store, target, current, plan, covered) {
    const opened = [];
    try {
      openFolders(project.root, [...plan.write, ...plan.remove], opened);
      return replaceFiles(project, store, target, current, plan, covered, opened);
    } finally {
      // Only after a failure there is something left to close.
      closeFolders(project.root, opened);
    }
  }

  function replaceFiles(project, store, target, current, { write, remove, databases }, covered, opened) {
    const { root } = project;
    const at = (name) => path.join(root, name);
    if (!project.exists) {
      mkdirSync(root, { recursive: true });
      chmodSync(root, 0o755);
      project.exists = true;
    }
    if (write.length) {
      const index = path.join(store.git, `restore.${process.pid}`);
      shadowGit(store, project, ['read-tree', `${target.ref}:files`], { index });
      shadowGit(store, project, ['checkout-index', '-f', '-z', '--stdin'], { index, input: joinNul(write) });
      rmSync(index, { force: true });
    }

    // git wrote with a umask of 077. Folders come last and the deepest first, because a mode can take away our own access.
    const setMode = (file, mode) => {
      const stat = lstatSync(file);
      if (permissions(stat) !== mode) chmodSync(file, (stat.mode & 0o7000) | mode);
    };
    for (const [name, { mode }] of target.files) if (mode !== '120000') setMode(at(name), wantedMode(target, name));

    // Listed again with the .gitignore of the snapshot: what that one ignores was there before and is not ours to delete.
    const after = scan(project, store, { covered });
    const rewritten = new Set(databases.filter((db) => dbFiles(db).some((name) => target.files.has(name))));
    const spelled = new Map([...target.files.keys()].map((name) => [fold(name), name]));
    const deleted = [];
    for (const name of remove) {
      const stat = look(at(name));
      if (stat?.denied) continue;
      // git already made room for a file or a folder of the snapshot here.
      if (!stat || stat.isDirectory()) {
        deleted.push(name);
        continue;
      }
      const twin = spelled.has(fold(name)) ? look(at(spelled.get(fold(name)))) : null;
      if (twin && !twin.denied && sameFile(twin, stat)) continue;
      if (!after.files.has(name) && !rewritten.has(dbOf(name))) continue;
      unlinkSync(at(name));
      deleted.push(name);
    }
    for (const db of databases) {
      const folder = path.posix.dirname(db);
      if (folder !== '.' && !folderAt(root, folder)) continue;
      if (dbFiles(db).every((name) => target.files.has(name) || !look(at(name)))) rmSync(at(`${db}-shm`), { force: true });
    }
    for (const name of deleted) {
      for (const folder of foldersOf(name)) {
        if (!folderAt(root, folder)) break;
        try {
          rmdirSync(at(folder));
        } catch {
          break;
        }
      }
    }
    closeFolders(root, opened);
    const folders = [...wantedFolders(target)];
    for (const [name, mode] of folders.reverse()) setMode(at(name), mode);

    const isRight = (name) => {
      const stat = look(at(name));
      const { mode, oid } = target.files.get(name);
      if (!stat || stat.denied || stat.isSymbolicLink() !== (mode === '120000') || !(stat.isSymbolicLink() || stat.isFile())) return false;
      return (stat.isSymbolicLink() || permissions(stat) === wantedMode(target, name)) && blobId(at(name), stat) === oid;
    };
    const stillThere = (name) => {
      const stat = look(at(name));
      return stat !== null && !(stat.denied !== true && stat.isDirectory());
    };
    return {
      wrong: sorted([...write.filter((name) => !isRight(name)), ...deleted.filter(stillThere)]),
      deleted: sorted(deleted),
      untouched: notCovered(target, after, new Set(deleted)),
    };
  }

  // -------------------------------------------------------------------------------------------
  // gc
  // -------------------------------------------------------------------------------------------

  /** Cleans one store. The caller holds its lock. */
  function clean(store, { dryRun = false, purge = false } = {}) {
    // A store without objects is one whose removal was cut off.
    const refs = existsSync(path.join(store.git, 'objects')) ? readRefs(store) : [];
    const metas = purge ? [] : readMetas(store, refs);
    const young = purge ? [] : refs.filter(({ seen }, at) => seconds() - seen <= (metas[at]?.sensitive === false ? TTL.plain : TTL.sensitive));
    const kept = new Set(young.slice(0, MAX_SNAPSHOTS));
    const expired = refs.filter((ref) => !kept.has(ref));
    const result = { store: store.name, expired: expired.length, kept: kept.size, removed: kept.size === 0 };
    if (dryRun) return result;
    if (result.removed) {
      // HEAD marks a store, so it goes last: a removal that is cut off is found and finished by the next gc.
      for (const name of readdirSync(store.git).filter((entry) => entry !== 'HEAD')) rmSync(path.join(store.git, name), { recursive: true, force: true });
      rmSync(store.stamp, { force: true });
      rmSync(store.git, { recursive: true, force: true });
      return result;
    }
    if (expired.length) {
      shadowGit(store, null, ['update-ref', '--stdin'], { input: expired.map(({ id }) => `delete refs/snap/${id}\n`).join('') });
      // The index still points to the content of old snapshots and would keep it alive.
      rmSync(path.join(store.git, 'index'), { force: true });
      shadowGit(store, null, ['gc', '--prune=now', '--quiet']);
    }
    writeStamp(store);
    return result;
  }

  async function gc({ dryRun = false, purge = false, dir } = {}) {
    const project = purge ? findProject(dir) : null;
    const home = openHome({ root: project?.root });
    const wanted = !home ? [] : purge ? [storeAt(home, storeName(project.root))].filter(hasStore) : storesIn(home);
    const stores = [];
    let blocked = null;
    for (const store of wanted) {
      await locked(store, () => { if (hasStore(store)) stores.push(clean(store, { dryRun, purge })); }, { otherwise: () => { blocked ??= store; } });
    }
    if (blocked) throw busy(blocked, { stores });
    return { dryRun, stores };
  }

  return { save, list, restore, gc };
}
