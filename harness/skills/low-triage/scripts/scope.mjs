#!/usr/bin/env node
// Measures the committed change between merge-base(base, head) and head against the size limit of complexity `low`.
//
// Exit codes: 0 within the limit, 1 git failure, 2 wrong usage, 3 over the limit or empty.
import { spawnSync } from 'node:child_process';

const LIMIT = { files: 5, lines: 150 };
const TEST = /(?:^|\/)(?:tests?|test-support|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const LOCKFILE = /(?:^|\/)(?:package-lock\.json|bun\.lock|pnpm-lock\.yaml|yarn\.lock)$/;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

class GitError extends Error {}

function git(...args) {
  const { error, status, stdout, stderr } = spawnSync('git', args, { env, encoding: 'utf8', maxBuffer: 1024 ** 3 });
  if (error) throw new GitError(`could not run git: ${error.message}`);
  if (status !== 0) throw new GitError(stderr.trim() || `git ${args[0]} failed with status ${status}`);
  return stdout;
}

function measure(base, head) {
  const commit = (ref) => git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim();
  const headSha = commit(head);
  const mergeBase = git('merge-base', commit(base), headSha).trim();
  // A binary file has no line count, so it is over the limit by itself. A rename counts as two files.
  const changes = git('diff-tree', '-r', '--numstat', '-z', '--no-renames', '--no-ext-diff', mergeBase, headSha)
    .split('\0').filter(Boolean).map((row) => {
      const [added, removed, ...file] = row.split('\t');
      return { file: file.join('\t'), added: Number(added), removed: Number(removed) };
    });
  const code = changes.filter(({ file }) => !TEST.test(file));
  const counted = code.filter(({ file }) => !LOCKFILE.test(file));
  const binary = counted.filter(({ added }) => Number.isNaN(added)).map(({ file }) => file);
  const lines = counted.reduce((sum, { added, removed }) => sum + (added || 0) + (removed || 0), 0);
  return {
    mergeBase,
    head: headSha,
    files: code.map(({ file }) => file),
    lines,
    binary,
    removedTestLines: changes.filter(({ file, removed }) => TEST.test(file) && removed !== 0)
      .map(({ file, removed }) => ({ file, removed: Number.isNaN(removed) ? null : removed })),
    limit: LIMIT,
    within: changes.length > 0 && code.length <= LIMIT.files && lines <= LIMIT.lines && binary.length === 0,
  };
}

const args = process.argv.slice(2);
if (args.length !== 2 || args.includes('')) {
  console.error('Usage: scope.mjs <base> <head>');
  process.exitCode = 2;
} else {
  try {
    const result = measure(...args);
    console.log(JSON.stringify(result));
    if (!result.within) process.exitCode = 3;
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
