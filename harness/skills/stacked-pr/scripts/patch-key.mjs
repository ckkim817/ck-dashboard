#!/usr/bin/env node
// Prints a key for the patch between merge-base(base, head) and head. Two heads with the same key carry the same patch.
//
// The key may depend on nothing but the two commits. Git settings, attributes and environment variables all change
// `git diff` output, and overriding them one by one always misses some. So the diff is made in an empty temporary
// repository that only borrows the objects of the real one.
//
// Exit codes: 0 success, 1 git failure, 2 wrong usage, 3 empty patch.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
const isolatedEnv = { ...cleanEnv, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1' };

class GitError extends Error {}

function git(args, env, { stdin = 'ignore', stdout = 'pipe' } = {}) {
  const result = spawnSync('git', args, { env, stdio: [stdin, stdout, 'pipe'] });
  if (result.error) throw new GitError(`could not run git: ${result.error.message}`);
  if (result.status !== 0) {
    throw new GitError(result.stderr.toString().trim() || `git ${args[0]} failed with status ${result.status}`);
  }
  return result.stdout?.toString().trim();
}

function patchKey(base, head) {
  const commit = (ref) => git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], cleanEnv);
  const gitPath = (name) => git(['rev-parse', '--path-format=absolute', '--git-path', name], cleanEnv);
  const [baseSha, headSha] = [commit(base), commit(head)];
  const objects = gitPath('objects');
  const shallow = gitPath('shallow');
  const format = git(['rev-parse', '--show-object-format'], cleanEnv);

  const scratch = mkdtempSync(path.join(tmpdir(), 'patch-key-'));
  try {
    const repo = path.join(scratch, 'repo');
    git(['init', '--quiet', '--bare', '--template=', `--object-format=${format}`, repo], isolatedEnv);
    const env = {
      ...isolatedEnv,
      GIT_DIR: repo,
      GIT_OBJECT_DIRECTORY: objects,
      // Without this, history of a shallow clone would seem to have missing parents.
      ...(existsSync(shallow) && { GIT_SHALLOW_FILE: shallow }),
    };

    let mergeBase;
    try {
      mergeBase = git(['merge-base', baseSha, headSha], env);
    } catch (error) {
      throw new GitError(`no merge base for ${base} and ${head}. ${error.message}`);
    }

    // The patch goes through a file, so its bytes are never decoded and its size does not matter.
    const file = path.join(scratch, 'patch');
    const output = openSync(file, 'w');
    try {
      git(['-c', 'core.attributesFile=/dev/null', 'diff-tree', '-p', '--no-ext-diff', '--no-textconv', '--no-renames',
        '--full-index', '--binary', '-U3', '--diff-algorithm=myers', mergeBase, headSha], env, { stdout: output });
    } finally {
      closeSync(output);
    }
    const input = openSync(file, 'r');
    try {
      if (fstatSync(input).size === 0) return null;
      const [key] = git(['patch-id', '--verbatim'], env, { stdin: input }).split(' ');
      return { mergeBase, head: headSha, patchKey: key };
    } finally {
      closeSync(input);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
if (args.length !== 2 || args.includes('')) {
  console.error('Usage: patch-key.mjs <base> <head>');
  process.exitCode = 2;
} else {
  try {
    const result = patchKey(...args);
    if (result) {
      console.log(JSON.stringify(result));
    } else {
      console.error('The patch is empty.');
      process.exitCode = 3;
    }
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
