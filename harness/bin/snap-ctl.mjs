#!/usr/bin/env node
// snap-ctl: maps arguments to lib/snap.mjs, runs its processes and prints its results.
// stdout carries the result (one JSON document with --json); warnings and errors go to stderr. File contents go nowhere.

import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { createPool } from '../lib/slot-lock.mjs';
import { SnapError, cleanText, createSnap } from '../lib/snap.mjs';
import { readProcesses } from './slot-lock.mjs';

const LOCK_RETRY_MS = 100;
const SHOWN_PATHS = 20;

const USAGE = `Usage:
  snap-ctl save    [--dir <dir>] [--label <text>] [--json]
  snap-ctl save    --hook [--skip-worktrees]
  snap-ctl list    [--dir <dir>] [--json]
  snap-ctl restore <id> [--dir <dir>] [--dry-run] [--worktree-only] [--ignore-open-db] [--json]
  snap-ctl gc      [--dry-run] [--json]
  snap-ctl gc      --purge --dir <dir> [--json]
  snap-ctl --help

Saves the files of a working folder without a commit and puts them back. Untracked files, .env files and local
SQLite databases are included; node_modules, build output and nested repositories are not. The repository itself
is never changed.

  --dir             folder to work on; inside a git repository always the whole working tree. Default: this folder
  --label           note that list shows
  --hook            read the folder from the JSON of a Claude Code hook on stdin; every failure exits with 1
  --skip-worktrees  with --hook: do nothing in a linked git worktree
  --dry-run         show what would happen and change nothing
  --worktree-only   restore the files even if the branch, the commit or the staged files changed
  --ignore-open-db  restore a database even if a process has it open
  --purge           remove every snapshot of --dir

restore saves the current state first, as "before-restore". Snapshots are kept for 7 days, or for 72 hours when they
hold secrets or databases, and at most 50 for each folder.

  Environment: SNAP_HOME (default ~/.agent-snapshots), SNAP_MAX_FILE_MIB (limit for untracked files, default 20)

Exit codes: 0 success, 1 failure, 2 usage error, 3 refused or precondition not met`;

const EXIT_CODES = {
  usage: 2, invalid_argument: 2,
  snapshot_not_found: 3, git_state_changed: 3, path_blocked: 3, db_in_use: 3, store_busy: 3, unsafe_root: 3, unsafe_store: 3,
};
const usageError = (message) => new SnapError('usage', message);

// ---------------------------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------------------------

function run(command, args, { cwd, env, input }) {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, env, input, maxBuffer: 2 ** 30 });
  return { status, stdout: stdout ?? Buffer.alloc(0), stderr: error ? error.message : stderr.toString('utf8') };
}

/** Waits for the lock of a store. `self` holds the time this process started, and `ps` must agree with it. */
async function acquire(folder, wait) {
  const self = { pid: process.pid, start: Math.round(Date.now() / 1000 - process.uptime()) };
  const pool = createPool({ dir: folder, pool: 'lock', size: 1, self, kill: process.kill, processes: readProcesses });
  const end = performance.now() + wait;
  for (;;) {
    try {
      const lock = pool.tryAcquire();
      if (lock) return lock;
    } catch (error) {
      // The last owner removed the empty store at this moment.
      if (error.code !== 'ENOENT') throw error;
    }
    if (performance.now() >= end) return null;
    await delay(LOCK_RETRY_MS);
  }
}

/** lsof exits with 1 when nobody has the file open, so only its words tell a failure. */
function openFilesMac(paths) {
  const pidsOf = (files) => {
    const { status, stdout, stderr } = run('/usr/sbin/lsof', ['-w', '-t', '--', ...files], {});
    const pids = stdout.toString('utf8').split('\n').filter(Boolean).map(Number);
    return status === null || (!pids.length && stderr) ? null : pids;
  };
  const pids = pidsOf(paths);
  return pids && { pids, files: pids.length ? paths.filter((file) => pidsOf([file])?.length) : [] };
}

/** Compares files, not names: a process can have opened the file under another path. */
export function openFilesLinux(paths, proc = '/proc') {
  const attempt = (action) => {
    try {
      return action();
    } catch {
      return null;
    }
  };
  const identity = (file) => {
    const { dev, ino } = statSync(file, { bigint: true });
    return `${dev}:${ino}`;
  };
  const wanted = new Map();
  for (const file of paths) {
    try {
      wanted.set(identity(file), file);
    } catch (error) {
      // Nobody has a file open that is gone. After any other error nobody can tell.
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    }
  }
  if (!wanted.size) return { pids: [], files: [] };
  const processes = attempt(() => readdirSync(proc))?.filter((name) => /^\d+$/.test(name));
  if (!processes?.length) return null;
  const pids = new Set();
  const files = new Set();
  for (const pid of processes) {
    for (const descriptor of attempt(() => readdirSync(`${proc}/${pid}/fd`)) ?? []) {
      const file = wanted.get(attempt(() => identity(`${proc}/${pid}/fd/${descriptor}`)));
      if (!file) continue;
      pids.add(Number(pid));
      files.add(file);
    }
  }
  return { pids: [...pids], files: [...files] };
}

const openFiles = (paths) => (process.platform === 'darwin' ? openFilesMac(paths) : openFilesLinux(paths));

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

/** The folder of the session. Nothing else in the input is used, and the prompt in it is never repeated. */
async function hookFolder(readInput) {
  let input;
  try {
    input = JSON.parse(await readInput());
  } catch {
    throw new SnapError('invalid_argument', 'stdin is not the JSON of a hook');
  }
  if (typeof input?.cwd !== 'string' || !path.isAbsolute(input.cwd)) throw new SnapError('invalid_argument', 'the hook input has no cwd');
  return input.cwd;
}

async function save(values, [], { snap, readInput }) {
  if (values.hook) {
    if (['dir', 'label', 'json'].some((name) => values[name] !== undefined)) throw usageError('--hook only goes with --skip-worktrees');
    await snap.save({ dir: await hookFolder(readInput), label: 'turn', skipWorktrees: values['skip-worktrees'] });
    return { result: null, lines: null };
  }
  if (values['skip-worktrees']) throw usageError('--skip-worktrees needs --hook');
  const result = await snap.save({ dir: values.dir, label: values.label });
  const warnings = result.skipped.map(({ path: name, reason }) => ({ code: reason, message: `not saved: ${name}` }));
  return { result, warnings, lines: [`${result.created ? 'saved' : 'unchanged since'} ${result.id}  ${count(result.files, 'file')} in ${result.root}`] };
}

const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;

async function list(values, [], { snap }) {
  const result = await snap.list({ dir: values.dir });
  const lines = result.snapshots.map((entry) => [
    entry.id, entry.createdAt, `seen ${entry.seenAt}`, count(entry.files, 'file'),
    entry.sensitive && 'sensitive', entry.skipped && `${entry.skipped} skipped`, entry.label,
  ].filter(Boolean).join('  '));
  return { result, lines: lines.length ? lines : [`no snapshots of ${result.root}`] };
}

function describePaths(title, paths) {
  if (!paths.length) return [];
  const rest = paths.length - SHOWN_PATHS;
  return [`${title} (${paths.length}):`, ...paths.slice(0, SHOWN_PATHS).map((name) => `  ${name}`), ...(rest > 0 ? [`  and ${rest} more`] : [])];
}

async function restore(values, ids, { snap }) {
  if (ids.length !== 1) throw usageError('restore needs one snapshot id; see snap-ctl list');
  const result = await snap.restore(ids[0], {
    dir: values.dir, dryRun: values['dry-run'], worktreeOnly: values['worktree-only'], ignoreOpenDb: values['ignore-open-db'],
  });
  const lines = [
    ...describePaths('written', result.written), ...describePaths('deleted', result.deleted),
    ...describePaths('left alone, not part of the snapshot', result.untouched),
    result.dryRun ? 'Dry run: nothing was changed' : `restored ${result.id}; undo with: snap-ctl restore ${result.before} --worktree-only`,
  ];
  return { result, lines };
}

async function gc(values, [], { snap }) {
  if (values.purge && (values.dir === undefined || values['dry-run'])) throw usageError('--purge needs --dir and does not go with --dry-run');
  if (!values.purge && values.dir !== undefined) throw usageError('--dir needs --purge');
  const result = await snap.gc({ dryRun: values['dry-run'], purge: values.purge, dir: values.dir });
  const lines = result.stores.map(({ store, expired, kept, removed }) => `${store}  ${expired} expired, ${kept} kept${removed ? ', store removed' : ''}`);
  return { result, lines: [...(lines.length ? lines : ['no snapshots']), ...(result.dryRun ? ['Dry run: nothing was changed'] : [])] };
}

const text = { type: 'string' };
const flag = { type: 'boolean' };
const COMMANDS = {
  save: { options: { dir: text, label: text, hook: flag, 'skip-worktrees': flag }, run: save },
  list: { options: { dir: text }, run: list },
  restore: { options: { dir: text, 'dry-run': flag, 'worktree-only': flag, 'ignore-open-db': flag }, positionals: true, run: restore },
  gc: { options: { dir: text, 'dry-run': flag, purge: flag }, run: gc },
};

async function runCommand(argv, ctx) {
  if (argv.includes('--help') || argv[0] === '-h') return { result: { usage: USAGE }, lines: USAGE.split('\n') };
  const [name, ...args] = argv;
  if (!Object.hasOwn(COMMANDS, name ?? '')) throw usageError(name ? `unknown command: ${name}` : 'a command is required; see --help');
  const { options, positionals = false, run: command } = COMMANDS[name];
  let parsed;
  try {
    parsed = parseArgs({ args, options: { ...options, json: flag }, allowPositionals: positionals, strict: true });
  } catch (error) {
    throw usageError(error.message);
  }
  if (parsed.values.dir === '') throw usageError('--dir needs a path');
  return command(parsed.values, parsed.positionals, ctx);
}

/** Runs one command and returns its exit code. */
export async function main(argv, {
  env = process.env, homedir = os.homedir, cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr,
  platform = process.platform, now = () => new Date(), exec = run, readInput = readStdin,
} = {}) {
  // Looked for before the arguments are read: exit code 2 of a hook would throw the prompt away.
  const hook = argv.includes('--hook');
  const json = !hook && argv.includes('--json');
  const say = (message, code) => stderr.write(`snap-ctl: ${cleanText(message).trim()} [${code}]\n`);
  const warn = (code, message) => { if (!hook) say(`warning: ${message}`, code); };
  const umask = process.umask(0o077);
  try {
    const snap = createSnap({ env, homedir, cwd, uid: process.getuid(), platform, now, exec, acquire, openFiles, warn });
    const { result, lines, warnings = [] } = await runCommand(argv, { snap, readInput });
    for (const { code, message } of warnings) warn(code, message);
    if (json) stdout.write(`${JSON.stringify({ ok: true, result })}\n`);
    else if (lines !== null) stdout.write(`${lines.map(cleanText).join('\n')}\n`);
    return 0;
  } catch (error) {
    const code = error instanceof SnapError ? error.code : 'internal';
    const { message } = error;
    const data = error instanceof SnapError ? error.data : undefined;
    if (json) stdout.write(`${JSON.stringify({ ok: false, error: { code, message, ...(data && { data }) } })}\n`);
    say(message, code);
    if (hook) return 1;
    for (const line of data?.steps ?? data?.paths ?? data?.files ?? []) stderr.write(`  ${cleanText(line)}\n`);
    return EXIT_CODES[code] ?? 1;
  } finally {
    process.umask(umask);
  }
}

if (import.meta.main) {
  // A closed pipe (`snap-ctl list | head`) is not an error.
  process.stdout.on('error', (error) => { if (error.code !== 'EPIPE') throw error; });
  process.exitCode = await main(process.argv.slice(2));
}
